import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { keys, state, walkInput } from './state.js';
import { camera, controls, scene } from './scene.js';
import { LOOSE_GROUP, chassisBody, groundMat, truckMat, vehicle, wetWoodMat, world } from './physics.js';
import { SUPPLY_RADIUS, activeMap, getTerrainHeight, getTrailHeight, supplyPoints } from './mapBuilder.js';
import { getTrailOffset } from './maps.js';
import { chassisMesh, createPlayerNameTag } from './vehicle.js';
import { START_SUPPLIES, fixTire, getBreakdown, isTireDamaged } from './damage.js';
import { showToast, updateHUD } from './hud.js';

const WALK_SPEED = 4.2;
const WALK_FORCE = 32;
const REPAIR_SECONDS = 4;
const REFUEL_SECONDS = 2.5;
const RESTOCK_SECONDS = 3;
const STEP_LIMIT = 0.9;
const JUMP_LIMIT = 1.9;
const VESTS = [0xf97316, 0x22c55e, 0x38bdf8, 0xfacc15, 0xf472b6];
const DOORS = [[1.55, 0.1], [-1.55, 0.1]];
const REAR = [0, -2.75];
const FRONT = [0, 2.75];
const ENDS = [REAR, FRONT];

const spotterMat = new CANNON.Material('spotter');
for (const other of [groundMat, truckMat, wetWoodMat, spotterMat]) {
  world.addContactMaterial(new CANNON.ContactMaterial(spotterMat, other, { friction: 0, restitution: 0 }));
}

const lookMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, flatShading: true });
const shapeCache = new Map();

function block([w, h, d], [x, y, z], hex) {
  const geometry = new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  const color = new THREE.Color(hex);
  const colors = Array.from({ length: geometry.attributes.position.count }, () => color.toArray()).flat();
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}

/** One torso plus four limbs per person, so a crowd of spotters stays cheap to draw */
function getShapes(vest) {
  if (!shapeCache.has(vest)) {
    shapeCache.set(vest, {
      torso: mergeGeometries([
        block([0.42, 0.56, 0.26], [0, 1.06, 0], vest),
        block([0.44, 0.06, 0.28], [0, 1.02, 0], 0xf1f5f9),
        block([0.38, 0.14, 0.24], [0, 0.76, 0], 0x334155),
        block([0.24, 0.24, 0.24], [0, 1.47, 0], 0xd9a27c),
        block([0.29, 0.12, 0.29], [0, 1.62, 0], 0xf8fafc),
        block([0.29, 0.03, 0.12], [0, 1.57, 0.19], 0xf8fafc),
      ]),
      arm: mergeGeometries([
        block([0.12, 0.42, 0.14], [0, -0.19, 0], vest),
        block([0.11, 0.14, 0.12], [0, -0.45, 0], 0x1f2937),
      ]),
      leg: mergeGeometries([
        block([0.16, 0.56, 0.18], [0, -0.28, 0], 0x334155),
        block([0.17, 0.16, 0.27], [0, -0.64, 0.04], 0x3b2a1c),
      ]),
    });
  }
  return shapeCache.get(vest);
}

function createWalker(name, vest) {
  const shapes = getShapes(vest);
  const group = new THREE.Group();
  const part = (geometry, x, y) => {
    const mesh = new THREE.Mesh(geometry, lookMaterial);
    mesh.position.set(x, y, 0);
    mesh.castShadow = true;
    group.add(mesh);
    return mesh;
  };
  part(shapes.torso, 0, 0);
  const arms = [part(shapes.arm, 0.28, 1.3), part(shapes.arm, -0.28, 1.3)];
  const legs = [part(shapes.leg, 0.11, 0.72), part(shapes.leg, -0.11, 0.72)];
  const nameTag = createPlayerNameTag(name);
  scene.add(group, nameTag);

  // The body position is at the feet; round shapes roll over small stones
  const body = new CANNON.Body({ mass: 80, material: spotterMat, fixedRotation: true, collisionFilterGroup: LOOSE_GROUP });
  for (const [radius, height] of [[0.3, 0.3], [0.3, 0.85], [0.28, 1.42]]) {
    body.addShape(new CANNON.Sphere(radius), new CANNON.Vec3(0, height, 0));
  }
  body.isSpotter = true;
  world.addBody(body);
  return { group, arms, legs, nameTag, body, stride: 0, yaw: 0, goal: new THREE.Vector3(), force: WALK_FORCE, remote: null };
}

function removeWalker({ group, nameTag, body }) {
  scene.remove(group, nameTag);
  nameTag.material.map.dispose();
  nameTag.material.dispose();
  world.removeBody(body);
}

