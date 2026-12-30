import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { AVAILABLE_CARS, state } from './state.js';
import { scene } from './scene.js';
import { LOOSE_GROUP, chassisBody, looseMat, truckMat, world } from './physics.js';
import { activeMap, getTerrainHeight } from './mapBuilder.js';
import { createRemoteCar, loadCarTemplate } from './vehicle.js';
import { showImpact, spawnPieces, spawnPuffs } from './crash.js';
import { showToast } from './hud.js';

const ACTIVE_RANGE = 30;
const VISIBLE_RANGE = 110;
const LOG_ROPE = 4.3;
const LOG_SWING = 0.95;
// Slow enough that a car in first gear fits between two swings
const LOG_SPEED = 1;
const LOG_HIT_PAUSE = 1.2;
const BLAST_RANGE = 7;
const WRECK_CAR = AVAILABLE_CARS.find(({ id }) => id === 'ranger');

const woodMaterial = new THREE.MeshStandardMaterial({ color: 0x8a6238, roughness: 0.9 });
const darkWoodMaterial = new THREE.MeshStandardMaterial({ color: 0x4a3423, roughness: 0.95 });
const fuelMaterial = new THREE.MeshStandardMaterial({ color: 0xc81e1e, roughness: 0.45, metalness: 0.3 });
const warningMaterial = new THREE.MeshStandardMaterial({ color: 0xf5b301, roughness: 0.6 });
const crateGeometry = new THREE.BoxGeometry(0.7, 0.7, 0.7);
const barrelGeometry = new THREE.CylinderGeometry(0.3, 0.3, 0.84, 12);
const bandGeometry = new THREE.CylinderGeometry(0.31, 0.31, 0.12, 12);

const group = new THREE.Group();
scene.add(group);
let builtMap = null;
let time = 0;
let props = [];
let logs = [];
let fuses = [];
let blastPause = 0;

/** World position and heading of a point beside the trail center */
function trailPoint(z, offset) {
  const slope = activeMap.routeX(z + 0.5) - activeMap.routeX(z - 0.5);
  const stretch = Math.hypot(1, slope);
  const x = activeMap.routeX(z) + offset / stretch;
  const worldZ = z - (offset * slope) / stretch;
  return { x, z: worldZ, y: getTerrainHeight(x, worldZ), heading: Math.atan(slope) };
}

function createLooseBody(mass, shape, offset) {
  const body = new CANNON.Body({ mass, material: looseMat, collisionFilterGroup: LOOSE_GROUP, linearDamping: 0.12, angularDamping: 0.25 });
  body.addShape(shape, offset);
  return body;
}

/** Something loose on the trail; it joins the physics world only near the car */
function addProp(mesh, body, { x, y, z, heading }, lift, options = {}) {
  body.position.set(x, y + lift, z);
  body.quaternion.setFromEuler(0, heading, 0);
  body.light = body.mass < 60;
  mesh.position.copy(body.position);
  mesh.quaternion.copy(body.quaternion);
  mesh.traverse((part) => (part.castShadow = part.isMesh));
  group.add(mesh);
  const prop = { mesh, body, active: false, ...options };
  if (prop.explosive || prop.breakable) {
    body.addEventListener('collide', ({ body: other, contact }) => {
      const impact = Math.abs(contact.getImpactVelocityAlongNormal());
      const heavy = other === chassisBody || (other.mass > 60 && !other.light);
      // A slow push still sets it off, just a moment later
      if (heavy) lightFuse(prop, impact > 1 ? 0 : 0.4);
    });
  }
  props.push(prop);
}

function addCrates(z) {
  const size = new CANNON.Vec3(0.35, 0.35, 0.35);
  [[-1.5, 0], [-0.75, 0], [0, 0], [0.75, 0], [1.5, 0], [-1.1, 1], [-0.37, 1], [0.37, 1], [1.1, 1]].forEach(([offset, row]) => {
    addProp(new THREE.Mesh(crateGeometry, woodMaterial), createLooseBody(16, new CANNON.Box(size)), trailPoint(z, offset), 0.42 + row * 0.72, { breakable: true });
  });
}

function addBarrels(z, side) {
  [[1, 0], [1.75, 0.2], [2.5, 0], [1.4, 0.9]].forEach(([offset, back]) => {
    const barrel = new THREE.Group();
    barrel.add(new THREE.Mesh(barrelGeometry, fuelMaterial), new THREE.Mesh(bandGeometry, warningMaterial));
    const body = createLooseBody(24, new CANNON.Box(new CANNON.Vec3(0.26, 0.42, 0.26)));
    addProp(barrel, body, trailPoint(z + back, side * offset), 0.46, { explosive: true });
  });
}

