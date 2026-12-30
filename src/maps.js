import * as THREE from 'three';

export const clamp01 = (value) => Math.max(0, Math.min(1, value));
export const smooth01 = (value) => {
  const t = clamp01(value);
  return t * t * (3 - 2 * t);
};

export function forestTrailX(z) {
  const progress = clamp01((z - 18) / 132);
  return 13 * Math.sin(progress * Math.PI * 3) + 1.4 * Math.sin(progress * Math.PI * 6);
}

const FOREST_STAGE_LABELS = [
  'Start / persiapan',
  'Tanjakan lumpur',
  'Batu kecil',
  'Kayu melintang',
  'Tikungan hutan',
  'Lumpur dalam',
  'Turunan landai',
  'Batu dan kayu',
  'Tepian jurang',
  'Tanjakan berkelok',
  'Lintasan berlumpur',
  'Batu kecil',
  'Turunan berkelok',
  'Kayu melintang',
  'Tepian jurang',
  'Tanjakan hutan',
  'Lumpur dan batu',
  'Turunan landai',
  'Tikungan terakhir',
  'Batu dan kayu',
  'Finish',
];
const FOREST_STAGES = FOREST_STAGE_LABELS.map((label, index) => ({
  id: index + 1,
  z: index === 0 ? 5 : 10 + (index - 1) * (133 / 18),
  label,
}));

const toStages = (entries) => entries.map(([z, label], index) => ({ id: index + 1, z, label }));

const ROCKY_STAGES = toStages([
  [5, 'Start / persiapan'],
  [13, 'Undakan granit'],
  [21, 'Turunan miring'],
  [27, 'Undakan kedua'],
  [35, 'Lereng miring'],
  [41, 'Undakan ketiga'],
  [49, 'Punggungan batu'],
  [57, 'Kemiringan samping'],
  [66, 'Undakan terjal'],
  [75, 'Tanjakan akhir'],
  [84, 'Finish'],
]);

const DESERT_STAGES = toStages([
  [5, 'Start / persiapan'],
  [12, 'Bukit pasir'],
  [20, 'Punggungan pasir'],
  [30, 'Lereng miring'],
  [39, 'Turunan ke sungai'],
  [47, 'Seberang sungai'],
  [57, 'Tepi sungai'],
  [67, 'Tikungan gurun'],
  [78, 'Finish'],
]);

// Checkpoints stay off the bridges because a reset spawns on the ground
const BLUFF_STAGES = toStages([
  [5, 'Start / persiapan'],
  [12, 'Tanjakan tebing'],
  [20, 'Jembatan pertama'],
  [42, 'Lereng tebing'],
  [48, 'Jembatan kedua'],
  [70, 'Undakan batu'],
  [75, 'Tikungan curam'],
  [81, 'Finish'],
]);

export function getStageNumber(map, z) {
  return Math.min(map.stageCount, 1 + map.stages.slice(1).filter((stage) => z > stage.z + 1).length);
}

const BLUFF_BRIDGES = [{ z: 30, length: 10 }, { z: 56, length: 10 }];

function forestElevation(progress) {
  const keys = [
    [0, 0],
    [0.2, 3.2],
    [0.38, 6.5],
    [0.55, 8.5],
    [0.68, 7.3],
    [0.83, 4.2],
    [1, 1.5],
  ];
  for (let i = 0; i < keys.length - 1; i++) {
    const [startT, startY] = keys[i];
    const [endT, endY] = keys[i + 1];
    if (progress <= endT) {
      const t = smooth01((progress - startT) / (endT - startT));
      return THREE.MathUtils.lerp(startY, endY, t);
    }
  }
  return keys[keys.length - 1][1];
}

function rockyTrailX(z) {
  const progress = clamp01((z - 5) / 82);
  return 12 * Math.sin(progress * Math.PI * 3) + 1.8 * Math.sin(progress * Math.PI * 7);
}

function desertTrailX(z) {
  return 4.2 * Math.sin((z - 4) * 0.065) + 2.1 * Math.sin((z - 4) * 0.15);
}

function swampTrailX(z) {
  const progress = clamp01((z - 5) / 78);
  return 10 * Math.sin(progress * Math.PI * 3.2) + 2 * Math.sin(progress * Math.PI * 8);
}

