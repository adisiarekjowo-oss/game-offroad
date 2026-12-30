import * as THREE from 'three';
import { getWeatherLabel, state } from './state.js';
import { playThunder } from './audio.js';
import { camera, hemiLight, isPhone, scene, sun } from './scene.js';
import { activeMap, getTerrainHeight, waterRipples, snowCover } from './mapBuilder.js';
import { chassisMesh } from './vehicle.js';
import { showToast, updateHUD } from './hud.js';

let weatherEffect = null;
let weatherEffectPositions = null;
let weatherEffectKind = 'clear';
const smokeParticles = [];
const MAX_RUTS = 320;
const RUT_LIFE = 45;
const rutTime = { value: 0 };
const rutGeo = new THREE.PlaneGeometry(0.48, 0.95);
rutGeo.rotateX(-Math.PI / 2);
// Birth time and starting opacity of each print
const rutInfo = new THREE.InstancedBufferAttribute(new Float32Array(MAX_RUTS * 2), 2);
rutGeo.setAttribute('rutInfo', rutInfo);
const rutMaterial = new THREE.MeshStandardMaterial({
  roughness: 0.95,
  transparent: true,
  depthWrite: false,
  polygonOffset: true,
  polygonOffsetFactor: -3,
});
rutMaterial.onBeforeCompile = (shader) => {
  shader.uniforms.rutTime = rutTime;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec2 rutInfo;\nuniform float rutTime;\nvarying float vRutAlpha;')
    .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vRutAlpha = min(rutInfo.y, 0.78 * (1.0 - (rutTime - rutInfo.x) / ${RUT_LIFE.toFixed(1)}));
      if (vRutAlpha <= 0.0) transformed = vec3(0.0);`
    );
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying float vRutAlpha;')
    .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vRutAlpha;');
};
const rutMesh = new THREE.InstancedMesh(rutGeo, rutMaterial, MAX_RUTS);
rutMesh.frustumCulled = false;
rutMesh.renderOrder = 4;
scene.add(rutMesh);
const rutDummy = new THREE.Object3D();
const mudRutColor = new THREE.Color(0x26190f);
const dryRutColor = new THREE.Color(0x3b2c1e);
let nextRut = 0;

export function spawnTireRut(worldPos, yaw, isMud) {
  rutDummy.position.set(worldPos.x, getTerrainHeight(worldPos.x, worldPos.z) + 0.11, worldPos.z);
  rutDummy.rotation.y = yaw;
  rutDummy.updateMatrix();
  rutMesh.setMatrixAt(nextRut, rutDummy.matrix);
  rutMesh.setColorAt(nextRut, isMud ? mudRutColor : dryRutColor);
  rutInfo.setXY(nextRut, rutTime.value, isMud ? 0.78 : 0.45);
  rutMesh.instanceMatrix.needsUpdate = true;
  rutMesh.instanceColor.needsUpdate = true;
  rutInfo.needsUpdate = true;
  nextRut = (nextRut + 1) % MAX_RUTS;
}

export function updateTireRuts(dt) {
  rutTime.value += dt;
}
let waterRippleTime = 0;

const smokeGeo = new THREE.SphereGeometry(0.16, 6, 6);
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

export function updateWaterRipples(dt) {
  waterRippleTime += dt;
  for (const ripple of waterRipples) {
    const pulse = 1 + Math.sin(waterRippleTime * 1.7 + ripple.phase) * 0.08;
    ripple.mesh.scale.set(pulse, 1, pulse);
    ripple.mesh.material.opacity = 0.12 + (Math.sin(waterRippleTime + ripple.phase) + 1) * 0.045;
  }
}

export const WEATHER_PRESETS = ['clear', 'hot', 'rain', 'storm', 'snow'].flatMap((kind) =>
  ['day', 'evening', 'night'].map((time) => `${kind}-${time}`)
);
const WEATHER_GRIP = { rain: 0.88, storm: 0.8, snow: 0.72 };
const FLASH_STRENGTH = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.2 : 1;
const calmSky = new THREE.Color();
const flashColor = new THREE.Color(0xdfe8ff);
let calmLight = 0;
let lightningFlash = 0;
let nextLightning = 5;

export const getWeatherKind = () => state.weather.split('-')[0];
export const getWeatherGrip = () => WEATHER_GRIP[getWeatherKind()] ?? 1;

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
  const rainy = kind === 'rain' || kind === 'storm';
  weatherEffectKind = kind;

  const baseSky = new THREE.Color(
    time === 'night' ? 0x04070d : time === 'evening' ? 0xe4a36f : activeMap.skyColor
  );
  if (rainy) baseSky.multiplyScalar((time === 'night' ? 0.62 : 0.72) * (kind === 'storm' ? 0.75 : 1));
  if (kind === 'hot' && time !== 'night') baseSky.lerp(new THREE.Color(0xffd9a0), 0.45);
  if (kind === 'snow') baseSky.lerp(new THREE.Color(0xd0dce2), 0.2);
  scene.background.copy(baseSky);
  scene.fog.color.copy(baseSky);
  scene.fog.density = activeMap.fogDensity * (rainy ? 1.35 : kind === 'snow' ? 1.2 : 1);
  hemiLight.intensity = time === 'night' ? 0.2 : activeMap.hemiIntensity * (rainy ? 0.76 : 1);
  sun.intensity = time === 'night' ? 0.14 : activeMap.sunIntensity * (time === 'evening' ? 0.82 : 1) * (rainy ? 0.72 : kind === 'hot' ? 1.3 : 1);
  sun.color.setHex(time === 'night' ? 0x9db8e8 : time === 'evening' ? 0xffc18c : 0xfff1d6);

  snowCover.value = kind === 'snow' ? 1 : 0;
  calmSky.copy(baseSky);
  calmLight = hemiLight.intensity;
  lightningFlash = 0;
  bolt.visible = false;

  if (rainy || kind === 'snow') {
    const heavy = kind === 'storm' ? 2800 : rainy ? 1700 : 300;
    const particleCount = isPhone ? Math.round(heavy * 0.55) : heavy;
    const vertexCount = rainy ? particleCount * 2 : particleCount;
    const positions = new Float32Array(vertexCount * 3);
    for (let i = 0; i < vertexCount; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 55;
      positions[i * 3 + 1] = Math.random() * 38 - 8;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 55;
      // Odd vertices are the lower end of the streak before them
      if (rainy && i % 2 === 1) {
        positions[i * 3] = positions[i * 3 - 3] + 0.18;
        positions[i * 3 + 1] = positions[i * 3 - 2] - 1.7;
        positions[i * 3 + 2] = positions[i * 3 - 1];
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const material = rainy
      ? new THREE.LineBasicMaterial({ color: 0xc4d8e6, transparent: true, opacity: 0.48 })
      : new THREE.PointsMaterial({ color: 0xf1f5f2, size: 0.16, transparent: true, opacity: 0.82 });
    weatherEffect = rainy
      ? new THREE.LineSegments(geometry, material)
      : new THREE.Points(geometry, material);
    weatherEffect.frustumCulled = false;
    weatherEffectPositions = positions;
    scene.add(weatherEffect);
  }

  if (notify) showToast(`Cuaca: ${getWeatherLabel()}`);
  updateHUD();
}

const BOLT_STEPS = 13;
const bolt = new THREE.Mesh(
  new THREE.BufferGeometry(),
  new THREE.MeshBasicMaterial({ color: 0xf2f6ff, fog: false, side: THREE.DoubleSide })
);
bolt.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(BOLT_STEPS * 6), 3));
bolt.geometry.setIndex(
  Array.from({ length: BOLT_STEPS - 1 }, (_, i) => [i * 2, i * 2 + 1, i * 2 + 3, i * 2, i * 2 + 3, i * 2 + 2]).flat()
);
bolt.frustumCulled = false;
bolt.visible = false;
scene.add(bolt);

/** Draws a new jagged bolt far off in the direction the camera looks */
function strikeBolt() {
  const view = camera.getWorldDirection(new THREE.Vector3());
  const angle = Math.atan2(view.x, view.z) + (Math.random() - 0.5) * 0.9;
  const position = bolt.geometry.attributes.position;
  let sway = 0;
  for (let i = 0; i < BOLT_STEPS; i++) {
    const width = 0.55 * (1 - i / BOLT_STEPS) + 0.12;
    position.setXYZ(i * 2, sway - width, 75 - i * 6.5, 0);
    position.setXYZ(i * 2 + 1, sway + width, 75 - i * 6.5, 0);
    sway += (Math.random() - 0.5) * 9;
  }
  position.needsUpdate = true;
  bolt.position.set(camera.position.x + Math.sin(angle) * 130, camera.position.y - 6, camera.position.z + Math.cos(angle) * 130);
  bolt.rotation.y = angle;
}

function updateLightning(dt) {
  nextLightning -= dt;
  if (nextLightning <= 0) {
    const storm = weatherEffectKind === 'storm';
    nextLightning = storm ? 3 + Math.random() * 6 : 9 + Math.random() * 12;
    lightningFlash = storm ? 1 : 0.7;
    strikeBolt();
    playThunder(0.4 + Math.random() * 1.6);
  }
  bolt.visible = lightningFlash > 0.3;
  if (lightningFlash === 0) return;
  lightningFlash = lightningFlash < 0.01 ? 0 : lightningFlash * Math.exp(-dt * 5);
  const glow = lightningFlash * FLASH_STRENGTH;
  hemiLight.intensity = calmLight + glow * 1.8;
  scene.background.copy(calmSky).lerp(flashColor, glow * 0.6);
  scene.fog.color.copy(scene.background);
}

export function updateWeatherEffects(dt) {
  if (!weatherEffect || !weatherEffectPositions) return;
  const positions = weatherEffectPositions;
  const rain = weatherEffectKind !== 'snow';
  if (rain) updateLightning(dt);
  // Follows the view, which may be on a spotter far from the car
  weatherEffect.position.set(camera.position.x, camera.position.y - 8, camera.position.z);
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
