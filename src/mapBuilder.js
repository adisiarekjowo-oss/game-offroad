import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { state } from './state.js';
import { AVAILABLE_MAPS, forestTrailX } from './maps.js';
import { hemiLight, renderer, scene, sun } from './scene.js';
import { chassisBody, groundMat, world } from './physics.js';

export const trees = [];
const rocks = [];
export const waterRipples = [];

const treeTrunkGeometry = new THREE.CylinderGeometry(0.28, 0.4, 4.2, 7);
const pineTierGeometry = new THREE.ConeGeometry(1.9, 2.8, 7);
const broadCrownGeometry = new THREE.ConeGeometry(2.2, 5, 7);
const treeTrunkMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 });
const treeLeafMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88 });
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

const sizeX = 224;
const sizeZ = 336;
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
  terrainMaterialCache.set(key, material);
  return material;
}

export function getTerrainHeight(x, z) {
  const h = activeMap.heightFn(x, z);
  const campDistSq = x * x + (z - 6) * (z - 6);
  const campFlatten = Math.exp(-campDistSq / 210);
  return h * (1 - campFlatten);
}

function clearCurrentMap() {
  while (mapGroup.children.length > 0) {
    const obj = mapGroup.children.pop();
    mapGroup.remove(obj);
  }
  mapPhysicsBodies.forEach((b) => world.removeBody(b));
  mapPhysicsBodies = [];
  trees.length = 0;
  rocks.length = 0;
  waterRipples.length = 0;
}

