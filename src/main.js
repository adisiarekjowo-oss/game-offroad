import * as THREE from 'three';
import { AVAILABLE_CARS, GEAR_SPECS, keys, state, touchInput } from './state.js';
import {
  AVAILABLE_MAPS,
  clamp01,
  getStageNumber,
  getTrailOffset,
  smooth01,
} from './maps.js';
import { updateEngineAudio } from './audio.js';
import { camera, cockpitView, controls, renderFrame, updateCockpitCamera, updateSunShadow } from './scene.js';
import { chassisBody, vehicle, world } from './physics.js';
import { activeMap, buildMap, getTerrainHeight, getMudTrap, getTrailHeight, getCurrent, getWaterDepth, isBypassingTrap, isInRestArea, isOnMud, isOnSlickRock, streamScenery, updateSceneryDetail } from './mapBuilder.js';
import {
  chassisMesh,
  loadCarModel,
  NAME_TAG_HEIGHT,
  modelHolder,
  syncCar,
  syncWheels,
} from './vehicle.js';
import {
  getWeatherGrip,
  getWeatherKind,
  spawnSmoke,
  updateTireRuts,
  updateWaterRipples,
  updateWeatherEffects,
} from './effects.js';
import { updateWind } from './foliage.js';
import { updateParticles } from './particles.js';
import { updateFpsCounter } from './graphics.js';
import { updateTyreEffects, updateWheelSpray } from './wheelSpray.js';
import { showResults, showToast, updateHUD } from './hud.js';
import { hitOtherCar, updateRemotePlayers } from './multiplayer.js';
import { injectModMenuInStartScreen, resetToPreviousStage } from './controls.js';
import { isTouchMode, updateTouchControls } from './touch.js';
import { updateWildlife } from './wildlife.js';
import { showImpact, updateCrashEffects } from './crash.js';
import { getWinchReport, updateWinch } from './winch.js';
import { enginePower, getBreakdown, getBreakdownReason, resetDamage, takeImpact, updateBreakdown, updateWear } from './damage.js';
import { getFocus, getSpotterReport, isSpotterOut, steerSpotter, updateSpotters } from './spotter.js';

const tyreTimers = {};
let smokeTimer = 0;

buildMap(AVAILABLE_MAPS[0].id);
resetDamage();
injectModMenuInStartScreen();
loadCarModel(AVAILABLE_CARS[0].file);

const clock = new THREE.Clock();
const prevChassisPos = new THREE.Vector3();
let netTimer = 0;

const BUMP_SPEED = 2;
const EFFECT_SPEED = 1.4;
let crashCooldown = 0;
let effectCooldown = 0;
let troubleTime = 0;
let wasInRestArea = false;

chassisBody.addEventListener('collide', ({ body, contact }) => {
  if (!state.started || state.terrainRecoveryCooldown > 0 || body.isSpotter) return;
  const impact = Math.abs(contact.getImpactVelocityAlongNormal());
  const point = contact.bi === chassisBody ? contact.ri : contact.rj;
  if (impact > EFFECT_SPEED && effectCooldown === 0) {
    effectCooldown = 0.12;
    showImpact(new THREE.Vector3().copy(chassisBody.position).add(point), impact);
  }
  // Ramming other players shoves them, but never costs anyone a clean run
  if (hitOtherCar(body, impact)) return;
  if (state.finished || crashCooldown > 0 || impact < BUMP_SPEED) return;
  const local = new THREE.Vector3().copy(point).applyQuaternion(chassisMesh.quaternion.clone().invert());
  crashCooldown = takeImpact(impact, local) ? 1.5 : 0.4;
});

const CALM_ROLL = 0.12;
const ROLLOVER = 2.4;
// Meters per second where hard steering starts to get dangerous
const ROLLOVER_SPEED = 4;

// Radians the tail and nose wander at full slip
const TAIL_SLIDE = 0.56;
const NOSE_SLIDE = 0.24;
const WHEELSPIN_SPEED = 14;
// Share of grip a tall gear loses at full throttle on slippery ground
const GEAR_SLIP = { 2: 0.16, 3: 0.28, 4: 0.38 };
let mudSlip = 0;
let slipClock = 0;
let steering = 0;
let slipHintTime = 0;

