import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { AVAILABLE_CARS, state } from './state.js';
import { scene } from './scene.js';
import { LOOSE_GROUP, chassisBody, looseMat, world } from './physics.js';
import { activeMap, getTerrainHeight } from './mapBuilder.js';
import { createRemoteCar, loadCarTemplate } from './vehicle.js';
import { showImpact, spawnPieces, spawnPuffs } from './crash.js';
import { showToast } from './hud.js';

const ACTIVE_RANGE = 30;
const VISIBLE_RANGE = 110;
const BLAST_RANGE = 7;
const WRECK_CAR = AVAILABLE_CARS.find(({ id }) => id === 'ranger');

const fuelMaterial = new THREE.MeshStandardMaterial({ color: 0xc81e1e, roughness: 0.45, metalness: 0.3 });
const warningMaterial = new THREE.MeshStandardMaterial({ color: 0xf5b301, roughness: 0.6 });
const barrelGeometry = new THREE.CylinderGeometry(0.3, 0.3, 0.84, 12);
const bandGeometry = new THREE.CylinderGeometry(0.31, 0.31, 0.12, 12);

const group = new THREE.Group();
scene.add(group);
let builtMap = null;
let props = [];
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
  if (prop.explosive) {
    body.addEventListener('collide', ({ body: other, contact }) => {
      const impact = Math.abs(contact.getImpactVelocityAlongNormal());
      const heavy = other === chassisBody || (other.mass > 60 && !other.light);
      // A slow push still sets it off, just a moment later
      if (heavy) lightFuse(prop, impact > 1 ? 0 : 0.4);
    });
  }
  props.push(prop);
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

function clearHazards() {
  for (const { body, active } of props) if (active) world.removeBody(body);
  group.clear();
  props = [];
  fuses = [];
}

/** Puts every obstacle back in place, at the start of a run or after a map change */
export function resetHazards() {
  clearHazards();
  builtMap = activeMap;
  (activeMap.hazards || []).forEach(({ type, z, side = 1 }) => {
    if (type === 'barrels') addBarrels(z, side);
    if (type === 'wreck') addWreck(z, side);
  });
}

function setActive(item, active) {
  if (item.active === active) return;
  item.active = active;
  if (active) world.addBody(item.body);
  else world.removeBody(item.body);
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

function explode(prop) {
  const center = new THREE.Vector3().copy(prop.body.position);
  removeProp(prop);
  spawnPuffs(center, 12, [0xff7a18, 0xffc53d, 0xef4444, 0x3f3f46], 2);
  spawnPieces(center, 22, [0xc81e1e, 0xf5b301, 0x27272a], 13);

  for (const other of props) {
    const offset = new THREE.Vector3().copy(other.body.position).sub(center);
    const distance = offset.length();
    if (distance > BLAST_RANGE || !other.active) continue;
    if (other.explosive && distance < 3.5) lightFuse(other, 0.12 + Math.random() * 0.15);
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
  const strongest = Math.max(0, ...due.map(({ prop }) => explode(prop)));
  if (strongest < 0.35 || blastPause > 0 || state.finished) return;
  blastPause = 1.5;
  state.engineHealth = Math.max(0, state.engineHealth - 14 * strongest);
  state.damageEvents += 1;
  showToast('Barel meledak! Mesin rusak.');
}

/** Runs after each physics step */
export function updateHazards(dt) {
  if (builtMap !== activeMap) resetHazards();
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
  updateFuses(dt);
}
