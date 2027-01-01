import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { windTime } from './foliage.js';
import { addSnow, getPlankTexture, getRockTexture, patchShader } from './materials.js';

// Scenery of an offroad event in Indonesia: temple gates, flags, banners and warning signs

const RED = 0xce1126;
const WHITE = 0xf7f4ee;
const BANNER_COLORS = [RED, 0xf4b81c, 0x1f8a4c, 0x2166b0, WHITE];
const GATE_INNER = 4.9;
const GATE_HEIGHT = 5.9;
export const START_GATE_Z = 27;

const brickMaterial = new THREE.MeshStandardMaterial({ map: getRockTexture(), bumpMap: getRockTexture(), bumpScale: 1.5, roughness: 0.95, vertexColors: true });
addSnow(brickMaterial, 0.85, 0.5, 0.9);
const poleMaterial = new THREE.MeshStandardMaterial({ map: getPlankTexture(), roughness: 0.9 });
const clothMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
// Cloth swings more the further it is from its pole
patchShader(clothMaterial, 'cloth', (shader) => {
  shader.uniforms.windTime = windTime;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nuniform float windTime;')
    .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      #ifdef USE_INSTANCING
        float flap = windTime * 5.0 + instanceMatrix[3].x + instanceMatrix[3].z * 1.7;
        transformed.z += (sin(position.x * 4.5 - flap) + 0.4 * sin(position.x * 9.0 - flap * 1.7 + position.y * 2.0)) * 0.13 * min(1.0, position.x);
        transformed.y -= 0.07 * position.x * position.x;
      #endif`
    );
});
const buntingMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });

const poleGeometry = new THREE.CylinderGeometry(0.035, 0.05, 1, 6).translate(0, 0.5, 0);

function paint(geometry, pickColor) {
  const plain = geometry.index ? geometry.toNonIndexed() : geometry;
  const { position } = plain.attributes;
  const colors = [];
  const color = new THREE.Color();
  for (let i = 0; i < position.count; i += 3) {
    const y = (position.getY(i) + position.getY(i + 1) + position.getY(i + 2)) / 3;
    color.setHex(pickColor(y));
    for (let k = 0; k < 3; k++) colors.push(color.r, color.g, color.b);
  }
  plain.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return plain;
}

/** Board or cloth with text on both sides */
const signMaterials = new Map();
function getSignMaterial(key, width, height, draw) {
  if (signMaterials.has(key)) return signMaterials.get(key);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  draw(context, width, height);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const material = new THREE.MeshStandardMaterial({ map, roughness: 0.8 });
  signMaterials.set(key, material);
  return material;
}

const getBannerMaterial = (small, large) =>
  getSignMaterial(`banner:${small}:${large}`, 1024, 176, (context, width, height) => {
    context.fillStyle = '#ce1126';
    context.fillRect(0, 0, width, height);
    context.fillStyle = '#f7f4ee';
    context.fillRect(0, height * 0.36, width, height * 0.64);
    context.font = 'bold 42px Segoe UI, sans-serif';
    context.fillText(small, width / 2, height * 0.19, width - 60);
    context.fillStyle = '#b00e20';
    context.font = '900 84px Segoe UI, sans-serif';
    context.fillText(large, width / 2, height * 0.7, width - 50);
  });

const getWarningMaterial = (text) =>
  getSignMaterial(`warning:${text}`, 384, 208, (context, width, height) => {
    context.fillStyle = '#f6c21c';
    context.fillRect(0, 0, width, height);
    context.strokeStyle = '#16181b';
    context.lineWidth = 12;
    context.strokeRect(12, 12, width - 24, height - 24);
    context.fillStyle = '#16181b';
    context.font = '900 62px Segoe UI, sans-serif';
    context.fillText('AWAS!', width / 2, 70);
    context.font = 'bold 48px Segoe UI, sans-serif';
    context.fillText(text, width / 2, 142, width - 50);
  });

