import * as THREE from 'three';
import { state } from './state.js';
import { scene } from './scene.js';
import { chassisBody } from './physics.js';
import { activeMap, getTerrainHeight, trees } from './mapBuilder.js';
import { showImpact } from './crash.js';
import { showToast } from './hud.js';

const RUN_SPEED = 5.5;
const FLEE_SPEED = 8.5;
// Widest clear strip wins; between dense trees the deer starts closer to the trail
const REACHES = [16, 11, 8, 6];
const FUR = [0x9a6b3f, 0xb08a60];

const furMaterial = new THREE.MeshStandardMaterial({ color: FUR[0], roughness: 0.95 });
const paleMaterial = new THREE.MeshStandardMaterial({ color: 0xe6d6bd, roughness: 0.95 });
const darkMaterial = new THREE.MeshStandardMaterial({ color: 0x3a2a1c, roughness: 0.9 });
const box = new THREE.BoxGeometry(1, 1, 1);
const bodyGeometry = new THREE.CapsuleGeometry(0.27, 0.85, 4, 9).rotateX(Math.PI / 2);
const legGeometry = new THREE.CylinderGeometry(0.065, 0.04, 0.85, 6).translate(0, -0.42, 0);
const antlerGeometry = new THREE.CylinderGeometry(0.014, 0.028, 1, 5).translate(0, 0.5, 0);

function part(geometry, material, position, scale = [1, 1, 1], rotation = [0, 0, 0]) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(...position);
  mesh.scale.set(...scale);
  mesh.rotation.set(...rotation);
  mesh.castShadow = true;
  return mesh;
}

/** Low-poly deer about 1.9 m tall with antlers, facing +z */
function createDeer(hasAntlers) {
  const root = new THREE.Group();
  const neck = new THREE.Group();
  neck.position.set(0, 1.18, 0.55);
  neck.rotation.x = 0.55;
  neck.add(
    part(box, furMaterial, [0, 0.3, 0], [0.18, 0.72, 0.22]),
    part(box, furMaterial, [0, 0.68, 0.12], [0.2, 0.21, 0.36], [-0.35, 0, 0]),
    part(box, darkMaterial, [0, 0.71, 0.33], [0.11, 0.11, 0.1], [-0.35, 0, 0])
  );
  for (const side of [-1, 1]) {
    neck.add(part(box, furMaterial, [side * 0.16, 0.8, 0], [0.16, 0.05, 0.09], [0, 0, side * 0.5]));
    if (!hasAntlers) continue;
    neck.add(
      part(antlerGeometry, paleMaterial, [side * 0.06, 0.78, 0], [1, 0.55, 1], [-0.7, 0, -side * 0.5]),
      part(antlerGeometry, paleMaterial, [side * 0.18, 0.98, -0.17], [0.8, 0.32, 0.8], [0.3, 0, -side * 0.2]),
      part(antlerGeometry, paleMaterial, [side * 0.26, 1.13, -0.3], [0.8, 0.3, 0.8], [0.1, 0, -side * 0.9])
    );
  }
  root.add(part(bodyGeometry, furMaterial, [0, 1.05, 0]), part(box, paleMaterial, [0, 1.12, -0.7], [0.14, 0.24, 0.08], [0.4, 0, 0]), neck);
  const legs = [[-0.15, 0.42], [0.15, 0.42], [-0.15, -0.45], [0.15, -0.45]].map(([x, z]) => {
    const leg = part(legGeometry, furMaterial, [x, 0.88, z]);
    root.add(leg);
    return leg;
  });
  root.visible = false;
  scene.add(root);
  return { root, neck, legs, active: false };
}

const herd = [createDeer(true), createDeer(false)];
let nextCrossing = 12;
const carSide = new THREE.Vector3();
const toCar = new THREE.Vector3();
const inverseCar = new THREE.Quaternion();

function crossingPoint(z, offset) {
  const slope = activeMap.routeX(z + 0.5) - activeMap.routeX(z - 0.5);
  const stretch = Math.hypot(1, slope);
  const x = activeMap.routeX(z) + offset / stretch;
  const worldZ = z - (offset * slope) / stretch;
  return { x, z: worldZ, y: getTerrainHeight(x, worldZ), heading: Math.atan(slope) };
}

/** Deer stay off cliffs, bridges, villages and the mud pools */
function isOpenGround(z, reach) {
  const busy = [...(activeMap.villages || []), ...(activeMap.mudTraps || [])];
  if (busy.some(({ from, to }) => z > from - 5 && z < to + 5)) return false;
  if (activeMap.restArea && Math.abs(z - activeMap.restArea.z) < 12) return false;
  if (z > activeMap.finishZ - 4) return false;
  let last = null;
  for (let offset = -reach; offset <= reach; offset += 1) {
    const point = crossingPoint(z, offset);
    if (last !== null && Math.abs(point.y - last) > 1.5) return false;
    last = point.y;
    if (trees.some((tree) => Math.hypot(tree.x - point.x, tree.z - point.z) < 0.55)) return false;
  }
  return true;
}