/** Mud slip from 0 to about 1.3: throttle, 2WD, high tyre pressure and rain make it worse */
function updateMudSlip(dt, inMud) {
  const drive = state.driveMode === '4L' ? 0.8 : state.driveMode === '4H' ? 1 : 1.2;
  const pressure = 1 + (state.tirePsi[0] - 32) * 0.02;
  const wet = getWeatherGrip() < 1 ? 1.15 : 1;
  // Ledges leave no room for a full slide
  const room = 1 - 0.62 * (activeMap.ledge?.(chassisBody.position.z).amount ?? 0);
  const tallGear = 1 + 1.2 * (GEAR_SLIP[state.gear] ?? 0);
  const level = drive * (state.diffLock ? 0.9 : 1) * pressure * wet * room * tallGear * (0.25 + 0.75 * state.throttle);
  mudSlip += ((inMud ? level : 0) - mudSlip) * Math.min(1, dt * 4);
  slipClock += dt;

  slipHintTime = Math.max(0, slipHintTime - dt);
  if (mudSlip > 0.6 && state.driveMode !== '4L' && slipHintTime === 0) {
    slipHintTime = 30;
    showToast('Ban selip! Lepas gas sebentar, pakai 4L [G], atau turunkan PSI.', 3500);
  }
}

// Deep mud pulls the car toward its escape speed at this rate per second
const TRAP_DRAG = 6;
const trapped = { depth: 0, rocking: 0, lastDirection: 0, hintTime: 0 };

/**
 * Escape speed in deep mud, in m/s. Flooring it only digs the wheels in;
 * low range, soft tyres, gentle throttle and rocking between R and 1 find grip.
 */
function updateMudTrap(dt, inTrap, direction) {
  const { throttle, tirePsi, driveMode, diffLock, winchPulling } = state;
  if (!inTrap) {
    trapped.depth = Math.max(0, trapped.depth - dt * 1.5);
    trapped.rocking = 0;
    trapped.lastDirection = 0;
    return 0;
  }
  if (direction && throttle > 0.3 && direction !== trapped.lastDirection) {
    if (trapped.lastDirection) trapped.rocking = Math.min(1, trapped.rocking + 0.5);
    trapped.lastDirection = direction;
  }
  trapped.rocking = Math.max(0, trapped.rocking - dt * 0.07);

  let grip = driveMode === '4L' ? 0.22 : driveMode === '4H' ? 0.1 : 0;
  grip += diffLock ? 0.14 : 0;
  grip += clamp01((32 - tirePsi[0]) / 16) * 0.26;
  grip += clamp01((0.85 - throttle) / 0.35) * 0.18;
  grip += trapped.rocking * 0.45;
  if (winchPulling || state.towAnchor) grip = 1;
  const digging = grip < 0.5 ? throttle * 0.35 : -0.5;
  trapped.depth = clamp01(trapped.depth + digging * dt);

  trapped.hintTime = Math.max(0, trapped.hintTime - dt);
  if (trapped.depth > 0.5 && trapped.hintTime === 0) {
    trapped.hintTime = 12;
    showToast('Terjebak lumpur! Coba: 4L + diff lock, turunkan PSI, gas pelan, bolak-balik R dan 1, atau winch.', 5000);
  }
  return 0.16 + 2.4 * clamp01((grip - 0.3) / 0.7) * (1 - 0.35 * trapped.depth);
}

/** Turns the wheels; in mud the steering answers late and the tail steps out */
function applySteering(target, speed, dt) {
  const response = 1 - Math.exp(-dt * (mudSlip > 0.05 ? 14 - 8 * Math.min(1, mudSlip) : 60));
  steering += (target - steering) * response;
  const slide = mudSlip * Math.min(1, speed / 1.5);
  const tail = TAIL_SLIDE * slide * (0.65 * Math.sin(slipClock * 1.7) + 0.35 * Math.sin(slipClock * 3.3 + 1));
  const nose = NOSE_SLIDE * slide * Math.sin(slipClock * 2.4 + 2);
  for (let i = 0; i < 4; i++) vehicle.setSteeringValue(i < 2 ? steering + nose : tail, i);
}

function hasFallen() {
  const { x, y, z } = chassisBody.position;
  if (y < getTerrainHeight(x, z) - 0.75) return true;
  return Boolean(activeMap.trailHeight) && y < getTrailHeight(z) - 3.5;
}

