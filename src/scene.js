import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { createQualityControl } from './quality.js';

const canvas = document.getElementById('game-canvas');
export const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
export const isPhone = window.matchMedia('(pointer: coarse)').matches;
const MAX_PIXEL_RATIO = Math.min(window.devicePixelRatio, 2);
const QUALITY_KEY = 'offroad-pixel-ratio';
const readStored = () => {
  try {
    return Number(localStorage.getItem(QUALITY_KEY));
  } catch {
    return 0;
  }
};

// Medium is tuned for phones and high for computers; phones still lower the pixel ratio by themselves
const GRAPHICS = {
  low: { maxRatio: isPhone ? 1.25 : 1, shadow: 512, particles: 0.35, detail: 6 },
  medium: { maxRatio: isPhone ? 2 : 1.5, shadow: 1024, particles: 0.6, detail: 14 },
  high: { maxRatio: 2, shadow: 1024, particles: 1, detail: 24 },
};
const GRAPHICS_KEY = 'offroad-graphics';
function readLevel() {
  try {
    const stored = localStorage.getItem(GRAPHICS_KEY);
    if (Object.hasOwn(GRAPHICS, stored)) return stored;
  } catch {
    // Falls through to the default
  }
  return isPhone ? 'medium' : 'high';
}
let level = readLevel();
export const getGraphicsLevel = () => level;
/** Share of the full particle count, from 0 to 1 */
export const particleScale = () => GRAPHICS[level].particles;
/** Meters around the camera where scenery is drawn in full */
export const detailRange = () => GRAPHICS[level].detail;
const maxRatio = () => Math.min(MAX_PIXEL_RATIO, GRAPHICS[level].maxRatio);
let quality = isPhone ? createQualityControl(maxRatio(), readStored()) : null;
renderer.setPixelRatio(quality?.ratio ?? maxRatio());
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.VSMShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

export const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9bc4e2);
scene.fog = new THREE.FogExp2(0x9bc4e2, 0.008);

export const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 400);
camera.position.set(6, 4.5, 11);

export const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxPolarAngle = Math.PI * 0.485;
controls.minDistance = 4;
controls.maxDistance = 30;

export const hemiLight = new THREE.HemisphereLight(0xffffff, 0x3b4d32, 0.9);
scene.add(hemiLight);
export const sun = new THREE.DirectionalLight(0xfff1d6, 1.4);
sun.position.set(40, 60, 25);
sun.castShadow = true;
const shadowSize = (ratio) => (isPhone && level !== 'high' && ratio < 1.5 ? 512 : GRAPHICS[level].shadow);
sun.shadow.mapSize.setScalar(shadowSize(renderer.getPixelRatio()));
sun.shadow.radius = 4;
sun.shadow.blurSamples = 8;
sun.shadow.camera.left = -32;
sun.shadow.camera.right = 32;
sun.shadow.camera.top = 32;
sun.shadow.camera.bottom = -32;
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 150;
sun.shadow.normalBias = 0.05;
scene.add(sun, sun.target);

const SUN_OFFSET = sun.position.clone();
const SHADOW_SNAP = 4;

// Moves in coarse steps so shadow edges don't shimmer while driving
export function updateSunShadow(focus) {
  sun.target.position.copy(focus).divideScalar(SHADOW_SNAP).round().multiplyScalar(SHADOW_SNAP);
  sun.position.copy(sun.target.position).add(SUN_OFFSET);
}

const CHASE_FOV = 62;
const COCKPIT_FOV = 74;
const FACE_FORWARD = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
const look = { yaw: 0, pitch: 0 };
const lookRotation = new THREE.Quaternion();
const lookEuler = new THREE.Euler(0, 0, 0, 'YXZ');
export let cockpitView = false;

export function setCockpitView(enabled, car) {
  cockpitView = enabled;
  look.yaw = 0;
  look.pitch = 0;
  controls.enabled = !enabled;
  camera.fov = enabled ? COCKPIT_FOV : CHASE_FOV;
  camera.updateProjectionMatrix();
  if (!enabled) camera.position.set(0, 4.2, -9).applyQuaternion(car.quaternion).add(car.position);
}

const head = { time: 0, distance: 0, height: 0, velocity: 0, lastVertical: 0 };

