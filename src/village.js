import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { addSnow, createRandom, getBarkTexture, getPlankTexture, getRoofTexture, getStrawTexture } from './materials.js';

const WALL_COLORS = [0xb08a5b, 0xc7b08a, 0x8fa58a, 0xa9b7bd, 0xc98f6b];
const ROOF_COLORS = [0x9c4a36, 0x85604c, 0x8f979c, 0xa8683f];
const WOOD = 0x6b503a;
const TRIM = 0xd8cdb8;
const ROOF_RISE = 1.55;

const textured = (map, roughness) => new THREE.MeshStandardMaterial({ map, bumpMap: map, bumpScale: 1.5, roughness, vertexColors: true });
const materials = {
  wood: textured(getPlankTexture(), 0.9),
  pole: textured(getBarkTexture(), 0.95),
  roof: textured(getRoofTexture(), 0.62),
  hay: textured(getStrawTexture(), 1),
  glow: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.25, emissive: 0xffa53d, emissiveIntensity: 0.6 }),
};
addSnow(materials.roof, 0.9, 0.4, 0.8);
addSnow(materials.hay, 0.8, 0.2, 0.8);
addSnow(materials.wood, 0.7, 0.7, 0.95);

// Meters covered by one texture tile
const TILE = { wood: 1.5, roof: 2.4, hay: 1, glow: 1 };

/** Box with the texture at its real size on every side */
function createBox(width, height, depth, tile, shift) {
  const geometry = new THREE.BoxGeometry(width, height, depth);
  const { uv } = geometry.attributes;
  const faces = [[depth, height], [depth, height], [width, depth], [width, depth], [width, height], [width, height]];
  for (let i = 0; i < uv.count; i++) {
    const [u, v] = faces[Math.floor(i / 4)];
    // Boards on tall thin posts run upward
    const upright = v > u * 3;
    const a = (uv.getX(i) * u) / tile + shift;
    const b = (uv.getY(i) * v) / tile + shift;
    uv.setXY(i, upright ? b : a, upright ? a : b);
  }
  return geometry;
}

/** Rounded haystack, a little lumpy */
function createHay(radius, height) {
  const profile = [[1, 0], [1.06, 0.2], [0.95, 0.45], [0.7, 0.72], [0.36, 0.92], [0.001, 1]];
  const geometry = new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x * radius, y * height)), 14);
  const { position, uv } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    const angle = Math.atan2(position.getZ(i), position.getX(i));
    const lump = 1 + 0.06 * Math.sin(angle * 3 + 1) + 0.04 * Math.sin(angle * 5 + position.getY(i) * 3);
    position.setX(i, position.getX(i) * lump);
    position.setZ(i, position.getZ(i) * lump);
    uv.setXY(i, uv.getX(i) * 6, uv.getY(i) * 2);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Stilt houses, fences and haystacks beside the trail, merged into one mesh per material.
 * Returns the meshes, plus house spots for collisions and tree clearing.
 */
