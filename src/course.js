export const clamp01 = (value) => Math.max(0, Math.min(1, value));
export const smooth01 = (value) => {
  const t = clamp01(value);
  return t * t * (3 - 2 * t);
};
const lerp = (from, to, t) => from + (to - from) * t;

const LANE_HALF = 4.2;
const STEP_RISE = 0.35;
const REST_PAD = 9;
// Rivers curve away from the trail and end behind the hills
const RIVER_CURVE = 0.006;
const RIVER_EASE = 7;

/** 0 outside the range, 1 inside, with a soft start and end */
const within = (z, { from, to }, ease) => smooth01((z - from) / ease) * smooth01((to - z) / ease);

export const toStages = (entries) => entries.map(([z, label], index) => ({ id: index + 1, z, label }));

/** Remembers recent answers; a map build asks for the same z many times */
function remember(calculate) {
  const known = new Map();
  return (z) => {
    let value = known.get(z);
    if (value === undefined) {
      value = calculate(z);
      if (known.size > 8000) known.clear();
      known.set(z, value);
    }
    return value;
  };
}

/**
 * Trail center from long sweeps plus local bends.
 * A sweep is [size, period, phase]; a bend swings around the middle of its range,
 * and an `odd` one crosses the center line there (an S instead of a hairpin).
 */
export function createTrailLine(sweeps, bends = []) {
  return (z) => {
    const along = Math.max(5, z) - 5;
    let x = 0;
    for (const [size, period, phase = 0] of sweeps) x += size * Math.sin((along * Math.PI * 2) / period + phase);
    x *= smooth01(along / 25);
    for (const { from, to, size, period, ease, odd } of bends) {
      if (z <= from || z >= to) continue;
      const turn = ((z - (from + to) / 2) * Math.PI * 2) / period;
      x += size * within(z, { from, to }, ease) * (odd ? Math.sin(turn) : Math.cos(turn));
    }
    return x;
  };
}

/**
 * Builds the shape of a trail from a list of obstacles. All positions are meters along z.
 *
 * climb: [z, height] points; steps: rock steps up, drops: steps down
 * ledges: lanes beside a cliff; dropSide 0 is a ridge that falls away on both sides
 * moguls: crossed bumps; rocks: slick stone that leans from side to side; leans: side slopes, steady or swinging over every `period` meters
 * dunes: sand waves across the lane; rivers: { z, half, depth, water }; traps: deep mud
 * edge: meters over which a cliff falls away; the smaller, the less a wheel over the side can recover
 * wilds: height of the hills that close off the view, or 0 for flat woods
 */