let own = null;
let task = null;
let nearPoint = null;
let fullToastAt = null;
const remoteSpotters = new Map();

export const isSpotterOut = () => own !== null;
export const getFocus = () => (own ? own.group.position : chassisMesh.position);

function pushWalker({ body, goal, force }, dt) {
  const { velocity } = body;
  const dx = goal.x - velocity.x;
  const dz = goal.z - velocity.z;
  // Limited strength: a car pushes the person aside instead of hitting a wall
  const share = Math.min(1, (force * dt) / (Math.hypot(dx, dz) || 1));
  velocity.x += dx * share;
  velocity.z += dz * share;
  const speed = velocity.length();
  if (speed > 9) velocity.scale(9 / speed, velocity);
}

world.addEventListener('preStep', () => {
  if (own) pushWalker(own, 1 / 60);
  for (const walker of remoteSpotters.values()) {
    const { body, remote } = walker;
    walker.goal.copy(remote).sub(body.position).multiplyScalar(8).clampLength(0, 6);
    pushWalker(walker, 1 / 60);
    body.velocity.y = Math.max(-8, Math.min(8, (remote.y - body.position.y) * 8));
  }
});

/** Swings the limbs with the distance walked and keeps the name readable from afar */
function animateWalker(walker, dt, working) {
  const { group, arms, legs, nameTag, body } = walker;
  const speed = Math.hypot(body.velocity.x, body.velocity.z);
  walker.stride += speed * dt * 2.6;
  const swing = Math.min(1, speed / 2) * Math.sin(walker.stride) * 0.75;
  legs[0].rotation.x = swing;
  legs[1].rotation.x = -swing;
  const reach = working ? -1.2 + Math.sin(performance.now() * 0.012) * 0.25 : 0;
  arms[0].rotation.x = working ? reach : -swing;
  arms[1].rotation.x = working ? reach * 0.9 : swing;
  group.rotation.y += Math.atan2(Math.sin(walker.yaw - group.rotation.y), Math.cos(walker.yaw - group.rotation.y)) * Math.min(1, dt * 12);
  nameTag.position.copy(group.position);
  nameTag.position.y += 2.02;
  const size = Math.max(0.55, Math.min(1.6, camera.position.distanceTo(group.position) / 10));
  nameTag.scale.set(3.4 * size, 0.425 * size, 1);
}

const inverse = new THREE.Quaternion();
const toCarSpace = (point) =>
  new THREE.Vector3().copy(point).sub(chassisMesh.position).applyQuaternion(inverse.copy(chassisMesh.quaternion).invert());
const fromCarSpace = (x, z) => new THREE.Vector3(x, 0, z).applyQuaternion(chassisMesh.quaternion).add(chassisMesh.position);

const rayHit = new CANNON.RaycastResult();
function surfaceHeight(x, z, top) {
  rayHit.reset();
  world.raycastClosest(new CANNON.Vec3(x, top, z), new CANNON.Vec3(x, top - 8, z), { collisionFilterMask: ~LOOSE_GROUP, skipBackfaces: true }, rayHit);
  return rayHit.hasHit ? rayHit.hitPointWorld.y : -Infinity;
}

const carGround = () =>
  vehicle.wheelInfos.reduce((sum, wheel) => sum + wheel.worldTransform.position.y - wheel.radius, 0) / 4;

/** Level ground to stand on beside the car, or null over a drop or inside a tree */
function findFooting([x, z], limit = STEP_LIMIT) {
  const spot = fromCarSpace(x, z);
  const ground = carGround();
  spot.y = surfaceHeight(spot.x, spot.z, ground + 3);
  const further = fromCarSpace(x * 1.2, z * 1.1);
  const edge = surfaceHeight(further.x, further.z, ground + 3);
  return Math.abs(spot.y - ground) < limit && Math.abs(edge - spot.y) < limit ? spot : null;
}

/** Usable ways in and out: the doors, or the ends of the car where a cliff blocks both doors */
function listExits() {
  const usable = (spots, limit) => spots.map((spot) => findFooting(spot, limit)).filter(Boolean);
  const doors = usable(DOORS);
  if (doors.length) return doors;
  // On a narrow ledge nobody can squeeze past the car, so they get out at the end that needs work
  const workAhead = getBreakdown() === 'engine' || state.tireFlat[0] || state.tireFlat[1];
  const ends = workAhead ? [FRONT, REAR] : ENDS;
  const level = usable(ends);
  // A broken car can't be moved to better ground, so a bigger step down is allowed
  return level.length || !getBreakdown() ? level : usable([...DOORS, ...ends], JUMP_LIMIT);
}

