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

// The upper course sits past an inserted stretch, so both halves around the supply post match
const INSERT_AT = 200;
const INSERT_LENGTH = 226;
// Each half also ends with the same block of side slopes, hairpins, a slick rock climb and an S descent
const BLOCK_AT = 424;
const BLOCK_LENGTH = 200;
const BLOCKS = [{ at: BLOCK_AT, turn: 1 }, { at: 1062, turn: -1 }];
const late = (z) => z + BLOCK_LENGTH;
const upper = (z) => late(z + INSERT_LENGTH);
const shiftRange = (range) => ({ ...range, from: upper(range.from), to: upper(range.to) });
const inBlocks = (build) => BLOCKS.flatMap(({ at, turn }) => build((offset) => at + offset, turn));

// dropSide 0 is a ridge that falls away on both sides; tilt leans the lane toward the drop
// Cars are 1.3-2 m wide, so halfWidth leaves only a few hand widths to spare
const EXTREME_LEDGES = [
  { from: 87, to: 129, dropSide: 1, halfWidth: 1.15 },
  { from: 165, to: 197, dropSide: 0, halfWidth: 1.2 },
  { from: 237, to: 277, dropSide: -1, halfWidth: 1.2, tilt: 0.08 },
  { from: 401, to: 422, dropSide: 1, halfWidth: 1.15 },
  ...[
    { from: 257, to: 301, dropSide: -1, halfWidth: 1.15, tilt: 0.12 },
    { from: 380, to: 414, dropSide: 1, halfWidth: 1.1 },
    { from: 433, to: 471, dropSide: 1, halfWidth: 2.1 },
    { from: 475, to: 540, dropSide: -1, halfWidth: 1.8, tilt: 0.05 },
    { from: 544, to: 569, dropSide: 0, halfWidth: 1.9 },
  ].map(shiftRange),
  { from: late(832), to: late(857), dropSide: 1, halfWidth: 1.25 },
  ...inBlocks((z, turn) => [
    { from: z(4), to: z(26), dropSide: turn, halfWidth: 2.4, tilt: 0.34 },
    { from: z(26), to: z(48), dropSide: -turn, halfWidth: 2.4, tilt: 0.34 },
    { from: z(50), to: z(108), dropSide: turn, halfWidth: 2.7 },
    { from: z(145), to: z(188), dropSide: -turn, halfWidth: 1.9 },
  ]),
];
const EXTREME_BRIDGES = [
  { z: 287, length: 9, width: 3.4 },
  { z: 303, length: 9, width: 3.2 },
  { z: upper(312), length: 10, width: 3.6 },
  { z: upper(330), length: 9, width: 3.2 },
];
const EXTREME_MOGULS = [
  { from: 54, to: 84 },
  { from: 133, to: 159 },
  { from: 345, to: 371 },
  { from: upper(343), to: upper(372) },
  { from: late(801), to: late(829) },
];
const EXTREME_ROCK_STEPS = [
  207, 213, 219, 225, 231, 377, 383, 389, 395,
  ...[345, 351, 357, 363, 369, 440, 447, 454, 461].map(upper),
  ...inBlocks((z) => [z(114), z(120), z(126), z(132)]),
];
// Slick stone that leans from side to side; too much speed rolls the car
const EXTREME_ROCKS = [
  { from: 204, to: 234, tilt: 0.26, period: 15 },
  { from: 374, to: 399, tilt: 0.3, period: 16 },
  { from: upper(343), to: upper(372), tilt: 0.26, period: 15 },
  { from: upper(436), to: upper(468), tilt: 0.34, period: 17 },
  ...inBlocks((z) => [{ from: z(110), to: z(141), tilt: 0.28, period: 15 }]),
];
// Deep mud where wheels spin and the car barely moves
const EXTREME_TRAPS = [
  { from: 55, to: 61 },
  { from: 146, to: 152 },
  { from: 353, to: 359 },
  { from: upper(477), to: upper(483) },
  { from: upper(510), to: upper(517) },
  { from: late(812), to: late(818) },
];
const EXTREME_REST_Z = upper(209);
const EXTREME_FINISH_Z = 1265;
const EXTREME_CLIMB = [
  [5, 0], [20, 0.5], [48, 12], [56, 13], [84, 16], [128, 21], [134, 21], [158, 19], [164, 20], [196, 26], [201, 27],
  [234, 37.5], [240, 38], [276, 42.5], [281, 43], [309, 44.5], [313, 44], [341, 31], [346, 31], [371, 33], [375, 33.5],
  [399, 42], [404, 42.5], [421, 43], [430, 43],
  [470, 47], [478, 47.5], [530, 56], [536, 56.5], [564, 67], [571, 67.5], [609, 54], [616, 53.5], [late(443), 53.5],
  ...[
    [223, 26.5], [252, 15], [258, 15], [300, 20], [306, 20.5], [318, 22], [324, 23.5], [336, 25], [342, 25.5], [372, 36],
    [378, 36.5], [412, 41], [420, 40], [433, 40], [470, 57], [476, 57], [540, 51], [546, 50.5], [568, 38], [576, 37.5],
  ].map(([z, y]) => [upper(z), y + 26.5]),
  [late(829), 65], [late(834), 65.5], [late(857), 71.5], [1068, 72],
  [1108, 76], [1116, 76.5], [1168, 85], [1174, 85.5], [1202, 96], [1209, 96.5], [1247, 83], [1254, 82.5], [1330, 82.5],
];