/** Returns why the car needs a respawn and how long to wait first */
function getTrouble() {
  if (hasFallen()) return ['Jatuh ke jurang', 0.6];
  const { x, z } = chassisBody.position;
  if (activeMap.corridor && Math.abs(getTrailOffset(activeMap, x, z)) > activeMap.corridor - 4) {
    return ['Keluar jalur', 0.6];
  }
  if (getWaterDepth(x, z) > 0.2 && Math.abs(getTrailOffset(activeMap, x, z)) > 9) return ['Hanyut terbawa arus', 0.4];
  if (isBypassingTrap(x, z)) return ['Lumpur wajib dilewati', 0.2];
  if (chassisBody.velocity.length() > 0.8) return null;
  const { x: qx, z: qz } = chassisBody.quaternion;
  if (1 - 2 * (qx * qx + qz * qz) < 0.2) return ['Mobil terbalik', 2.5];
  // A spotter can still fix the car, or walk to the post for more supplies
  const needed = getBreakdown();
  if (!needed || isSpotterOut() || state.supplies[needed] > 0) return null;
  return [getBreakdownReason(), 6];
}

function updateRecovery(dt) {
  const trouble = state.terrainRecoveryCooldown === 0 ? getTrouble() : null;
  troubleTime = trouble ? troubleTime + dt : 0;
  if (trouble && troubleTime >= trouble[1]) {
    troubleTime = 0;
    resetToPreviousStage(trouble[0]);
  }
}

const parkedAt = new THREE.Vector3();
let parkHeld = false;

/** Pins a parked or broken-down car, since tyre friction alone lets it creep down steep mud; a hard shove frees it */
function holdParked(broken) {
  const { position, velocity } = chassisBody;
  const hold = (state.gear === 'P' || broken) && !state.towAnchor && velocity.length() < 0.5;
  if (hold && parkHeld && parkedAt.distanceTo(position) < 0.5) {
    position.x = parkedAt.x;
    position.z = parkedAt.z;
    velocity.x = 0;
    velocity.z = 0;
  } else {
    parkedAt.copy(position);
  }
  parkHeld = hold;
}

let currentHintTime = 0;

/** The river carries the car downstream; steering against it, or not dawdling, keeps the line */
function driftWithRiver(dt) {
  currentHintTime = Math.max(0, currentHintTime - dt);
  const current = getCurrent(chassisBody.position.x, chassisBody.position.z);
  if (!current) return;
  chassisBody.position.x += current * dt;
  if (currentHintTime > 0) return;
  currentHintTime = 60;
  showToast(`Arus deras ke ${current > 0 ? 'kiri' : 'kanan'}! Arahkan mobil sedikit melawan arus.`, 4500);
}

function updateRestArea() {
  const inside = isInRestArea(chassisBody.position.x, chassisBody.position.z);
  if (inside && !wasInRestArea && !isSpotterOut()) {
    showToast('Pos perbekalan: parkir (P), turun sebagai spotter, lalu masuk ke titik hijau.', 4500);
  }
  wasInRestArea = inside;
}

function finishRun() {
  state.finished = true;
  state.finishedAt = Date.now();
  state.result = {
    stage: activeMap.stageCount,
    resets: state.resetCount,
    damageEvents: state.damageEvents,
    finished: true,
  };
  showResults();
}

let hudWait = 0;