export function createCourse({
  routeX: trailLine, climb, finishZ, restZ,
  steps = [], drops = [], ledges = [], bridges = [], moguls = [], rocks = [], leans = [],
  dunes = [], rivers = [], traps = [], wilds = 0, roughness = 1, edge = 3.5,
}) {
  const routeX = remember(trailLine);

  const baseClimb = remember((z) => {
    if (z <= climb[0][0]) return 0;
    const risen = steps.reduce((sum, at) => sum + STEP_RISE * smooth01(z - at), 0)
      - drops.reduce((sum, at) => sum + STEP_RISE * smooth01(z - at), 0);
    const next = climb.findIndex(([keyZ]) => z <= keyZ);
    if (next < 0) return climb.at(-1)[1] + risen;
    const [startZ, startY] = climb[next - 1];
    const [endZ, endY] = climb[next];
    let y = lerp(startY, endY, smooth01((z - startZ) / (endZ - startZ))) + risen;
    for (const range of dunes) {
      y += range.height * within(z, range, 8) * (0.5 - 0.5 * Math.cos(((z - range.from) * Math.PI * 2) / range.length));
    }
    return y;
  });

  const beds = rivers.map((river) => {
    const bed = baseClimb(river.z) - river.depth;
    return { ...river, bed, level: bed + river.water };
  });

  /** How deep a point lies in the river channel (0-1), and that river */
  function riverAt(z, side) {
    for (const river of beds) {
      const offset = z - river.z - RIVER_CURVE * side * side;
      if (Math.abs(offset) >= river.half) continue;
      const open = 1 - smooth01((Math.abs(side) - 34) / 10);
      return { river, amount: open * smooth01((river.half - Math.abs(offset)) / RIVER_EASE) };
    }
    return null;
  }

  function trailHeight(z) {
    const y = baseClimb(z);
    const channel = beds.length ? riverAt(z, 0) : null;
    return channel ? lerp(y, channel.river.bed, channel.amount) : y;
  }

  /** How far a point is into a cliff section (0-1) and which side drops */
  function ledge(z) {
    const found = ledges.find(({ from, to }) => z > from && z < to);
    if (!found) return { amount: 0, dropSide: 1, halfWidth: LANE_HALF, tilt: 0 };
    const { dropSide, halfWidth, tilt = 0 } = found;
    return { amount: within(z, found, 5), dropSide, halfWidth, tilt };
  }

  const halfWidth = remember((z) => {
    const { amount, halfWidth: narrow } = ledge(z);
    return lerp(LANE_HALF, narrow, amount) + 5 * within(z, { from: restZ - REST_PAD, to: restZ + REST_PAD }, 4);
  });

  /** Everything that only depends on z */
  const getRow = remember((z) => {
    const routeSlope = (routeX(z + 1) - routeX(z - 1)) / 2;
    const climbSlope = (baseClimb(z + 1) - baseClimb(z - 1)) / 2;
    const stretch = Math.hypot(1, routeSlope);
    return {
      ...ledge(z),
      laneHalf: halfWidth(z),
      trailX: routeX(z),
      climb: baseClimb(z),
      stretch,
      // Keeps the lane level across even where a diagonal trail climbs
      benchSlope: (climbSlope * routeSlope) / stretch,
      moguls: moguls.reduce((sum, range) => sum + (range.height ?? 0.17) * within(z, range, 3), 0),
      lean:
        rocks.reduce(
          (sum, range) => sum + range.tilt * within(z, range, 4) * Math.sin(((z - range.from) * 2 * Math.PI) / range.period),
          0
        ) + leans.reduce(
          (sum, range) => sum + range.tilt * within(z, range, 7) * (range.period ? Math.sin(((z - range.from) * 2 * Math.PI) / range.period) : 1),
          0
        ),
      trapDip: traps.reduce((sum, range) => sum + 0.22 * within(z, range, 1.5), 0),
      gorge: bridges.reduce(
        (sum, bridge) => sum + 13 * Math.exp(-Math.pow((z - bridge.z) / (bridge.length * 0.375), 4)),
        0
      ),
      // Hills close off both ends of the corridor
      endHills: 8 * smooth01((z - finishZ - 9) / 5) + 7 * smooth01((-8 - z) / 6),
    };
  });

  function heightFn(x, z) {
    const row = getRow(z);
    const { amount, dropSide, tilt, laneHalf } = row;
    const side = (x - row.trailX) / row.stretch;
    const inLane = Math.max(-laneHalf, Math.min(laneHalf, side));

    const bench = row.benchSlope * Math.max(-9, Math.min(9, side));
    const outside = Math.max(0, Math.abs(side) - laneHalf);
    const bank =
      1.5 * smooth01(outside / 5) +
      roughness * (0.8 * Math.sin(x * 0.23 + z * 0.11) + 0.6 * Math.cos(z * 0.19 - x * 0.07)) * smooth01(outside / 6);
    const falls = dropSide === 0 || Math.sign(side) === dropSide;
    const cliff = falls ? -18 * smooth01(outside / edge) : 11 * smooth01(outside / 3);
    const ledgeLean = -tilt * amount * dropSide * inLane;
    const bumps =
      0.06 * Math.sin(z * 1.1) + 0.04 * Math.sin(z * 2.3 + x) +
      row.moguls * Math.sin(z * 1.25 + side * 1.3) + row.lean * inLane - row.trapDip;
    let y = row.climb + bench + ledgeLean + lerp(bank, cliff, amount) + bumps - row.gorge + row.endHills;

    if (wilds) {
      const far = smooth01((Math.abs(side) - 13) / 32);
      y += far * (wilds + wilds * 0.3 * Math.sin(x * 0.06 + z * 0.043) + wilds * 0.2 * Math.cos(z * 0.09 - x * 0.05));
    }
    const channel = beds.length ? riverAt(z, side) : null;
    if (channel) y = lerp(y, channel.river.bed + 0.07 * Math.sin(x * 0.9 + z * 0.6) + 0.05 * Math.sin(z * 1.7 - x * 0.4), channel.amount);
    return y;
  }

  return {
    routeX, trailHeight, ledge, ledges, halfWidth, heightFn, bridges, finishZ,
    rivers: beds,
    riverCurve: RIVER_CURVE,
    wilds,
    mudTraps: traps,
    rockSections: rocks,
    zMax: finishZ + 23,
    sizeZ: finishZ + 47,
    routeSamples: finishZ * 2 + 17,
  };
}