function courseX(z) {
  const along = Math.max(5, Math.min(900, z)) - 5;
  const calm = 1 - 0.8 * smooth01((z - 432) / 46);
  const switchbacks = 4 * smooth01((z - 474) / 18) * smooth01((548 - z) / 22) * Math.sin((z - 474) * 0.165);
  const lastBends = 2.6 * smooth01((z - 576) / 10) * smooth01((640 - z) / 14) * Math.sin((z - 576) * 0.15);
  const sweep = 16 * Math.sin((along * Math.PI * 2) / 150) + 4.5 * Math.sin((along * Math.PI * 2) / 62 + 1);
  return smooth01(along / 25) * sweep * calm + switchbacks + lastBends;
}

function baseTrailX(z) {
  const blend = smooth01((z - INSERT_AT) / INSERT_LENGTH);
  if (blend === 0) return courseX(z);
  if (blend === 1) return courseX(z - INSERT_LENGTH);
  return THREE.MathUtils.lerp(courseX(z), courseX(z - INSERT_LENGTH), blend);
}

const BLOCK_START_X = baseTrailX(BLOCK_AT);
const BLOCK_START_SLOPE = baseTrailX(BLOCK_AT + 0.5) - baseTrailX(BLOCK_AT - 0.5);

/** Hairpins, then a tight S; as sharp as the steering allows */
function blockBends(offset) {
  const hairpins = 14 * smooth01((offset - 48) / 26) * smooth01((110 - offset) / 26) * Math.cos(((offset - 79) * 2 * Math.PI) / 56);
  const sBends = 4 * smooth01((offset - 143) / 12) * smooth01((191 - offset) / 12) * Math.sin(((offset - 167) * 2 * Math.PI) / 34);
  return hairpins + sBends;
}

function extremeTrailX(z) {
  const bends = BLOCKS.reduce((sum, { at, turn }) => sum + turn * blockBends(z - at), 0);
  if (z <= BLOCK_AT) return baseTrailX(z);
  if (z >= late(BLOCK_AT)) return baseTrailX(z - BLOCK_LENGTH) + bends;
  // Leaves and rejoins the older course in the same direction, and runs straight between
  const start = z - BLOCK_AT;
  const end = z - late(BLOCK_AT);
  const drift = start * (1 - smooth01(start / 20)) + end * smooth01((end + 20) / 20);
  return BLOCK_START_X + BLOCK_START_SLOPE * drift + bends;
}

function extremeClimb(z) {
  if (z <= EXTREME_CLIMB[0][0]) return 0;
  const next = EXTREME_CLIMB.findIndex(([keyZ]) => z <= keyZ);
  if (next < 0) return EXTREME_CLIMB.at(-1)[1] + EXTREME_ROCK_STEPS.length * 0.35;
  const [startZ, startY] = EXTREME_CLIMB[next - 1];
  const [endZ, endY] = EXTREME_CLIMB[next];
  const steps = EXTREME_ROCK_STEPS.reduce((sum, stepZ) => sum + 0.35 * smooth01(z - stepZ), 0);
  return THREE.MathUtils.lerp(startY, endY, smooth01((z - startZ) / (endZ - startZ))) + steps;
}

/** How far a point is into a cliff section (0-1) and which side drops */
function extremeLedge(z) {
  const ledge = EXTREME_LEDGES.find(({ from, to }) => z > from && z < to);
  if (!ledge) return { amount: 0, dropSide: 1, halfWidth: 4.2, tilt: 0 };
  const { from, to, dropSide, halfWidth, tilt = 0 } = ledge;
  return { amount: smooth01((z - from) / 5) * smooth01((to - z) / 5), dropSide, halfWidth, tilt };
}

