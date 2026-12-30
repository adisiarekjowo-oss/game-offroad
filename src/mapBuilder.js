import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createMudTrapScenery } from './mudTraps.js';
import { createVillage } from './village.js';
import { state } from './state.js';
import { AVAILABLE_MAPS, getTrailOffset } from './maps.js';
import { camera, hemiLight, isPhone, renderer, scene, sun } from './scene.js';
import { LOOSE_GROUP, chassisBody, groundMat, wetWoodMat, world } from './physics.js';

export const trees = [];
const rocks = [];
export const waterRipples = [];

export const snowCover = { value: 0 };

/** Whitens the upward-facing parts of a material while it snows */
function addSnow(material, amount, minUp, maxUp) {
  const settings = { value: new THREE.Vector3(amount, minUp, maxUp) };
  material.onBeforeCompile = (shader) => {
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
  };
}

const treeTrunkGeometry = new THREE.CylinderGeometry(0.28, 0.4, 4.2, 7);
const pineTierGeometry = new THREE.ConeGeometry(1.9, 2.8, 7);
const broadCrownGeometry = new THREE.ConeGeometry(2.2, 5, 7);
const treeTrunkMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 });
const treeLeafMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88 });
addSnow(treeLeafMaterial, 0.75, 0.1, 0.7);
const grassBladeGeometry = new THREE.BufferGeometry();
grassBladeGeometry.setAttribute(
  'position',
  new THREE.Float32BufferAttribute([-0.28, 0, 0, 0.28, 0, 0, 0.04, 1, 0], 3)
);
grassBladeGeometry.setIndex([0, 1, 2]);
grassBladeGeometry.computeVertexNormals();
const grassBladeMaterial = new THREE.MeshStandardMaterial({
  color: 0xffffff,
  roughness: 0.96,
  side: THREE.DoubleSide,
});
// Blade normals are horizontal, so the whole blade gets an even dusting
addSnow(grassBladeMaterial, 0.6, -2, -1);

const elemSize = 1;

export let activeMap = AVAILABLE_MAPS[0];
const mapGroup = new THREE.Group();
scene.add(mapGroup);
let mapPhysicsBodies = [];
const terrainTextureCache = new Map();
const terrainMaterialCache = new Map();

function createProceduralTerrainTextures(type) {
  if (terrainTextureCache.has(type)) return terrainTextureCache.get(type);

  const palettes = {
    grass: [234, 241, 220],
    rock: [239, 239, 236],
    sand: [246, 236, 218],
    dirt: [239, 226, 208],
    mud: [232, 222, 209],
  };
  const size = 256;
  const baseColor = palettes[type] || palettes.dirt;
  let seed = [...type].reduce((value, char) => value * 31 + char.charCodeAt(0), 917);
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const canvases = ['color', 'bump', 'roughness'].map(() => {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    return { canvas, context: canvas.getContext('2d') };
  });
  const imageData = canvases.map(({ context }) => context.createImageData(size, size));

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const index = (y * size + x) * 4;
      const grain = random() - 0.5;
      const broad =
        Math.sin(x * 0.09 + Math.sin(y * 0.035) * 2) * 0.035 +
        Math.cos(y * 0.075 - x * 0.025) * 0.025;
      const strata = type === 'rock' ? Math.sin((x + y * 0.32) * 0.16) * 0.045 : 0;
      const fleck = type === 'grass' && random() > 0.985 ? 0.12 : 0;
      const ripple = type === 'mud' ? Math.sin((x * 0.7 + y) * 0.12) * 0.025 : 0;
      const shade = Math.max(0.78, Math.min(1.08, 0.97 + grain * 0.16 + broad + strata + fleck + ripple));

      for (let channel = 0; channel < 3; channel++) {
        imageData[0].data[index + channel] = Math.max(0, Math.min(255, baseColor[channel] * shade));
      }
      imageData[0].data[index + 3] = 255;

      const relief = Math.max(0, Math.min(255, 128 + grain * 100 + broad * 280 + strata * 220 + ripple * 180));
      imageData[1].data[index] = relief;
      imageData[1].data[index + 1] = relief;
      imageData[1].data[index + 2] = relief;
      imageData[1].data[index + 3] = 255;

      const roughness = type === 'mud' ? 165 + random() * 52 : type === 'rock' ? 205 + random() * 42 : 188 + random() * 55;
      imageData[2].data[index] = roughness;
      imageData[2].data[index + 1] = roughness;
      imageData[2].data[index + 2] = roughness;
      imageData[2].data[index + 3] = 255;
    }
  }

  canvases.forEach(({ context }, index) => context.putImageData(imageData[index], 0, 0));
  const [colorCanvas, bumpCanvas, roughnessCanvas] = canvases.map(({ canvas }) => canvas);
  const colorMap = new THREE.CanvasTexture(colorCanvas);
  colorMap.colorSpace = THREE.SRGBColorSpace;
  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  const roughnessMap = new THREE.CanvasTexture(roughnessCanvas);

  for (const texture of [colorMap, bumpMap, roughnessMap]) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    texture.needsUpdate = true;
  }

  const textureSet = { colorMap, bumpMap, roughnessMap };
  terrainTextureCache.set(type, textureSet);
  return textureSet;
}

function createTerrainMaterial(type, { vertexColors = true, side = THREE.FrontSide } = {}) {
  const key = `${type}:${vertexColors}:${side}`;
  if (terrainMaterialCache.has(key)) return terrainMaterialCache.get(key);
  const textures = createProceduralTerrainTextures(type);
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.colorMap,
    bumpMap: textures.bumpMap,
    bumpScale: type === 'rock' ? 0.18 : type === 'mud' ? 0.11 : 0.09,
    roughnessMap: textures.roughnessMap,
    roughness: type === 'mud' ? 0.82 : 0.94,
    metalness: 0,
    vertexColors,
    side,
  });
  // The trail ribbon is double sided and stays partly bare from traffic
  addSnow(material, side === THREE.DoubleSide ? 0.4 : 0.95, 0.45, 0.85);
  terrainMaterialCache.set(key, material);
  return material;
}

const REST_AREA_RADIUS = 9;
export const SUPPLY_RADIUS = 0.75;
export const supplyPoints = [];
const SCENERY_CHUNK = 20;
const sceneryChunks = new Map();
const activeChunks = new Set();

function addSceneryBody(body) {
  const key = Math.floor(body.position.z / SCENERY_CHUNK);
  if (!sceneryChunks.has(key)) sceneryChunks.set(key, []);
  sceneryChunks.get(key).push(body);
}

/** Keeps only trees and rocks near the car and the spotter in the physics world */
export function streamScenery(...places) {
  const wanted = new Set(places.flatMap((z) => [-1, 0, 1].map((step) => Math.floor(z / SCENERY_CHUNK) + step)));
  for (const key of activeChunks) {
    if (wanted.has(key)) continue;
    sceneryChunks.get(key).forEach((body) => world.removeBody(body));
    activeChunks.delete(key);
  }
  for (const key of wanted) {
    if (activeChunks.has(key) || !sceneryChunks.has(key)) continue;
    sceneryChunks.get(key).forEach((body) => world.addBody(body));
    activeChunks.add(key);
  }
}

export function getTerrainHeight(x, z) {
  const h = activeMap.heightFn(x, z);
  const campDistSq = x * x + (z - 6) * (z - 6);
  const campFlatten = Math.exp(-campDistSq / 210);
  return h * (1 - campFlatten);
}

const LEDGE_CELL = 0.5;
const LEDGE_TILE = 8;
const LEDGE_REACH = 5;

/** Coarse grid height; sinks under narrow ledges, where addLedgeTiles supplies the surface */
function getGridHeight(x, z) {
  const height = getTerrainHeight(x, z);
  const onLedge = activeMap.ledges?.some(({ from, to }) => z > from + 1 && z < to - 1);
  if (!onLedge || Math.abs(getTrailOffset(activeMap, x, z)) > LEDGE_REACH - 1.5) return height;
  let lowest = height;
  for (const dx of [-1, 0, 1]) {
    for (const dz of [-1, 0, 1]) lowest = Math.min(lowest, getTerrainHeight(x + dx, z + dz));
  }
  return lowest - 0.1;
}

/** Trail surface height, ignoring gorges under bridges */
export function getTrailHeight(z) {
  const x = activeMap.routeX(z);
  return activeMap.trailHeight(z) * (1 - Math.exp(-(x * x + (z - 6) ** 2) / 210));
}

