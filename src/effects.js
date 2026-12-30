import * as THREE from 'three';
import { state } from './state.js';
import { hemiLight, scene, sun } from './scene.js';
import { chassisBody } from './physics.js';
import { activeMap, getTerrainHeight, waterRipples } from './mapBuilder.js';
import { chassisMesh } from './vehicle.js';
import { showToast, updateHUD } from './hud.js';

let weatherEffect = null;
let weatherEffectPositions = null;
let weatherEffectKind = 'clear';
const smokeParticles = [];
const mudParticles = [];
const rutDecals = [];
const MAX_RUT_DECALS = 320;
const rutGeo = new THREE.PlaneGeometry(0.48, 0.95);
rutGeo.rotateX(-Math.PI / 2);

export function spawnTireRut(worldPos, yaw, isMud) {
  if (rutDecals.length >= MAX_RUT_DECALS) {
    const oldest = rutDecals.shift();
    scene.remove(oldest.mesh);
    oldest.mesh.material.dispose();
  }

  const mat = new THREE.MeshStandardMaterial({
    color: isMud ? 0x26190f : 0x3b2c1e,
    roughness: 0.95,
    transparent: true,
    opacity: isMud ? 0.78 : 0.45,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
  });

  const mesh = new THREE.Mesh(rutGeo, mat);
  const groundY = getTerrainHeight(worldPos.x, worldPos.z);
  mesh.position.set(worldPos.x, groundY + 0.11, worldPos.z);
  mesh.rotation.y = yaw;
  mesh.renderOrder = 4;
  scene.add(mesh);
  rutDecals.push({ mesh, age: 0, maxAge: 45 });
}

export function updateTireRuts(dt) {
  for (let i = rutDecals.length - 1; i >= 0; i--) {
    const r = rutDecals[i];
    r.age += dt;
    if (r.age >= r.maxAge) {
      scene.remove(r.mesh);
      r.mesh.material.dispose();
      rutDecals.splice(i, 1);
      continue;
    }
    const fade = 1 - r.age / r.maxAge;
    r.mesh.material.opacity = Math.min(r.mesh.material.opacity, fade * 0.78);
  }
}
let waterRippleTime = 0;

const smokeGeo = new THREE.SphereGeometry(0.16, 6, 6);
const mudParticleGeo = new THREE.IcosahedronGeometry(0.11, 0);
const mudParticleColors = [0x49301c, 0x684329, 0x805536, 0x9a7047, 0x69756c];

export function spawnSmoke() {
  const mat = new THREE.MeshBasicMaterial({
    color: 0xd1d5db,
    transparent: true,
    opacity: 0.45,
  });
  const p = new THREE.Mesh(smokeGeo, mat);
  const exhaustOffset = new THREE.Vector3(0.65, 0.08, -2.25).applyQuaternion(chassisMesh.quaternion);
  p.position.copy(chassisMesh.position).add(exhaustOffset);
  scene.add(p);
  smokeParticles.push({
    mesh: p,
    life: 0,
    maxLife: 0.75 + Math.random() * 0.45,
    vel: new THREE.Vector3(
      (Math.random() - 0.5) * 0.35,
      0.85 + Math.random() * 0.45,
      (Math.random() - 0.5) * 0.35
    ),
  });
}

export function updateSmoke(dt) {
  for (let i = smokeParticles.length - 1; i >= 0; i--) {
    const sp = smokeParticles[i];
    sp.life += dt;
    if (sp.life >= sp.maxLife) {
      scene.remove(sp.mesh);
      sp.mesh.material.dispose();
      smokeParticles.splice(i, 1);
      continue;
    }
    sp.mesh.position.addScaledVector(sp.vel, dt);
    const ratio = sp.life / sp.maxLife;
    sp.mesh.scale.setScalar(1 + ratio * 2.1);
    sp.mesh.material.opacity = (1 - ratio) * 0.45;
  }
}

export function spawnMudSpray(position, splash = false) {
  if (mudParticles.length >= 100) {
    const oldest = mudParticles.shift();
    scene.remove(oldest.mesh);
    oldest.mesh.material.dispose();
  }

  const color = splash && Math.random() < 0.45 ? 0x788b82 : mudParticleColors[Math.floor(Math.random() * 4)];
  const material = new THREE.MeshStandardMaterial({
    color,
    roughness: splash ? 0.45 : 0.9,
    transparent: true,
    opacity: 0.9,
  });
  const mesh = new THREE.Mesh(mudParticleGeo, material);
  const scale = 0.55 + Math.random() * 1.1;
  mesh.scale.set(scale, scale * (0.65 + Math.random() * 0.7), scale);
  mesh.position.copy(position);
  scene.add(mesh);

  const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(chassisMesh.quaternion);
  mudParticles.push({
    mesh,
    life: 0,
    maxLife: 0.45 + Math.random() * (splash ? 0.45 : 0.65),
    velocity: new THREE.Vector3(
      chassisBody.velocity.x * 0.18 + (Math.random() - 0.5) * 2.2 - forward.x * (0.6 + Math.random()),
      1.0 + Math.random() * (splash ? 3.2 : 2.0),
      chassisBody.velocity.z * 0.18 + (Math.random() - 0.5) * 2.2 - forward.z * (0.6 + Math.random())
    ),
    gravity: splash ? 5.2 : 7.5,
  });
}