function extremeHalfWidth(z) {
  const { amount, halfWidth } = extremeLedge(z);
  const restPad = 5 * smooth01((z - EXTREME_REST_Z + 9) / 4) * smooth01((EXTREME_REST_Z + 9 - z) / 4);
  return THREE.MathUtils.lerp(4.2, halfWidth, amount) + restPad;
}

const within = (z, { from, to }, ease) => smooth01((z - from) / ease) * smooth01((to - z) / ease);
const rowCache = new Map();

/** Everything about the course that only depends on z; a map build asks for each row many times */
function extremeRow(z) {
  const cached = rowCache.get(z);
  if (cached) return cached;
  if (rowCache.size > 6000) rowCache.clear();
  const routeSlope = (extremeTrailX(z + 1) - extremeTrailX(z - 1)) / 2;
  const climbSlope = (extremeClimb(z + 1) - extremeClimb(z - 1)) / 2;
  const stretch = Math.hypot(1, routeSlope);
  const row = {
    ...extremeLedge(z),
    laneHalf: extremeHalfWidth(z),
    trailX: extremeTrailX(z),
    climb: extremeClimb(z),
    stretch,
    // Keeps the lane level across even where a diagonal trail climbs
    benchSlope: (climbSlope * routeSlope) / stretch,
    moguls: EXTREME_MOGULS.reduce((sum, range) => sum + 0.17 * within(z, range, 3), 0),
    rockLean: EXTREME_ROCKS.reduce(
      (sum, range) => sum + range.tilt * within(z, range, 4) * Math.sin(((z - range.from) * 2 * Math.PI) / range.period),
      0
    ),
    trapDip: EXTREME_TRAPS.reduce((sum, range) => sum + 0.22 * within(z, range, 1.5), 0),
    gorge: EXTREME_BRIDGES.reduce(
      (sum, bridge) => sum + 13 * Math.exp(-Math.pow((z - bridge.z) / (bridge.length * 0.375), 4)),
      0
    ),
    // Hills close off both ends of the corridor
    endHills: 8 * smooth01((z - EXTREME_FINISH_Z - 9) / 5) + 7 * smooth01((-8 - z) / 6),
  };
  rowCache.set(z, row);
  return row;
}

function extremeTerrainHeight(x, z) {
  const row = extremeRow(z);
  const { amount, dropSide, tilt, laneHalf } = row;
  const side = (x - row.trailX) / row.stretch;
  const inLane = Math.max(-laneHalf, Math.min(laneHalf, side));

  const bench = row.benchSlope * Math.max(-9, Math.min(9, side));
  const outside = Math.max(0, Math.abs(side) - laneHalf);
  const bank =
    1.5 * smooth01(outside / 5) +
    (0.8 * Math.sin(x * 0.23 + z * 0.11) + 0.6 * Math.cos(z * 0.19 - x * 0.07)) * smooth01(outside / 6);
  const drops = dropSide === 0 || Math.sign(side) === dropSide;
  const cliff = drops ? -18 * smooth01(outside / 3.5) : 11 * smooth01(outside / 3);
  const lean = -tilt * amount * dropSide * inLane;
  const moguls = row.moguls * Math.sin(z * 1.25 + side * 1.3);
  const bumps = 0.06 * Math.sin(z * 1.1) + 0.04 * Math.sin(z * 2.3 + x) + moguls + row.rockLean * inLane - row.trapDip;
  return row.climb + bench + lean + THREE.MathUtils.lerp(bank, cliff, amount) + bumps - row.gorge + row.endHills;
}

const EXTREME_STAGES = toStages([
  [5, 'Start / persiapan'],
  [20, 'Tanjakan lumpur'],
  [52, 'Kebun batu'],
  [86, 'Tebing pertama'],
  [132, 'Kubangan dalam'],
  [162, 'Punggungan sempit'],
  [201, 'Tangga batu licin'],
  [236, 'Tebing kiri'],
  [280, 'Jembatan kembar'],
  [310, 'Turunan licin'],
  [343, 'Kubangan berbatu'],
  [373, 'Batu miring'],
  [400, 'Tebing sempit'],
  [428, 'Miring kanan kiri'],
  [474, 'Hairpin tebing'],
  [533, 'Tanjakan licin berbatu'],
  [567, 'Turunan S maut'],
  [upper(200), 'Pos perbekalan'],
  [upper(222), 'Turunan curam'],
  [upper(256), 'Tebing miring'],
  [upper(305), 'Dua jembatan'],
  [upper(340), 'Undakan terjal'],
  [upper(378), 'Tebing terbuka'],
  [upper(420), 'Kampung atas'],
  [upper(433), 'Tanjakan batu miring'],
  [upper(473), 'Kelokan lumpur'],
  [upper(506), 'Jebakan jurang'],
  [upper(543), 'Turunan maut'],
  [late(799), 'Kubangan akhir'],
  [late(831), 'Tebing penutup'],
  [1066, 'Miring kiri kanan'],
  [1112, 'Hairpin jurang'],
  [1171, 'Batu licin terakhir'],
  [1205, 'Turunan S penutup'],
  [EXTREME_FINISH_Z, 'Finish'],
]);

