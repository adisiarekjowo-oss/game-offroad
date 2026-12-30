import * as THREE from 'three';
import { isPhone, scene } from './scene.js';
import { activeMap, getTerrainHeight, snowCover } from './mapBuilder.js';

const GRAVITY = 9.8;
const MAX_CLODS = isPhone ? 170 : 420;
const MAX_DUST = isPhone ? 24 : 60;
const MUD_COLORS = [0x3a2414, 0x4d311c, 0x5f3f25, 0x2b1a0e].map((hex) => new THREE.Color(hex));
const WATER_COLORS = [0x788b82, 0x9fb1aa, 0x69756c].map((hex) => new THREE.Color(hex));
const SNOW_COLOR = new THREE.Color(0xdfe8f0);

const dummy = new THREE.Object3D();
const color = new THREE.Color();
const hidden = new THREE.Matrix4().makeScale(0, 0, 0);

function createPool(size, geometry, material) {
  const mesh = new THREE.InstancedMesh(geometry, material, size);
  mesh.frustumCulled = false;
  for (let i = 0; i < size; i++) {
    mesh.setMatrixAt(i, hidden);
    mesh.setColorAt(i, color);
  }
  scene.add(mesh);
  const items = Array.from({ length: size }, () => ({ life: 0, position: new THREE.Vector3(), velocity: new THREE.Vector3() }));
  return { mesh, items, next: 0 };
}

const clods = createPool(MAX_CLODS, new THREE.IcosahedronGeometry(0.1, 0), new THREE.MeshLambertMaterial());
const dust = createPool(
  MAX_DUST,
  new THREE.IcosahedronGeometry(0.4, 1),
  new THREE.MeshLambertMaterial({ transparent: true, opacity: 0.13, depthWrite: false })
);

function take(pool, position, size, life) {
  const index = pool.next;
  pool.next = (index + 1) % pool.items.length;
  const item = pool.items[index];
  Object.assign(item, { size, life, maxLife: life, spin: Math.random() * 6 });
  item.position.copy(position);
  pool.mesh.setColorAt(index, color);
  pool.mesh.instanceColor.needsUpdate = true;
  return item.velocity;
}

const pick = (list) => list[Math.floor(Math.random() * list.length)];
const spread = (amount) => (Math.random() - 0.5) * amount;

/**
 * Throws clods from one tyre, back along `away` and out to its own side.
 * surface is 'mud', 'water' or 'dirt'; power runs from 0 to 1.
 */
export function sprayFromWheel(position, away, outward, surface, power) {
  const wet = surface !== 'dirt';
  const count = Math.ceil((wet ? 4 : 2) * (0.4 + power) * (isPhone ? 0.6 : 1));
  for (let i = 0; i < count; i++) {
    if (surface === 'mud') color.copy(pick(MUD_COLORS));
    else if (surface === 'water') color.copy(pick(WATER_COLORS));
    else color.setHex(activeMap.trailColor).multiplyScalar(0.6 + Math.random() * 0.5).lerp(SNOW_COLOR, snowCover.value * 0.7);
    const size = (wet ? 0.35 : 0.2) + Math.random() ** 2 * (wet ? 1.1 : 0.6);
    const back = (0.8 + Math.random() * 2.6) * (0.35 + power);
    const side = (0.2 + Math.random() * 1.3) * (0.35 + power);
    take(clods, position, size, 1.4).set(
      away.x * back + outward.x * side + spread(0.7),
      (0.9 + Math.random() * 3.1) * (0.4 + power),
      away.z * back + outward.z * side + spread(0.7)
    );
  }
}

export function raiseDust(position, away) {
  color.setHex(activeMap.trailColor).lerp(new THREE.Color(0xffffff), 0.08 + snowCover.value * 0.6);
  take(dust, position, 0.7 + Math.random() * 0.8, 0.9 + Math.random() * 0.7).set(
    away.x * 0.6 + spread(0.6),
    0.35 + Math.random() * 0.4,
    away.z * 0.6 + spread(0.6)
  );
}

function updatePool(pool, dt, move) {
  let changed = false;
  pool.items.forEach((item, index) => {
    if (item.life <= 0) return;
    changed = true;
    item.life -= dt;
    if (item.life <= 0) {
      pool.mesh.setMatrixAt(index, hidden);
      return;
    }
    dummy.scale.setScalar(move(item, 1 - item.life / item.maxLife));
    dummy.position.copy(item.position);
    dummy.rotation.set(item.spin + item.life * 8, item.spin, item.life * 5);
    dummy.updateMatrix();
    pool.mesh.setMatrixAt(index, dummy.matrix);
  });
  if (changed) pool.mesh.instanceMatrix.needsUpdate = true;
}

export function updateWheelSpray(dt) {
  updatePool(clods, dt, (item) => {
    item.velocity.y -= GRAVITY * dt;
    item.position.addScaledVector(item.velocity, dt);
    // Clods stay where they land for a moment, then shrink away
    if (item.velocity.y < 0) {
      const ground = getTerrainHeight(item.position.x, item.position.z) + 0.06;
      if (item.position.y < ground) {
        item.position.y = ground;
        item.velocity.set(0, 0, 0);
      }
    }
    return item.size * Math.min(1, item.life * 3);
  });
  updatePool(dust, dt, (item, age) => {
    item.velocity.multiplyScalar(Math.max(0, 1 - 1.4 * dt));
    item.position.addScaledVector(item.velocity, dt);
    return item.size * Math.sin(Math.PI * Math.sqrt(age));
  });
}