function addWreck(z, side) {
  const holder = new THREE.Group();
  const body = createLooseBody(280, new CANNON.Box(new CANNON.Vec3(0.85, 0.5, 1.95)), new CANNON.Vec3(0, 0.1, 0));
  const point = trailPoint(z, side * 1.9);
  addProp(holder, body, { ...point, heading: point.heading + side * 0.7 }, 0.5);
  const map = builtMap;
  loadCarTemplate(WRECK_CAR)
    .then((template) => {
      if (map === builtMap) holder.add(createRemoteCar(template).group);
    })
    .catch((error) => console.error('Gagal memuat mobil mogok:', error));
}

function addSwingingLog(z, phase) {
  const center = trailPoint(z, 0);
  const pivot = new THREE.Group();
  pivot.position.set(center.x, center.y + LOG_ROPE + 1.1, center.z);
  pivot.rotation.order = 'YXZ';
  pivot.rotation.y = center.heading;

  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.4, 1.6, 10), darkWoodMaterial);
  trunk.rotation.x = Math.PI / 2;
  trunk.position.y = -LOG_ROPE;
  pivot.add(trunk);
  for (const end of [-1, 1]) {
    const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, LOG_ROPE, 5), woodMaterial);
    rope.position.set(0, -LOG_ROPE / 2, end * 0.55);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.25, 10), warningMaterial);
    band.rotation.x = Math.PI / 2;
    band.position.set(0, -LOG_ROPE, end * 0.55);
    pivot.add(rope, band);
  }

  const frame = new THREE.Group();
  for (const side of [-1, 1]) {
    const foot = trailPoint(z, side * 5);
    const height = pivot.position.y - foot.y + 0.6;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, height, 7), darkWoodMaterial);
    post.position.set(foot.x, foot.y + height / 2 - 0.3, foot.z);
    frame.add(post);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(10.6, 0.3, 1.5), darkWoodMaterial);
  beam.position.copy(pivot.position);
  beam.rotation.y = center.heading;
  frame.add(beam);
  for (const mesh of [pivot, frame]) mesh.traverse((part) => (part.castShadow = part.isMesh));
  group.add(pivot, frame);

  const body = new CANNON.Body({ mass: 0, type: CANNON.Body.KINEMATIC, material: truckMat, collisionFilterGroup: LOOSE_GROUP });
  body.addShape(new CANNON.Box(new CANNON.Vec3(0.36, 0.36, 0.8)));
  const log = { z, phase, pivot, frame, body, heading: center.heading, active: false, pause: 0 };
  // One whack per swing; otherwise it would drag the car off the trail
  body.addEventListener('collide', ({ body: other }) => {
    if (other === chassisBody) log.pause = LOG_HIT_PAUSE;
  });
  logs.push(log);
}

function clearHazards() {
  for (const { body, active } of [...props, ...logs]) if (active) world.removeBody(body);
  group.clear();
  props = [];
  logs = [];
  fuses = [];
}

/** Puts every obstacle back in place, at the start of a run or after a map change */
export function resetHazards() {
  clearHazards();
  builtMap = activeMap;
  time = 0;
  (activeMap.hazards || []).forEach(({ type, z, side = 1 }, index) => {
    if (type === 'crates') addCrates(z);
    if (type === 'barrels') addBarrels(z, side);
    if (type === 'wreck') addWreck(z, side);
    if (type === 'log') addSwingingLog(z, index * 1.3);
  });
}

function setActive(item, active) {
  if (item.active === active) return;
  item.active = active;
  if (active) world.addBody(item.body);
  else world.removeBody(item.body);
}

