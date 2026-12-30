import * as THREE from 'three';
import { playCrash } from './audio.js';
import { addShake, scene } from './scene.js';

const MAX_PIECES = 160;
const MAX_PUFFS = 48;
const GRAVITY = 9.8;
const dummy = new THREE.Object3D();
const tint = new THREE.Color();

function createPool(size, geometry, material) {
  const mesh = new THREE.InstancedMesh(geometry, material, size);
  mesh.frustumCulled = false;
  dummy.scale.setScalar(0);
  dummy.updateMatrix();
  for (let i = 0; i < size; i++) {
    mesh.setMatrixAt(i, dummy.matrix);
    mesh.setColorAt(i, tint);
  }
  scene.add(mesh);
  return { mesh, items: Array.from({ length: size }, () => ({ life: 0 })), next: 0 };
}

const pieces = createPool(MAX_PIECES, new THREE.BoxGeometry(0.12, 0.05, 0.16), new THREE.MeshLambertMaterial());
const puffs = createPool(
  MAX_PUFFS,
  new THREE.IcosahedronGeometry(0.5, 1),
  new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.5, depthWrite: false })
);

function spawn(pool, position, velocity, size, life, color) {
  const index = pool.next;
  pool.next = (index + 1) % pool.items.length;
  pool.items[index] = { position: position.clone(), velocity, size, life, maxLife: life, spin: Math.random() * 6 };
  pool.mesh.setColorAt(index, tint.setHex(color));
  pool.mesh.instanceColor.needsUpdate = true;
}

const scatter = (power, lift) =>
  new THREE.Vector3((Math.random() - 0.5) * power, Math.random() * lift, (Math.random() - 0.5) * power);
const pick = (list) => list[Math.floor(Math.random() * list.length)];

export function spawnPieces(position, count, colors, power = 6) {
  for (let i = 0; i < count; i++) {
    spawn(pieces, position, scatter(power, power * 0.8), 0.6 + Math.random() * 1.2, 0.8 + Math.random() * 0.7, pick(colors));
  }
}

export function spawnPuffs(position, count, colors, size = 1) {
  for (let i = 0; i < count; i++) {
    spawn(puffs, position, scatter(3 * size, 2.2 * size), size * (0.6 + Math.random() * 0.7), 0.5 + Math.random() * 0.6, pick(colors));
  }
}

export function updateCrashEffects(dt) {
  for (const pool of [pieces, puffs]) {
    let changed = false;
    pool.items.forEach((item, index) => {
      if (item.life <= 0) return;
      changed = true;
      item.life -= dt;
      const left = Math.max(0, item.life / item.maxLife);
      if (pool === pieces) item.velocity.y -= GRAVITY * dt;
      else item.velocity.multiplyScalar(Math.max(0, 1 - 2.5 * dt));
      item.position.addScaledVector(item.velocity, dt);
      dummy.position.copy(item.position);
      dummy.rotation.set(item.spin + item.life * 9, item.spin * 2, item.life * 7);
      // Puffs swell first, then shrink away
      dummy.scale.setScalar(item.size * (pool === pieces ? Math.min(1, left * 3) : Math.sin(Math.PI * Math.sqrt(1 - left))));
      dummy.updateMatrix();
      pool.mesh.setMatrixAt(index, dummy.matrix);
    });
    if (changed) pool.mesh.instanceMatrix.needsUpdate = true;
  }
}

const flash = document.createElement('div');
flash.id = 'hit-flash';
document.body.appendChild(flash);

/** Sound, shake, debris and phone vibration for a hit; strength is the impact speed in m/s */
export function showImpact(position, strength, colors = [0xb8bcc2, 0x6b7280, 0xe5e7eb, 0xf59e0b]) {
  const power = Math.min(1, strength / 8);
  spawnPieces(position, Math.round(4 + power * 26), colors, 3 + power * 8);
  spawnPuffs(position, Math.round(2 + power * 6), [0xa8a29e, 0x8d7f6d], 0.4 + power * 0.8);
  addShake(0.15 + power * 0.85);
  playCrash(power);
  if (power < 0.35) return;
  flash.style.setProperty('--strength', power.toFixed(2));
  flash.classList.remove('hit');
  // Reading the layout restarts the animation
  void flash.offsetWidth;
  flash.classList.add('hit');
  navigator.vibrate?.(Math.round(60 + power * 160));
}
