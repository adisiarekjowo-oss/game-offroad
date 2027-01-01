import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { getFabricTexture } from './materials.js';

const THIGH = 0.41;
const SHIN = 0.4;
const HIP_HEIGHT = 0.86;
const SKIN = 0xc79068;
const HAIR = 0x1c1512;
const SHIRT = 0x35506b;
const TROUSERS = 0x4a4636;
const BOOTS = 0x3a2718;
const SOLE = 0x15120f;
const GLOVES = 0x2a2d31;
const BAND = 0xe9eef2;
const HELMET = 0xf3f4f1;

const material = new THREE.MeshStandardMaterial({
  vertexColors: true, roughness: 0.82, bumpMap: getFabricTexture(), bumpScale: 0.6,
});

/**
 * Smooth skin stretched over oval rings, listed from top to bottom or bottom to top.
 * A ring is [y, radiusX, radiusZ, color, shiftZ]; color may be a function of the angle, 0 at the front.
 */
function loft(rings, { sides = 20, square = 1, x = 0 } = {}) {
  const positions = [];
  const colors = [];
  const uvs = [];
  const indices = [];
  const color = new THREE.Color();
  const shape = (value) => Math.sign(value) * Math.abs(value) ** square;
  const upward = rings.at(-1)[0] > rings[0][0];
  rings.forEach(([y, wide, deep, tone, shift = 0], row) => {
    for (let i = 0; i < sides; i++) {
      const angle = (i / sides) * Math.PI * 2;
      positions.push(x + shape(Math.sin(angle)) * wide, y, shape(Math.cos(angle)) * deep + shift);
      const turned = angle > Math.PI ? angle - Math.PI * 2 : angle;
      color.setHex(typeof tone === 'function' ? tone(turned) : tone);
      colors.push(color.r, color.g, color.b);
      // Mirrored around the back, so the cloth texture has no seam
      uvs.push(Math.abs(turned) * 0.6, y * 3);
      if (row === 0) continue;
      const a = (row - 1) * sides + i;
      const b = (row - 1) * sides + ((i + 1) % sides);
      if (upward) indices.push(a, b, b + sides, a, b + sides, a + sides);
      else indices.push(a, b + sides, b, a, a + sides, b + sides);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function ball([width, height, depth], [x, y, z], hex, turn = 0) {
  const geometry = new THREE.SphereGeometry(1, 14, 10).scale(width, height, depth).rotateX(turn).translate(x, y, z);
  const color = new THREE.Color(hex);
  const colors = Array.from({ length: geometry.attributes.position.count }, () => [color.r, color.g, color.b]).flat();
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}

/** Jacket with a zip, two reflective belts and shoulder straps, over hips and collar */
function createTorso(vest) {
  const cloth = (angle) => {
    const off = Math.abs(angle);
    if (off < 0.05) return 0x2b2f33;
    return Math.abs(off - 0.62) < 0.13 || Math.abs(off - 2.5) < 0.13 ? BAND : vest;
  };
  return mergeGeometries([
    loft(
      [
        [0.77, 0.06, 0.05, TROUSERS], [0.8, 0.13, 0.1, TROUSERS], [0.87, 0.172, 0.122, TROUSERS], [0.93, 0.168, 0.118, TROUSERS],
        [0.932, 0.172, 0.123, 0x231a12], [0.965, 0.172, 0.123, 0x231a12],
      ],
      { sides: 28, square: 0.88 }
    ),
    loft(
      [
        [0.905, 0.176, 0.126, vest], [0.91, 0.19, 0.138, vest], [0.985, 0.182, 0.132, vest],
        [0.989, 0.184, 0.134, BAND], [1.035, 0.184, 0.135, BAND], [1.039, 0.182, 0.133, cloth],
        [1.13, 0.194, 0.139, cloth, 0.004], [1.149, 0.197, 0.14, cloth, 0.005], [1.153, 0.199, 0.142, BAND, 0.005],
        [1.199, 0.204, 0.143, BAND, 0.005], [1.203, 0.202, 0.141, cloth, 0.005], [1.29, 0.207, 0.134, cloth, 0.002],
        [1.35, 0.205, 0.12, cloth, -0.001], [1.387, 0.186, 0.106, cloth, -0.004], [1.412, 0.148, 0.094, cloth, -0.006], [1.436, 0.094, 0.078, vest, -0.006],
        [1.462, 0.071, 0.071, vest, -0.002], [1.466, 0.06, 0.06, SHIRT],
      ],
      { sides: 80, square: 0.86 }
    ),
    // Radio on the chest and a pouch on the belt
    ball([0.028, 0.046, 0.018], [0.1, 1.27, 0.136], 0x17191c),
    ball([0.006, 0.05, 0.006], [0.115, 1.34, 0.13], 0x17191c),
    ball([0.05, 0.055, 0.032], [-0.165, 0.93, 0.05], 0x3d3226),
  ]);
}

function createHead() {
  const skinShade = (angle) => (Math.abs(angle) > 1.75 ? HAIR : SKIN);
  const parts = [
    loft([[1.42, 0.054, 0.056, SKIN, -0.004], [1.5, 0.05, 0.053, SKIN, 0.002], [1.53, 0.052, 0.056, SKIN, 0.006]], { sides: 16 }),
    // Chin to crown
    loft(
      [
        [1.478, 0.008, 0.01, SKIN, 0.055], [1.484, 0.034, 0.038, SKIN, 0.042], [1.505, 0.055, 0.066, SKIN, 0.022], [1.535, 0.068, 0.082, SKIN, 0.01],
        [1.565, 0.074, 0.089, skinShade, 0.004], [1.6, 0.077, 0.093, skinShade, 0], [1.64, 0.076, 0.092, skinShade, -0.003],
        [1.68, 0.066, 0.08, HAIR, -0.005], [1.7, 0.03, 0.036, HAIR, -0.005],
      ],
      { sides: 24 }
    ),
    ball([0.0105, 0.02, 0.013], [0, 1.578, 0.096], SKIN, -0.3),
    ball([0.015, 0.009, 0.01], [0, 1.564, 0.097], SKIN),
    ball([0.023, 0.0045, 0.008], [0, 1.535, 0.0885], 0x8a4f40),
  ];
  for (const side of [-1, 1]) {
    parts.push(
      ball([0.012, 0.0068, 0.006], [side * 0.03, 1.6, 0.0855], 0xf2efe8),
      ball([0.0058, 0.0062, 0.004], [side * 0.03, 1.6, 0.0905], 0x20150e),
      ball([0.0165, 0.0036, 0.006], [side * 0.031, 1.6155, 0.086], HAIR),
      ball([0.009, 0.021, 0.014], [side * 0.079, 1.585, -0.004], SKIN)
    );
  }
  // Safety helmet with a peak and a raised ridge
  parts.push(
    loft(
      [
        [1.626, 0.09, 0.107, 0xc9cac6, -0.002], [1.628, 0.103, 0.12, HELMET, -0.002], [1.637, 0.101, 0.118, HELMET, -0.002],
        [1.664, 0.097, 0.114, HELMET, -0.003], [1.7, 0.085, 0.1, HELMET, -0.004], [1.728, 0.06, 0.072, HELMET, -0.005],
        [1.742, 0.028, 0.034, HELMET, -0.005], [1.745, 0.001, 0.001, HELMET, -0.005],
      ],
      { sides: 28 }
    ),
    ball([0.078, 0.007, 0.055], [0, 1.632, 0.103], HELMET, 0.16),
    ball([0.014, 0.03, 0.094], [0, 1.717, -0.005], HELMET)
  );
  return mergeGeometries(parts);
}

const limb = {
  upperArm: (vest) =>
    mergeGeometries([
      // Rounded over the shoulder joint, then a sleeve with one reflective band
      loft([[0.046, 0.008, 0.01, vest, -0.002], [0.04, 0.03, 0.034, vest, -0.002], [0.022, 0.047, 0.053, vest, -0.001], [-0.01, 0.055, 0.063, vest],
        [-0.06, 0.056, 0.062, vest], [-0.12, 0.053, 0.057, vest], [-0.123, 0.0545, 0.0585, BAND], [-0.163, 0.052, 0.056, BAND],
        [-0.166, 0.05, 0.054, vest], [-0.25, 0.045, 0.048, vest], [-0.29, 0.037, 0.039, vest]], { sides: 18 }),
    ]),
  forearm: (vest) =>
    mergeGeometries([
      ball([0.045, 0.046, 0.048], [0, 0, 0], vest),
      loft([[0.01, 0.043, 0.046, vest], [-0.07, 0.045, 0.048, vest], [-0.17, 0.038, 0.04, vest], [-0.2, 0.037, 0.038, vest],
        [-0.204, 0.039, 0.04, GLOVES], [-0.235, 0.034, 0.037, GLOVES], [-0.245, 0.028, 0.034, GLOVES]], { sides: 16 }),
      // Relaxed hand: palm, curled fingers and thumb
      ball([0.022, 0.047, 0.041], [0, -0.275, 0.004], GLOVES),
      ...[-0.026, -0.009, 0.008, 0.025].map((z, i) => ball([0.0105, 0.037, 0.0098], [0, -0.332 + Math.abs(i - 1.4) * 0.006, z + 0.008], GLOVES, 0.25)),
      ball([0.0115, 0.032, 0.012], [0, -0.283, 0.05], GLOVES, 0.6),
    ]),
  thigh: () =>
    loft([[0.05, 0.05, 0.06, TROUSERS], [0.01, 0.088, 0.1, TROUSERS], [-0.08, 0.092, 0.102, TROUSERS], [-0.2, 0.079, 0.087, TROUSERS],
      [-0.33, 0.063, 0.069, TROUSERS, 0.003], [-0.4, 0.059, 0.065, TROUSERS, 0.005], [-0.45, 0.035, 0.04, TROUSERS]], { sides: 18 }),
  shin: () =>
    mergeGeometries([
      ball([0.06, 0.064, 0.066], [0, 0, 0.004], TROUSERS),
      // Trouser leg, loose over the boot
      loft([[0.01, 0.057, 0.062, TROUSERS], [-0.1, 0.061, 0.069, TROUSERS, -0.008], [-0.2, 0.056, 0.063, TROUSERS, -0.006],
        [-0.285, 0.059, 0.065, TROUSERS, -0.003], [-0.3, 0.063, 0.069, TROUSERS, -0.002], [-0.306, 0.045, 0.05, TROUSERS]], { sides: 18 }),
      loft([[-0.27, 0.047, 0.052, BOOTS], [-0.35, 0.045, 0.053, BOOTS, 0.002], [-0.4, 0.046, 0.07, BOOTS, 0.014]], { sides: 16 }),
      loft([[-0.35, 0.02, 0.04, BOOTS, 0.012], [-0.368, 0.044, 0.082, BOOTS, 0.03], [-0.395, 0.051, 0.122, BOOTS, 0.045],
        [-0.424, 0.053, 0.132, BOOTS, 0.047], [-0.427, 0.057, 0.138, SOLE, 0.047], [-0.448, 0.056, 0.136, SOLE, 0.047], [-0.45, 0.02, 0.06, SOLE, 0.047]],
        { sides: 22, square: 0.85 }),
    ]),
};

const torsos = new Map();
const upperArms = new Map();
const forearms = new Map();
let shared = null;
const cached = (store, key, create) => {
  if (!store.has(key)) store.set(key, create(key));
  return store.get(key);
};

/** A jointed person whose feet are at the origin, facing +z */
export function createPerson(vest) {
  shared ??= { head: createHead(), thigh: limb.thigh(), shin: limb.shin() };
  const group = new THREE.Group();
  // Everything above the hips leans and bobs together
  const hips = new THREE.Group();
  hips.position.y = HIP_HEIGHT;
  const chest = new THREE.Group();
  hips.add(chest);
  group.add(hips);
  const add = (parent, geometry, x, y) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, 0);
    mesh.castShadow = true;
    parent.add(mesh);
    return mesh;
  };
  add(chest, cached(torsos, vest, createTorso), 0, -HIP_HEIGHT);
  // The head turns around the neck
  const neck = new THREE.Group();
  neck.position.y = 1.45 - HIP_HEIGHT;
  chest.add(neck);
  add(neck, shared.head, 0, -1.45);
  const arms = [1, -1].map((side) => {
    const upper = add(chest, cached(upperArms, vest, limb.upperArm), side * 0.186, 1.352 - HIP_HEIGHT);
    upper.rotation.z = side * 0.17;
    return { upper, lower: add(upper, cached(forearms, vest, limb.forearm), 0, -0.28) };
  });
  const legs = [1, -1].map((side) => {
    const upper = add(hips, shared.thigh, side * 0.088, 0);
    return { upper, lower: add(upper, shared.shin, 0, -THIGH) };
  });
  return { group, hips, chest, neck, arms, legs, stride: 0, gait: 0, crouch: 0, time: Math.random() * 10 };
}

/** Walks, stands breathing, or crouches with busy hands */
export function animatePerson(person, dt, speed, working) {
  const { hips, chest, neck, arms, legs } = person;
  const ease = Math.min(1, dt * 9);
  person.time += dt;
  person.stride += speed * dt * 2.5;
  person.gait += (Math.min(1, speed / 2.2) - person.gait) * ease;
  person.crouch += ((working && speed < 0.5 ? 1 : 0) - person.crouch) * Math.min(1, dt * 5);
  const { gait, crouch, stride, time } = person;
  const breath = Math.sin(time * 1.7);

  let lowest = 0;
  legs.forEach(({ upper, lower }, index) => {
    const phase = stride + index * Math.PI;
    const hip = -Math.sin(phase) * 0.55 * gait - 0.06 * gait;
    // The knee folds while the foot travels forward
    const knee = (0.12 + 0.85 * Math.max(0, Math.cos(phase))) * gait;
    // Crouching puts one foot ahead of the other
    upper.rotation.x = hip + (index ? -1.25 : -0.55) * crouch;
    lower.rotation.x = knee + (index ? 1.55 : 1.75) * crouch;
    const reach = THIGH * Math.cos(upper.rotation.x) + SHIN * Math.cos(upper.rotation.x + lower.rotation.x);
    lowest = Math.max(lowest, reach);
  });
  // Lowers the hips until the longer leg touches the ground
  hips.position.y = HIP_HEIGHT - (THIGH + SHIN - lowest);

  arms.forEach(({ upper, lower }, index) => {
    const swing = Math.sin(stride + index * Math.PI) * 0.5 * gait;
    const busy = Math.sin(time * 7 + index * 2.2) * 0.16;
    upper.rotation.x = swing * (1 - crouch) + (-0.85 + busy) * crouch + breath * 0.012;
    lower.rotation.x = (-0.18 - 0.4 * gait - Math.max(0, -swing) * 0.5) * (1 - crouch) + (-0.75 - busy * 1.5) * crouch;
  });
  chest.rotation.x = 0.07 * gait + 0.38 * crouch;
  chest.rotation.y = Math.sin(stride) * 0.09 * gait;
  chest.scale.z = 1 + breath * 0.008;
  neck.rotation.x = -chest.rotation.x * 0.4;
  neck.rotation.y = -chest.rotation.y + Math.sin(time * 0.45) * Math.sin(time * 0.23) * 0.5 * (1 - gait) * (1 - crouch);
}