/** Never empty, so nobody gets locked out when the ground around the car is bad */
function listEntries() {
  const doors = DOORS.map((door) => findFooting(door)).filter(Boolean);
  if (doors.length === DOORS.length) return doors;
  const reachable = [...doors, ...ENDS.map((end) => findFooting(end)).filter(Boolean)];
  return reachable.length ? reachable : [...DOORS, ...ENDS].map(([x, z]) => fromCarSpace(x, z));
}

export function leaveCar() {
  if (own) return false;
  if (state.gear !== 'P') {
    showToast('Pindahkan transmisi ke P (Park) dulu untuk keluar.');
    return false;
  }
  if (chassisBody.velocity.length() > 1) {
    showToast('Tunggu mobil berhenti dulu.');
    return false;
  }
  const [spot] = listExits();
  if (!spot) {
    showToast(`Tidak ada tempat berpijak di sekitar mobil. ${getBreakdown() ? 'Pakai RESET.' : 'Geser mobil sedikit.'}`);
    return false;
  }
  own = createWalker(state.playerName, VESTS[0]);
  own.body.position.set(spot.x, spot.y + 0.05, spot.z);
  own.group.position.copy(spot);
  const outward = spot.clone().sub(chassisMesh.position).setY(0).normalize();
  own.yaw = own.group.rotation.y = Math.atan2(-outward.x, -outward.z);
  controls.minDistance = 2.5;
  camera.position.copy(spot).addScaledVector(outward, 4.6);
  camera.position.y = Math.max(spot.y + 2.8, getTerrainHeight(camera.position.x, camera.position.z) + 1);
  controls.target.copy(spot).setY(spot.y + 1.3);
  fullToastAt = null;
  document.body.classList.add('on-foot');
  showToast('Spotter di luar mobil. Dekati ban, kap mesin, atau bodi untuk memperbaiki.', 4000);
  updateHUD();
  return true;
}

/** Puts the player back in the car; also used when a run ends */
export function boardCar() {
  if (!own) return;
  removeWalker(own);
  own = null;
  task = null;
  nearPoint = null;
  Object.assign(walkInput, { x: 0, y: 0 });
  controls.minDistance = 4;
  camera.position.set(0, 4.2, -9).applyQuaternion(chassisMesh.quaternion).add(chassisMesh.position);
  document.body.classList.remove('on-foot');
  renderActions([]);
  updateHUD();
}

function startTask(label, seconds, stillValid, finish) {
  task = { label, seconds, elapsed: 0, stillValid, finish };
}

const spend = (kind) => {
  state.supplies[kind] -= 1;
  updateHUD();
};

/** What the spotter can do from where they stand; only their own car counts */
function listActions() {
  if (!own || task) return [];
  const local = toCarSpace(own.group.position);
  if (Math.abs(local.y) > 2.2) return [];
  const actions = [];
  const { supplies } = state;

  const besideExit = listEntries().some((spot) => Math.hypot(spot.x - own.group.position.x, spot.z - own.group.position.z) < 1.1);
  if (besideExit) actions.push({ id: 'board', label: 'Masuk', key: 'T', run: boardCar });

  const tireGap = (index) => {
    const { x, z } = vehicle.wheelInfos[index].chassisConnectionPointLocal;
    return Math.hypot(local.x - x, local.z - z);
  };
  const tire = [0, 1, 2, 3].filter((index) => isTireDamaged(index) && tireGap(index) < 1.9).sort((a, b) => tireGap(a) - tireGap(b))[0];
  if (tire !== undefined) {
    actions.push({
      id: `tire${tire}`, label: 'Repair Ban', key: '1', stock: supplies.tire,
      run: () => startTask('Mengganti ban', REPAIR_SECONDS, () => isTireDamaged(tire) && tireGap(tire) < 2.4, () => {
        fixTire(tire);
        spend('tire');
        showToast('Ban sudah diganti.');
      }),
    });
  }

  const atHood = () => Math.hypot(local.x, local.z - 1.9) < 1.7 && local.z > 1.1;
  if (state.engineHealth < 90 && atHood()) {
    actions.push({
      id: 'engine', label: 'Repair Mesin', key: '2', stock: supplies.engine,
      run: () => startTask('Memperbaiki mesin', REPAIR_SECONDS, nearCar, () => {
        Object.assign(state, { engineHealth: 100, engineDamageActive: false, engineTemp: Math.min(state.engineTemp, 95) });
        spend('engine');
        showToast(state.engineOn ? 'Mesin pulih 100%.' : 'Mesin pulih 100%, siap dinyalakan lagi.');
      }),
    });
  }

  const beside = Math.hypot(Math.max(0, Math.abs(local.x) - 0.95), Math.max(0, Math.abs(local.z) - 2.1)) < 1;
  if (beside && state.fuel < 99 && supplies.fuel > 0) {
    actions.push({
      id: 'fuel', label: 'Isi Bensin', key: '3', stock: supplies.fuel,
      run: () => startTask('Menuang jeriken', REFUEL_SECONDS, nearCar, () => {
        state.fuel = 100;
        spend('fuel');
        showToast(state.engineOn ? 'Tangki penuh 100%.' : 'Tangki penuh 100%, mesin siap dinyalakan lagi.');
      }),
    });
  }
  return actions;
}

