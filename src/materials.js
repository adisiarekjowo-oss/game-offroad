import * as THREE from 'three';
import { renderer } from './scene.js';

export const snowCover = { value: 0 };

/** Small repeatable generator, so looks never disturb the map's own random sequence */
export function createRandom(seed) {
  let value = (Math.abs(Math.floor(seed)) % 2147483646) + 1;
  return () => {
    value = (value * 16807) % 2147483647;
    return (value - 1) / 2147483646;
  };
}

/** Adds a shader change on top of earlier ones; the key keeps differently patched programs apart */
export function patchShader(material, key, patch) {
  const patches = (material.userData.patches ??= []);
  patches.push({ key, patch });
  material.onBeforeCompile = (shader) => patches.forEach((item) => item.patch(shader));
  material.customProgramCacheKey = () => patches.map((item) => item.key).join('|');
}

/** Whitens the upward-facing parts of a material while it snows */
export function addSnow(material, amount, minUp, maxUp) {
  const settings = { value: new THREE.Vector3(amount, minUp, maxUp) };
  patchShader(material, 'snow', (shader) => {
    shader.uniforms.snowCover = snowCover;
    shader.uniforms.snowSettings = settings;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vSnowUp;')
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
        vec3 snowNormal = objectNormal;
        #ifdef USE_INSTANCING
          snowNormal = mat3(instanceMatrix) * snowNormal;
        #endif
        vSnowUp = normalize(mat3(modelMatrix) * snowNormal).y;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vSnowUp;\nuniform float snowCover;\nuniform vec3 snowSettings;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float snow = snowCover * snowSettings.x * smoothstep(snowSettings.y, snowSettings.z, vSnowUp);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.82, 0.87, 0.93), snow);`
      );
  });
}

/** Breaks up the repeating ground texture with a much larger copy of itself */
function addMacroVariation(material) {
  patchShader(material, 'macro', (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
      float macro = texture2D(map, vMapUv.yx * 0.13 + 0.37).g;
      diffuseColor.rgb *= 0.62 + 0.5 * macro;`
    );
  });
}

const smooth = (t) => t * t * (3 - 2 * t);

/** Seamless value noise, 0 to 1, with its own number of cells across and down */
function tileNoise(size, cellsX, cellsY, random) {
  const grid = Float32Array.from({ length: cellsX * cellsY }, random);
  const field = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const gy = (y / size) * cellsY;
    const y0 = Math.floor(gy);
    const y1 = (y0 + 1) % cellsY;
    const ty = smooth(gy - y0);
    for (let x = 0; x < size; x++) {
      const gx = (x / size) * cellsX;
      const x0 = Math.floor(gx);
      const x1 = (x0 + 1) % cellsX;
      const tx = smooth(gx - x0);
      const top = grid[y0 * cellsX + x0] * (1 - tx) + grid[y0 * cellsX + x1] * tx;
      const bottom = grid[y1 * cellsX + x0] * (1 - tx) + grid[y1 * cellsX + x1] * tx;
      field[y * size + x] = top * (1 - ty) + bottom * ty;
    }
  }
  return field;
}

function layeredNoise(size, layers, random) {
  const total = new Float32Array(size * size);
  for (const [cellsX, cellsY, weight] of layers) {
    const field = tileNoise(size, cellsX, cellsY, random);
    for (let i = 0; i < total.length; i++) total[i] += field[i] * weight;
  }
  return total;
}

function finishTexture(texture, color) {
  if (color) texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  texture.needsUpdate = true;
  return texture;
}

const byte = (value) => Math.max(0, Math.min(255, value));

/** Builds a texture from sample(index, x, y), which returns [r, g, b] or one gray value, 0 to 255 */
function paint(size, color, sample) {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const value = sample(i, i % size, Math.floor(i / size));
    for (let c = 0; c < 3; c++) data[i * 4 + c] = byte(value.length ? value[c] : value);
    data[i * 4 + 3] = 255;
  }
  return finishTexture(new THREE.DataTexture(data, size, size), color);
}

const TERRAIN_SIZE = 512;
// stones: how many pebbles lie in one 6 m tile; grit: strength of the sand grain
const TERRAIN_LOOKS = {
  grass: { base: [226, 236, 208], stones: 50, grit: 0.16, soft: 0.34 },
  rock: { base: [236, 234, 228], stones: 620, grit: 0.16, soft: 0.34 },
  sand: { base: [246, 236, 218], stones: 150, grit: 0.13, soft: 0.16, ripple: 0.07 },
  dirt: { base: [240, 228, 210], stones: 640, grit: 0.18, soft: 0.28 },
  mud: { base: [236, 225, 210], stones: 420, grit: 0.15, soft: 0.36 },
};
const terrainTextures = new Map();