function animate() {
  requestAnimationFrame(animate);
  updateFpsCounter();
  const dt = Math.min(clock.getDelta(), 0.05);
  crashCooldown = Math.max(0, crashCooldown - dt);
  effectCooldown = Math.max(0, effectCooldown - dt);
  updateCrashEffects(dt);
  state.terrainRecoveryCooldown = Math.max(0, state.terrainRecoveryCooldown - dt);
  updateWaterRipples(dt);
  updateWheelSpray(dt);
  updateParticles(dt);
  updateWind(dt);
  updateSceneryDetail();
  updateTireRuts(dt);
  updateWeatherEffects(dt);

  if (!state.started) {
    chassisMesh.position.copy(chassisBody.position);
    chassisMesh.quaternion.copy(chassisBody.quaternion);
    syncWheels();

    const t = performance.now() * 0.00035;
    camera.position.set(
      chassisMesh.position.x + Math.cos(t) * 7.5,
      chassisMesh.position.y + 3.2,
      chassisMesh.position.z + Math.sin(t) * 7.5
    );
    controls.target.copy(chassisMesh.position).add(new THREE.Vector3(0, 0.7, 0));
    controls.update();
    updateSunShadow(chassisMesh.position);
    renderFrame(dt);
    return;
  }

  const raceLocked = state.mode === 'mp' && Date.now() < state.raceStartedAt;
  // On foot the same keys walk the spotter
  const onFoot = isSpotterOut();
  const broken = updateBreakdown(dt, !onFoot);
  const gas = raceLocked || onFoot || broken ? 0 : keys.KeyW || keys.ArrowUp ? 1 : touchInput.gas;
  const brakeInput = onFoot ? 0 : keys.KeyS || keys.ArrowDown ? 1 : touchInput.brake;
  const steer = onFoot
    ? 0
    : (keys.KeyA || keys.ArrowLeft ? 1 : 0) - (keys.KeyD || keys.ArrowRight ? 1 : 0) || touchInput.steer;
  const handbrake = keys.Space ? 1 : 0;

  const gearSpec = GEAR_SPECS[state.gear];
  const inTrap = Boolean(getMudTrap(chassisBody.position.x, chassisBody.position.z));
  const inMud = inTrap || isOnMud(chassisBody.position.x, chassisBody.position.z);
  const onSlickRock = isOnSlickRock(chassisBody.position.z);
  const inWater = getWaterDepth(chassisBody.position.x, chassisBody.position.z) > 0.15;
  const inWetTerrain = inMud || inWater;

  const engineReady = state.engineOn && state.fuel > 0 && state.engineHealth > 0;
  const speedMs = chassisBody.velocity.length();
  const forwardDirection = new THREE.Vector3(0, 0, 1).applyQuaternion(chassisBody.quaternion);
  const forwardSpeedBeforeStep =
    chassisBody.velocity.x * forwardDirection.x +
    chassisBody.velocity.y * forwardDirection.y +
    chassisBody.velocity.z * forwardDirection.z;
  const forestTrail = activeMap.technical && Math.abs(chassisBody.position.x - activeMap.routeX(chassisBody.position.z)) < 8;
  const terrainGradeX = (getTerrainHeight(chassisBody.position.x + 1, chassisBody.position.z) - getTerrainHeight(chassisBody.position.x - 1, chassisBody.position.z)) / 2;
  const terrainGradeZ = (getTerrainHeight(chassisBody.position.x, chassisBody.position.z + 1) - getTerrainHeight(chassisBody.position.x, chassisBody.position.z - 1)) / 2;
  const uphillGrade = Math.max(0, terrainGradeX * forwardDirection.x + terrainGradeZ * forwardDirection.z);
  const forestGearCaps = { P: 0, R: 1.5, N: 0, 1: 10 / 3.6, 2: 4.5, 3: 6.5, 4: 8.5 };
  const gearBaseSpeed = forestTrail ? Math.min(gearSpec.maxSpeed, forestGearCaps[state.gear]) : gearSpec.maxSpeed;
  const rangeSpeedMult = state.driveMode === '4L' ? (forestTrail ? 0.34 : 0.43) : 1;
  const gearTopSpeed = state.gear === '1' ? 10 / 3.6 : gearBaseSpeed * rangeSpeedMult;
  const targetThrottle = engineReady ? gas : 0;
  state.throttle +=
    (targetThrottle - state.throttle) * Math.min(1, dt * (targetThrottle > state.throttle ? 4.5 : 7));

  // Engine load combines wheel speed, throttle, grade, and soft-ground resistance.
  if (engineReady) {
    if (gearSpec.dir !== 0 && gearTopSpeed > 0) {
      const speedRatio = Math.min(1, Math.abs(forwardSpeedBeforeStep) / gearTopSpeed);
      const gradeLoad = clamp01(uphillGrade / 0.65);
      const surfaceLoad = inMud ? 0.2 : inWater ? 0.12 : 0;
      const targetRpm = Math.min(
        0.96,
        0.16 +
          speedRatio * 0.38 +
          state.throttle * 0.13 +
          gradeLoad * (0.18 + state.throttle * 0.18) +
          surfaceLoad * state.throttle * 0.12
      );
      const smooth = targetRpm > state.rpm ? 3.2 : 4.5;
      state.rpm += (targetRpm - state.rpm) * Math.min(1, dt * smooth);
    } else {
      const targetRpm = 0.16 + state.throttle * 0.78;
      state.rpm += (targetRpm - state.rpm) * Math.min(1, dt * 3.5);
    }
  } else {
    state.rpm += (0 - state.rpm) * Math.min(1, dt * 4);
  }
  updateEngineAudio(engineReady, state.rpm, state.throttle, speedMs, inWetTerrain);

  // Asap knalpot
  if (engineReady) {
    smokeTimer += dt;
    const interval = gas ? 0.08 : 0.24;
    if (smokeTimer >= interval) {
      smokeTimer = 0;
      spawnSmoke();
    }
  }

  // Konsumsi bahan bakar dan suhu: beban tanjakan/lumpur menambah panas, radiator selalu membuang panas.
  if (engineReady && gas) {
    const fuelRate = state.driveMode === '4L' ? 1.1 : state.driveMode === '4H' ? 0.75 : 0.45;
    const pastPost = chassisBody.position.z > activeMap.restArea.z;
    const thirst = (pastPost && activeMap.upperFuelUse) || (activeMap.fuelUse ?? 1);
    state.fuel = Math.max(0, state.fuel - fuelRate * thirst * (0.2 + state.throttle * 0.8) * dt);
  }

  const gradeLoad = clamp01(uphillGrade / 0.65);
  const wetCoolingPenalty = inMud ? 0.5 : inWater ? 0.38 : 0;
  const engineHeat = engineReady
    ? 0.28 + state.throttle * (0.58 + gradeLoad * 0.95) + wetCoolingPenalty + (getWeatherKind() === 'hot' ? 0.45 : 0)
    : 0;
  const radiatorCooling = engineReady
    ? 0.5 + Math.max(0, state.engineTemp - 78) * 0.035
    : 2.4;
  state.engineTemp = Math.max(78, Math.min(130, state.engineTemp + (engineHeat - radiatorCooling) * dt));

  if (state.engineTemp > 126) {
    if (!state.engineDamageActive) {
      state.damageEvents += 1;
      state.engineDamageActive = true;
    }
    state.engineHealth = Math.max(0, state.engineHealth - 0.35 * dt);
  } else if (state.engineTemp < 110) {
    state.engineDamageActive = false;
  }
  if (state.engineHealth >= 100) state.engineDamageActive = false;

  // 3.0L diesel-style torque curve converted through gearbox, transfer case and final drive.
  let totalDriveForce = 0;
  if (engineReady && gearSpec.dir !== 0 && state.throttle > 0.01) {
    const engineRpm = clamp01((state.rpm - 0.16) / 0.84);
    const torqueCurve = 0.72 + 0.28 * Math.exp(-Math.pow((engineRpm - 0.52) / 0.31, 2));
    const lowRangeRatio = state.driveMode === '4L' ? 2.45 : 1;
    const averageWheelRadius =
      vehicle.wheelInfos.reduce((sum, wheel) => sum + (wheel.radius || 0.45), 0) / 4;
    const engineTorqueNm = 360 * torqueCurve * state.throttle;
    const rawWheelForce =
      (engineTorqueNm * gearSpec.ratio * 4.1 * lowRangeRatio * 0.84) /
      Math.max(0.3, averageWheelRadius);
    const firstGearCrawlBoost = state.gear === '1' ? 2 : 1;
    const tractionLimit =
      (state.driveMode === '4L' ? 15500 : state.driveMode === '4H' ? 10000 : 6200) *
      (state.diffLock ? 1.08 : 1) *
      firstGearCrawlBoost;
    const speedRatio = speedMs / Math.max(0.1, gearTopSpeed);
    const speedLimiter = state.gear === '1'
      ? 1 - smooth01((speedRatio - 0.94) / 0.06)
      : 1 - smooth01((speedRatio - 0.86) / 0.14);
    totalDriveForce =
      Math.min(rawWheelForce * firstGearCrawlBoost, tractionLimit) *
      speedLimiter *
      enginePower() *
      gearSpec.dir;
  }

  const escapeSpeed = updateMudTrap(dt, inTrap, gearSpec.dir);
  if (inTrap) {
    const push = engineReady ? Math.min(1, state.throttle * 2.5) : 0;
    const uphill = forwardDirection.y * gearSpec.dir;
    // Only enough force to reach the escape speed, whatever the slope
    totalDriveForce =
      chassisBody.mass * (TRAP_DRAG * escapeSpeed + 9.82 * Math.max(0, uphill)) * push * gearSpec.dir;
  }

  const steeringAtSpeed = 1 - Math.min(0.45, speedMs / 40);
  updateMudSlip(dt, inMud);
  if (inTrap && state.throttle > 0.1) mudSlip = Math.max(mudSlip, 0.6 + trapped.depth * 0.9);
  applySteering(steer * 0.48 * steeringAtSpeed, speedMs, dt);

  const engineBrake =
    engineReady && gearSpec.dir !== 0 && gas === 0 && speedMs > 0.5
      ? state.gear === '1' || state.gear === 'R'
        ? 4
        : 2
      : 0;
  const firstGearOverspeed = state.gear === '1' ? Math.max(0, forwardSpeedBeforeStep - gearTopSpeed) : 0;
  const crawlSpeedBrake = firstGearOverspeed > 0 ? Math.min(42, 8 + firstGearOverspeed * 30) : 0;
  // After a reset the car holds on slopes until a gear is picked
  if (state.gear !== 'N') state.parked = false;
  const brakeForce = Math.max(
    state.parked || state.gear === 'P' ? 65 : 0,
    // Rolls out quickly, but another player can still tow it
    broken && !state.towAnchor ? (speedMs > 1 ? 30 : 65) : 0,
    handbrake ? 65 : 0,
    brakeInput * 42,
    engineBrake,
    crawlSpeedBrake
  );

  // Tyre grip tips the body over once a turn is taken too fast
  const rollInfluence = CALM_ROLL + ROLLOVER * smooth01((speedMs - ROLLOVER_SPEED) / 3);
  for (const wheel of vehicle.wheelInfos) wheel.rollInfluence = rollInfluence;

  const weatherGrip = getWeatherGrip();
  const slippery = inMud || onSlickRock || weatherGrip < 1;
  const gearLoss = slippery ? (GEAR_SLIP[state.gear] ?? 0) * state.throttle : 0;
  for (let i = 0; i < 4; i++) {
    const flat = state.tireFlat[i];
    const surfaceGrip = inWater
      ? activeMap.waterGrip ?? 0.72
      : inMud
        ? activeMap.mudGrip ?? 0.55
        : 1;
    const diffGrip = state.diffLock ? 1.18 : 1;
    const pressureGrip = Math.max(0.82, Math.min(1.14, 1 + (24 - state.tirePsi[i]) * 0.012));
    const lowRange = (state.driveMode === '4L' || state.diffLock) && gearLoss === 0;
    // Wet stone lets go when the wheels are pushed hard
    const lowestGrip = onSlickRock ? 0 : inMud ? (lowRange ? 1.05 : 0.75) : 0.9 * weatherGrip;
    const rockGrip = onSlickRock ? 0.38 : 1;
    vehicle.wheelInfos[i].frictionSlip =
      Math.max(lowestGrip, 2.6 * rockGrip * surfaceGrip * weatherGrip * diffGrip * pressureGrip * (1 - gearLoss)) *
      (flat ? 0.62 : 1);

    const drivenWheels = state.driveMode === '2WD' ? 2 : 4;
    const isDrivenWheel = state.driveMode !== '2WD' || i >= 2;
    const f = isDrivenWheel ? totalDriveForce / drivenWheels : 0;
    vehicle.applyEngineForce(-f, i);
    vehicle.setBrake(brakeForce, i);
  }

  const sink = 0.08 * trapped.depth;
  vehicle.wheelInfos.forEach((wheel, i) => {
    wheel.radius = (wheel.fitRadius ?? 0.45) - sink - (state.tireFlat[i] ? 0.09 : 0);
  });
  updateWear(dt, {
    speed: speedMs,
    onRock: onSlickRock,
    inMud,
    inTrap,
    slip: mudSlip,
    gradeLoad,
    driving: engineReady && gearSpec.dir !== 0 && gas > 0,
  });

  state.surfaceDrag = inTrap
    ? (state.winchPulling || state.towAnchor ? 1.5 : TRAP_DRAG)
    : inWater
    ? activeMap.waterDrag || 0
    : inMud
      ? activeMap.mudDrag || 0
      : 0;

  updateRemotePlayers(dt);
  updateWinch(dt);
  prevChassisPos.copy(chassisMesh.position);
  streamScenery(chassisBody.position.z, getFocus().z);
  steerSpotter();
  driftWithRiver(dt);
  holdParked(broken);
  world.step(1 / 60, dt, 6);
  updateWildlife(dt);

  if (!hasFallen() && Math.abs(chassisBody.position.x - activeMap.routeX(chassisBody.position.z)) < 10) {
    activeMap.stages.slice(0, -1).forEach((stage, index) => {
      if (chassisBody.position.z > stage.z + 1) {
        state.checkpointStageIndex = Math.max(state.checkpointStageIndex, index);
      }
    });
    if (chassisBody.position.z > activeMap.finishZ + 2 && !state.finished) {
      finishRun();
    }
  }

  updateRestArea();
  updateRecovery(dt);

  syncCar(dt, cockpitView);
  if (state.playerNameTag) {
    state.playerNameTag.position.set(chassisMesh.position.x, chassisMesh.position.y + NAME_TAG_HEIGHT, chassisMesh.position.z);
  }

  // Engine shake only looks right from outside the car
  if (engineReady && !cockpitView) {
    const vibAmp = 0.008 + state.rpm * 0.018;
    modelHolder.position.y = Math.sin(performance.now() * 0.06) * vibAmp;
    modelHolder.position.x = Math.cos(performance.now() * 0.08) * (vibAmp * 0.6);
  } else {
    modelHolder.position.set(0, 0, 0);
  }

  // Sinkronisasi putaran roda langsung dari kecepatan maju/mundur aktual mobil
  const forwardVec = new THREE.Vector3(0, 0, 1).applyQuaternion(chassisBody.quaternion);
  const velVec = new THREE.Vector3(
    chassisBody.velocity.x,
    chassisBody.velocity.y,
    chassisBody.velocity.z
  );
  const forwardSpeed = velVec.dot(forwardVec);
  const wheelspin = state.throttle > 0.1 ? mudSlip : 0;

  for (let i = 0; i < 4; i++) {
    const r = vehicle.wheelInfos[i].radius || 0.45;
    if (!handbrake && Math.abs(forwardSpeed) > 0.05) {
      vehicle.wheelInfos[i].rotation -= (forwardSpeed / r) * dt;
    }
    if (state.throttle > 0.1 && (state.driveMode !== '2WD' || i >= 2)) {
      vehicle.wheelInfos[i].rotation -= gearSpec.dir * mudSlip * WHEELSPIN_SPEED * dt;
    }
  }
  syncWheels();

  updateTyreEffects(tyreTimers, dt, {
    position: chassisBody.position,
    forward: forwardVec,
    speed: forwardSpeed,
    spin: wheelspin,
    direction: gearSpec.dir,
    wheels: vehicle.wheelInfos.map(({ worldTransform, radius }) => {
      const { x, y, z } = worldTransform.position;
      return { x, y, z, radius: radius || 0.45 };
    }),
  });

  updateSpotters(dt);
  // Kamera mengikuti mobil, bebas diputar dengan mouse
  if (isSpotterOut()) {
    // The spotter moves the camera itself
  } else if (cockpitView) {
    const car = AVAILABLE_CARS.find(({ file }) => file === state.selectedCar);
    updateCockpitCamera(chassisMesh, car.eye, dt, {
      rpm: state.rpm,
      speed: Math.abs(forwardSpeed),
      vertical: chassisBody.velocity.y,
    });
  } else {
    const deltaMove = chassisMesh.position.clone().sub(prevChassisPos);
    camera.position.add(deltaMove);
    controls.target.copy(chassisMesh.position).add(new THREE.Vector3(0, 0.8, 0));
    controls.update();
  }

  // Multiplayer state and clean-race scoring (10 Hz)
  netTimer += dt;
  if (state.mode === 'mp' && state.socket?.connected && netTimer > 0.1) {
    netTimer = 0;
    state.socket.emit('update', {
      pos: { x: chassisBody.position.x, y: chassisBody.position.y, z: chassisBody.position.z },
      quat: {
        x: chassisBody.quaternion.x,
        y: chassisBody.quaternion.y,
        z: chassisBody.quaternion.z,
        w: chassisBody.quaternion.w,
      },
      stage: getStageNumber(activeMap, chassisBody.position.z),
      resets: state.resetCount,
      damageEvents: state.damageEvents,
      finished: state.finished,
      fx: {
        lights: state.lightsOn,
        spin: Math.round(wheelspin * 100) / 100,
        dir: gearSpec.dir,
        winch: getWinchReport(),
        spotter: getSpotterReport(),
      },
    });
  }

  hudWait -= dt;
  if (hudWait <= 0) {
    updateHUD();
    // Rewriting the panels every frame costs phones a layout pass
    hudWait = isTouchMode() ? 0.1 : 0;
  }
  updateTouchControls(dt);
  updateSunShadow(getFocus());
  renderFrame(dt);
}
animate();
