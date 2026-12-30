import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AVAILABLE_CARS, state } from './state.js';
import { scene } from './scene.js';
import { chassisBody, vehicle } from './physics.js';
import { showToast } from './hud.js';

export function createFallbackTruckMesh(colorHex = 0xd97706) {
  const group = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(1.95, 0.72, 4.2),
    new THREE.MeshStandardMaterial({ color: colorHex, metalness: 0.3, roughness: 0.55 })
  );
  body.position.y = 0.15;
  body.castShadow = true;
  const cab = new THREE.Mesh(
    new THREE.BoxGeometry(1.78, 0.75, 2.0),
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35 })
  );
  cab.position.set(0, 0.85, 0.2);
  cab.castShadow = true;
  group.add(body, cab);
  return group;
}

/** Small white name above a car */
export function createPlayerNameTag(name) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 64;
  const context = canvas.getContext('2d');
  context.font = '600 40px Segoe UI, sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  // A soft shadow keeps white text readable against the sky and snow
  context.shadowColor = 'rgba(0, 0, 0, 0.85)';
  context.shadowBlur = 6;
  context.fillStyle = '#ffffff';
  context.fillText(String(name || 'Driver').slice(0, 16), 256, 32, 500);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }));
  sprite.scale.set(3.4, 0.425, 1);
  sprite.renderOrder = 20;
  return sprite;
}

export const NAME_TAG_HEIGHT = 2.3;

export const chassisMesh = new THREE.Group();
export const modelHolder = createFallbackTruckMesh(0xd97706);
chassisMesh.add(modelHolder);
chassisMesh.position.copy(chassisBody.position);
scene.add(chassisMesh);

// Headlights (menghadap +Z / depan)
export const headLightLeft = new THREE.SpotLight(0xfff3c4, 0, 60, Math.PI / 5.2, 0.6, 1.2);
headLightLeft.position.set(-0.68, 0.55, 1.9);
headLightLeft.target.position.set(-0.68, -0.8, 14);
chassisMesh.add(headLightLeft, headLightLeft.target);

export const headLightRight = new THREE.SpotLight(0xfff3c4, 0, 60, Math.PI / 5.2, 0.6, 1.2);
headLightRight.position.set(0.68, 0.55, 1.9);
headLightRight.target.position.set(0.68, -0.8, 14);
chassisMesh.add(headLightRight, headLightRight.target);

// Cadangan roda silinder & penampung 4 roda asli dari .glb
export const wheelMeshes = [];
export let activeWheelGroups = [];

const wheelGeo = new THREE.CylinderGeometry(0.45, 0.45, 0.42, 18);
wheelGeo.rotateZ(Math.PI / 2);
const tireMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.9 });
for (let i = 0; i < 4; i++) {
  const wm = new THREE.Mesh(wheelGeo, tireMat);
  wm.castShadow = true;
  scene.add(wm);
  wheelMeshes.push(wm);
}

const DRIVER_SMOOTHING = 12;
const smoothRotation = new THREE.Quaternion();
const bodyInverse = new THREE.Quaternion();

/** Places the visible car between physics steps; the driver view also filters suspension jitter */
export function syncCar(dt, driverView) {
  const { position, quaternion, previousPosition, previousQuaternion } = chassisBody;
  const teleported =
    previousPosition.distanceTo(position) > 1 ||
    smoothRotation.copy(previousQuaternion).angleTo(quaternion) > 0.5;
  if (teleported) {
    chassisMesh.position.copy(position);
    chassisMesh.quaternion.copy(quaternion);
    return;
  }

  const { interpolatedPosition: target, interpolatedQuaternion } = chassisBody;
  const blend = driverView ? 1 - Math.exp(-DRIVER_SMOOTHING * dt) : 1;
  const nearby = chassisMesh.position.distanceTo(target) < 1;
  const y = nearby ? THREE.MathUtils.lerp(chassisMesh.position.y, target.y, blend) : target.y;
  chassisMesh.position.set(target.x, y, target.z);
  chassisMesh.quaternion.slerp(smoothRotation.copy(interpolatedQuaternion), nearby ? blend : 1);
}

