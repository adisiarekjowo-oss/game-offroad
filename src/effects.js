import * as THREE from 'three';
import { getWeatherLabel, state } from './state.js';
import { playThunder } from './audio.js';
import { camera, hemiLight, particleScale, renderer, scene, sun } from './scene.js';
import { activeMap, getTerrainHeight, waterRipples, snowCover } from './mapBuilder.js';
import { chassisMesh } from './vehicle.js';
import { spawnPuff } from './particles.js';
import { setClouds, updateSky } from './sky.js';
import { showToast, updateHUD } from './hud.js';

let weatherEffect = null;
let weatherEffectKind = 'clear';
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

const exhaust = new THREE.Vector3();
const drift = new THREE.Vector3();
const smokeColor = new THREE.Color();

/** One puff from the tailpipe; a hard-working diesel smokes darker and thicker */
export function spawnSmoke() {
  const load = state.throttle * state.rpm;
  exhaust.set(0.65, 0.08, -2.25).applyQuaternion(chassisMesh.quaternion).add(chassisMesh.position);
  drift.set((Math.random() - 0.5) * 0.5, 0.75 + Math.random() * 0.4, (Math.random() - 0.5) * 0.5);
  smokeColor.setHex(0xc3c7cc).multiplyScalar(1 - load * 0.7);
  spawnPuff(exhaust, drift, smokeColor, {
    size: 0.13,
    life: 0.9 + Math.random() * 0.6,
    opacity: 0.3 + load * 0.35,
    growth: 3,
    drag: 0.8,
  });
}

export function updateWaterRipples(dt) {
  waterRippleTime += dt;
  for (const ripple of waterRipples) {
    const pulse = 1 + Math.sin(waterRippleTime * 1.7 + ripple.phase) * 0.08;
    ripple.mesh.scale.set(pulse, 1, pulse);
    // Rings drift with the river, so drivers can read its direction
    const travel = 9;
    ripple.mesh.position.x = ripple.from + Math.sign(ripple.flow) * ((waterRippleTime * Math.abs(ripple.flow) + ripple.phase) % travel) - Math.sign(ripple.flow) * travel * 0.5;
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

  setClouds(kind, time);
  snowCover.value = kind === 'snow' ? 1 : 0;
  calmSky.copy(baseSky);
  calmLight = hemiLight.intensity;
  lightningFlash = 0;
  bolt.visible = false;

  if (rainy || kind === 'snow') {
    weatherEffect = createFall(rainy, kind === 'storm' ? 2800 : rainy ? 1700 : 900);
    scene.add(weatherEffect);
  }

  if (notify) showToast(`Cuaca: ${getWeatherLabel()}`);
  updateHUD();
}

const FALL_BOX = new THREE.Vector3(55, 38, 55);
const fallOffset = new THREE.Vector3();
const fallCenter = new THREE.Vector3();

/** Rain streaks or snowflakes in a box that wraps around the camera; the GPU does all the moving */
function createFall(rainy, count) {
  const ends = rainy ? 2 : 1;
  const positions = new Float32Array(count * ends * 3);
  const details = new Float32Array(count * ends * 2);
  for (let i = 0; i < count; i++) {
    const spot = [Math.random() * FALL_BOX.x, Math.random() * FALL_BOX.y, Math.random() * FALL_BOX.z];
    const seed = Math.random();
    for (let end = 0; end < ends; end++) {
      positions.set(spot, (i * ends + end) * 3);
      details.set([end, seed], (i * ends + end) * 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('detail', new THREE.BufferAttribute(details, 2));
  const material = new THREE.ShaderMaterial({
    defines: rainy ? { RAIN: 1 } : {},
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        box: { value: FALL_BOX },
        offset: { value: fallOffset },
        center: { value: fallCenter },
        time: { value: 0 },
        pointScale: { value: 1 },
        tint: { value: new THREE.Color(rainy ? 0xc4d8e6 : 0xf1f5f2) },
        opacity: { value: rainy ? 0.48 : 0.85 },
      },
    ]),
    vertexShader: `
      attribute vec2 detail;
      uniform vec3 box;
      uniform vec3 offset;
      uniform vec3 center;
      uniform float time;
      uniform float pointScale;
      varying float vFade;
      #include <fog_pars_vertex>
      void main() {
        vec3 spot = mod(position + offset - center, box) - box * 0.5 + center;
        #ifdef RAIN
          spot += vec3(0.18, -1.7, 0.0) * detail.x * (0.7 + 0.5 * detail.y);
        #else
          spot.xz += 0.5 * vec2(sin(time * 0.7 + detail.y * 40.0), cos(time * 0.5 + detail.y * 70.0));
        #endif
        vec4 mvPosition = viewMatrix * vec4(spot, 1.0);
        // Nothing falls right in front of the lens or inside the cabin
        vFade = smoothstep(1.2, 3.5, length(mvPosition.xyz));
        #ifdef RAIN
          vFade *= 1.0 - 0.6 * detail.x;
        #endif
        gl_Position = projectionMatrix * mvPosition;
        gl_PointSize = max(1.5, (0.1 + 0.09 * detail.y) * pointScale / max(0.1, -mvPosition.z));
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform vec3 tint;
      uniform float opacity;
      varying float vFade;
      #include <fog_pars_fragment>
      void main() {
        float alpha = opacity * vFade;
        #ifndef RAIN
          alpha *= 1.0 - smoothstep(0.15, 0.5, length(gl_PointCoord - 0.5));
        #endif
        gl_FragColor = vec4(tint, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    fog: true,
  });
  // merge() copied the vectors, so link the shared ones again
  material.uniforms.offset.value = fallOffset;
  material.uniforms.center.value = fallCenter;
  const fall = rainy ? new THREE.LineSegments(geometry, material) : new THREE.Points(geometry, material);
  fall.frustumCulled = false;
  return fall;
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
  updateSky(dt, lightningFlash * FLASH_STRENGTH);
  if (!weatherEffect) return;
  const rain = weatherEffectKind !== 'snow';
  if (rain) updateLightning(dt);
  // Wrapping the offset keeps the numbers small enough for phone GPUs
  fallOffset.x = (fallOffset.x + (rain ? 2.5 : 0.4) * dt) % FALL_BOX.x;
  fallOffset.y = (fallOffset.y - (rain ? 24 : 2.2) * dt) % FALL_BOX.y;
  // Follows the view, which may be on a spotter far from the car
  fallCenter.copy(camera.position);
  fallCenter.y += 3;
  const { geometry, material } = weatherEffect;
  material.uniforms.time.value += dt;
  material.uniforms.pointScale.value = renderer.domElement.height * 0.5 * camera.projectionMatrix.elements[5];
  const { count } = geometry.attributes.position;
  geometry.setDrawRange(0, Math.round((count / 2) * particleScale()) * 2);
}