/** Driver's head movement in meters: engine hum, trail texture and a soft bounce over bumps */
function moveHead(dt, { rpm, speed, vertical }) {
  head.time += dt;
  head.distance += speed * dt;
  const jolt = THREE.MathUtils.clamp(vertical - head.lastVertical, -1.5, 1.5);
  head.lastVertical = vertical;
  head.velocity += (-170 * head.height - 13 * head.velocity) * dt - jolt * 0.22;
  head.height = THREE.MathUtils.clamp(head.height + head.velocity * dt, -0.04, 0.04);

  const hum = rpm > 0.05 ? 0.0005 + rpm * 0.0012 : 0;
  const texture = 0.004 * Math.min(1, speed / 4);
  return {
    x: hum * Math.sin(head.time * 78) + texture * Math.sin(head.distance * 3.7 + 1),
    y: hum * Math.sin(head.time * 101) + texture * 0.7 * Math.sin(head.distance * 6.3) + head.height,
  };
}

/** Puts the camera at the driver's eyes; dragging the mouse looks around */
export function updateCockpitCamera(car, eye, dt, motion) {
  const { x, y } = moveHead(dt, motion);
  camera.position.set(eye[0] + x, eye[1] + y, eye[2]).applyQuaternion(car.quaternion).add(car.position);
  lookRotation.setFromEuler(lookEuler.set(look.pitch + y * 0.25, look.yaw, x * 0.4));
  camera.quaternion.copy(car.quaternion).multiply(FACE_FORWARD).multiply(lookRotation);
}

// Phones don't report movementX reliably, so the last position is kept here
const drag = { id: null, x: 0, y: 0 };
canvas.addEventListener('pointerdown', ({ pointerId, clientX, clientY }) => {
  Object.assign(drag, { id: pointerId, x: clientX, y: clientY });
});
canvas.addEventListener('pointermove', (event) => {
  if (!cockpitView || !event.buttons || event.pointerId !== drag.id) return;
  look.yaw = THREE.MathUtils.clamp(look.yaw + (event.clientX - drag.x) * 0.004, -2.4, 2.4);
  look.pitch = THREE.MathUtils.clamp(look.pitch + (event.clientY - drag.y) * 0.004, -0.7, 0.7);
  drag.x = event.clientX;
  drag.y = event.clientY;
});

let shake = 0;
const steadyPosition = new THREE.Vector3();
const steadyRotation = new THREE.Quaternion();

export function addShake(amount) {
  shake = Math.min(1.2, Math.max(shake, amount));
}

function applyRatio(ratio) {
  renderer.setPixelRatio(ratio);
  const size = shadowSize(ratio);
  if (sun.shadow.mapSize.x !== size) {
    sun.shadow.mapSize.setScalar(size);
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
    renderer.shadowMap.needsUpdate = true;
  }
}

function applyQuality(ratio) {
  applyRatio(ratio);
  try {
    localStorage.setItem(QUALITY_KEY, String(ratio));
  } catch {
    // Private mode has no storage; the quality is measured again next time
  }
}

export function setGraphicsLevel(next) {
  if (!Object.hasOwn(GRAPHICS, next) || next === level) return;
  level = next;
  if (isPhone) quality = createQualityControl(maxRatio());
  applyRatio(quality?.ratio ?? maxRatio());
  try {
    localStorage.setItem(GRAPHICS_KEY, level);
  } catch {
    // Without storage the choice lasts until the page closes
  }
}

let oddFrame = false;
renderer.shadowMap.autoUpdate = !isPhone;

function tunePhoneFrame() {
  // Shadows every second frame look the same and halve their cost
  oddFrame = !oddFrame;
  if (oddFrame) renderer.shadowMap.needsUpdate = true;
  const ratio = quality.sample(performance.now());
  if (ratio) applyQuality(ratio);
}

/** Draws the frame; crash shake is undone afterwards so it can't move the camera for good */
export function renderFrame(dt) {
  if (quality) tunePhoneFrame();
  shake = Math.max(0, shake - dt * 1.8);
  if (shake === 0) {
    renderer.render(scene, camera);
    return;
  }
  steadyPosition.copy(camera.position);
  steadyRotation.copy(camera.quaternion);
  const strength = shake * shake * (cockpitView ? 0.35 : 1);
  const jitter = () => (Math.random() - 0.5) * strength;
  camera.position.set(steadyPosition.x + jitter() * 0.35, steadyPosition.y + jitter() * 0.35, steadyPosition.z + jitter() * 0.35);
  camera.rotateZ(jitter() * 0.09);
  camera.rotateX(jitter() * 0.05);
  renderer.render(scene, camera);
  camera.position.copy(steadyPosition);
  camera.quaternion.copy(steadyRotation);
}