/** Moves the wheels along with the visible car instead of the raw physics body */
export function syncWheels() {
  bodyInverse.copy(chassisBody.quaternion).invert();
  for (let i = 0; i < 4; i++) {
    vehicle.updateWheelTransform(i);
    const { position, quaternion } = vehicle.wheelInfos[i].worldTransform;
    const wheel = activeWheelGroups[i] || wheelMeshes[i];
    wheel.position.copy(position).sub(chassisBody.position).applyQuaternion(bodyInverse);
    wheel.position.applyQuaternion(chassisMesh.quaternion).add(chassisMesh.position);
    wheel.quaternion.copy(quaternion).premultiply(bodyInverse).premultiply(chassisMesh.quaternion);
  }
}

const gltfLoader = new GLTFLoader();
const WHEEL_NAMES = ['Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR'];

const carTemplates = new Map();

/** Loads a car once, scaled and centered; callers clone the result */
export function loadCarTemplate(carMeta) {
  if (!carTemplates.has(carMeta.file)) {
    const promise = gltfLoader.loadAsync(`/models/${encodeURIComponent(carMeta.file)}`).then((gltf) => {
      const model = gltf.scene;
      const rawSize = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
      model.scale.setScalar(4.2 / (Math.max(rawSize.x, rawSize.z) || 1));
      if (carMeta.rotY) model.rotation.y = carMeta.rotY;

      const center = new THREE.Box3().setFromObject(model).getCenter(new THREE.Vector3());
      model.position.x -= center.x;
      model.position.z -= center.z;
      model.position.y = 0;

      model.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
        }
      });
      return model;
    });
    promise.catch(() => carTemplates.delete(carMeta.file));
    carTemplates.set(carMeta.file, promise);
  }
  return carTemplates.get(carMeta.file);
}

function getWheelFit(wheelHeight) {
  const radius = THREE.MathUtils.clamp(wheelHeight * 0.5, 0.30, 0.60);
  return { radius, suspension: THREE.MathUtils.clamp(radius * 0.55, 0.24, 0.36) };
}

/** Clones a car for a remote player, with wheels on pivots so they can spin */
export function createRemoteCar(template) {
  const group = new THREE.Group();
  const model = template.clone(true);
  group.add(model);
  group.updateMatrixWorld(true);

  const wheels = WHEEL_NAMES.map((name) => model.getObjectByName(name))
    .filter(Boolean)
    .map((wheel) => {
      const box = new THREE.Box3().setFromObject(wheel);
      const pivot = new THREE.Group();
      box.getCenter(pivot.position);
      group.add(pivot);
      pivot.updateMatrixWorld(true);
      pivot.attach(wheel);
      return { pivot, ...getWheelFit(box.getSize(new THREE.Vector3()).y) };
    });

  if (wheels.length) {
    const averageY = wheels.reduce((sum, { pivot }) => sum + pivot.position.y, 0) / wheels.length;
    model.position.y -= averageY;
    // Springs sit about 6 cm compressed under the car's weight
    wheels.forEach(({ pivot, suspension }) => (pivot.position.y -= averageY + suspension - 0.06));
  } else {
    model.position.y = -0.32 - new THREE.Box3().setFromObject(model).min.y;
  }
  return { group, wheels };
}

function clearActiveWheels() {
  activeWheelGroups.forEach((wg) => {
    if (wg) scene.remove(wg);
  });
  activeWheelGroups = [];
}

