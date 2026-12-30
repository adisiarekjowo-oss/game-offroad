import { state } from './state.js';
import { clamp01 } from './maps.js';
import { showToast } from './hud.js';

export const WORN = 0.75;
export const START_SUPPLIES = { tire: 4, engine: 3, fuel: 3 };
const TIRE_NAMES = ['kiri depan', 'kanan depan', 'kiri belakang', 'kanan belakang'];
// Wear a tyre takes before it bursts; one lap half costs a careful driver about 100
const FIRST_LIMITS = [70, 165, 265, 380];
const GEAR_STRAIN = { 1: 1, 2: 1.5, 3: 2.1, 4: 2.6 };
const HARD_HIT = 4.2;
let supplyHint = 0;

const vary = (value, spread) => value + (Math.random() * 2 - 1) * spread;

export function resetDamage() {
  const limits = FIRST_LIMITS.map((limit) => vary(limit, 14)).sort(() => Math.random() - 0.5);
  Object.assign(state, {
    supplies: { ...START_SUPPLIES },
    tireWear: [0, 0, 0, 0],
    tireLimit: limits,
    tireFlat: [false, false, false, false],
  });
  supplyHint = 0;
}

export const tireWearRatio = (index) => state.tireWear[index] / state.tireLimit[index];
export const isTireDamaged = (index) => state.tireFlat[index] || tireWearRatio(index) >= WORN;
export const describeFlats = () => TIRE_NAMES.filter((_, index) => state.tireFlat[index]).join(', ');

export function fixTire(index) {
  state.tireWear[index] = 0;
  state.tireLimit[index] = vary(200, 40);
  state.tireFlat[index] = false;
}

function wearTire(index, amount) {
  if (state.tireFlat[index]) return;
  state.tireWear[index] += amount;
  if (state.tireWear[index] < state.tireLimit[index]) return;
  state.tireFlat[index] = true;
  showToast(`Ban ${TIRE_NAMES[index]} bocor, mobil berhenti! Gigi P, turun, lalu Repair Ban.`, 5000);
}

function wearEngine(amount) {
  const before = state.engineHealth;
  state.engineHealth = Math.max(0, before - amount);
  if (before >= 50 && state.engineHealth < 50) {
    showToast('Mesin mulai rusak, tenaga turun. Repair Mesin di kap depan sebelum mogok.', 5000);
  }
}

/** Wear from distance on rough ground, wheelspin, and pulling hard uphill */
export function updateWear(dt, { speed, onRock, inMud, inTrap, slip, gradeLoad, driving }) {
  if (state.finished) return;
  const rough = inTrap ? 0.7 : onRock ? 0.22 : inMud ? 0.108 : 0.063;
  const hurry = 1 + clamp01((speed - 2.8) / 4) * (onRock ? 2.5 : 1.2);
  const spin = driving ? slip * state.throttle * 0.1 : 0;
  const amount = (speed * rough * hurry + spin) * dt;
  for (let index = 0; index < 4; index++) wearTire(index, amount);

  if (!driving) return;
  const range = state.driveMode === '4L' ? 1 : 1.4;
  const strain = (GEAR_STRAIN[state.gear] ?? 1) * range;
  const load = 0.095 + gradeLoad * 0.62 + (inTrap ? 0.68 : 0) + slip * 0.14;
  wearEngine(load * strain * state.throttle * dt);
}

/** A hard knock hurts the nearest wheel, and the engine when it is strong enough */
export function takeImpact(impact, { x, z }) {
  const nearest = (z > 0 ? 0 : 2) + (x > 0 ? 0 : 1);
  wearTire(nearest, Math.max(0, impact - 1.8) * 9);
  if (impact < HARD_HIT) return false;
  state.damageEvents += 1;
  wearEngine(Math.min(20, 8 + (impact - HARD_HIT) * 7));
  showToast('Benturan keras! Mesin rusak.');
  return true;
}

/** Tired engines lose power but can still crawl to the supply post */
export const enginePower = () => 0.72 + 0.28 * clamp01(state.engineHealth / 50);

const BREAKDOWNS = {
  fuel: { reason: 'Bensin habis', help: 'Bensin habis, mesin mati! Gigi P, turun sebagai spotter, lalu Isi Bensin.' },
  engine: { reason: 'Mesin mogok', help: 'Mesin mogok! Gigi P, turun sebagai spotter, lalu Repair Mesin di kap depan.' },
  tire: { reason: 'Ban bocor', help: 'Ban bocor, mobil tidak bisa jalan. Gigi P, turun sebagai spotter, lalu Repair Ban.' },
};

/** The supply that is needed before the car can move again, or null */
export function getBreakdown() {
  if (state.fuel <= 0) return 'fuel';
  if (state.engineHealth <= 0) return 'engine';
  return state.tireFlat.some(Boolean) ? 'tire' : null;
}

export const getBreakdownReason = () => BREAKDOWNS[getBreakdown()]?.reason;
export const engineCanRun = () => state.fuel > 0 && state.engineHealth > 0;

/** Shuts off a dead engine and keeps telling the driver what to do; a flat leaves the engine on */
export function updateBreakdown(dt, inCar) {
  const kind = getBreakdown();
  if (!kind) {
    supplyHint = 0;
    return false;
  }
  if (!engineCanRun()) state.engineOn = false;
  supplyHint -= dt;
  if (inCar && supplyHint <= 0 && state.supplies[kind] > 0) {
    supplyHint = 8;
    showToast(BREAKDOWNS[kind].help, 5000);
  }
  return true;
}
