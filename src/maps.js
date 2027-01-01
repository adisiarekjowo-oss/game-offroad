import { clamp01, createCourse, smooth01, toStages } from './course.js';
import { TRAIL_MAPS } from './trails.js';

export { clamp01, smooth01 };

export function getStageNumber(map, z) {
  return Math.min(map.stageCount, 1 + map.stages.slice(1).filter((stage) => z > stage.z + 1).length);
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
  return courseX(z) + (courseX(z - INSERT_LENGTH) - courseX(z)) * blend;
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

const EXTREME_COURSE = createCourse({
  routeX: extremeTrailX,
  climb: EXTREME_CLIMB,
  finishZ: EXTREME_FINISH_Z,
  restZ: EXTREME_REST_Z,
  steps: EXTREME_ROCK_STEPS,
  ledges: EXTREME_LEDGES,
  bridges: EXTREME_BRIDGES,
  moguls: EXTREME_MOGULS,
  rocks: EXTREME_ROCKS,
  traps: EXTREME_TRAPS,
});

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
    ...EXTREME_COURSE,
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
    stages: EXTREME_STAGES,
    stageCount: 34,
    sizeX: 160,
    fuelUse: 0.8,
    // The upper half is slower, so this keeps both halves at about two refills
    upperFuelUse: 0.84,
    restArea: { z: EXTREME_REST_Z, side: 1 },
    corridor: 30,
    drawDistance: 150,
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
  },
  ...TRAIL_MAPS,
];