const nearCar = () => own !== null && toCarSpace(own.group.position).length() < 4;

let shown = [];
let shownText = '';

function renderActions(actions) {
  shown = actions;
  const text = actions.map(({ id, stock }) => `${id}:${stock}`).join();
  if (text === shownText) return;
  shownText = text;
  document.getElementById('spotter-actions')?.replaceChildren(
    ...actions.map((action) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'spotter-btn';
      button.classList.toggle('empty', action.stock === 0);
      button.dataset.action = action.id;
      button.innerHTML = `${action.label}${action.stock === undefined ? '' : ` <small>${action.stock}x</small>`}<kbd>${action.key}</kbd>`;
      // Pointer down also works while another finger holds the walking stick
      button.addEventListener('pointerdown', (event) => event.button === 0 && runAction(action));
      button.addEventListener('click', (event) => event.detail === 0 && runAction(action));
      return button;
    })
  );
}

function runAction(action) {
  if (task || !shown.some(({ id }) => id === action.id)) return;
  if (action.stock === 0) {
    showToast('Stok habis. Ambil lagi di titik hijau pos perbekalan.');
    return;
  }
  action.run();
}

/** Keyboard shortcut for the visible buttons; true when the key was used */
export function pressSpotterKey(key) {
  const action = shown.find((item) => item.key === key);
  if (action) runAction(action);
  return Boolean(action);
}

const suppliesFull = () => Object.entries(START_SUPPLIES).every(([kind, amount]) => state.supplies[kind] >= amount);
const inPoint = (position, point) => Math.hypot(position.x - point.x, position.z - point.z) < SUPPLY_RADIUS;

/** The green dots serve one person at a time, first come first served */
function updateSupplyPoint() {
  const point = supplyPoints.find((spot) => inPoint(own.group.position, spot)) ?? null;
  if (point !== nearPoint) {
    nearPoint = point;
    fullToastAt = null;
    if (task?.point) task = null;
    if (point) {
      point.queued = [...remoteSpotters.values()].filter(({ group }) => inPoint(group.position, point));
    }
  }
  if (!point || task) return;
  const busy = point.queued.some((walker) => [...remoteSpotters.values()].includes(walker) && inPoint(walker.group.position, point));
  const message = suppliesFull() ? 'Perbekalan sudah penuh.' : busy ? 'Titik ini sedang dipakai. Antre atau pakai titik lain.' : '';
  if (message) {
    if (fullToastAt !== message) showToast(message);
    fullToastAt = message;
    return;
  }
  startTask('Mengambil perbekalan', RESTOCK_SECONDS, () => inPoint(own.group.position, point), () => {
    state.supplies = { ...START_SUPPLIES };
    fullToastAt = 'Perbekalan sudah penuh.';
    showToast('Perbekalan penuh: 4 ban, 3 part mesin, 3 jeriken.', 3500);
    updateHUD();
  });
  // Walking away cancels this one, so it doesn't lock the legs
  task.point = point;
}

function updateTask(dt) {
  const panel = document.getElementById('spotter-progress');
  panel?.classList.toggle('hidden', !task);
  if (!task) return;
  if (!task.stillValid()) {
    showToast('Dibatalkan: terlalu jauh.');
    task = null;
    return;
  }
  task.elapsed += dt;
  panel.querySelector('span').textContent = task.label;
  panel.querySelector('i').style.width = `${Math.min(100, (task.elapsed / task.seconds) * 100)}%`;
  if (task.elapsed < task.seconds) return;
  const { finish } = task;
  task = null;
  finish();
}

const forward = new THREE.Vector3();

function readWalk() {
  own.goal.set(0, 0, 0);
  if (task && !task.point) return;
  const right = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) || walkInput.x;
  const ahead = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) || walkInput.y;
  const amount = Math.min(1, Math.hypot(right, ahead));
  if (amount < 0.08) return;
  camera.getWorldDirection(forward).setY(0).normalize();
  own.goal.set(forward.x * ahead - forward.z * right, 0, forward.z * ahead + forward.x * right).normalize();
  own.yaw = Math.atan2(own.goal.x, own.goal.z);
  own.goal.multiplyScalar(WALK_SPEED * amount);
}

