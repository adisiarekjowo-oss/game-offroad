import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

const canvas = document.getElementById('game-canvas');
export const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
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
sun.shadow.mapSize.set(1024, 1024);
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

/** Puts the camera at the driver's eyes; dragging the mouse looks around */
export function updateCockpitCamera(car, eye) {
  camera.position.set(eye[0], eye[1], eye[2]).applyQuaternion(car.quaternion).add(car.position);
  lookRotation.setFromEuler(lookEuler.set(look.pitch, look.yaw, 0));
  camera.quaternion.copy(car.quaternion).multiply(FACE_FORWARD).multiply(lookRotation);
}

canvas.addEventListener('pointermove', (event) => {
  if (!cockpitView || !event.buttons) return;
  look.yaw = THREE.MathUtils.clamp(look.yaw + event.movementX * 0.004, -2.4, 2.4);
  look.pitch = THREE.MathUtils.clamp(look.pitch + event.movementY * 0.004, -0.7, 0.7);
});