/** Signed distance from the trail center, measured across the trail */
export function getTrailOffset(map, x, z) {
  return (x - map.routeX(z)) / Math.hypot(1, (map.routeX(z + 0.5) - map.routeX(z - 0.5)));
}

export const AVAILABLE_MAPS = [
  {
    id: 'extreme',
    label: 'E — Jalur Ekstrem (Lumpur, Tebing, Jurang)',
    skyColor: 0xa9bfc4,
    fogDensity: 0.02,
    sunIntensity: 1.5,
    hemiIntensity: 1.0,
    groundColorLow: 0x3c5234,
    groundColorMid: 0x4a5338,
    groundColorHigh: 0x6a665b,
    treeCount: 8200,
    rockCount: 270,
    grassCount: 19500,
    grassColor: 0x6f8a52,
    grassHeight: 0.7,
    routeX: extremeTrailX,
    stages: EXTREME_STAGES,
    stageCount: 34,
    finishZ: EXTREME_FINISH_Z,
    sizeX: 160,
    sizeZ: 1312,
    zMax: 1288,
    fuelUse: 0.8,
    // The upper half is slower, so this keeps both halves at about two refills
    upperFuelUse: 0.84,
    bridges: EXTREME_BRIDGES,
    restArea: { z: EXTREME_REST_Z, side: 1 },
    halfWidth: extremeHalfWidth,
    ledge: extremeLedge,
    ledges: EXTREME_LEDGES,
    trailHeight: extremeClimb,
    corridor: 30,
    drawDistance: 150,
    routeSamples: 2547,
    technical: true,
    debrisZ: [65, 72, 79],
    debrisScale: 1.5,
    logHeight: 0.04,
    mudSections: [
      { from: 19, to: 49 },
      { from: 52, to: 72 },
      { from: 92, to: 126 },
      { from: 132, to: 161 },
      { from: 168, to: 194 },
      { from: 240, to: 274 },
      { from: 312, to: 342 },
      { from: 345, to: 370 },
      { from: 403, to: 420 },
      ...[
        { from: 223, to: 254 },
        { from: 260, to: 298 },
        { from: 384, to: 411 },
        { from: 474, to: 541 },
        { from: 545, to: 567 },
      ].map(shiftRange),
      { from: late(800), to: late(828) },
      { from: late(834), to: late(855) },
      ...inBlocks((z) => [
        { from: z(6), to: z(46) },
        { from: z(51), to: z(107) },
        { from: z(147), to: z(187) },
      ]),
    ],
    mudTraps: EXTREME_TRAPS,
    rockSections: EXTREME_ROCKS,
    villages: [
      { from: 9, to: 18, side: 1 },
      { from: 9, to: 18, side: -1 },
      ...[
        { from: 201, to: 217, side: -1 },
        { from: 418, to: 429, side: 1 },
        { from: 418, to: 429, side: -1 },
      ].map(shiftRange),
      { from: 1262, to: 1272, side: 1 },
    ],
    surfaceType: 'grass',
    routeSurfaceType: 'mud',
    mudGrip: 0.42,
    mudDrag: 0.09,
    waterGrip: 0.72,
    waterDrag: 0.35,
    trailColor: 0x5a4430,
    trailEdgeColor: 0x46503a,
    mudZones: [],
    heightFn: extremeTerrainHeight,
  },
  {
    id: 'forest',
    fuelUse: 0.65,
    villages: [{ from: 84, to: 96, side: 1 }],
    mudTraps: [{ from: 47, to: 50.5 }, { from: 105, to: 108.5 }],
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
    restArea: { z: 90, side: -1 },
    trailHeight: (z) => forestElevation(clamp01((z - 5) / 150)),
    routeSamples: 301,
    technical: true,
    debrisZ: FOREST_STAGES.map((stage) => stage.z),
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
    villages: [{ from: 40, to: 52, side: -1 }],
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
    restArea: { z: 46, side: 1 },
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
    villages: [{ from: 54, to: 66, side: -1 }],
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
    restArea: { z: 60, side: 1 },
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
    villages: [{ from: 40, to: 49, side: -1 }],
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
    restArea: { z: 45, side: 1 },
    trailHeight: bluffClimb,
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