function createTerrainTextures(type) {
  if (terrainTextures.has(type)) return terrainTextures.get(type);
  const look = TERRAIN_LOOKS[type] || TERRAIN_LOOKS.dirt;
  const size = TERRAIN_SIZE;
  const random = createRandom([...type].reduce((value, char) => value * 31 + char.charCodeAt(0), 917));
  const broad = layeredNoise(size, [[4, 4, 0.3], [9, 9, 0.26], [22, 22, 0.24], [60, 60, 0.2]], random);
  const shade = new Float32Array(size * size);
  const height = new Float32Array(size * size);
  const warmth = new Float32Array(size * size);
  for (let i = 0; i < shade.length; i++) {
    const grain = random() - 0.5;
    const ripple = look.ripple
      ? Math.sin(((Math.floor(i / size) / size) * 26 + broad[i] * 2.4) * Math.PI * 2) * look.ripple
      : 0;
    shade[i] = 0.9 + grain * look.grit + (broad[i] - 0.5) * look.soft + ripple * 0.5;
    height[i] = 0.38 + grain * 0.14 + (broad[i] - 0.5) * 0.5 + ripple;
  }
  // Pebbles pressed into the ground: a lit dome with a dark rim where it meets the soil
  for (let n = 0; n < look.stones; n++) {
    const cx = random() * size;
    const cy = random() * size;
    const radius = 1.1 + random() ** 4 * 5;
    const lumps = [random() * 6.28, random() * 6.28];
    const squash = 0.65 + random() * 0.35;
    const turn = random() * Math.PI;
    const tone = 0.74 + random() * 0.26;
    const tint = (random() - 0.5) * 0.1;
    const reach = Math.ceil(radius + 2);
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        const u = (dx * Math.cos(turn) + dy * Math.sin(turn)) / radius;
        const v = (dy * Math.cos(turn) - dx * Math.sin(turn)) / (radius * squash);
        const angle = Math.atan2(v, u);
        const d = Math.hypot(u, v) * (1 + 0.16 * Math.sin(angle * 3 + lumps[0]) + 0.1 * Math.sin(angle * 5 + lumps[1]));
        if (d > 1.35) continue;
        const i = ((Math.floor(cy + dy) + size) % size) * size + ((Math.floor(cx + dx) + size) % size);
        if (d > 1) {
          shade[i] *= 0.9 + 0.1 * ((d - 1) / 0.35);
          height[i] -= 0.02;
          continue;
        }
        const dome = Math.sqrt(1 - d * d);
        shade[i] = tone * (0.8 + 0.2 * dome) + (shade[i] - 0.9) * 0.4;
        height[i] = 0.42 + dome * Math.min(0.3, radius * 0.06) + (shade[i] - tone) * 0.5;
        warmth[i] = tint;
      }
    }
  }
  const wet = type === 'mud' ? 165 : type === 'rock' ? 205 : 195;
  const textures = {
    map: paint(size, true, (i) => look.base.map((value, c) => value * Math.min(1.07, shade[i]) * (1 + warmth[i] * (1 - c)))),
    bumpMap: paint(size, false, (i) => height[i] * 255),
    roughnessMap: paint(size, false, (i) => wet + broad[i] * 50),
  };
  terrainTextures.set(type, textures);
  return textures;
}

const terrainMaterials = new Map();

/** Ground material; soft ones fade out with the alpha of the vertex colors */
export function createTerrainMaterial(type, { side = THREE.FrontSide, soft = false } = {}) {
  const key = `${type}:${side}:${soft}`;
  if (terrainMaterials.has(key)) return terrainMaterials.get(key);
  const material = new THREE.MeshStandardMaterial({
    ...createTerrainTextures(type),
    bumpScale: type === 'rock' ? 2.2 : type === 'sand' ? 1.1 : 1.6,
    roughness: type === 'mud' ? 0.9 : 0.97,
    vertexColors: true,
    transparent: soft,
    // Keeps the thin top layer clear of the coarser ground below it
    polygonOffset: soft,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    side,
  });
  addMacroVariation(material);
  // The trail ribbon is double sided and stays partly bare from traffic
  addSnow(material, side === THREE.DoubleSide ? 0.4 : 0.95, 0.45, 0.85);
  terrainMaterials.set(key, material);
  return material;
}

const lazy = (create) => {
  let made;
  return () => (made ??= create());
};

// The textures below are nearly gray, so each object's own color still shows

/** Furrowed bark, running up the trunk */
export const getBarkTexture = lazy(() => {
  const random = createRandom(41);
  const furrows = layeredNoise(128, [[9, 2, 0.5], [22, 5, 0.3], [50, 16, 0.2]], random);
  return paint(128, true, (i) => 95 + 190 * smooth(furrows[i]));
});