function forestTerrainHeight(x, z) {
  const progress = clamp01((z - 5) / 150);
  const centerX = forestTrailX(z);
  const signedOffset = x - centerX;
  const trailDistance = Math.abs(signedOffset);
  const climb = forestElevation(progress) + 0.12 * Math.sin(progress * Math.PI * 14);
  const camber = signedOffset * (0.015 + 0.02 * Math.sin(progress * Math.PI * 6 + 0.5));
  const trailBumps =
    (0.08 * Math.sin(progress * Math.PI * 18) + 0.04 * Math.sin(progress * Math.PI * 36)) *
    Math.exp(-(trailDistance * trailDistance) / 26);
  const rutGrooves =
    -0.07 * Math.exp(-Math.pow((trailDistance - 1.05) / 0.55, 2)) +
    0.05 * Math.exp(-Math.pow(trailDistance / 0.65, 2));
  const cliffSideOffset = signedOffset;
  const ravineRidge = 0.85 * Math.exp(-Math.pow((cliffSideOffset - 5.6) / 1.6, 2));
  const ravineDrop = -6.2 * smooth01((cliffSideOffset - 6.6) / 9.5);
  const distantTerrain =
    1.1 * Math.sin(x * 0.12 + z * 0.04) +
    0.9 * Math.cos(z * 0.11 - x * 0.035) +
    0.25 * Math.sin((x + z) * 0.2);
  const rawHeight =
    climb + camber + trailBumps + rutGrooves + ravineRidge + ravineDrop +
    distantTerrain * (1 - Math.exp(-(trailDistance * trailDistance) / 48));
  const startGridPad = Math.exp(-(x * x / 220 + (z - 5) ** 2 / 130));
  return rawHeight * (1 - startGridPad * 0.94);
}

function rockyTerrainHeight(x, z) {
  const progress = clamp01((z - 5) / 82);
  const trailX = rockyTrailX(z);
  const trailDistance = Math.abs(x - trailX);
  const baseClimb = progress * 18 + 1.8 * Math.sin(progress * Math.PI * 5);
  const stoneSteps =
    0.9 * smooth01((z - 14) / 1.6) +
    0.68 * smooth01((z - 27) / 1.6) +
    0.9 * smooth01((z - 41) / 1.6) +
    0.68 * smooth01((z - 54) / 1.6) +
    0.9 * smooth01((z - 68) / 1.6);
  const slabRoughness =
    (0.32 * Math.sin(z * 0.48) + 0.18 * Math.sin((x + z) * 0.72)) *
    Math.exp(-(trailDistance * trailDistance) / 38);
  const camber = (x - trailX) * (0.08 + 0.12 * Math.sin(progress * Math.PI * 4));
  const shoulderCut = -1.6 * smooth01((trailDistance - 5) / 5);
  const ridge = 3.5 * Math.exp(-Math.pow((trailDistance - 11) / 3.5, 2));
  return baseClimb + stoneSteps + slabRoughness + camber + shoulderCut + ridge;
}

function desertTerrainHeight(x, z) {
  const riverDistance = Math.hypot(x - desertTrailX(48), (z - 48) * 1.7);
  const windWarp = Math.sin(x * 0.025 + z * 0.018) * 2.4;
  const dunes =
    Math.sin(x * 0.052 + z * 0.026 + windWarp) * 3.3 +
    Math.cos(z * 0.047 - x * 0.022) * 2.5 +
    Math.sin((x - z) * 0.09) * 0.45;
  const riverbed = 1.25 * Math.exp(-(riverDistance * riverDistance) / 64);
  return dunes - riverbed;
}

function bluffClimb(z) {
  const progress = clamp01((z - 5) / 78);
  return (
    progress * 30 +
    Math.sin(progress * Math.PI * 6) +
    0.5 * smooth01((z - 17) / 1.7) +
    0.5 * smooth01((z - 43) / 1.7) +
    0.5 * smooth01((z - 71) / 1.7)
  );
}

function billyGoatTerrainHeight(x, z) {
  const progress = clamp01((z - 5) / 78);
  const offset = x - swampTrailX(z);
  const routeSlope = (swampTrailX(z + 1) - swampTrailX(z - 1)) / 2;
  const climbSlope = (bluffClimb(z + 1) - bluffClimb(z - 1)) / 2;
  const stretch = Math.hypot(1, routeSlope);
  const trailDistance = Math.abs(offset) / stretch;

  // Cancels the side tilt a diagonal trail gets from the climb
  const benchSlope = (climbSlope * routeSlope) / (stretch * stretch) + 0.05 * Math.sin(progress * Math.PI * 6);
  const benchHalfWidth = 5 * stretch;
  const onBench = Math.max(-benchHalfWidth, Math.min(benchHalfWidth, offset));
  const bluffSlope = 0.24 + 0.28 * Math.sin(progress * Math.PI * 6 + 0.4);
  const camber = onBench * benchSlope + (offset - onBench) * bluffSlope;

  const rockNoise =
    (0.28 * Math.sin(x * 0.31 + z * 0.18) + 0.16 * Math.cos(x * 0.52 - z * 0.25)) *
    Math.exp(-(trailDistance * trailDistance) / 42);
  const cliffShelf = 7 * Math.exp(-Math.pow((trailDistance - 11) / 3, 2));
  const cliffDrop = -10 * smooth01((trailDistance - 13) / 12);
  const gorges = BLUFF_BRIDGES.reduce(
    (sum, bridge) =>
      sum + 6 * Math.exp(-Math.pow((z - bridge.z) / (bridge.length * 0.375), 4)) * Math.exp(-Math.pow(trailDistance / 7, 4)),
    0
  );
  return bluffClimb(z) + camber + rockNoise + cliffShelf + cliffDrop - gorges;
}