/** One half of a split temple gate: stacked tiers with a straight inner side */
function createGateHalf(side) {
  const parts = [];
  const add = (width, height, depth, bottom, color, out = 0) => {
    const box = new THREE.BoxGeometry(width, height, depth);
    box.translate(side * (GATE_INNER + width / 2 - out), bottom + height / 2, 0);
    parts.push(paint(box, () => color));
  };
  const brick = 0xb5573b;
  const stone = 0xcfc3ad;
  add(1.9, 1.6, 1.5, -1, 0x8d8579, 0.05);
  let bottom = 0.6;
  for (const [width, height, depth] of [[1.55, 1.9, 1.05], [1.3, 1.05, 0.9], [1.02, 0.8, 0.76], [0.74, 0.6, 0.6], [0.46, 0.45, 0.44]]) {
    add(width, height, depth, bottom, brick);
    add(width + 0.16, 0.13, depth + 0.16, bottom + height - 0.05, stone);
    // Ear at the outer corner of every tier
    add(0.16, 0.28, 0.16, bottom + height + 0.06, stone, -(width - 0.16));
    bottom += height;
  }
  add(0.2, 0.5, 0.2, bottom, stone);
  return mergeGeometries(parts);
}

/** Warnings that matter when planning a line, each a few meters ahead of its obstacle */
function listWarnings(map) {
  const ahead = (from, text, gap = 7) => ({ z: from - gap, text });
  return [
    ...map.ledges.map(({ from, tilt = 0, dropSide }) => ahead(from, tilt > 0.2 ? 'JALAN MIRING' : dropSide === 0 ? 'KIRI KANAN JURANG' : 'JURANG')),
    ...map.bridges.map(({ z, length }) => ahead(z - length / 2, 'JEMBATAN SEMPIT', 5)),
    ...map.rivers.map(({ z, half }) => ahead(z - half, 'ARUS DERAS', 1)),
    ...map.mudTraps.map(({ from }) => ahead(from, 'LUMPUR DALAM')),
  ].filter(({ z }) => z > START_GATE_Z + 4).sort((a, b) => a.z - b.z);
}

/**
 * place(z, offset) gives a spot beside the trail; houses come from the villages.
 * Returns meshes, flags to draw in batches, and solid boxes for the gates.
 */