export function createVillage({ from, to, side }, { place, rand }) {
  const parts = { wood: [], pole: [], roof: [], hay: [], glow: [] };
  const houses = [];
  const anchor = new THREE.Object3D();
  const piece = new THREE.Object3D();
  const detail = createRandom(from * 13 + side * 7 + 400);
  const tint = new THREE.Color();
  anchor.add(piece);

  const addGeometry = (kind, geometry, [x, y, z], color, [turnX, turnY, turnZ] = [0, 0, 0], darkFoot = 1) => {
    piece.position.set(x, y, z);
    piece.rotation.set(turnX, turnY, turnZ);
    anchor.updateMatrixWorld(true);
    tint.setHex(color).multiplyScalar(0.92 + detail() * 0.16);
    geometry.computeBoundingBox();
    const { min, max } = geometry.boundingBox;
    const { position } = geometry.attributes;
    const colors = [];
    for (let i = 0; i < position.count; i++) {
      // Splashed mud darkens the foot of a wall
      const shade = darkFoot + (1 - darkFoot) * ((position.getY(i) - min.y) / (max.y - min.y || 1));
      colors.push(tint.r * shade, tint.g * shade, tint.b * shade);
    }
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.applyMatrix4(piece.matrixWorld);
    parts[kind].push(geometry.index ? geometry.toNonIndexed() : geometry);
  };
  const add = (kind, spot, [width, height, depth], color, turn, darkFoot) =>
    addGeometry(kind, createBox(width, height, depth, TILE[kind], detail()), spot, color, turn, darkFoot);

  /** Window on the front (x) or a side (z) wall, `out` is the direction it faces */
  const addWindow = (spot, out, alongZ) => {
    const at = (push, across, up) =>
      alongZ ? [spot[0] + push * out, spot[1] + up, spot[2] + across] : [spot[0] + across, spot[1] + up, spot[2] + push * out];
    const size = (thick, wide, high) => (alongZ ? [thick, high, wide] : [wide, high, thick]);
    add('glow', at(0, 0, 0), size(0.05, 0.72, 0.8), 0xffd58a);
    for (const end of [-1, 1]) {
      add('wood', at(0.03, end * 0.4, 0), size(0.1, 0.09, 0.98), TRIM);
      add('wood', at(0.03, 0, end * 0.44), size(0.1, 0.89, 0.09), TRIM);
      add('wood', at(0.05, end * 0.62, 0), size(0.05, 0.34, 0.9), 0x5f7a68);
    }
    add('wood', at(0.03, 0, 0), size(0.07, 0.045, 0.8), TRIM);
    add('wood', at(0.03, 0, 0.06), size(0.07, 0.72, 0.045), TRIM);
    add('wood', at(0.09, 0, -0.5), size(0.2, 1.02, 0.05), TRIM);
  };

  for (let z = from; z <= to; z += 9) {
    const width = 4.4 + rand() * 1.2;
    const depth = 3.8 + rand() * 0.8;
    const spot = place(z, side, 5.6 + rand() * 1.5);
    const corners = [-1, 1].flatMap((a) => [-1, 1].map((b) => [a * (depth / 2 - 0.2), b * (width / 2 - 0.2)]));
    anchor.position.set(spot.x, 0, spot.z);
    // Local x points toward the trail
    anchor.rotation.y = spot.heading + (side > 0 ? Math.PI : 0);
    anchor.updateMatrixWorld(true);
    const grounds = corners.map(([x, cornerZ]) => {
      const corner = new THREE.Vector3(x, 0, cornerZ).applyMatrix4(anchor.matrixWorld);
      return spot.heightAt(corner.x, corner.z);
    });
    const floor = Math.max(...grounds) + 0.6;
    const wall = WALL_COLORS[Math.floor(rand() * WALL_COLORS.length)];
    const front = depth / 2;
    const porch = front + 0.98;

    corners.forEach(([x, cornerZ], index) => {
      const height = floor - grounds[index] + 0.4;
      add('wood', [x, floor - height / 2, cornerZ], [0.2, height, 0.2], WOOD, undefined, 0.6);
      add('wood', [x, grounds[index] + 0.04, cornerZ], [0.42, 0.24, 0.42], 0x8b877e);
    });
    add('wood', [0.45, floor, 0], [depth + 1.1, 0.12, width + 0.3], 0x8a6a4c);
    for (const end of [-1, 1]) add('wood', [0.45, floor - 0.14, end * (width / 2 - 0.2)], [depth + 1, 0.16, 0.14], WOOD);
    add('wood', [0, floor + 1.2, 0], [depth, 2.3, width], wall, undefined, 0.68);
    for (const [x, cornerZ] of corners) {
      add('wood', [Math.sign(x) * front, floor + 1.2, Math.sign(cornerZ) * (width / 2)], [0.14, 2.3, 0.14], TRIM, undefined, 0.75);
    }

    // Two sheets of roofing with wooden gables, edge boards and a ridge cap
    const roofColor = ROOF_COLORS[Math.floor(rand() * ROOF_COLORS.length)];
    const half = (depth + 1.9) / 2;
    const tilt = Math.atan2(ROOF_RISE, half);
    const sheet = Math.hypot(half, ROOF_RISE) + 0.12;
    const eaves = floor + 2.3;
    for (const end of [-1, 1]) {
      const middle = [0.25 + (end * half) / 2, eaves + ROOF_RISE / 2, 0];
      add('roof', middle, [sheet, 0.05, width + 1.1], roofColor, [0, 0, -end * tilt]);
      for (const edge of [-1, 1]) {
        add('wood', [middle[0], middle[1] - 0.07, edge * (width / 2 + 0.52)], [sheet, 0.15, 0.05], TRIM, [0, 0, -end * tilt]);
      }
      const gable = half - 0.3;
      const peak = (ROOF_RISE * gable) / half;
      const triangle = new THREE.ExtrudeGeometry(
        new THREE.Shape([new THREE.Vector2(-gable, 0), new THREE.Vector2(gable, 0), new THREE.Vector2(0, peak)]),
        { depth: 0.08, bevelEnabled: false }
      );
      const { uv } = triangle.attributes;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / TILE.wood, uv.getY(i) / TILE.wood);
      addGeometry('wood', triangle, [0.25, eaves + 0.02, end * (width / 2 - 0.04) - 0.04], wall);
    }
    add('roof', [0.25, eaves + ROOF_RISE + 0.03, 0], [0.34, 0.07, width + 1.14], roofColor);

    add('wood', [front, floor + 0.98, 0], [0.1, 1.85, 0.85], 0x5b3d27);
    add('wood', [front + 0.03, floor + 1.95, 0], [0.12, 0.1, 1.08], TRIM);
    for (const end of [-1, 1]) {
      add('wood', [front + 0.03, floor + 0.98, end * 0.48], [0.12, 1.9, 0.1], TRIM);
      addWindow([front + 0.02, floor + 1.35, end * width * 0.32], 1, true);
      addWindow([0, floor + 1.35, end * (width / 2 + 0.02)], end, false);
      add('wood', [porch - 0.06, floor + 1.15, end * width * 0.47], [0.12, 2.3, 0.12], WOOD);
      // Porch rail, open in the middle for the stairs
      const open = 0.62;
      const length = width * 0.47 - open;
      const middle = end * (open + length / 2);
      for (const up of [0.22, 0.82]) add('wood', [porch - 0.06, floor + up, middle], [0.07, 0.07, length], WOOD);
      for (let t = 0; t <= length; t += 0.3) add('wood', [porch - 0.06, floor + 0.5, end * (open + t)], [0.045, 0.66, 0.045], WOOD);
    }
    add('wood', [porch - 0.06, floor + 2.24, 0], [0.12, 0.13, width * 0.98], WOOD);

    const foot = new THREE.Vector3(porch + 0.7, 0, 0).applyMatrix4(anchor.matrixWorld);
    const drop = Math.max(0.3, floor - spot.heightAt(foot.x, foot.z));
    const steps = Math.min(9, Math.ceil(drop / 0.24));
    for (let step = 1; step < steps; step++) {
      add('wood', [porch + step * 0.22, floor - (drop * step) / steps, 0], [0.28, 0.05, 1], 0x8a6a4c);
    }
    const run = steps * 0.22;
    for (const end of [-1, 1]) {
      add('wood', [porch + run / 2, floor - drop / 2, end * 0.5], [Math.hypot(run, drop), 0.16, 0.06], WOOD, [0, 0, -Math.atan2(drop, run)]);
    }

    if (rand() < 0.7) {
      const hay = new THREE.Vector3(0, 0, width / 2 + 1.7).applyMatrix4(anchor.matrixWorld);
      addGeometry('hay', createHay(0.95, 1.75), [0, spot.heightAt(hay.x, hay.z) - 0.1, width / 2 + 1.7], 0xc9a24b, undefined, 0.7);
    }
    houses.push({ x: spot.x, z: spot.z, y: floor + 1, heading: anchor.rotation.y, half: [depth / 2, 1.8, width / 2] });
  }

  // Hand-made fence between the yards and the trail: nothing is quite straight
  for (let z = from - 3; z <= to + 3; z += 1.5) {
    const post = place(z, side, 1.3);
    const next = place(z + 1.5, side, 1.3);
    const ground = post.heightAt(post.x, post.z);
    const rise = next.heightAt(next.x, next.z) - ground;
    const gapX = next.x - post.x;
    const gapZ = next.z - post.z;
    const span = Math.hypot(gapX, gapZ);
    anchor.position.set(post.x, 0, post.z);
    anchor.rotation.y = Math.atan2(gapX, gapZ);
    const lean = () => (detail() - 0.5) * 0.14;
    const pole = (length, radius) => new THREE.CylinderGeometry(radius * 0.8, radius, length, 6);
    addGeometry('pole', pole(1.15 + detail() * 0.2, 0.075), [0, ground + 0.42, 0], 0x86684a, [lean(), 0, lean()], 0.65);
    for (const up of [0.4, 0.78]) {
      const length = Math.hypot(span, rise) + 0.2;
      addGeometry('pole', pole(length, 0.045), [0.05, ground + up + rise / 2 + lean() * 0.3, span / 2], 0x94755a, [Math.PI / 2 - Math.atan2(rise, span), 0, lean() * 0.3]);
    }
  }

  const meshes = Object.entries(parts).filter(([, list]) => list.length).map(([kind, list]) => {
    const mesh = new THREE.Mesh(mergeGeometries(list), materials[kind]);
    mesh.castShadow = kind !== 'glow';
    mesh.receiveShadow = true;
    return mesh;
  });
  return { meshes, houses };
}