/** Finer ground along the ledges, since the main grid is too coarse for a one-car lane */
function addLedgeTiles(material) {
  const rows = LEDGE_TILE / LEDGE_CELL + 1;
  const color = new THREE.Color();
  for (const { from, to } of activeMap.ledges || []) {
    for (let zTop = to + 1; zTop > from - 1; zTop -= LEDGE_TILE) {
      const centers = Array.from({ length: rows }, (_, row) => activeMap.routeX(zTop - row * LEDGE_CELL));
      // Hairpins cross the grid at a slant, so the strip has to be wider there
      const steepest = Math.max(...centers.slice(1).map((x, i) => Math.abs(x - centers[i]) / LEDGE_CELL));
      const margin = LEDGE_REACH * Math.max(1.4, Math.hypot(1, steepest) + 0.1);
      const xStart = Math.min(...centers) - margin;
      const columns = Math.ceil((Math.max(...centers) + margin - xStart) / LEDGE_CELL) + 1;
      const heights = [];
      const positions = [];
      const normals = [];
      const uvs = [];
      const colors = [];
      const indices = [];
      for (let column = 0; column < columns; column++) {
        heights.push([]);
        for (let row = 0; row < rows; row++) {
          const x = xStart + column * LEDGE_CELL;
          const z = zTop - row * LEDGE_CELL;
          const y = getTerrainHeight(x, z);
          const slopeX = getTerrainHeight(x + 0.5, z) - getTerrainHeight(x - 0.5, z);
          const slopeZ = getTerrainHeight(x, z + 0.5) - getTerrainHeight(x, z - 0.5);
          const steepness = Math.hypot(slopeX, slopeZ);
          const side = Math.abs(getTrailOffset(activeMap, x, z));
          heights[column].push(y);
          positions.push(x, y, z);
          normals.push(...new THREE.Vector3(-slopeX, 1, -slopeZ).normalize().toArray());
          uvs.push(x / 6, -z / 6);
          color.setHex(
            side < activeMap.halfWidth(z)
              ? activeMap.trailColor
              : steepness > 1.1
                ? activeMap.groundColorHigh
                : activeMap.groundColorMid
          );
          color.multiplyScalar(0.9 + 0.12 * (0.5 + 0.5 * Math.sin(x * 0.73 + z * 0.51)));
          colors.push(color.r, color.g, color.b);
          if (!column || !row || side > LEDGE_REACH) continue;
          const b = column * rows + row;
          const a = b - rows;
          indices.push(a - 1, b - 1, a, b - 1, b, a);
        }
      }

      const body = new CANNON.Body({ mass: 0, material: groundMat });
      body.addShape(new CANNON.Heightfield(heights, { elementSize: LEDGE_CELL }));
      body.position.set(xStart, 0, zTop);
      body.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
      world.addBody(body);
      mapPhysicsBodies.push(body);

      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      geometry.setIndex(indices);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.receiveShadow = true;
      mapGroup.add(mesh);
    }
  }
}

export function isInRestArea(x, z) {
  const restZ = activeMap.restArea.z;
  return Math.hypot(x - activeMap.routeX(restZ), z - restZ) < REST_AREA_RADIUS;
}

/** Deep mud across the whole lane, or null */
export function getMudTrap(x, z) {
  const trap = activeMap.mudTraps?.find(({ from, to }) => z > from && z < to);
  return trap && Math.abs(getTrailOffset(activeMap, x, z)) < 5.5 ? trap : null;
}

/** Distance from the trail center to the log walls of a mud trap */
const getTrapWall = (z) => Math.min(3, activeMap.halfWidth?.(z) ?? 3);

export function isBypassingTrap(x, z) {
  const trap = activeMap.mudTraps?.find(({ from, to }) => z > from && z < to);
  return Boolean(trap) && Math.abs(getTrailOffset(activeMap, x, z)) > getTrapWall(z) + 0.6;
}

export function isOnSlickRock(z) {
  return Boolean(activeMap.rockSections?.some(({ from, to }) => z > from && z < to));
}

export function isOnMud(x, z, margin = 1) {
  if (activeMap.mudZones.some((zone) => Math.hypot(x - zone.x, z - zone.z) < zone.r * margin)) return true;
  return (activeMap.mudSections || []).some(
    ({ from, to }) => z > from && z < to && Math.abs(getTrailOffset(activeMap, x, z)) < activeMap.halfWidth(z)
  );
}

function addTrailBody(shape, position, quaternion) {
  const body = new CANNON.Body({ mass: 0, material: groundMat });
  body.addShape(shape);
  body.position.copy(position);
  if (quaternion) body.quaternion.copy(quaternion);
  world.addBody(body);
  mapPhysicsBodies.push(body);
}

/** Small green dot on the ground where one spotter at a time restocks */
function addSupplyPoint(x, z) {
  const drape = (geometry, lift) => {
    geometry.rotateX(-Math.PI / 2);
    const position = geometry.attributes.position;
    for (let i = 0; i < position.count; i++) {
      position.setY(i, getTerrainHeight(x + position.getX(i), z + position.getZ(i)) + lift);
    }
    return geometry;
  };
  const look = { color: 0x22c55e, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4 };
  const fill = new THREE.Mesh(
    drape(new THREE.CircleGeometry(SUPPLY_RADIUS, 24, 0, Math.PI * 2), 0.12),
    new THREE.MeshBasicMaterial({ ...look, transparent: true, opacity: 0.35 })
  );
  const ring = new THREE.Mesh(
    drape(new THREE.RingGeometry(SUPPLY_RADIUS - 0.12, SUPPLY_RADIUS, 32), 0.14),
    new THREE.MeshBasicMaterial(look)
  );
  for (const mesh of [fill, ring]) {
    mesh.position.set(x, 0, z);
    mapGroup.add(mesh);
  }
  supplyPoints.push(new THREE.Vector3(x, getTerrainHeight(x, z), z));
}

/** Supply post with a canopy, a cabin and a bench beside the trail */
function buildRestArea() {
  const { z, side } = activeMap.restArea;
  const x = activeMap.routeX(z);
  const heading = Math.atan(activeMap.routeX(z + 0.5) - activeMap.routeX(z - 0.5));
  const box = (w, h, d, color, px, py, pz, extra = {}) => {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...extra })
    );
    mesh.position.set(px, py, pz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  };

  const group = new THREE.Group();
  const offset = side * 7.4;
  group.position.set(x + Math.cos(heading) * offset, 0, z - Math.sin(heading) * offset);
  group.position.y = getTerrainHeight(group.position.x, group.position.z) + 0.1;
  group.rotation.y = heading;

  box(3.6, 3, 9.5, 0x77736a, 0, -1.5, 0);
  for (const px of [-1.5, 1.5]) for (const pz of [-4.2, 0.6]) box(0.16, 3.2, 0.16, 0xd8d8d0, px, 1.6, pz);
  box(3.9, 0.28, 5.6, 0xc8452f, 0, 3.3, -1.8);
  for (const pz of [-3, -0.8]) {
    box(0.6, 1.5, 0.5, 0xe8e4d8, -side * 0.6, 0.75, pz);
    box(0.62, 0.35, 0.3, 0x1d2a33, -side * 0.6, 1.2, pz);
  }
  box(2.8, 2.4, 2.8, 0x6d4d32, side * 0.3, 1.2, 3);
  box(3.3, 0.22, 3.3, 0x2f3a2f, side * 0.3, 2.5, 3);
  box(0.08, 0.8, 1.1, 0xffd98a, side * 0.3 - side * 1.42, 1.4, 3, { emissive: 0xffc35a, emissiveIntensity: 0.9 });
  box(0.5, 0.12, 1.8, 0x8a6a45, -side * 1.5, 0.45, 3.4);

  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  context.fillStyle = '#c8452f';
  context.fillRect(0, 0, 512, 128);
  context.fillStyle = '#ffffff';
  context.textAlign = 'center';
  context.font = 'bold 50px Segoe UI, sans-serif';
  context.fillText('POS PERBEKALAN', 256, 56);
  context.font = 'bold 36px Segoe UI, sans-serif';
  context.fillText('BAN · PART MESIN · JERIKEN', 256, 104, 490);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  box(3.8, 0.95, 0.12, 0xffffff, 0, 3.9, -4.5, { map });

  const lamp = new THREE.PointLight(0xffd9a0, 14, 18, 1.6);
  lamp.position.set(0, 2.9, -1.8);
  group.add(lamp);
  mapGroup.add(group);
  addTrailBody(
    new CANNON.Box(new CANNON.Vec3(1.6, 1.6, 4.6)),
    group.position.clone().setY(group.position.y + 1.6),
    group.quaternion
  );

  for (const along of [-3.4, 0, 3.4]) {
    const spot = new THREE.Vector3(-side * 3.1, 0, along).applyQuaternion(group.quaternion).add(group.position);
    addSupplyPoint(spot.x, spot.z);
  }
}

/** Joins small still objects per material and 30 m of trail, so each group is one draw */
function addMerged(meshes) {
  const groups = new Map();
  for (const mesh of meshes) {
    mesh.updateMatrix();
    const geometry = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
    geometry.applyMatrix4(mesh.matrix);
    const key = `${mesh.material.uuid}:${Math.floor(mesh.position.z / 30)}`;
    if (!groups.has(key)) groups.set(key, { material: mesh.material, geometries: [] });
    groups.get(key).geometries.push(geometry);
  }
  for (const { material, geometries } of groups.values()) {
    const merged = new THREE.Mesh(mergeGeometries(geometries), material);
    merged.castShadow = true;
    merged.receiveShadow = true;
    mapGroup.add(merged);
  }
}

