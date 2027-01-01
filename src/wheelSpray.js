import * as THREE from 'three';
import { isPhone, particleScale, scene } from './scene.js';
import { clamp01 } from './maps.js';
import { activeMap, getMudTrap, getTerrainHeight, getWaterDepth, isOnMud, snowCover } from './mapBuilder.js';
import { getWeatherKind, spawnTireRut } from './effects.js';
import { spawnPieces } from './crash.js';
import { spawnPuff } from './particles.js';

const GRAVITY = 9.8;
const SPRAY_INTERVAL = 0.07;
const RUT_SPACING = 0.7;
const MAX_CLODS = isPhone ? 220 : 420;
const MUD_COLORS = [0x3a2414, 0x4d311c, 0x5f3f25, 0x2b1a0e].map((hex) => new THREE.Color(hex));
const WATER_COLORS = [0xa9bbb5, 0xc4d2ce, 0x8fa19b].map((hex) => new THREE.Color(hex));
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
const white = new THREE.Color(0xffffff);
const MIST_COLOR = new THREE.Color(0xc9d6d4);
const drift = new THREE.Vector3();

function take(pool, position, size, life) {
  const index = pool.next;
  pool.next = (index + 1) % pool.items.length;
  const item = pool.items[index];
  Object.assign(item, { size, life, spin: Math.random() * 6 });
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
function sprayFromWheel(position, away, outward, surface, power) {
  const wet = surface !== 'dirt';
  const count = Math.ceil((wet ? 4 : 2) * (0.4 + power) * particleScale());
  for (let i = 0; i < count; i++) {
    if (surface === 'mud') color.copy(pick(MUD_COLORS));
    else if (surface === 'water') color.copy(pick(WATER_COLORS));
    else color.setHex(activeMap.trailColor).multiplyScalar(0.6 + Math.random() * 0.5).lerp(SNOW_COLOR, snowCover.value * 0.7);
    const chunk = (wet ? 0.35 : 0.2) + Math.random() ** 2 * (wet ? 1.1 : 0.6);
    // Water breaks into fine drops, or it looks like flying gravel
    const size = surface === 'water' ? chunk * 0.28 : chunk;
    const back = (0.8 + Math.random() * 2.6) * (0.35 + power);
    const side = (0.2 + Math.random() * 1.3) * (0.35 + power);
    take(clods, position, size, 1.4).set(
      away.x * back + outward.x * side + spread(0.7),
      (0.9 + Math.random() * 3.1) * (0.4 + power),
      away.z * back + outward.z * side + spread(0.7)
    );
  }
}

function raiseDust(position, away, power) {
  color.setHex(activeMap.trailColor).lerp(white, 0.12 + snowCover.value * 0.6);
  drift.set(away.x * 0.9 + spread(0.8), 0.4 + Math.random() * 0.5, away.z * 0.9 + spread(0.8));
  spawnPuff(position, drift, color, {
    size: 0.3 + Math.random() * 0.25,
    life: 1.3 + Math.random() * 1.1,
    opacity: 0.2 + power * 0.25,
    growth: 2.4,
  });
}

/** Fine spray that hangs over the water behind a wheel */
function raiseMist(position, away) {
  drift.set(away.x * 1.4 + spread(0.9), 1 + Math.random() * 0.9, away.z * 1.4 + spread(0.9));
  spawnPuff(position, drift, MIST_COLOR, { size: 0.22, life: 0.6 + Math.random() * 0.4, opacity: 0.4, growth: 2.2, drag: 2.2 });
}

function getSurface(x, z) {
  if (getWaterDepth(x, z) > 0.1) return 'water';
  return getMudTrap(x, z) || (isOnMud(x, z) && !activeMap.softSand) ? 'mud' : 'dirt';
}

/**
 * Spray, dust and tyre tracks of one car, own or remote.
 * timers keeps this car's progress; wheels run left, right, front to rear.
 */
export function updateTyreEffects(timers, dt, { position, forward, speed, spin, direction, wheels }) {
  const grounded = wheels.filter(({ x, y, z, radius }) => y - radius <= getTerrainHeight(x, z) + 0.35);

  timers.rut = (timers.rut || 0) + Math.abs(speed) * dt;
  if (timers.rut >= RUT_SPACING) {
    timers.rut = 0;
    const yaw = Math.atan2(forward.x, forward.z);
    // Rear wheels only: they cover the front tracks and halve the decal count
    for (const wheel of wheels.slice(2)) {
      if (!grounded.includes(wheel)) continue;
      const onSoft = isOnMud(wheel.x, wheel.z, 1.15);
      if (onSoft || activeMap.technical) spawnTireRut(wheel, yaw, onSoft && !activeMap.softSand);
    }
  }

  const power = clamp01(Math.abs(speed) / 7 + spin * 0.55);
  timers.spray = (timers.spray || 0) + dt;
  if (power < 0.06 || timers.spray < SPRAY_INTERVAL) return;
  timers.spray = 0;

  const surface = getSurface(position.x, position.z);
  const inTrap = Boolean(getMudTrap(position.x, position.z));
  const travel = Math.abs(speed) > 0.3 ? Math.sign(speed) : direction || 1;
  const away = forward.clone().multiplyScalar(-travel);
  const dry = !['rain', 'storm'].includes(getWeatherKind());
  for (const wheel of grounded) {
    const index = wheels.indexOf(wheel);
    const outward = new THREE.Vector3(forward.z, 0, -forward.x).multiplyScalar(index % 2 ? 1 : -1);
    const from = new THREE.Vector3(wheel.x, wheel.y - wheel.radius * 0.7, wheel.z).addScaledVector(away, wheel.radius * 0.7);
    if (surface !== 'dirt' || Math.random() < 0.35 + power) sprayFromWheel(from, away, outward, surface, power);
    if (surface === 'water' && Math.random() < 0.4 + power) {
      raiseMist(from, away);
      raiseMist(from, away);
    }
    if (surface === 'dirt' && dry && index >= 2 && Math.random() < power) raiseDust(from, away, power);
    if (inTrap && Math.random() < 0.25) spawnPieces(from, 1, [0xa57d4f, 0x8a6238, 0x6a4a2c], 4);
  }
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
    dummy.scale.setScalar(move(item));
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
}