export function loadCarModel(fileName) {
  const carMeta = AVAILABLE_CARS.find((c) => c.file === fileName) || AVAILABLE_CARS[0];
  state.selectedCar = carMeta.file;

  const statusEl = document.getElementById('mod-car-status');
  if (statusEl) statusEl.textContent = `Memuat ${carMeta.file}...`;

  loadCarTemplate(carMeta)
    .then((template) => {
      clearActiveWheels();
      const model = template.clone(true);

      modelHolder.clear();
      modelHolder.add(model);
      chassisMesh.updateMatrixWorld(true);

      const wheelObjects = WHEEL_NAMES.map((name) => model.getObjectByName(name));
      const foundAll = wheelObjects.every(Boolean);

      if (foundAll) {
        const wheelData = wheelObjects.map((w) => {
          const wBox = new THREE.Box3().setFromObject(w);
          return {
            w,
            wCenter: wBox.getCenter(new THREE.Vector3()),
            wSize: wBox.getSize(new THREE.Vector3()),
          };
        });

        const avgWheelWorldY =
          wheelData.reduce((sum, d) => sum + d.wCenter.y, 0) / wheelData.length;
        const chassisWorldPos = new THREE.Vector3();
        chassisMesh.getWorldPosition(chassisWorldPos);

        model.position.y += chassisWorldPos.y - avgWheelWorldY;
        chassisMesh.updateMatrixWorld(true);

        activeWheelGroups = wheelData.map(({ w, wSize }, i) => {
          const wBox = new THREE.Box3().setFromObject(w);
          const wCenter = wBox.getCenter(new THREE.Vector3());
          const localPos = chassisMesh.worldToLocal(wCenter.clone());

          const { radius, suspension } = getWheelFit(wSize.y);

          vehicle.wheelInfos[i].chassisConnectionPointLocal.set(localPos.x, 0.0, localPos.z);
          vehicle.wheelInfos[i].radius = radius;
          vehicle.wheelInfos[i].fitRadius = radius;
          vehicle.wheelInfos[i].suspensionRestLength = suspension;

          const pivot = new THREE.Group();
          pivot.position.copy(wCenter);
          pivot.quaternion.copy(chassisMesh.quaternion);
          scene.add(pivot);
          pivot.attach(w);
          return pivot;
        });

        wheelMeshes.forEach((wm) => (wm.visible = false));
      } else {
        const finalBox = new THREE.Box3().setFromObject(model);
        const chassisWorldPos = new THREE.Vector3();
        chassisMesh.getWorldPosition(chassisWorldPos);

        model.position.y += (chassisWorldPos.y - 0.32) - finalBox.min.y;

        for (let i = 0; i < 4; i++) {
          vehicle.wheelInfos[i].radius = 0.45;
          vehicle.wheelInfos[i].fitRadius = 0.45;
          vehicle.wheelInfos[i].suspensionRestLength = 0.28;
        }
        wheelMeshes.forEach((wm) => (wm.visible = true));
      }

      if (statusEl) statusEl.textContent = `Siap dipakai: ${carMeta.label}`;
      if (state.started) showToast(`Mobil: ${carMeta.label}`);
    })
    .catch((err) => {
      console.error('Gagal memuat GLB:', carMeta.file, err);
      if (statusEl) statusEl.textContent = `Gagal memuat ${carMeta.file}`;
    });
}

const ropeGeometry = new THREE.CylinderGeometry(0.022, 0.022, 1, 6).rotateX(Math.PI / 2).translate(0, 0, 0.5);
const ropeMaterial = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.6, emissive: 0x4a3a05 });
const hookGeometry = new THREE.TorusGeometry(0.1, 0.035, 6, 12);
const hookMaterial = new THREE.MeshStandardMaterial({ color: 0x9ca3af, metalness: 0.7, roughness: 0.35 });

/** Winch rope with a hook at the far end, for this car or a remote one */
export function createRope() {
  const line = new THREE.Mesh(ropeGeometry, ropeMaterial);
  const hook = new THREE.Mesh(hookGeometry, hookMaterial);
  line.visible = hook.visible = false;
  scene.add(line, hook);
  return {
    show(from, to) {
      line.position.copy(from);
      line.scale.set(1, 1, Math.max(0.01, from.distanceTo(to)));
      line.lookAt(to);
      hook.position.copy(to);
      hook.quaternion.copy(line.quaternion);
      line.visible = hook.visible = true;
    },
    hide() {
      line.visible = hook.visible = false;
    },
    remove() {
      scene.remove(line, hook);
    },
  };
}

/** The bumper that faces the anchor */
export function winchMount(car, anchor) {
  const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(car.quaternion);
  const end = anchor.clone().sub(car.position).dot(forward) >= 0 ? 2.1 : -2.1;
  return new THREE.Vector3(0, 0.05, end).applyQuaternion(car.quaternion).add(car.position);
}