export const AVAILABLE_MAPS = [
  {
    id: 'forest',
    label: 'D — Pyengana Jeep Track',
    skyColor: 0x9bc4e2,
    fogDensity: 0.008,
    sunIntensity: 1.4,
    hemiIntensity: 0.9,
    groundColorLow: 0x40583a,
    groundColorMid: 0x65543c,
    groundColorHigh: 0x77766b,
    treeCount: 900,
    rockCount: 90,
    grassCount: 7500,
    grassColor: 0x829c60,
    grassHeight: 0.76,
    routeX: forestTrailX,
    stages: FOREST_STAGES,
    stageCount: 20,
    finishZ: 143,
    surfaceType: 'grass',
    routeSurfaceType: 'mud',
    mudGrip: 0.48,
    mudDrag: 0.06,
    waterGrip: 0.72,
    waterDrag: 0.35,
    trailColor: 0x624d36,
    trailEdgeColor: 0x4b593d,
    mudZones: [
      { x: forestTrailX(22), z: 22, r: 7.5 },
      { x: forestTrailX(49), z: 49, r: 8.0 },
      { x: forestTrailX(78), z: 78, r: 7.5 },
      { x: forestTrailX(107), z: 107, r: 8.5 },
      { x: forestTrailX(137), z: 137, r: 7.5 },
    ],
    waterZones: [
    ],
    heightFn: forestTerrainHeight,
  },
  {
    id: 'rocky',
    label: 'A — Rubicon Trail (Granit)',
    skyColor: 0xc2b29f,
    fogDensity: 0.009,
    sunIntensity: 1.5,
    hemiIntensity: 0.75,
    groundColorLow: 0x5c5346,
    groundColorMid: 0x6e655a,
    groundColorHigh: 0x4b5563,
    treeCount: 80,
    rockCount: 108,
    grassCount: 1100,
    grassColor: 0x88885e,
    grassHeight: 0.48,
    routeX: rockyTrailX,
    stages: ROCKY_STAGES,
    stageCount: 10,
    finishZ: 84,
    surfaceType: 'rock',
    routeSurfaceType: 'rock',
    mudGrip: 0.42,
    mudDrag: 0.08,
    waterGrip: 0.72,
    waterDrag: 0.35,
    trailColor: 0x62584d,
    trailEdgeColor: 0x71624e,
    mudZones: [],
    heightFn: rockyTerrainHeight,
  },
  {
    id: 'desert',
    label: 'B — Munja Track (Sungai Dangkal)',
    skyColor: 0xf6d4a4,
    fogDensity: 0.006,
    sunIntensity: 1.75,
    hemiIntensity: 1.0,
    groundColorLow: 0xc28f52,
    groundColorMid: 0xd9a76a,
    groundColorHigh: 0xe6be8a,
    treeCount: 18,
    rockCount: 18,
    grassCount: 1400,
    grassColor: 0xb09a63,
    grassHeight: 0.4,
    routeX: desertTrailX,
    stages: DESERT_STAGES,
    stageCount: 8,
    finishZ: 78,
    surfaceType: 'sand',
    routeSurfaceType: 'dirt',
    mudGrip: 0.52,
    mudDrag: 0.1,
    waterGrip: 0.66,
    waterDrag: 0.9,
    trailColor: 0x9c7040,
    trailEdgeColor: 0xb88b52,
    mudZones: [],
    waterZones: [{ x: desertTrailX(48), z: 48, r: 9, levelOffset: 0.38 }],
    heightFn: desertTerrainHeight,
  },
  {
    id: 'swamp',
    label: 'C — Billy Goat Bluff (Tebing Curam)',
    skyColor: 0x6f827c,
    fogDensity: 0.014,
    sunIntensity: 0.85,
    hemiIntensity: 0.65,
    groundColorLow: 0x2f3e2e,
    groundColorMid: 0x3b3526,
    groundColorHigh: 0x4b4b42,
    treeCount: 260,
    rockCount: 112,
    grassCount: 3200,
    grassColor: 0x92915f,
    grassHeight: 0.66,
    routeX: swampTrailX,
    stages: BLUFF_STAGES,
    stageCount: 7,
    finishZ: 81,
    bridges: BLUFF_BRIDGES,
    surfaceType: 'rock',
    routeSurfaceType: 'rock',
    mudGrip: 0.42,
    mudDrag: 0.08,
    waterGrip: 0.72,
    waterDrag: 0.35,
    trailColor: 0x665f55,
    trailEdgeColor: 0x4d4a45,
    mudZones: [],
    waterZones: [],
    heightFn: billyGoatTerrainHeight,
  },
];