function clearCurrentMap() {
  while (mapGroup.children.length > 0) {
    const obj = mapGroup.children.pop();
    mapGroup.remove(obj);
    obj.traverse((part) => {
      part.geometry?.dispose();
      if (part.isInstancedMesh) part.dispose();
    });
  }
  mapPhysicsBodies.forEach((b) => world.removeBody(b));
  activeChunks.forEach((key) => sceneryChunks.get(key).forEach((body) => world.removeBody(body)));
  activeChunks.clear();
  sceneryChunks.clear();
  mapPhysicsBodies = [];
  trees.length = 0;
  rocks.length = 0;
  waterRipples.length = 0;
  supplyPoints.length = 0;
}

export function buildMap(mapId) {
  activeMap = AVAILABLE_MAPS.find((m) => m.id === mapId) || AVAILABLE_MAPS[0];
  state.selectedMap = activeMap.id;
  state.checkpointStageIndex = -1;

  clearCurrentMap();

  if (!state.isNight) {
    scene.background.setHex(activeMap.skyColor);
    scene.fog.color.setHex(activeMap.skyColor);
    hemiLight.intensity = activeMap.hemiIntensity;
    sun.intensity = activeMap.sunIntensity;
  }
  scene.fog.density = activeMap.fogDensity;
  // Fog hides everything past this point, so phones skip it
  const fogLimit = isPhone ? Math.max(150, 2 / activeMap.fogDensity) : 400;
  camera.far = Math.min(activeMap.drawDistance || 400, fogLimit);
  camera.updateProjectionMatrix();

  const { sizeX = 224, sizeZ = 336, zMax = 168 } = activeMap;
  const centerZ = zMax - ((sizeZ - 1) * elemSize) / 2;

  // 1. Heightfield physics
  const matrix = [];
  for (let i = 0; i < sizeX; i++) {
    matrix.push([]);
    for (let j = 0; j < sizeZ; j++) {
      const wx = (i - sizeX / 2) * elemSize;
      const wz = zMax - j * elemSize;
      matrix[i].push(getGridHeight(wx, wz));
    }
  }
  // cannon-es raycasts miss rows beyond a heightfield's width, so long maps use tiles
  const tileRows = sizeX - 1;
  for (let start = 0; start < sizeZ - 1; start += tileRows - 1) {
    const tile = matrix.map((column) => column.slice(start, start + tileRows));
    const hfBody = new CANNON.Body({ mass: 0, material: groundMat });
    hfBody.addShape(new CANNON.Heightfield(tile, { elementSize: elemSize }));
    hfBody.position.set(-(sizeX / 2) * elemSize, 0, zMax - start * elemSize);
    hfBody.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    world.addBody(hfBody);
    mapPhysicsBodies.push(hfBody);
  }

  // 2. Terrain mesh visual
  const terrainGeo = new THREE.PlaneGeometry(
    (sizeX - 1) * elemSize,
    (sizeZ - 1) * elemSize,
    sizeX - 1,
    sizeZ - 1
  );
  terrainGeo.rotateX(-Math.PI / 2);
  const posAttr = terrainGeo.attributes.position;
  const uvAttr = terrainGeo.attributes.uv;
  const colors = [];
  const colorTmp = new THREE.Color();
  const terrainWidth = (sizeX - 1) * elemSize;
  const terrainDepth = (sizeZ - 1) * elemSize;

  for (let i = 0; i < posAttr.count; i++) {
    const vx = posAttr.getX(i);
    const vz = posAttr.getZ(i);
    const worldX = vx - elemSize / 2;
    const worldZ = vz + centerZ;
    const vy = getTerrainHeight(worldX, worldZ);
    posAttr.setY(i, activeMap.ledges ? getGridHeight(worldX, worldZ) : vy);
    uvAttr.setXY(
      i,
      (uvAttr.getX(i) * terrainWidth - terrainWidth / 2 - elemSize / 2) / 6,
      (uvAttr.getY(i) * terrainDepth - terrainDepth / 2 + centerZ) / 6
    );

    const trailDistance = activeMap.routeX ? Math.abs(worldX - activeMap.routeX(worldZ)) : Infinity;
    const slopeX = (getTerrainHeight(worldX + 1, worldZ) - getTerrainHeight(worldX - 1, worldZ)) / 2;
    const slopeZ = (getTerrainHeight(worldX, worldZ + 1) - getTerrainHeight(worldX, worldZ - 1)) / 2;
    const slope = Math.hypot(slopeX, slopeZ);
    if (activeMap.halfWidth) {
      const side = Math.abs(getTrailOffset(activeMap, worldX, worldZ));
      if (side < activeMap.halfWidth(worldZ)) colorTmp.setHex(activeMap.trailColor);
      else if (slope > 1.1) colorTmp.setHex(activeMap.groundColorHigh);
      else colorTmp.setHex(vy > 9 ? activeMap.groundColorMid : activeMap.groundColorLow);
      colorTmp.multiplyScalar(0.9 + 0.12 * (0.5 + 0.5 * Math.sin(worldX * 0.73 + worldZ * 0.51)));
    } else if (activeMap.id === 'forest') {
      if (trailDistance < 1.05) {
        colorTmp.setHex(0x51402f);
      } else if (trailDistance < 2.5) {
        colorTmp.setHex(0x705238);
      } else if (trailDistance < 4.4) {
        colorTmp.setHex(0x514d38);
      } else if (slope > 0.72) {
        colorTmp.setHex(0x625e52);
      } else if (vy > 11) {
        colorTmp.setHex(activeMap.groundColorHigh);
      } else if (vy > 3.5) {
        colorTmp.setHex(activeMap.groundColorMid);
      } else {
        colorTmp.setHex(activeMap.groundColorLow);
      }
      colorTmp.multiplyScalar(0.94 + 0.08 * (0.5 + 0.5 * Math.sin(worldX * 0.73 + worldZ * 0.51)));
    } else if (activeMap.id === 'rocky') {
      if (trailDistance < 4.2) colorTmp.setHex(activeMap.trailColor);
      else if (slope > 1.05) colorTmp.setHex(0x77756f);
      else if (vy > 12) colorTmp.setHex(activeMap.groundColorHigh);
      else colorTmp.setHex(activeMap.groundColorLow);
      colorTmp.multiplyScalar(0.92 + 0.12 * (0.5 + 0.5 * Math.sin(worldX * 1.7 + worldZ * 0.9)));
    } else if (activeMap.id === 'desert') {
      if (trailDistance < 2.8) colorTmp.setHex(activeMap.trailColor);
      else if (vy > 3.5) colorTmp.setHex(activeMap.groundColorMid);
      else colorTmp.setHex(activeMap.groundColorLow);
      colorTmp.multiplyScalar(0.95 + 0.1 * (0.5 + 0.5 * Math.sin(worldX * 0.24 + worldZ * 0.33)));
    } else if (activeMap.id === 'swamp') {
      if (trailDistance < 4.2) colorTmp.setHex(activeMap.trailColor);
      else if (slope > 0.85) colorTmp.setHex(activeMap.groundColorHigh);
      else colorTmp.setHex(activeMap.groundColorLow);
    } else if (trailDistance < 1.8) {
      colorTmp.setHex(activeMap.trailColor);
    } else if (trailDistance < 3.2) {
      colorTmp.setHex(activeMap.trailEdgeColor);
    } else if (vy > 10) {
      colorTmp.setHex(activeMap.groundColorHigh);
    } else if (vy > 3.5) {
      colorTmp.setHex(activeMap.groundColorMid);
    } else {
      colorTmp.setHex(activeMap.groundColorLow);
    }
    colors.push(colorTmp.r, colorTmp.g, colorTmp.b);
  }
  terrainGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  uvAttr.needsUpdate = true;
  terrainGeo.computeVertexNormals();
  const terrainMaterial = createTerrainMaterial(activeMap.surfaceType || 'dirt');
  const addTerrain = (geometry) => {
    const mesh = new THREE.Mesh(geometry, terrainMaterial);
    mesh.position.set(-elemSize / 2, 0, centerZ);
    mesh.receiveShadow = true;
    mapGroup.add(mesh);
  };
  if (activeMap.corridor) {
    // Only the strip around the trail is drawn, in chunks the camera can skip
    const source = terrainGeo.index.array;
    const chunks = new Map();
    for (let i = 0; i < source.length; i += 3) {
      const z = posAttr.getZ(source[i]) + centerZ;
      const side = getTrailOffset(activeMap, posAttr.getX(source[i]) - elemSize / 2, z);
      if (Math.abs(side) > activeMap.corridor) continue;
      const key = Math.floor(z / 40);
      if (!chunks.has(key)) chunks.set(key, []);
      chunks.get(key).push(source[i], source[i + 1], source[i + 2]);
    }
    const corner = new THREE.Vector3();
    for (const indices of chunks.values()) {
      const geometry = new THREE.BufferGeometry();
      for (const name of ['position', 'normal', 'uv', 'color']) geometry.setAttribute(name, terrainGeo.getAttribute(name));
      geometry.setIndex(indices);
      const bounds = new THREE.Box3();
      for (const index of indices) bounds.expandByPoint(corner.fromBufferAttribute(posAttr, index));
      geometry.boundingBox = bounds;
      geometry.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere());
      addTerrain(geometry);
    }
  } else {
    addTerrain(terrainGeo);
  }

  addLedgeTiles(terrainMaterial);

  // Track surface with two tire-worn ruts, following the terrain in every biome.
  if (activeMap.routeX) {
    const routeSamples = activeMap.routeSamples || 77;
    const crossOffsets = [-3.8, -2.0, -1.15, -0.72, 0.72, 1.15, 2.0, 3.8];
    const routePositions = [];
    const routeColors = [];
    const routeUvs = [];
    const routeIndices = [];
    const shoulderColor = new THREE.Color(activeMap.trailEdgeColor);
    const rutColor = new THREE.Color(activeMap.id === 'desert' ? 0x795b3b : 0x33271d);
    const mudColor = new THREE.Color(activeMap.trailColor);
    const stoneColor = new THREE.Color(0x7d7a74);
    const wetStoneColor = new THREE.Color(0x4f4e4b);

    for (let row = 0; row < routeSamples; row++) {
      const z = activeMap.routeSamples ? 5 + row * 0.5 : 5 + row;
      const laneScale = activeMap.halfWidth ? Math.min(1, activeMap.halfWidth(z) / 4.2) : 1;
      const centerX = activeMap.routeX(z);
      const dx = activeMap.routeX(z - 0.25) - activeMap.routeX(z + 0.25);
      const dz = -0.5;
      const tangentLength = Math.hypot(dx, dz) || 1;
      const normalX = -dz / tangentLength;
      const normalZ = dx / tangentLength;

      crossOffsets.forEach((laneOffset, edgeIndex) => {
        const offset = laneOffset * laneScale;
        const x = centerX + normalX * offset;
        const worldZ = z + normalZ * offset;
        routePositions.push(x, getTerrainHeight(x, worldZ) + 0.075, worldZ);
        routeUvs.push(x / 6, worldZ / 6);
        const onStone = activeMap.rockSections && isOnSlickRock(z);
        const color = onStone
          ? (row + edgeIndex) % 3 === 0 ? wetStoneColor : stoneColor
          : edgeIndex === 0 || edgeIndex === crossOffsets.length - 1
            ? shoulderColor
            : edgeIndex === 2 || edgeIndex === 5
              ? rutColor
              : mudColor;
        routeColors.push(color.r, color.g, color.b);
      });
    }

    for (let row = 0; row < routeSamples - 1; row++) {
      for (let band = 0; band < crossOffsets.length - 1; band++) {
        const a = row * crossOffsets.length + band;
        const b = (row + 1) * crossOffsets.length + band;
        routeIndices.push(a, b, b + 1, a, b + 1, a + 1);
      }
    }

    const routeGeometry = new THREE.BufferGeometry();
    routeGeometry.setAttribute('position', new THREE.Float32BufferAttribute(routePositions, 3));
    routeGeometry.setAttribute('color', new THREE.Float32BufferAttribute(routeColors, 3));
    routeGeometry.setAttribute('uv', new THREE.Float32BufferAttribute(routeUvs, 2));
    routeGeometry.setIndex(routeIndices);
    routeGeometry.computeVertexNormals();
    const routeMesh = new THREE.Mesh(
      routeGeometry,
      createTerrainMaterial(activeMap.routeSurfaceType || activeMap.surfaceType || 'dirt', {
        vertexColors: true,
        side: THREE.DoubleSide,
      })
    );
    routeMesh.receiveShadow = true;
    mapGroup.add(routeMesh);
  }

  // Wet, glossy mud over the slippery parts of the trail
  if (activeMap.mudSections || activeMap.mudTraps) {
    const deepMud = new THREE.MeshPhysicalMaterial({
      color: 0x24150a,
      roughness: 0.3,
      clearcoat: 0.45,
      clearcoatRoughness: 0.25,
      envMapIntensity: 0.4,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -4,
    });
    const wetMud = new THREE.MeshPhysicalMaterial({
      color: 0x3a2717, roughness: 0.6, clearcoat: 0.3, clearcoatRoughness: 0.45,
      transparent: true, opacity: 0.86, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -2,
    });
    const wetLanes = [-1, -0.6, -0.2, 0.2, 0.6, 1];
    const deepLanes = Array.from({ length: 15 }, (_, i) => (i - 7) / 7);
    const pools = [
      ...(activeMap.mudSections || []),
      ...(activeMap.mudTraps || []).map((trap) => ({ ...trap, deep: true })),
    ];
    for (const { from, to, deep } of pools) {
      const lanes = deep ? deepLanes : wetLanes;
      const positions = [];
      const indices = [];
      const rows = Math.ceil((to - from) * (deep ? 3 : 2));
      for (let row = 0; row <= rows; row++) {
        const z = from + ((to - from) * row) / rows;
        const slope = activeMap.routeX(z + 0.5) - activeMap.routeX(z - 0.5);
        const stretch = Math.hypot(1, slope);
        const taper = 0.35 + 0.65 * Math.sin((row / rows) * Math.PI) ** 0.5;
        const width = deep
          ? getTrapWall(z) + 0.1
          : Math.min(3.6, activeMap.halfWidth?.(z) ?? 3.6) * taper * (0.92 + 0.08 * Math.sin(z * 2.1));
        for (const lane of lanes) {
          const x = activeMap.routeX(z) + (lane * width) / stretch;
          const laneZ = z - (lane * width * slope) / stretch;
          positions.push(x, getTerrainHeight(x, laneZ) + (deep ? 0.17 : 0.1), laneZ);
        }
        if (row === 0) continue;
        for (let lane = 0; lane < lanes.length - 1; lane++) {
          const a = (row - 1) * lanes.length + lane;
          const b = a + lanes.length;
          indices.push(a, b, b + 1, a, b + 1, a + 1);
        }
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setIndex(indices);
      geometry.computeVertexNormals();
      const mesh = new THREE.Mesh(geometry, deep ? deepMud : wetMud);
      mesh.receiveShadow = true;
      mapGroup.add(mesh);
    }
  }

  // Muddy suspension bridges: articulated-looking planks, portal towers, sagging cables, and vertical hangers.
  const bridgeSpecs = activeMap.bridges || [];
  if (bridgeSpecs.length) {
    const plankLength = 1.5;
    const plankThickness = 0.28;
    const cableRadius = 0.105;
    const bridgeWoodMats = [
      new THREE.MeshStandardMaterial({ color: 0x4c3826, roughness: 0.96 }),
      new THREE.MeshStandardMaterial({ color: 0x59412b, roughness: 0.94 }),
      new THREE.MeshStandardMaterial({ color: 0x382d22, roughness: 0.98 }),
    ];
    const muddyRutsMat = new THREE.MeshStandardMaterial({ color: 0x302319, roughness: 0.88 });
    const cableMat = new THREE.MeshStandardMaterial({ color: 0x373a38, metalness: 0.58, roughness: 0.48 });
    const towerMat = new THREE.MeshStandardMaterial({ color: 0x57432f, roughness: 0.92 });

    const addCable = (points) => {
      const curve = new THREE.CatmullRomCurve3(points);
      const cable = new THREE.Mesh(new THREE.TubeGeometry(curve, 32, cableRadius, 5, false), cableMat);
      cable.castShadow = true;
      mapGroup.add(cable);
    };

    const addHanger = (start, end) => {
      const a = new THREE.Vector3(...start);
      const b = new THREE.Vector3(...end);
      const direction = b.clone().sub(a);
      const hanger = new THREE.Mesh(
        new THREE.CylinderGeometry(0.035, 0.035, direction.length(), 5),
        cableMat
      );
      hanger.position.copy(a).add(b).multiplyScalar(0.5);
      hanger.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
      mapGroup.add(hanger);
    };

    for (const bridge of bridgeSpecs) {
      const bridgeWidth = bridge.width || 6.4;
      const bridgeLength = bridge.length || 18;
      const startZ = bridge.z - bridgeLength / 2;
      const endZ = bridge.z + bridgeLength / 2;
      const startY = getTerrainHeight(activeMap.routeX(startZ), startZ) + 0.05;
      const endY = getTerrainHeight(activeMap.routeX(endZ), endZ) + 0.05;
      const deckAt = (z) => THREE.MathUtils.lerp(startY, endY, (z - startZ) / bridgeLength);
      const deckPoint = (z) => new THREE.Vector3(activeMap.routeX(z), deckAt(z), z);
      const routeLength = Array.from({ length: 32 }, (_, i) => startZ + (i * bridgeLength) / 32)
        .reduce((sum, z) => sum + deckPoint(z).distanceTo(deckPoint(z + bridgeLength / 32)), 0);
      const plankCount = Math.ceil(routeLength / plankLength);
      const sideOffsetX = (heading, side) => Math.cos(heading) * side * (bridgeWidth / 2 - 0.32);
      const sideOffsetZ = (heading, side) => -Math.sin(heading) * side * (bridgeWidth / 2 - 0.32);

      for (let index = 0; index < plankCount; index++) {
        const from = deckPoint(startZ + (index * bridgeLength) / plankCount);
        const to = deckPoint(startZ + ((index + 1) * bridgeLength) / plankCount);
        const heading = Math.atan2(to.x - from.x, to.z - from.z);
        const pitch = -Math.atan2(to.y - from.y, Math.hypot(to.x - from.x, to.z - from.z));
        const segmentLength = from.distanceTo(to);
        const plank = new THREE.Mesh(
          new THREE.BoxGeometry(bridgeWidth, plankThickness, segmentLength - 0.045),
          bridgeWoodMats[index % bridgeWoodMats.length]
        );
        plank.rotation.set(pitch, heading, 0, 'YXZ');
        plank.position.copy(from).lerp(to, 0.5);
        plank.translateY(-plankThickness / 2);
        plank.castShadow = true;
        plank.receiveShadow = true;
        mapGroup.add(plank);

        const plankBody = new CANNON.Body({ mass: 0, material: groundMat });
        // Overlaps the next plank so wheels never drop into a gap on bends
        plankBody.addShape(
          new CANNON.Box(new CANNON.Vec3(bridgeWidth / 2, plankThickness / 2, segmentLength / 2 + 0.15))
        );
        plankBody.position.copy(plank.position);
        plankBody.quaternion.copy(plank.quaternion);
        world.addBody(plankBody);
        mapPhysicsBodies.push(plankBody);

        for (const side of [-1, 1]) {
          const rut = new THREE.Mesh(
            new THREE.BoxGeometry(0.78, 0.025, segmentLength * (0.72 + (index % 2) * 0.12)),
            muddyRutsMat
          );
          rut.quaternion.copy(plank.quaternion);
          rut.position.copy(plank.position);
          rut.translateX(side * bridgeWidth * 0.2);
          rut.translateY(plankThickness / 2 + 0.014);
          mapGroup.add(rut);
        }
      }

      for (const side of [-1, 1]) {
        for (const towerZ of [startZ, endZ]) {
          const towerHeading = Math.atan2(
            activeMap.routeX(towerZ + 0.2) - activeMap.routeX(towerZ - 0.2),
            0.4
          );
          const towerSideX = activeMap.routeX(towerZ) + sideOffsetX(towerHeading, side);
          const towerSideZ = towerZ + sideOffsetZ(towerHeading, side);
          const deckY = deckAt(towerZ);
          const groundY = getTerrainHeight(towerSideX, towerSideZ);
          const towerHeight = Math.max(5.8, deckY - groundY + 5.8);
          const tower = new THREE.Mesh(
            new THREE.BoxGeometry(0.42, towerHeight, 0.42),
            towerMat
          );
          tower.position.set(towerSideX, groundY + towerHeight / 2, towerSideZ);
          tower.castShadow = true;
          mapGroup.add(tower);

          const footing = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.28, 1.0), towerMat);
          footing.position.set(towerSideX, groundY + 0.14, towerSideZ);
          footing.castShadow = true;
          mapGroup.add(footing);
        }
      }

      for (const towerZ of [startZ, endZ]) {
        const crossbar = new THREE.Mesh(
          new THREE.BoxGeometry(bridgeWidth + 0.9, 0.42, 0.38),
          towerMat
        );
        const towerHeading = Math.atan2(
          activeMap.routeX(towerZ + 0.2) - activeMap.routeX(towerZ - 0.2),
          0.4
        );
        crossbar.position.set(
          activeMap.routeX(towerZ),
          deckAt(towerZ) + 5.55,
          towerZ
        );
        crossbar.rotation.y = towerHeading;
        crossbar.castShadow = true;
        mapGroup.add(crossbar);
      }

      const cableTop = (t) => {
        const z = THREE.MathUtils.lerp(startZ, endZ, t);
        const deckY = deckAt(z);
        return deckY + 3.4 + 2.2 * (4 * (t - 0.5) ** 2);
      };
      for (const side of [-1, 1]) {
        const mainCablePoints = [];
        for (let sample = 0; sample <= 12; sample++) {
          const t = sample / 12;
          const z = THREE.MathUtils.lerp(startZ, endZ, t);
          const heading = Math.atan2(
            activeMap.routeX(z + 0.2) - activeMap.routeX(z - 0.2),
            0.4
          );
          const x = activeMap.routeX(z) + sideOffsetX(heading, side);
          mainCablePoints.push(new THREE.Vector3(x, cableTop(t), z + sideOffsetZ(heading, side)));
        }
        addCable(mainCablePoints);

        for (let hangerIndex = 1; hangerIndex < 9; hangerIndex++) {
          const t = hangerIndex / 9;
          const z = THREE.MathUtils.lerp(startZ, endZ, t);
          const heading = Math.atan2(
            activeMap.routeX(z + 0.2) - activeMap.routeX(z - 0.2),
            0.4
          );
          const x = activeMap.routeX(z) + sideOffsetX(heading, side);
          const sideZ = z + sideOffsetZ(heading, side);
          addHanger([x, deckAt(z) + 0.12, sideZ], [x, cableTop(t), sideZ]);
        }
      }
    }
  }

  // 3. Base Camp Ring
  const campY = getTerrainHeight(state.baseCamp.x, state.baseCamp.z) + 0.08;
  const campMesh = new THREE.Mesh(
    new THREE.RingGeometry(state.baseCamp.r - 0.5, state.baseCamp.r, 32),
    new THREE.MeshBasicMaterial({ color: 0x22c55e, side: THREE.DoubleSide })
  );
  campMesh.rotation.x = -Math.PI / 2;
  campMesh.position.set(state.baseCamp.x, campY, state.baseCamp.z);
  mapGroup.add(campMesh);

  // 4. Zona Lumpur
  const mudMatVisual = createTerrainMaterial('mud', {
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  activeMap.mudZones.forEach((mz) => {
    const segments = 32;
    const rings = 3;
    const positions = [mz.x, getTerrainHeight(mz.x, mz.z) + 0.045, mz.z];
    const colors = [0.19, 0.14, 0.095];
    const uvs = [mz.x / 6, mz.z / 6];
    const indices = [];

    for (let ring = 1; ring <= rings; ring++) {
      const radiusScale = ring / rings;
      for (let segment = 0; segment < segments; segment++) {
        const angle = (segment / segments) * Math.PI * 2;
        const edgeWarp =
          1 + 0.1 * Math.sin(angle * 3 + mz.x) + 0.055 * Math.cos(angle * 5 + mz.z);
        const radius = mz.r * radiusScale * edgeWarp;
        const x = mz.x + Math.cos(angle) * radius;
        const z = mz.z + Math.sin(angle) * radius;
        positions.push(x, getTerrainHeight(x, z) + 0.055, z);
        uvs.push(x / 6, z / 6);
        const variation = 0.9 + 0.1 * Math.sin(angle * 4 + ring * 2 + mz.x);
        colors.push(0.19 * variation, 0.14 * variation, 0.095 * variation);
      }
    }

    for (let segment = 0; segment < segments; segment++) {
      const next = (segment + 1) % segments;
      indices.push(0, 1 + segment, 1 + next);
      for (let ring = 1; ring < rings; ring++) {
        const inner = 1 + (ring - 1) * segments;
        const outer = 1 + ring * segments;
        indices.push(
          inner + segment,
          outer + segment,
          outer + next,
          inner + segment,
          outer + next,
          inner + next
        );
      }
    }

    const mudGeometry = new THREE.BufferGeometry();
    mudGeometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    mudGeometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    mudGeometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    mudGeometry.setIndex(indices);
    mudGeometry.computeVertexNormals();
    const mudMesh = new THREE.Mesh(mudGeometry, mudMatVisual);
    mapGroup.add(mudMesh);
  });

  // Shallow, dark marsh pools sit beside the route and catch the light.
  const waterMat = new THREE.MeshPhysicalMaterial({
    color: 0x405b52,
    roughness: 0.34,
    metalness: 0.04,
    clearcoat: 0.42,
    clearcoatRoughness: 0.28,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide,
  });
  (activeMap.waterZones || []).forEach((zone, zoneIndex) => {
    const segments = 64;
    const rings = 6;
    const centerY = getTerrainHeight(zone.x, zone.z) + 0.12 + (zone.levelOffset || 0);
    const positions = [zone.x, centerY, zone.z];
    const indices = [];
    for (let ring = 1; ring <= rings; ring++) {
      for (let segment = 0; segment < segments; segment++) {
        const angle = (segment / segments) * Math.PI * 2;
        const scale = ring / rings;
        const edge = 1 + 0.12 * Math.sin(angle * 3 + zoneIndex) + 0.07 * Math.cos(angle * 5);
        const x = zone.x + Math.cos(angle) * zone.r * scale * edge;
        const z = zone.z + Math.sin(angle) * zone.r * scale * edge * 0.7;
        const waterY = zone.levelOffset
          ? centerY
          : getTerrainHeight(x, z) + 0.12;
        positions.push(x, waterY, z);
      }
    }
    for (let segment = 0; segment < segments; segment++) {
      const next = (segment + 1) % segments;
      indices.push(0, 1 + segment, 1 + next);
      for (let ring = 1; ring < rings; ring++) {
        const inner = 1 + (ring - 1) * segments;
        const outer = 1 + ring * segments;
        indices.push(inner + segment, outer + segment, outer + next, inner + segment, outer + next, inner + next);
      }
    }
    const waterGeo = new THREE.BufferGeometry();
    waterGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    waterGeo.setIndex(indices);
    waterGeo.computeVertexNormals();
    const pool = new THREE.Mesh(waterGeo, waterMat);
    pool.renderOrder = 2;
    mapGroup.add(pool);

    const ripple = new THREE.Mesh(
      new THREE.RingGeometry(zone.r * 0.15, zone.r * 0.19, 40),
      new THREE.MeshBasicMaterial({ color: 0xc3d1c2, transparent: true, opacity: 0.17, side: THREE.DoubleSide })
    );
    ripple.rotation.x = -Math.PI / 2;
    ripple.position.set(zone.x, centerY + 0.045, zone.z);
    mapGroup.add(ripple);
    waterRipples.push({ mesh: ripple, baseScale: 1, phase: zoneIndex * 1.7 });
  });

  if (activeMap.mudZones.length) {
    activeMap.mudZones.forEach((zone, index) => {
      const z = zone.z + (index % 2 === 0 ? 1.2 : -1.2);
      const x = activeMap.routeX ? activeMap.routeX(z) : zone.x;
      if (activeMap.mudTraps?.some(({ from, to }) => z > from - 1 && z < to + 1)) return;
      const puddle = new THREE.Mesh(new THREE.CircleGeometry(1, 24), waterMat);
      puddle.rotation.x = -Math.PI / 2;
      puddle.rotation.z = (Math.random() - 0.5) * 0.1;
      puddle.scale.set(2.0 + index % 2, 0.55 + (index % 2) * 0.18, 1);
      puddle.position.set(x, getTerrainHeight(x, z) + 0.16, z);
      puddle.renderOrder = 3;
      mapGroup.add(puddle);
    });
  }

  if (activeMap.stages) {
    const { finishZ, routeX, stageCount } = activeMap;
    const finishX = routeX(finishZ);
    const finishY = getTerrainHeight(finishX, finishZ);
    const gate = new THREE.Group();
    const postMat = new THREE.MeshStandardMaterial({ color: 0x463628, roughness: 0.9 });
    const markerMat = new THREE.MeshStandardMaterial({ color: 0xd5a64d, roughness: 0.75 });
    const postGeo = new THREE.CylinderGeometry(0.17, 0.22, 4.2, 7);
    const leftPost = new THREE.Mesh(postGeo, postMat);
    const rightPost = new THREE.Mesh(postGeo, postMat);
    leftPost.position.set(-4.2, 2.1, 0);
    rightPost.position.set(4.2, 2.1, 0);
    const lintel = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 8.6, 7), postMat);
    lintel.rotation.z = Math.PI / 2;
    lintel.position.y = 4.15;
    const marker = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.45, 0.28), markerMat);
    marker.position.set(0, 3.45, 0);
    gate.add(leftPost, rightPost, lintel, marker);
    gate.position.set(finishX, finishY, finishZ);
    gate.rotation.y = Math.atan2(routeX(finishZ + 1) - routeX(finishZ - 1), 2);
    gate.traverse((part) => {
      if (part.isMesh) part.castShadow = true;
    });
    mapGroup.add(gate);

    const stageColors = [0xe8a13b, 0x5ba9d5, 0xd96d45, 0x8dbb54, 0xc07bd6];
    activeMap.stages.forEach((stage, index) => {
      const z = stage.z;
      const heading = Math.atan2(routeX(z + 0.25) - routeX(z - 0.25), 0.5);
      const ledge = activeMap.ledge?.(z);
      const onLedge = ledge?.amount > 0.3;
      const side = onLedge ? -ledge.dropSide : index % 2 === 0 ? -1 : 1;
      const signOffset = side * (onLedge ? activeMap.halfWidth(z) + 0.9 : 5.5);
      const signX = routeX(z) + Math.cos(heading) * signOffset;
      const signZ = z - Math.sin(heading) * signOffset;
      const signY = getTerrainHeight(signX, signZ);
      const signGroup = new THREE.Group();
      const postMat = new THREE.MeshStandardMaterial({ color: 0x4b3828, roughness: 0.93 });
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 2.2, 6), postMat);
      post.position.y = 1.1;
      post.castShadow = true;

      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 192;
      const context = canvas.getContext('2d');
      context.fillStyle = '#17221c';
      context.fillRect(0, 0, canvas.width, canvas.height);
      const accentColor = stageColors[index % stageColors.length];
      context.fillStyle = `#${accentColor.toString(16).padStart(6, '0')}`;
      context.fillRect(0, 0, 20, canvas.height);
      context.fillStyle = '#ffffff';
      context.font = 'bold 62px Segoe UI, sans-serif';
      context.fillText(stage.id > stageCount ? 'FINISH' : `STAGE ${stage.id}`, 42, 78);
      context.font = 'bold 34px Segoe UI, sans-serif';
      context.fillStyle = '#d7dfd8';
      context.fillText(stage.label.toUpperCase(), 44, 142, 440);
      const signTexture = new THREE.CanvasTexture(canvas);
      signTexture.colorSpace = THREE.SRGBColorSpace;
      const board = new THREE.Mesh(
        new THREE.BoxGeometry(2.8, 1.05, 0.12),
        new THREE.MeshStandardMaterial({ map: signTexture, roughness: 0.86 })
      );
      board.position.set(0, 1.9, -0.2);
      board.castShadow = true;
      signGroup.add(post, board);
      signGroup.position.set(signX, signY, signZ);
      signGroup.rotation.y = heading;
      if (onLedge) signGroup.scale.setScalar(0.6);
      mapGroup.add(signGroup);
    });
  }

  buildRestArea();

  // RNG konsisten per map
  let seed = activeMap.id.split('').reduce((a, c) => a + c.charCodeAt(0) * 31, 777);
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const looseMeshes = [];
  if (activeMap.debrisZ) {
    const { routeX, debrisScale = 1, logHeight = 0.18 } = activeMap;
    const debrisRockMat = new THREE.MeshStandardMaterial({ color: 0x746b5d, roughness: 0.96 });
    const debrisWoodMat = new THREE.MeshStandardMaterial({ color: 0x503b28, roughness: 0.97 });
    for (const debrisZ of activeMap.debrisZ) {
      for (let obstacleIndex = 0; obstacleIndex < 7; obstacleIndex++) {
        const z = debrisZ - 3.6 + obstacleIndex * 1.15;
        if (activeMap.mudTraps?.some(({ from, to }) => z > from - 6 && z < to + 3)) continue;
        const side = (rand() - 0.5) * 5.2;
        const heading = Math.atan2(routeX(z + 0.2) - routeX(z - 0.2), 0.4);
        const x = routeX(z) + Math.cos(heading) * side;
        const worldZ = z - Math.sin(heading) * side;
        const groundY = getTerrainHeight(x, worldZ);

        if (obstacleIndex % 3 === 1) {
          const length = 1.0 + rand() * 0.65;
          const log = new THREE.Mesh(
            new THREE.CylinderGeometry(0.16, 0.22, length, 6),
            debrisWoodMat
          );
          log.rotation.x = Math.PI / 2;
          log.rotation.y = heading;
          log.position.set(x, groundY + logHeight, worldZ);
          log.castShadow = true;
          log.receiveShadow = true;
          looseMeshes.push(log);

          const logBody = new CANNON.Body({ mass: 0, material: groundMat });
          logBody.addShape(new CANNON.Box(new CANNON.Vec3(0.2, 0.2, length / 2)));
          logBody.position.set(x, groundY + logHeight, worldZ);
          logBody.quaternion.setFromEuler(0, heading, 0);
          addSceneryBody(logBody);
        } else {
          const radius = (0.28 + rand() * 0.22) * 0.45 * debrisScale;
          const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(radius, 0), debrisRockMat);
          rock.rotation.set(rand() * 0.5, rand() * Math.PI, rand() * 0.35);
          rock.scale.set(1.2, 0.78, 1.05);
          const visualHalfHeight = radius * 0.78;
          rock.position.set(x, groundY + visualHalfHeight * 0.25, worldZ);
          rock.castShadow = true;
          rock.receiveShadow = true;
          looseMeshes.push(rock);

          const rockBody = new CANNON.Body({ mass: 0, material: groundMat });
          rockBody.addShape(new CANNON.Sphere(radius * 0.75));
          rockBody.position.set(x, groundY + visualHalfHeight * 0.2, worldZ);
          addSceneryBody(rockBody);
        }
      }
    }
  }

  // 5. Pohon dan rumput: batched instances keep dense foliage inexpensive.

  if (activeMap.waterZones?.length) {
    const reedMat = new THREE.MeshStandardMaterial({ color: 0x687044, roughness: 0.95 });
    const reedTipMat = new THREE.MeshStandardMaterial({ color: 0x58442e, roughness: 0.9 });
    const reedGeo = new THREE.CylinderGeometry(0.035, 0.06, 1.15, 5);
    const reedTipGeo = new THREE.CapsuleGeometry(0.055, 0.22, 2, 5);
    for (const zone of activeMap.waterZones) {
      for (let i = 0; i < 9; i++) {
        const angle = (i / 9) * Math.PI * 2 + rand() * 0.35;
        const radius = zone.r * (0.78 + rand() * 0.24);
        const x = zone.x + Math.cos(angle) * radius;
        const z = zone.z + Math.sin(angle) * radius * 0.7;
        const y = getTerrainHeight(x, z);
        const stem = new THREE.Mesh(reedGeo, reedMat);
        stem.position.set(x, y + 0.55, z);
        stem.rotation.z = (rand() - 0.5) * 0.24;
        stem.rotation.x = (rand() - 0.5) * 0.2;
        mapGroup.add(stem);
        const tip = new THREE.Mesh(reedTipGeo, reedTipMat);
        tip.position.set(x, y + 1.2, z);
        tip.rotation.z = stem.rotation.z;
        mapGroup.add(tip);
      }
    }
  }

  if (activeMap.routeX && ['forest', 'swamp'].includes(activeMap.id)) {
    const bankStoneMat = new THREE.MeshStandardMaterial({ color: 0x665d4d, roughness: 0.96 });
    const branchMat = new THREE.MeshStandardMaterial({ color: 0x443425, roughness: 0.98 });
    for (let i = 0; i < 46; i++) {
      const courseLength = activeMap.id === 'forest' ? 150 : 78;
      const z = 5 + rand() * courseLength;
      const side = rand() < 0.5 ? -1 : 1;
      const x = activeMap.routeX(z) + side * (3.4 + rand() * 7.5);
      const y = getTerrainHeight(x, z);
      if (i % 3 === 0) {
        const length = 1.2 + rand() * 1.8;
        const branch = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.12, length, 5), branchMat);
        branch.position.set(x, y + 0.12, z);
        branch.rotation.z = Math.PI / 2 + (rand() - 0.5) * 0.3;
        branch.rotation.y = rand() * Math.PI;
        branch.castShadow = true;
        looseMeshes.push(branch);
      } else {
        const size = 0.18 + rand() * 0.42;
        const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(size, 0), bankStoneMat);
        stone.position.set(x, y + size * 0.45, z);
        stone.rotation.set(rand() * 0.8, rand() * Math.PI, rand() * 0.6);
        stone.scale.set(1.3, 0.65, 1.05);
        stone.castShadow = true;
        looseMeshes.push(stone);
      }
    }
  }

  const treeTrunks = [];
  const pineCrowns = [[], [], []];
  const broadCrowns = [];
  const treeDummy = new THREE.Object3D();
  const xBesideTrail = (offset, z) =>
    activeMap.routeX(z) + offset * Math.hypot(1, activeMap.routeX(z + 0.5) - activeMap.routeX(z - 0.5));
  const nearRestArea = (x, z) =>
    Math.hypot(x - activeMap.routeX(activeMap.restArea.z), z - activeMap.restArea.z) < 13;
  const addTreeInstance = (target, tree, yOffset, scaleFactor, colorHex) => {
    treeDummy.position.set(tree.x, tree.y + yOffset * tree.scale, tree.z);
    treeDummy.rotation.set(0, tree.yaw, 0);
    treeDummy.scale.setScalar(tree.scale * scaleFactor);
    treeDummy.updateMatrix();
    target.push({ matrix: treeDummy.matrix.clone(), color: new THREE.Color(colorHex) });
  };

  const houses = [];
  for (const village of activeMap.villages || []) {
    const { meshes, houses: added } = createVillage(village, {
      rand,
      place: (z, side, gap) => {
        const slope = activeMap.routeX(z + 0.5) - activeMap.routeX(z - 0.5);
        const stretch = Math.hypot(1, slope);
        const offset = side * ((activeMap.halfWidth?.(z) ?? 4.2) + gap);
        return {
          x: activeMap.routeX(z) + offset / stretch,
          z: z - (offset * slope) / stretch,
          heading: Math.atan(slope),
          heightAt: getTerrainHeight,
        };
      },
    });
    mapGroup.add(...meshes);
    houses.push(...added);
  }
  for (const { x, y, z, heading, half } of houses) {
    const body = new CANNON.Body({ mass: 0, material: groundMat });
    body.addShape(new CANNON.Box(new CANNON.Vec3(...half)));
    body.position.set(x, y, z);
    body.quaternion.setFromEuler(0, heading, 0);
    addSceneryBody(body);
  }
  for (const trap of activeMap.mudTraps || []) {
    const { meshes, walls } = createMudTrapScenery(trap, {
      map: activeMap,
      wallOffset: getTrapWall((trap.from + trap.to) / 2),
      heightAt: getTerrainHeight,
      rand,
    });
    mapGroup.add(...meshes);
    for (const { center, half, yaw, pitch } of walls) {
      const body = new CANNON.Body({ mass: 0, material: wetWoodMat, collisionFilterGroup: LOOSE_GROUP });
      body.addShape(new CANNON.Box(new CANNON.Vec3(...half)));
      body.position.copy(center);
      body.quaternion.setFromEuler(pitch, yaw, 0, 'YXZ');
      addSceneryBody(body);
    }
  }
  const nearHouse = (x, z, gap) => houses.some((house) => Math.hypot(x - house.x, z - house.z) < gap);

  // Rocks under alternating wheels keep the car rocking on the climbs
  for (const { from, to } of activeMap.rockSections || []) {
    const slabMat = new THREE.MeshStandardMaterial({ color: 0x8a857b, roughness: 0.55, flatShading: true });
    let side = 1;
    for (let z = from + 3; z < to - 2; z += 1.7) {
      side = -side;
      const slope = activeMap.routeX(z + 0.5) - activeMap.routeX(z - 0.5);
      const stretch = Math.hypot(1, slope);
      const offset = side * (0.78 + rand() * 0.25);
      const x = activeMap.routeX(z) + offset / stretch;
      const rockZ = z - (offset * slope) / stretch;
      const radius = 0.5 + rand() * 0.15;
      const y = getTerrainHeight(x, rockZ) - radius + 0.16 + rand() * 0.12;
      const slab = new THREE.Mesh(new THREE.IcosahedronGeometry(radius * 1.04, 1), slabMat);
      slab.position.set(x, y, rockZ);
      slab.rotation.set(rand() * 3, rand() * 3, 0);
      slab.receiveShadow = true;
      mapGroup.add(slab);
      const slabBody = new CANNON.Body({ mass: 0, material: groundMat });
      slabBody.addShape(new CANNON.Sphere(radius));
      slabBody.position.set(x, y, rockZ);
      addSceneryBody(slabBody);
    }
  }

  for (let i = 0; i < activeMap.treeCount; i++) {
    const courseLength = activeMap.id === 'forest' ? 150 : activeMap.id === 'rocky' ? 82 : 78;
    const spread = activeMap.id === 'forest' ? 100 : activeMap.id === 'rocky' ? 76 : 88;
    let tx;
    let tz;
    let trailGap = 0;
    if (activeMap.corridor) {
      tz = rand() * (activeMap.zMax + 12) - 14;
      const side = rand() < 0.5 ? -1 : 1;
      const { amount, dropSide } = activeMap.ledge(tz);
      const clearance = amount > 0 ? (dropSide === 0 || side === dropSide ? 5 : 3.2) : 1.6;
      // Squared so the forest is thickest right beside the trail
      trailGap = clearance + rand() ** 2 * 26;
      tx = xBesideTrail(side * (activeMap.halfWidth(tz) + trailGap), tz);
    } else {
      tx = (rand() - 0.5) * spread;
      tz = 5 + rand() * courseLength;
    }
    const nearCamp = Math.hypot(tx - state.baseCamp.x, tz - state.baseCamp.z) < 12;
    const onTrail = !activeMap.corridor && Math.abs(tx - activeMap.routeX(tz)) < (activeMap.id === 'forest' ? 8 : 5.2);
    const atBridge = bridgeSpecs.some(
      (bridge) => Math.abs(tz - bridge.z) < bridge.length / 2 + 2 && Math.abs(tx - activeMap.routeX(tz)) < 13
    );
    if (nearCamp || onTrail || atBridge) continue;

    const scale = 0.85 + rand() * 0.6;
    const ty = getTerrainHeight(tx, tz);
    const tree = { x: tx, y: ty, z: tz, scale, yaw: rand() * Math.PI * 2 };
    if (nearRestArea(tx, tz) || nearHouse(tx, tz, 5.5)) continue;
    const trunkTint = i % 3 === 0 ? 0x60462e : i % 3 === 1 ? 0x4e3827 : 0x705238;
    addTreeInstance(treeTrunks, tree, 2.1, 1, trunkTint);
    if (activeMap.technical) {
      const tierCount = i % 3 === 0 ? 2 : 3;
      for (let tier = 0; tier < tierCount; tier++) {
        const tierScale = 1 - tier * 0.2;
        const greenTint = (i + tier) % 3 === 0 ? 0x31592e : (i + tier) % 3 === 1 ? 0x426b34 : 0x557c3d;
        addTreeInstance(pineCrowns[tier], tree, 3.15 + tier * 1.05, tierScale, greenTint);
      }
    } else {
      const greenTint = i % 2 === 0 ? 0x42613a : 0x617343;
      addTreeInstance(broadCrowns, tree, 5.2, 1, greenTint);
    }
    trees.push(new THREE.Vector3(tx, ty + 1.5, tz));

    // Trees the car can't reach need no collision
    if (trailGap > 14) continue;
    const tBody = new CANNON.Body({ mass: 0 });
    tBody.addShape(new CANNON.Cylinder(0.32 * scale, 0.4 * scale, 4.2 * scale, 7));
    tBody.position.set(tx, ty + 2.1 * scale, tz);
    addSceneryBody(tBody);
  }

  // Split along the trail so chunks outside the view are skipped
  const addInstances = (geometry, material, instances, castShadow = true) => {
    const chunks = new Map();
    for (const instance of instances) {
      const key = Math.floor(instance.matrix.elements[14] / 30);
      if (!chunks.has(key)) chunks.set(key, []);
      chunks.get(key).push(instance);
    }
    for (const chunk of chunks.values()) {
      const mesh = new THREE.InstancedMesh(geometry, material, chunk.length);
      chunk.forEach((instance, index) => {
        mesh.setMatrixAt(index, instance.matrix);
        mesh.setColorAt(index, instance.color);
      });
      mesh.castShadow = castShadow;
      mesh.receiveShadow = castShadow;
      mesh.computeBoundingSphere();
      mapGroup.add(mesh);
    }
  };

  addInstances(treeTrunkGeometry, treeTrunkMaterial, treeTrunks);
  if (activeMap.technical) {
    pineCrowns.forEach((instances) => addInstances(pineTierGeometry, treeLeafMaterial, instances));
  } else {
    addInstances(broadCrownGeometry, treeLeafMaterial, broadCrowns);
  }

  if (activeMap.ledge) {
    const stakes = [];
    for (let z = 5; z < activeMap.finishZ; z += 2.5) {
      const { amount, dropSide } = activeMap.ledge(z);
      if (amount < 0.4) continue;
      const slope = activeMap.routeX(z + 0.5) - activeMap.routeX(z - 0.5);
      const stretch = Math.hypot(1, slope);
      for (const side of dropSide === 0 ? [-1, 1] : [dropSide]) {
        const offset = side * (activeMap.halfWidth(z) + 0.15);
        const x = activeMap.routeX(z) + offset / stretch;
        const stakeZ = z - (offset * slope) / stretch;
        treeDummy.position.set(x, getTerrainHeight(x, stakeZ) + 0.35, stakeZ);
        treeDummy.rotation.set(0, 0, 0);
        treeDummy.scale.set(1, 1, 1);
        treeDummy.updateMatrix();
        stakes.push({ matrix: treeDummy.matrix.clone(), color: new THREE.Color(Math.round(z / 2.5) % 2 ? 0xffffff : 0xff4a2e) });
      }
    }
    addInstances(
      new THREE.BoxGeometry(0.1, 0.9, 0.1),
      new THREE.MeshStandardMaterial({ roughness: 0.5, emissive: 0x552211 }),
      stakes
    );
  }

  const grassInstances = [];
  const grassBase = new THREE.Color(activeMap.grassColor || 0x65724b);
  const grassSpread = activeMap.id === 'forest' ? 96 : activeMap.id === 'rocky' ? 74 : 84;
  const grassCourseLength = activeMap.id === 'forest' ? 150 : activeMap.id === 'rocky' ? 82 : 78;
  const bladesPerClump = 5;
  for (let i = 0; i < (activeMap.grassCount || 0); i++) {
    let gx = (rand() - 0.5) * grassSpread;
    let gz = 5 + rand() * grassCourseLength;
    if (activeMap.corridor) {
      const side = gx < 0 ? -1 : 1;
      gz = ((gz - 5) / grassCourseLength) * (activeMap.zMax + 8) - 12;
      gx = xBesideTrail(side * (activeMap.halfWidth(gz) + 0.4 + (Math.abs(gx) / grassSpread) * 32), gz);
    } else if (Math.abs(gx - activeMap.routeX(gz)) < 3.7) continue;
    if (activeMap.waterZones?.some((zone) => Math.hypot(gx - zone.x, gz - zone.z) < zone.r * 0.88)) continue;
    if (activeMap.mudZones.some((zone) => Math.hypot(gx - zone.x, gz - zone.z) < zone.r * 0.82)) continue;

    const groundY = getTerrainHeight(gx, gz);
    const bladeHeight = (activeMap.grassHeight || 0.8) * (0.55 + rand() * 0.8);
    const shade = 0.78 + rand() * 0.42;
    const tint = grassBase.clone().multiplyScalar(shade);
    for (let blade = 0; blade < bladesPerClump; blade++) {
      treeDummy.position.set(gx, groundY, gz);
      treeDummy.rotation.set((rand() - 0.5) * 0.22, (blade / bladesPerClump) * Math.PI + rand() * 0.22, (rand() - 0.5) * 0.22);
      treeDummy.scale.set(0.95 + rand() * 0.7, bladeHeight * (0.78 + rand() * 0.42), 0.95 + rand() * 0.7);
      treeDummy.updateMatrix();
      grassInstances.push({ matrix: treeDummy.matrix.clone(), color: tint.clone() });
    }
  }
  addInstances(grassBladeGeometry, grassBladeMaterial, grassInstances, false);

  // 6. Batu (Rock Crawling)
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x646b75, roughness: 0.92 });
  const rockMatDark = new THREE.MeshStandardMaterial({ color: 0x4b5159, roughness: 0.95 });

  for (let i = 0; i < activeMap.rockCount; i++) {
    let rx = activeMap.id === 'rocky' ? (rand() - 0.5) * 45 : (rand() - 0.5) * 115;
    let rz = activeMap.id === 'forest' ? 4 + rand() * 153 : 5 + rand() * (activeMap.id === 'rocky' ? 82 : 78);
    if (activeMap.corridor) {
      rz = ((rz - 5) / 78) * activeMap.finishZ + 8;
      rx = xBesideTrail(Math.sign(rx) * (activeMap.halfWidth(rz) + 1.2 + Math.abs(rx) / 4), rz);
    }
    if (Math.hypot(rx - state.baseCamp.x, rz - state.baseCamp.z) < 11 || nearHouse(rx, rz, 4)) continue;
    if (activeMap.id === 'forest' && Math.abs(rx - activeMap.routeX(rz)) < 5.5) continue;

    // Rocks in the lane must fit under the car
    const largest = Math.abs(rx - activeMap.routeX(rz)) < 3 ? 0.48 : 1;
    const rr = Math.min(largest, (activeMap.id === 'rocky' ? 0.42 : 0.32) + rand() * 0.38);
    const ry = getTerrainHeight(rx, rz);
    const mesh = new THREE.Mesh(
      new THREE.DodecahedronGeometry(rr, 0),
      i % 2 === 0 ? rockMatDark : rockMat
    );
    mesh.scale.set(1.05 + rand() * 0.25, 0.48 + rand() * 0.22, 1.0 + rand() * 0.25);
    mesh.rotation.set(rand() * 1.2, rand() * Math.PI, rand() * 1.2);
    mesh.position.set(rx, ry + rr * 0.14, rz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    looseMeshes.push(mesh);
    rocks.push({ pos: mesh.position.clone(), r: rr });

    const rBody = new CANNON.Body({ mass: 0 });
    rBody.addShape(new CANNON.Sphere(rr * 0.7));
    rBody.position.set(rx, ry + rr * 0.08, rz);
    addSceneryBody(rBody);
  }

  addMerged(looseMeshes);

  // Posisikan ulang mobil di atas Base Camp map baru
  chassisBody.position.set(0, getTerrainHeight(0, 4) + 0.78, 4);
  chassisBody.quaternion.set(0, 0, 0, 1);
  chassisBody.velocity.set(0, 0, 0);
  chassisBody.angularVelocity.set(0, 0, 0);
  chassisBody.aabbNeedsUpdate = true;
  chassisBody.wakeUp();
}