export function buildMap(mapId) {
  activeMap = AVAILABLE_MAPS.find((m) => m.id === mapId) || AVAILABLE_MAPS[0];
  state.selectedMap = activeMap.id;
  state.mudZones = activeMap.mudZones;
  state.checkpointStageIndex = -1;

  clearCurrentMap();

  if (!state.isNight) {
    scene.background.setHex(activeMap.skyColor);
    scene.fog.color.setHex(activeMap.skyColor);
    hemiLight.intensity = activeMap.hemiIntensity;
    sun.intensity = activeMap.sunIntensity;
  }
  scene.fog.density = activeMap.fogDensity;

  // 1. Heightfield physics
  const matrix = [];
  for (let i = 0; i < sizeX; i++) {
    matrix.push([]);
    for (let j = 0; j < sizeZ; j++) {
      const wx = (i - sizeX / 2) * elemSize;
      const wz = -(j - sizeZ / 2) * elemSize;
      matrix[i].push(getTerrainHeight(wx, wz));
    }
  }
  const hfShape = new CANNON.Heightfield(matrix, { elementSize: elemSize });
  const hfBody = new CANNON.Body({ mass: 0, material: groundMat });
  hfBody.addShape(hfShape);
  hfBody.position.set(-(sizeX / 2) * elemSize, 0, (sizeZ / 2) * elemSize);
  hfBody.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
  world.addBody(hfBody);
  mapPhysicsBodies.push(hfBody);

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
    const worldZ = vz + elemSize / 2;
    const vy = getTerrainHeight(worldX, worldZ);
    posAttr.setY(i, vy);
    uvAttr.setXY(
      i,
      (uvAttr.getX(i) * terrainWidth - terrainWidth / 2 - elemSize / 2) / 6,
      (uvAttr.getY(i) * terrainDepth - terrainDepth / 2 + elemSize / 2) / 6
    );

    const trailDistance = activeMap.routeX ? Math.abs(worldX - activeMap.routeX(worldZ)) : Infinity;
    const slopeX = (getTerrainHeight(worldX + 1, worldZ) - getTerrainHeight(worldX - 1, worldZ)) / 2;
    const slopeZ = (getTerrainHeight(worldX, worldZ + 1) - getTerrainHeight(worldX, worldZ - 1)) / 2;
    const slope = Math.hypot(slopeX, slopeZ);
    if (activeMap.id === 'forest') {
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

  const terrainMesh = new THREE.Mesh(
    terrainGeo,
    createTerrainMaterial(activeMap.surfaceType || 'dirt')
  );
  terrainMesh.position.set(-elemSize / 2, 0, elemSize / 2);
  terrainMesh.receiveShadow = true;
  mapGroup.add(terrainMesh);

  // Track surface with two tire-worn ruts, following the terrain in every biome.
  if (activeMap.routeX) {
    const routeSamples = activeMap.id === 'forest' ? 301 : 77;
    const crossOffsets = [-3.8, -2.0, -1.15, -0.72, 0.72, 1.15, 2.0, 3.8];
    const routePositions = [];
    const routeColors = [];
    const routeUvs = [];
    const routeIndices = [];
    const shoulderColor = new THREE.Color(activeMap.trailEdgeColor);
    const rutColor = new THREE.Color(activeMap.id === 'desert' ? 0x795b3b : 0x33271d);
    const mudColor = new THREE.Color(activeMap.trailColor);

    for (let row = 0; row < routeSamples; row++) {
      const z = activeMap.id === 'forest' ? 5 + row * 0.5 : 5 + row;
      const centerX = activeMap.routeX(z);
      const dx = activeMap.routeX(z - 0.25) - activeMap.routeX(z + 0.25);
      const dz = -0.5;
      const tangentLength = Math.hypot(dx, dz) || 1;
      const normalX = -dz / tangentLength;
      const normalZ = dx / tangentLength;

      crossOffsets.forEach((offset, edgeIndex) => {
        const x = centerX + normalX * offset;
        const worldZ = z + normalZ * offset;
        routePositions.push(x, getTerrainHeight(x, worldZ) + 0.075, worldZ);
        routeUvs.push(x / 6, worldZ / 6);
        const color =
          edgeIndex === 0 || edgeIndex === crossOffsets.length - 1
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

  // Muddy suspension bridges: articulated-looking planks, portal towers, sagging cables, and vertical hangers.
  const bridgeSpecs = activeMap.bridges || [];
  if (bridgeSpecs.length) {
    const bridgeWidth = 6.4;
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
      const side = index % 2 === 0 ? -1 : 1;
      const signX = routeX(z) + Math.cos(heading) * side * 5.5;
      const signZ = z - Math.sin(heading) * side * 5.5;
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
      board.position.set(0, 1.9, 0);
      board.castShadow = true;
      signGroup.add(post, board);
      signGroup.position.set(signX, signY, signZ);
      signGroup.rotation.y = heading;
      mapGroup.add(signGroup);
    });
  }

  // RNG konsisten per map
  let seed = activeMap.id.split('').reduce((a, c) => a + c.charCodeAt(0) * 31, 777);
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  if (activeMap.id === 'forest') {
    const debrisRockMat = new THREE.MeshStandardMaterial({ color: 0x746b5d, roughness: 0.96 });
    const debrisWoodMat = new THREE.MeshStandardMaterial({ color: 0x503b28, roughness: 0.97 });
    for (const stage of activeMap.stages) {
      for (let obstacleIndex = 0; obstacleIndex < 7; obstacleIndex++) {
        const z = stage.z - 3.6 + obstacleIndex * 1.15;
        const side = (rand() - 0.5) * 5.2;
        const heading = Math.atan2(forestTrailX(z + 0.2) - forestTrailX(z - 0.2), 0.4);
        const x = forestTrailX(z) + Math.cos(heading) * side;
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
          log.position.set(x, groundY + 0.18, worldZ);
          log.castShadow = true;
          log.receiveShadow = true;
          mapGroup.add(log);

          const logBody = new CANNON.Body({ mass: 0, material: groundMat });
          logBody.addShape(new CANNON.Box(new CANNON.Vec3(0.2, 0.2, length / 2)));
          logBody.position.set(x, groundY + 0.18, worldZ);
          logBody.quaternion.setFromEuler(0, heading, 0);
          world.addBody(logBody);
          mapPhysicsBodies.push(logBody);
        } else {
          const radius = (0.28 + rand() * 0.22) * 0.45;
          const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(radius, 0), debrisRockMat);
          rock.rotation.set(rand() * 0.5, rand() * Math.PI, rand() * 0.35);
          rock.scale.set(1.2, 0.78, 1.05);
          const visualHalfHeight = radius * 0.78;
          rock.position.set(x, groundY + visualHalfHeight * 0.25, worldZ);
          rock.castShadow = true;
          rock.receiveShadow = true;
          mapGroup.add(rock);

          const rockBody = new CANNON.Body({ mass: 0, material: groundMat });
          rockBody.addShape(new CANNON.Sphere(radius * 0.75));
          rockBody.position.set(x, groundY + visualHalfHeight * 0.2, worldZ);
          world.addBody(rockBody);
          mapPhysicsBodies.push(rockBody);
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
        mapGroup.add(branch);
      } else {
        const size = 0.18 + rand() * 0.42;
        const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(size, 0), bankStoneMat);
        stone.position.set(x, y + size * 0.45, z);
        stone.rotation.set(rand() * 0.8, rand() * Math.PI, rand() * 0.6);
        stone.scale.set(1.3, 0.65, 1.05);
        stone.castShadow = true;
        mapGroup.add(stone);
      }
    }
  }

  const treeTrunks = [];
  const pineCrowns = [[], [], []];
  const broadCrowns = [];
  const treeDummy = new THREE.Object3D();
  const addTreeInstance = (target, tree, yOffset, scaleFactor, colorHex) => {
    treeDummy.position.set(tree.x, tree.y + yOffset * tree.scale, tree.z);
    treeDummy.rotation.set(0, tree.yaw, 0);
    treeDummy.scale.setScalar(tree.scale * scaleFactor);
    treeDummy.updateMatrix();
    target.push({ matrix: treeDummy.matrix.clone(), color: new THREE.Color(colorHex) });
  };

  for (let i = 0; i < activeMap.treeCount; i++) {
    const courseLength = activeMap.id === 'forest' ? 150 : activeMap.id === 'rocky' ? 82 : 78;
    const spread = activeMap.id === 'forest' ? 100 : activeMap.id === 'rocky' ? 76 : 88;
    const tx = (rand() - 0.5) * spread;
    const tz = 5 + rand() * courseLength;
    const nearCamp = Math.hypot(tx - state.baseCamp.x, tz - state.baseCamp.z) < 12;
    const onTrail = activeMap.routeX && Math.abs(tx - activeMap.routeX(tz)) < (activeMap.id === 'forest' ? 8 : 5.2);
    const onCenter = !activeMap.routeX && Math.abs(tx) < 6 && tz < 6 && tz > -72;
    const atBridge = bridgeSpecs.some(
      (bridge) => Math.abs(tz - bridge.z) < bridge.length / 2 + 2 && Math.abs(tx - activeMap.routeX(tz)) < 13
    );
    if (nearCamp || onTrail || onCenter || atBridge) continue;

    const scale = 0.85 + rand() * 0.6;
    const ty = getTerrainHeight(tx, tz);
    const tree = { x: tx, y: ty, z: tz, scale, yaw: rand() * Math.PI * 2 };
    const trunkTint = i % 3 === 0 ? 0x60462e : i % 3 === 1 ? 0x4e3827 : 0x705238;
    addTreeInstance(treeTrunks, tree, 2.1, 1, trunkTint);
    if (activeMap.id === 'forest') {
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

    const tBody = new CANNON.Body({ mass: 0 });
    tBody.addShape(new CANNON.Cylinder(0.32 * scale, 0.4 * scale, 4.2 * scale, 7));
    tBody.position.set(tx, ty + 2.1 * scale, tz);
    world.addBody(tBody);
    mapPhysicsBodies.push(tBody);
  }

  const addInstances = (geometry, material, instances) => {
    if (!instances.length) return;
    const mesh = new THREE.InstancedMesh(geometry, material, instances.length);
    instances.forEach((instance, index) => {
      mesh.setMatrixAt(index, instance.matrix);
      mesh.setColorAt(index, instance.color);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    mapGroup.add(mesh);
  };

  addInstances(treeTrunkGeometry, treeTrunkMaterial, treeTrunks);
  if (activeMap.id === 'forest') {
    pineCrowns.forEach((instances) => addInstances(pineTierGeometry, treeLeafMaterial, instances));
  } else {
    addInstances(broadCrownGeometry, treeLeafMaterial, broadCrowns);
  }

  const grassInstances = [];
  const grassBase = new THREE.Color(activeMap.grassColor || 0x65724b);
  const grassSpread = activeMap.id === 'forest' ? 96 : activeMap.id === 'rocky' ? 74 : 84;
  const grassCourseLength = activeMap.id === 'forest' ? 150 : activeMap.id === 'rocky' ? 82 : 78;
  const bladesPerClump = 5;
  const grassBladeCount = (activeMap.grassCount || 0) * bladesPerClump;
  for (let i = 0; i < (activeMap.grassCount || 0); i++) {
    const gx = (rand() - 0.5) * grassSpread;
    const gz = 5 + rand() * grassCourseLength;
    const trailDistance = activeMap.routeX ? Math.abs(gx - activeMap.routeX(gz)) : 100;
    if (trailDistance < 3.7) continue;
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
  if (grassInstances.length) {
    const grassMesh = new THREE.InstancedMesh(grassBladeGeometry, grassBladeMaterial, grassBladeCount);
    grassInstances.forEach((instance, index) => {
      grassMesh.setMatrixAt(index, instance.matrix);
      grassMesh.setColorAt(index, instance.color);
    });
    grassMesh.count = grassInstances.length;
    grassMesh.instanceMatrix.needsUpdate = true;
    if (grassMesh.instanceColor) grassMesh.instanceColor.needsUpdate = true;
    grassMesh.castShadow = false;
    grassMesh.receiveShadow = false;
    grassMesh.computeBoundingSphere();
    mapGroup.add(grassMesh);
  }

  // 6. Batu (Rock Crawling)
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x646b75, roughness: 0.92 });
  const rockMatDark = new THREE.MeshStandardMaterial({ color: 0x4b5159, roughness: 0.95 });

  for (let i = 0; i < activeMap.rockCount; i++) {
    const rx = activeMap.id === 'rocky' ? (rand() - 0.5) * 45 : (rand() - 0.5) * 115;
    const rz = activeMap.id === 'forest' ? 4 + rand() * 153 : 5 + rand() * (activeMap.id === 'rocky' ? 82 : 78);
    if (Math.hypot(rx - state.baseCamp.x, rz - state.baseCamp.z) < 11) continue;
    if (activeMap.id === 'forest' && Math.abs(rx - forestTrailX(rz)) < 5.5) continue;

const rr = (activeMap.id === 'rocky' ? 0.42 : 0.32) + rand() * 0.38;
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
    mapGroup.add(mesh);
    rocks.push({ pos: mesh.position.clone(), r: rr });

    const rBody = new CANNON.Body({ mass: 0 });
    rBody.addShape(new CANNON.Sphere(rr * 0.7));
    rBody.position.set(rx, ry + rr * 0.08, rz);
    world.addBody(rBody);
    mapPhysicsBodies.push(rBody);
  }

  // Posisikan ulang mobil di atas Base Camp map baru
  chassisBody.position.set(0, getTerrainHeight(0, 4) + 0.78, 4);
  chassisBody.quaternion.set(0, 0, 0, 1);
  chassisBody.velocity.set(0, 0, 0);
  chassisBody.angularVelocity.set(0, 0, 0);
  chassisBody.aabbNeedsUpdate = true;
  chassisBody.wakeUp();
}