/** The log follows a fixed swing, so everyone in a room sees it at nearly the same angle */
function updateLogs(dt, carZ) {
  for (const log of logs) {
    const { pivot, frame, body, heading, phase, z } = log;
    log.pause = Math.max(0, log.pause - dt);
    body.collisionResponse = log.pause === 0;
    const turn = time * LOG_SPEED + phase;
    const angle = LOG_SWING * Math.sin(turn);
    const swing = LOG_SWING * LOG_SPEED * Math.cos(turn) * LOG_ROPE;
    const sideX = Math.cos(heading);
    const sideZ = -Math.sin(heading);
    pivot.rotation.z = angle;
    pivot.visible = frame.visible = Math.abs(z - carZ) < VISIBLE_RANGE;
    const reach = LOG_ROPE * Math.sin(angle);
    body.position.set(pivot.position.x + sideX * reach, pivot.position.y - LOG_ROPE * Math.cos(angle), pivot.position.z + sideZ * reach);
    body.velocity.set(sideX * swing * Math.cos(angle), swing * Math.sin(angle), sideZ * swing * Math.cos(angle));
    body.quaternion.setFromEuler(0, heading, 0);
    body.aabbNeedsUpdate = true;
    setActive(log, Math.abs(z - carZ) < ACTIVE_RANGE);
  }
}

function lightFuse(prop, delay) {
  const burning = fuses.find((fuse) => fuse.prop === prop);
  if (burning) burning.delay = Math.min(burning.delay, delay);
  else fuses.push({ prop, delay });
}

function removeProp(prop) {
  setActive(prop, false);
  group.remove(prop.mesh);
  props = props.filter((other) => other !== prop);
}

function smash(prop) {
  const center = new THREE.Vector3().copy(prop.body.position);
  removeProp(prop);
  spawnPieces(center, 9, [0x8a6238, 0xa9793f, 0x5b4023], 7);
  showImpact(center, 1.8, [0x8a6238, 0xa9793f]);
}

function explode(prop) {
  const center = new THREE.Vector3().copy(prop.body.position);
  removeProp(prop);
  spawnPuffs(center, 12, [0xff7a18, 0xffc53d, 0xef4444, 0x3f3f46], 2);
  spawnPieces(center, 22, [0xc81e1e, 0xf5b301, 0x27272a], 13);

  for (const other of props) {
    const offset = new THREE.Vector3().copy(other.body.position).sub(center);
    const distance = offset.length();
    if (distance > BLAST_RANGE || !other.active) continue;
    if ((other.explosive || other.breakable) && distance < 3.5) lightFuse(other, 0.12 + Math.random() * 0.15);
    offset.normalize().multiplyScalar(9 * (1 - distance / BLAST_RANGE));
    const share = Math.min(1, 40 / other.body.mass);
    other.body.velocity.x += offset.x * share;
    other.body.velocity.y += (3 + offset.y) * share;
    other.body.velocity.z += offset.z * share;
  }

  const push = new THREE.Vector3().copy(chassisBody.position).sub(center);
  const near = 1 - push.length() / BLAST_RANGE;
  if (near <= 0) return 0;
  push.setY(0).normalize().multiplyScalar(2.6 * near);
  chassisBody.velocity.x += push.x;
  chassisBody.velocity.y += 2.4 * near;
  chassisBody.velocity.z += push.z;
  chassisBody.angularVelocity.z += (Math.random() - 0.5) * 1.6 * near;
  showImpact(center, 4 + near * 5, [0xc81e1e, 0xf5b301, 0x27272a]);
  return near;
}

function updateFuses(dt) {
  blastPause = Math.max(0, blastPause - dt);
  if (!fuses.length) return;
  const due = fuses.filter((fuse) => (fuse.delay -= dt) <= 0);
  fuses = fuses.filter((fuse) => fuse.delay > 0);
  const strongest = Math.max(0, ...due.map(({ prop }) => (prop.explosive ? explode(prop) : smash(prop) || 0)));
  if (strongest < 0.35 || blastPause > 0 || state.finished) return;
  blastPause = 1.5;
  state.engineHealth = Math.max(0, state.engineHealth - 14 * strongest);
  state.damageEvents += 1;
  showToast('Barel meledak! Mesin rusak.');
}

/** Runs after each physics step */
export function updateHazards(dt) {
  if (builtMap !== activeMap) resetHazards();
  time = state.mode === 'mp' ? (Date.now() - state.raceStartedAt) / 1000 : time + dt;
  const carZ = chassisBody.position.z;

  for (const prop of props) {
    const { mesh, body } = prop;
    const distance = Math.abs(body.position.z - carZ);
    setActive(prop, distance < ACTIVE_RANGE + (prop.active ? 10 : 0));
    mesh.visible = distance < VISIBLE_RANGE;
    if (!prop.active) continue;
    mesh.position.copy(body.position);
    mesh.quaternion.copy(body.quaternion);
  }
  updateLogs(dt, carZ);
  updateFuses(dt);
}