export function createEventScenery(map, { place, heightAt, houses, isFree }) {
  const meshes = [];
  const walls = [];
  const poles = [];
  const flags = [];
  const banners = [];
  const bunting = [];
  const dummy = new THREE.Object3D();
  const noColor = new THREE.Color(0xffffff);

  const addPole = (x, y, z, height, color = 0xe9e4d8, thick = 1) => {
    dummy.position.set(x, y - 0.3, z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(thick, height + 0.3, thick);
    dummy.updateMatrix();
    poles.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(color) });
  };
  const addCloth = (list, x, y, z, yaw, scale, color = noColor) => {
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.setScalar(scale);
    dummy.updateMatrix();
    list.push({ matrix: dummy.matrix.clone(), color });
  };
  /** Red and white flag; it flies roughly across the trail so drivers see its full face */
  const addFlag = (x, z, height, scale, heading) => {
    const y = heightAt(x, z);
    addPole(x, y, z, height);
    addCloth(flags, x, y + height, z, heading + 0.5, scale);
  };

  const addGate = (z, small, large) => {
    const { x, heading } = place(z, 0);
    const lane = heightAt(x, z);
    for (const side of [-1, 1]) {
      const spot = place(z, side * (GATE_INNER + 0.8));
      const ground = heightAt(spot.x, spot.z);
      const half = new THREE.Mesh(createGateHalf(side), brickMaterial);
      half.position.set(x, ground, z);
      half.rotation.y = heading;
      half.castShadow = half.receiveShadow = true;
      meshes.push(half);
      walls.push({ x: spot.x, y: ground + 2.4, z: spot.z, heading, half: [0.78, 2.6, 0.55] });
      for (const out of [2.3, 3.2]) {
        const flag = place(z, side * (GATE_INNER + out));
        addFlag(flag.x, flag.z, 5.2, 1.25, heading);
      }
    }
    const banner = new THREE.Mesh(new THREE.BoxGeometry(GATE_INNER * 2 + 0.5, 1.7, 0.07), getBannerMaterial(small, large));
    banner.position.set(x, lane + GATE_HEIGHT - 1.3, z);
    banner.rotation.y = heading;
    banner.castShadow = true;
    meshes.push(banner);
  };

  /** String of small pennants across the lane */
  const addBunting = (z) => {
    const reach = map.halfWidth(z) + 1.3;
    const ends = [-1, 1].map((side) => {
      const spot = place(z, side * reach);
      const y = heightAt(spot.x, spot.z);
      addPole(spot.x, y, spot.z, 5, 0xb98d58, 1.5);
      return new THREE.Vector3(spot.x, y + 4.9, spot.z);
    });
    const count = Math.round(ends[0].distanceTo(ends[1]) / 0.42);
    const at = (t) => ends[0].clone().lerp(ends[1], t).setY(THREE.MathUtils.lerp(ends[0].y, ends[1].y, t) - 2.2 * t * (1 - t));
    for (let i = 0; i < count; i++) {
      const [left, right] = [at(i / count), at((i + 0.8) / count)];
      const tip = left.clone().lerp(right, 0.5);
      tip.y -= 0.42;
      const geometry = new THREE.BufferGeometry().setFromPoints([left, right, tip]);
      geometry.computeVertexNormals();
      bunting.push(paint(geometry, () => (i % 2 ? WHITE : RED)));
    }
  };

  addGate(START_GATE_Z, 'SELAMAT DATANG DI', 'OFFROAD INDONESIA');
  addGate(map.finishZ, 'FINISH · OFFROAD INDONESIA', 'MERDEKA! ANDA TANGGUH');
  const { z: restZ } = map.restArea;
  for (const z of [restZ - 8, restZ + 8, map.finishZ - 7]) addBunting(z);

  // Tall event banners line the way to both gates
  let shade = 0;
  for (const base of [START_GATE_Z - 7.5, map.finishZ - 11]) {
    for (let step = 0; step < 3; step++) {
      for (const side of [-1, 1]) {
        const z = base + step * 2.5;
        const spot = place(z, side * (map.halfWidth(z) + 0.75));
        const y = heightAt(spot.x, spot.z);
        addPole(spot.x, y, spot.z, 4.6, 0xb98d58);
        addCloth(banners, spot.x, y + 4.6, spot.z, spot.heading + 0.4, 1, new THREE.Color(BANNER_COLORS[shade++ % BANNER_COLORS.length]));
      }
    }
  }

  for (const { x, z, heading, half } of houses) {
    const [front, , wide] = half;
    const [ahead, along] = [front + 1.9, wide + 0.3];
    addFlag(x + Math.cos(heading) * ahead + Math.sin(heading) * along, z - Math.sin(heading) * ahead + Math.cos(heading) * along, 4.4, 1, heading);
  }

  let side = 1;
  for (let z = 48; z < map.finishZ - 16; z += 34) {
    const { amount, dropSide } = map.ledge(z);
    if ((amount > 0 && dropSide === 0) || !isFree(z)) continue;
    side = amount > 0 ? -dropSide : -side;
    const spot = place(z, side * (map.halfWidth(z) + 0.8));
    addFlag(spot.x, spot.z, 3.4, 0.85, spot.heading);
  }

  const boards = new Map();
  let lastZ = -100;
  for (const { z, text } of listWarnings(map)) {
    // Signs need a little room between them, or nobody can read either
    if (z - lastZ < 5 || !isFree(z)) continue;
    lastZ = z;
    const { amount, dropSide } = map.ledge(z);
    const spot = place(z, (amount > 0 && dropSide ? -dropSide : 1) * (map.halfWidth(z) + 0.75));
    const y = heightAt(spot.x, spot.z);
    addPole(spot.x, y, spot.z, 1.5, 0x8a6a4a, 1.6);
    const board = new THREE.BoxGeometry(1.25, 0.68, 0.06).rotateY(spot.heading).translate(spot.x, y + 1.6, spot.z);
    if (!boards.has(text)) boards.set(text, []);
    boards.get(text).push(board);
  }
  for (const [text, list] of boards) {
    const mesh = new THREE.Mesh(mergeGeometries(list), getWarningMaterial(text));
    mesh.castShadow = true;
    meshes.push(mesh);
  }

  meshes.push(new THREE.Mesh(mergeGeometries(bunting), buntingMaterial));
  const flagGeometry = paint(new THREE.PlaneGeometry(1.5, 1, 9, 2).translate(0.75, -0.5, 0), (y) => (y > -0.5 ? RED : WHITE));
  const bannerGeometry = paint(new THREE.PlaneGeometry(0.72, 3.3, 3, 8).translate(0.36, -1.65, 0), () => 0xffffff);
  return {
    meshes,
    walls,
    batches: [
      { geometry: poleGeometry.clone(), material: poleMaterial, instances: poles },
      { geometry: flagGeometry, material: clothMaterial, instances: flags },
      { geometry: bannerGeometry, material: clothMaterial, instances: banners },
    ],
  };
}