/** Horizontal boards, 8 to a tile, with grain, nails and dark gaps */
export const getPlankTexture = lazy(() => {
  const size = 256;
  const random = createRandom(73);
  const grain = layeredNoise(size, [[3, 64, 0.5], [8, 128, 0.5]], random);
  const boards = Array.from({ length: 8 }, () => ({ tone: 0.8 + random() * 0.2, joint: Math.floor(random() * size) }));
  return paint(size, true, (i, x, y) => {
    const { tone, joint } = boards[Math.floor(y / 32)];
    const row = y % 32;
    const fromJoint = Math.abs(x - joint);
    const gap = row < 2 || fromJoint < 1 ? 0.42 : row < 4 ? 0.8 : 1;
    const nail = (row === 9 || row === 24) && fromJoint > 3 && fromJoint < 6 ? 0.5 : 1;
    return 255 * tone * gap * nail * (0.76 + 0.3 * grain[i]);
  });
});

/** Corrugated sheet metal; the ribs run along u, with streaks of rust */
export const getRoofTexture = lazy(() => {
  const size = 256;
  const random = createRandom(97);
  const stains = layeredNoise(size, [[3, 20, 0.5], [6, 48, 0.3], [30, 30, 0.2]], random);
  return paint(size, true, (i, x, y) => {
    const rib = 0.5 + 0.5 * Math.sin((y / size) * Math.PI * 2 * 12);
    const seam = x % 128 < 2 ? 0.7 : 1;
    const rust = Math.max(0, stains[i] - 0.52) * 2.4;
    const light = 255 * seam * (0.62 + 0.38 * rib);
    return [light * (1 - rust * 0.25), light * (1 - rust * 0.6), light * (1 - rust * 0.8)];
  });
});

/** Fine fibres for hay and thatch */
export const getStrawTexture = lazy(() => {
  const fibres = layeredNoise(128, [[40, 5, 0.5], [64, 12, 0.5]], createRandom(29));
  return paint(128, true, (i) => 110 + 170 * smooth(fibres[i]));
});

/** Soft creases and weave for clothes */
export const getFabricTexture = lazy(() => {
  const random = createRandom(67);
  const folds = layeredNoise(128, [[5, 7, 0.6], [12, 16, 0.3]], random);
  return paint(128, false, (i) => 60 + 170 * folds[i] + ((i + Math.floor(i / 128)) % 2) * 8);
});

/** Billowy noise for the sky, stretched to use its full range */
export const getCloudTexture = lazy(() => {
  const size = 256;
  const field = layeredNoise(size, [[4, 4, 0.4], [8, 8, 0.28], [17, 17, 0.17], [37, 37, 0.1], [80, 80, 0.05]], createRandom(83));
  return paint(size, false, (i) => 255 * (0.5 + (field[i] - 0.5) * 1.5));
});

/** Speckled, cracked stone */
export const getRockTexture = lazy(() => {
  const size = 256;
  const random = createRandom(59);
  const field = layeredNoise(size, [[4, 4, 0.3], [10, 10, 0.3], [32, 32, 0.25], [90, 90, 0.15]], random);
  const cracks = layeredNoise(size, [[5, 5, 0.6], [12, 12, 0.4]], random);
  return paint(size, true, (i) => {
    const crack = Math.min(1, Math.abs(cracks[i] - 0.5) * 26);
    return 255 * (0.58 + 0.55 * field[i] + (random() - 0.5) * 0.1) * (0.88 + 0.12 * crack);
  });
});

const ROCK_VARIANTS = 6;
const rockShapes = new Map();

/** Weathered stone of about `radius`; its shape stays close to the sphere used for collisions */
export function createRockGeometry(radius, variant, detail = 2) {
  const key = `${variant % ROCK_VARIANTS}:${detail}`;
  if (!rockShapes.has(key)) {
    const random = createRandom(500 + (variant % ROCK_VARIANTS) * 77);
    const bumps = Array.from({ length: 9 }, () => ({
      way: new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize(),
      cut: 0.74 + random() * 0.2,
    }));
    const geometry = new THREE.IcosahedronGeometry(1, detail);
    const { position, normal } = geometry.attributes;
    const point = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i);
      // Slicing the ball with soft planes gives broken faces with worn edges
      for (const { way, cut } of bumps) {
        const over = point.dot(way) - cut;
        if (over > 0) point.addScaledVector(way, -over * 0.85);
      }
      const ripple = Math.sin(point.x * 7 + variant) * Math.sin(point.y * 8) * Math.sin(point.z * 7 + 1);
      point.multiplyScalar(1.06 + ripple * 0.05);
      position.setXYZ(i, point.x, point.y, point.z);
    }
    const round = position.clone();
    geometry.computeVertexNormals();
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(round, i).normalize().multiplyScalar(0.55);
      point.x += normal.getX(i) * 0.45;
      point.y += normal.getY(i) * 0.45;
      point.z += normal.getZ(i) * 0.45;
      point.normalize();
      normal.setXYZ(i, point.x, point.y, point.z);
    }
    rockShapes.set(key, geometry);
  }
  return rockShapes.get(key).clone().scale(radius, radius, radius);
}