/** Walls of rock can't be climbed: steep ground stops the walk and lets the person slide */
function limitClimb() {
  const { position } = own.body;
  own.force = WALK_FORCE;
  // Stands firm while working, even on a slope
  if (task && !task.point) {
    own.force = 600;
    return;
  }
  const here = getTerrainHeight(position.x, position.z);
  if (position.y > here + 0.6) return;
  const slopeX = getTerrainHeight(position.x + 0.4, position.z) - getTerrainHeight(position.x - 0.4, position.z);
  const slopeZ = getTerrainHeight(position.x, position.z + 0.4) - getTerrainHeight(position.x, position.z - 0.4);
  const steepness = Math.hypot(slopeX, slopeZ) / 0.8;
  if (steepness < 1.25) return;
  own.force = 3;
  if (own.goal.x * slopeX + own.goal.z * slopeZ > 0) own.goal.set(0, 0, 0);
}

function rescueSpotter() {
  const { x, y, z } = own.body.position;
  const lost =
    y < getTerrainHeight(x, z) - 1.2 ||
    (activeMap.trailHeight && y < getTrailHeight(z) - 4) ||
    (activeMap.corridor && Math.abs(getTrailOffset(activeMap, x, z)) > activeMap.corridor - 3);
  if (!lost) return;
  const overGorge = (at) => activeMap.bridges?.some((bridge) => Math.abs(at - bridge.z) < bridge.length / 2 + 2);
  let back = Math.max(5, Math.min(activeMap.finishZ, z));
  while (overGorge(back)) back -= 1;
  const trailX = activeMap.routeX(back);
  own.body.position.set(trailX, getTerrainHeight(trailX, back) + 0.3, back);
  own.body.velocity.setZero();
  const jump = new THREE.Vector3().copy(own.body.position).sub(own.group.position);
  own.group.position.copy(own.body.position);
  camera.position.add(jump);
  controls.target.add(jump);
  showToast('Spotter terperosok, kembali ke tepi jalur.');
}

/** Before the physics step: reads the walking input */
export function steerSpotter() {
  if (!own) return;
  readWalk();
  limitClimb();
}

/** After the physics step: moves the figures, runs timed work and offers actions */
export function updateSpotters(dt) {
  for (const walker of remoteSpotters.values()) {
    if (walker.body.position.distanceTo(walker.remote) > 3) walker.body.position.copy(walker.remote);
    walker.group.position.copy(walker.body.interpolatedPosition);
    animateWalker(walker, dt, walker.working);
  }
  if (!own) return;
  rescueSpotter();
  const previous = own.group.position.clone();
  own.group.position.copy(own.body.interpolatedPosition);
  if (own.group.position.distanceTo(previous) > 2) own.group.position.copy(own.body.position);
  // Small bumps are smoothed so the view doesn't shake while walking
  own.group.position.y = THREE.MathUtils.lerp(previous.y, own.group.position.y, Math.min(1, dt * 14));
  if (task && !task.point) {
    const toCar = chassisMesh.position.clone().sub(own.group.position);
    own.yaw = Math.atan2(toCar.x, toCar.z);
  }
  animateWalker(own, dt, Boolean(task));
  camera.position.add(own.group.position).sub(previous);
  controls.target.copy(own.group.position).setY(own.group.position.y + 1.3);
  controls.update();
  updateSupplyPoint();
  updateTask(dt);
  if (own) renderActions(listActions());
}

/** What other players need to draw this spotter */
export function getSpotterReport() {
  if (!own) return null;
  const { x, y, z } = own.body.position;
  return { x, y, z, yaw: own.yaw, busy: Boolean(task) };
}

export function syncRemoteSpotter(id, name, report) {
  if (!report) {
    removeRemoteSpotter(id);
    return;
  }
  if (!remoteSpotters.has(id)) {
    const walker = createWalker(name, VESTS[1 + (remoteSpotters.size % (VESTS.length - 1))]);
    walker.remote = new THREE.Vector3(report.x, report.y, report.z);
    walker.body.position.copy(walker.remote);
    remoteSpotters.set(id, walker);
  }
  const walker = remoteSpotters.get(id);
  walker.remote.set(report.x, report.y, report.z);
  walker.yaw = report.yaw;
  walker.working = report.busy;
}

export function removeRemoteSpotter(id) {
  const walker = remoteSpotters.get(id);
  if (!walker) return;
  removeWalker(walker);
  remoteSpotters.delete(id);
}