function startCrossing() {
  const carZ = chassisBody.position.z;
  for (let ahead = 16; ahead <= 34; ahead += 1.5) {
    const reach = REACHES.find((distance) => isOpenGround(carZ + ahead, distance));
    if (!reach) continue;
    const side = Math.random() < 0.5 ? -1 : 1;
    const count = Math.random() < 0.4 ? 2 : 1;
    herd.forEach((deer, index) => {
      if (index >= count) return;
      Object.assign(deer, {
        active: true,
        z: carZ + ahead,
        offset: -side * reach,
        wait: index * 0.45,
        direction: side,
        reach,
        speed: RUN_SPEED,
        pause: Math.random() < 0.45 ? 1.8 : 0,
        stride: index * 2,
        hit: false,
      });
    });
    return true;
  }
  return false;
}

export function resetWildlife() {
  nextCrossing = 10 + Math.random() * 10;
  for (const deer of herd) deer.active = deer.root.visible = false;
}

function hitDeer(deer) {
  deer.hit = true;
  deer.pause = 0;
  deer.speed = FLEE_SPEED;
  const impact = chassisBody.velocity.length();
  showImpact(new THREE.Vector3().copy(deer.root.position).setY(deer.root.position.y + 1), Math.min(6, 1.5 + impact), FUR);
  chassisBody.velocity.x *= 0.45;
  chassisBody.velocity.z *= 0.45;
  if (state.finished) return;
  state.damageEvents += 1;
  state.engineHealth = Math.max(0, state.engineHealth - Math.min(15, 4 + impact * 1.5));
  showToast('Menabrak rusa! Mesin rusak.');
}

function updateDeer(deer, dt) {
  const { root, neck, legs } = deer;
  deer.wait -= dt;
  if (deer.wait > 0) return;
  const speed = chassisBody.velocity.length();
  const watching = Math.abs(deer.offset) < 1 && deer.pause > 0;
  if (watching) deer.pause = speed > 1 && toCar.copy(chassisBody.position).sub(root.position).length() < 8 ? 0 : deer.pause - dt;
  const step = watching ? 0 : deer.speed;
  deer.offset += deer.direction * step * dt;
  deer.stride += step * dt * 1.9;

  const point = crossingPoint(deer.z, deer.offset);
  const bound = step ? Math.abs(Math.sin(deer.stride)) * 0.22 : 0;
  root.position.set(point.x, point.y + bound, point.z);
  root.rotation.y = point.heading + (deer.direction * Math.PI) / 2;
  root.rotation.x = step ? Math.sin(deer.stride * 2) * 0.07 : 0;
  root.visible = true;
  // Grows in at the tree line, so it doesn't pop into view
  root.scale.setScalar(Math.min(1, 0.3 + (deer.reach - Math.abs(deer.offset)) * 0.9));
  neck.rotation.y = watching ? -deer.direction * 1.1 : 0;
  legs.forEach((leg, index) => {
    leg.rotation.x = step ? Math.sin(deer.stride + (index < 2 ? 0 : 2.4) + (index % 2) * 0.5) * 0.85 : 0;
  });

  inverseCar.set(chassisBody.quaternion.x, chassisBody.quaternion.y, chassisBody.quaternion.z, chassisBody.quaternion.w).invert();
  carSide.copy(root.position).sub(chassisBody.position).applyQuaternion(inverseCar);
  if (!deer.hit && Math.abs(carSide.x) < 1.35 && Math.abs(carSide.z) < 2.6 && Math.abs(carSide.y) < 2) {
    if (speed > 1.5) hitDeer(deer);
  }
  // A slow or parked car in the way makes it turn back
  const nearSide = carSide.length() < 4.2 && deer.offset * deer.direction < 0;
  if (!deer.hit && nearSide && speed <= 1.5) deer.direction *= -1;
  if (deer.offset * deer.direction > deer.reach) deer.active = root.visible = false;
}

/** Sends a deer or two across the trail now and then, ahead of the car */
export function updateWildlife(dt) {
  if (herd.some(({ active }) => active)) {
    for (const deer of herd) if (deer.active) updateDeer(deer, dt);
    return;
  }
  if (state.finished) return;
  nextCrossing -= dt;
  if (nextCrossing > 0 || chassisBody.velocity.length() < 0.5) return;
  nextCrossing = startCrossing() ? 16 + Math.random() * 20 : 2;
}