export function updateMudSpray(dt) {
  for (let i = mudParticles.length - 1; i >= 0; i--) {
    const particle = mudParticles[i];
    particle.life += dt;
    if (particle.life >= particle.maxLife) {
      scene.remove(particle.mesh);
      particle.mesh.material.dispose();
      mudParticles.splice(i, 1);
      continue;
    }
    particle.velocity.y -= particle.gravity * dt;
    particle.velocity.multiplyScalar(1 - dt * 0.45);
    particle.mesh.position.addScaledVector(particle.velocity, dt);
    const fade = 1 - particle.life / particle.maxLife;
    particle.mesh.material.opacity = fade * 0.9;
    particle.mesh.scale.multiplyScalar(1 + dt * 0.22);
  }
}

export function updateWaterRipples(dt) {
  waterRippleTime += dt;
  for (const ripple of waterRipples) {
    const pulse = 1 + Math.sin(waterRippleTime * 1.7 + ripple.phase) * 0.08;
    ripple.mesh.scale.set(pulse, 1, pulse);
    ripple.mesh.material.opacity = 0.12 + (Math.sin(waterRippleTime + ripple.phase) + 1) * 0.045;
  }
}

export const WEATHER_PRESETS = [
  'clear-day', 'clear-evening', 'clear-night',
  'rain-day', 'rain-evening', 'rain-night',
  'snow-day', 'snow-evening', 'snow-night',
];

export function applyWeatherPreset(weather, notify = false) {
  const preset = WEATHER_PRESETS.includes(weather) ? weather : 'clear-day';
  const [kind, time] = preset.split('-');
  state.weather = preset;
  state.isNight = time === 'night';

  if (weatherEffect) {
    scene.remove(weatherEffect);
    weatherEffect.geometry.dispose();
    weatherEffect.material.dispose();
    weatherEffect = null;
    weatherEffectPositions = null;
  }
  weatherEffectKind = kind;

  const baseSky = new THREE.Color(
    time === 'night' ? 0x101827 : time === 'evening' ? 0xe4a36f : activeMap.skyColor
  );
  if (kind === 'rain') baseSky.multiplyScalar(time === 'night' ? 0.62 : 0.72);
  if (kind === 'snow') baseSky.lerp(new THREE.Color(0xd0dce2), 0.2);
  scene.background.copy(baseSky);
  scene.fog.color.copy(baseSky);
  scene.fog.density = activeMap.fogDensity * (kind === 'rain' ? 1.35 : kind === 'snow' ? 1.2 : 1);
  hemiLight.intensity = time === 'night' ? 0.24 : activeMap.hemiIntensity * (kind === 'rain' ? 0.76 : 1);
  sun.intensity = time === 'night' ? 0.18 : activeMap.sunIntensity * (time === 'evening' ? 0.82 : kind === 'rain' ? 0.72 : 1);
  sun.color.setHex(time === 'evening' ? 0xffc18c : 0xfff1d6);

  if (kind === 'rain' || kind === 'snow') {
    const particleCount = kind === 'rain' ? 460 : 300;
    const vertexCount = kind === 'rain' ? particleCount * 2 : particleCount;
    const positions = new Float32Array(vertexCount * 3);
    for (let i = 0; i < vertexCount; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 55;
      positions[i * 3 + 1] = Math.random() * 38 - 8;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 55;
      if (kind === 'rain' && i % 2 === 1) positions[i * 3 + 1] -= 1.7;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const material = kind === 'rain'
      ? new THREE.LineBasicMaterial({ color: 0xc4d8e6, transparent: true, opacity: 0.48 })
      : new THREE.PointsMaterial({ color: 0xf1f5f2, size: 0.16, transparent: true, opacity: 0.82 });
    weatherEffect = kind === 'rain'
      ? new THREE.LineSegments(geometry, material)
      : new THREE.Points(geometry, material);
    weatherEffect.frustumCulled = false;
    weatherEffectPositions = positions;
    scene.add(weatherEffect);
  }

  if (notify) showToast(`Cuaca server: ${preset.replace('-', ' · ')}`);
  updateHUD();
}

export function updateWeatherEffects(dt) {
  if (!weatherEffect || !weatherEffectPositions) return;
  const positions = weatherEffectPositions;
  const rain = weatherEffectKind === 'rain';
  weatherEffect.position.set(chassisBody.position.x, chassisBody.position.y - 5, chassisBody.position.z);
  if (rain) {
    for (let i = 0; i < positions.length; i += 6) {
      positions[i + 1] -= 24 * dt;
      positions[i + 4] -= 24 * dt;
      positions[i] += 2.5 * dt;
      positions[i + 3] += 2.5 * dt;
      if (positions[i + 1] < -8) {
        const x = (Math.random() - 0.5) * 55;
        const z = (Math.random() - 0.5) * 55;
        positions[i] = x;
        positions[i + 1] = 30 + Math.random() * 12;
        positions[i + 2] = z;
        positions[i + 3] = x + 0.18;
        positions[i + 4] = positions[i + 1] - 1.7;
        positions[i + 5] = z;
      }
    }
  } else {
    for (let i = 0; i < positions.length; i += 3) {
      positions[i + 1] -= 2.2 * dt;
      positions[i] += Math.sin(performance.now() * 0.0007 + i) * 0.35 * dt;
      if (positions[i + 1] < -8) {
        positions[i] = (Math.random() - 0.5) * 55;
        positions[i + 1] = 28 + Math.random() * 12;
        positions[i + 2] = (Math.random() - 0.5) * 55;
      }
    }
  }
  weatherEffect.geometry.attributes.position.needsUpdate = true;
}
