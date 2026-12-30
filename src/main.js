import * as THREE from 'three';
import { AVAILABLE_CARS, GEAR_SPECS, keys, state } from './state.js';
import {
  AVAILABLE_MAPS,
  clamp01,
  forestTrailX,
  getStageNumber,
  smooth01,
} from './maps.js';
import { updateEngineAudio } from './audio.js';
import { camera, controls, renderer, scene, updateSunShadow } from './scene.js';
import { chassisBody, vehicle, world } from './physics.js';
import { activeMap, buildMap, getTerrainHeight } from './mapBuilder.js';
import {
  activeWheelGroups,
  chassisMesh,
  loadCarModel,
  modelHolder,
  wheelMeshes,
  winchLine,
} from './vehicle.js';
import {
  spawnMudSpray,
  spawnSmoke,
  spawnTireRut,
  updateMudSpray,
  updateSmoke,
  updateTireRuts,
  updateWaterRipples,
  updateWeatherEffects,
} from './effects.js';
import { showToast, updateHUD } from './hud.js';
import { updateRemotePlayers } from './multiplayer.js';
import { injectModMenuInStartScreen, resetToPreviousStage } from './controls.js';

const RUT_SPACING = 0.7;
let rutDistance = 0;
let mudSprayTimer = 0;
let smokeTimer = 0;

buildMap(AVAILABLE_MAPS[0].id);
injectModMenuInStartScreen();
loadCarModel(AVAILABLE_CARS[0].file);

const clock = new THREE.Clock();
const prevChassisPos = new THREE.Vector3();
let netTimer = 0;

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  state.terrainRecoveryCooldown = Math.max(0, state.terrainRecoveryCooldown - dt);
  updateWaterRipples(dt);
  updateMudSpray(dt);
  updateTireRuts(dt);
  updateWeatherEffects(dt);

  if (!state.started) {
    chassisMesh.position.copy(chassisBody.position);
    chassisMesh.quaternion.copy(chassisBody.quaternion);
    for (let i = 0; i < 4; i++) {
      vehicle.updateWheelTransform(i);
      const t = vehicle.wheelInfos[i].worldTransform;
      if (activeWheelGroups[i]) {
        activeWheelGroups[i].position.copy(t.position);
        activeWheelGroups[i].quaternion.copy(t.quaternion);
      } else {
        wheelMeshes[i].position.copy(t.position);
        wheelMeshes[i].quaternion.copy(t.quaternion);
      }
    }

    const t = performance.now() * 0.00035;
    camera.position.set(
      chassisMesh.position.x + Math.cos(t) * 7.5,
      chassisMesh.position.y + 3.2,
      chassisMesh.position.z + Math.sin(t) * 7.5
    );
    controls.target.copy(chassisMesh.position).add(new THREE.Vector3(0, 0.7, 0));
    controls.update();
    updateSunShadow(chassisMesh.position);
    renderer.render(scene, camera);
    return;
  }

  const raceLocked = state.mode === 'mp' && Date.now() < state.raceStartedAt;
  const gas = !raceLocked && (keys.KeyW || keys.ArrowUp) ? 1 : 0;
  const brakeInput = keys.KeyS || keys.ArrowDown ? 1 : 0;
  const steer = (keys.KeyA || keys.ArrowLeft ? 1 : 0) - (keys.KeyD || keys.ArrowRight ? 1 : 0);
  const handbrake = keys.Space ? 1 : 0;

  const gearSpec = GEAR_SPECS[state.gear];
  const inMud = state.mudZones.some(
    (mz) =>
      Math.hypot(chassisBody.position.x - mz.x, chassisBody.position.z - mz.z) < mz.r
  );
  const inWater = (activeMap.waterZones || []).some(
    (zone) =>
      Math.hypot(chassisBody.position.x - zone.x, chassisBody.position.z - zone.z) < zone.r
  );
  const inWetTerrain = inMud || inWater;

  const engineReady = state.engineOn && state.fuel > 0 && state.engineHealth > 0;
  const speedMs = chassisBody.velocity.length();
  const forwardDirection = new THREE.Vector3(0, 0, 1).applyQuaternion(chassisBody.quaternion);
  const forwardSpeedBeforeStep =
    chassisBody.velocity.x * forwardDirection.x +
    chassisBody.velocity.y * forwardDirection.y +
    chassisBody.velocity.z * forwardDirection.z;
  const forestTrail = activeMap.id === 'forest' && Math.abs(chassisBody.position.x - forestTrailX(chassisBody.position.z)) < 8;
  const uphillDirection = new THREE.Vector3(0, 0, 1).applyQuaternion(chassisMesh.quaternion);
  const terrainGradeX = (getTerrainHeight(chassisBody.position.x + 1, chassisBody.position.z) - getTerrainHeight(chassisBody.position.x - 1, chassisBody.position.z)) / 2;
  const terrainGradeZ = (getTerrainHeight(chassisBody.position.x, chassisBody.position.z + 1) - getTerrainHeight(chassisBody.position.x, chassisBody.position.z - 1)) / 2;
  const uphillGrade = Math.max(0, terrainGradeX * uphillDirection.x + terrainGradeZ * uphillDirection.z);
  const forestGearCaps = { R: 1.5, N: 0, 1: 10 / 3.6, 2: 4.5, 3: 6.5, 4: 8.5 };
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
  updateSmoke(dt);

  // Konsumsi bahan bakar dan suhu: beban tanjakan/lumpur menambah panas, radiator selalu membuang panas.
  if (engineReady && gas) {
    const fuelRate = state.driveMode === '4L' ? 1.1 : state.driveMode === '4H' ? 0.75 : 0.45;
    state.fuel = Math.max(0, state.fuel - fuelRate * (0.2 + state.throttle * 0.8) * dt);
  }

  const gradeLoad = clamp01(uphillGrade / 0.65);
  const wetCoolingPenalty = inMud ? 0.5 : inWater ? 0.38 : 0;
  const engineHeat = engineReady
    ? 0.28 + state.throttle * (0.58 + gradeLoad * 0.95) + wetCoolingPenalty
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
  } else if (state.engineTemp < 96 && state.engineHealth < 100) {
    state.engineHealth = Math.min(100, state.engineHealth + 1.5 * dt);
    if (state.engineTemp < 110) state.engineDamageActive = false;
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
      gearSpec.dir;
  }

  const steeringAtSpeed = 1 - Math.min(0.45, speedMs / 40);
  vehicle.setSteeringValue(steer * 0.48 * steeringAtSpeed, 0);
  vehicle.setSteeringValue(steer * 0.48 * steeringAtSpeed, 1);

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
    state.parked ? 65 : 0,
    handbrake ? 65 : 0,
    brakeInput ? 42 : 0,
    engineBrake,
    crawlSpeedBrake
  );

  for (let i = 0; i < 4; i++) {
const surfaceGrip = inWater
      ? activeMap.waterGrip ?? 0.72
      : inMud
        ? activeMap.mudGrip ?? 0.55
        : 1;
    const diffGrip = state.diffLock ? 1.18 : 1;
    const pressureGrip = Math.max(0.82, Math.min(1.14, 1 + (24 - state.tirePsi[i]) * 0.012));
    const lowRangeCrawlGrip = inMud && (state.driveMode === '4L' || state.diffLock) ? 1.35 : 0.9;
    vehicle.wheelInfos[i].frictionSlip = Math.max(
      lowRangeCrawlGrip,
      2.6 * surfaceGrip * diffGrip * pressureGrip
    );

    const drivenWheels = state.driveMode === '2WD' ? 2 : 4;
    const isDrivenWheel = state.driveMode !== '2WD' || i >= 2;
    const f = isDrivenWheel ? totalDriveForce / drivenWheels : 0;
    vehicle.applyEngineForce(-f, i);
    vehicle.setBrake(brakeForce, i);
  }

  state.surfaceDrag = inWater
    ? activeMap.waterDrag || 0
    : inMud
      ? activeMap.mudDrag || 0
      : 0;

  // Winch Pull
  state.winchPulling = Boolean(state.winchActive && keys.KeyR);
  if (state.winchActive && state.winchAnchor) {
    const cur = new THREE.Vector3(chassisBody.position.x, chassisBody.position.y, chassisBody.position.z);
    const linePos = winchLine.geometry.attributes.position;
    linePos.setXYZ(0, cur.x, cur.y + 0.4, cur.z);
    linePos.setXYZ(1, state.winchAnchor.x, state.winchAnchor.y, state.winchAnchor.z);
    linePos.needsUpdate = true;
  }

  updateRemotePlayers();
  prevChassisPos.copy(chassisMesh.position);
  world.step(1 / 60, dt, 6);

  if (Math.abs(chassisBody.position.x - activeMap.routeX(chassisBody.position.z)) < 10) {
    activeMap.stages.slice(0, -1).forEach((stage, index) => {
      if (chassisBody.position.z > stage.z + 1) {
        state.checkpointStageIndex = Math.max(state.checkpointStageIndex, index);
      }
    });
    if (chassisBody.position.z > activeMap.finishZ + 2 && !state.finished) {
      state.finished = true;
      showToast(`Stage ${activeMap.stageCount} selesai! Finish.`);
    }
  }

  const groundHeight = getTerrainHeight(chassisBody.position.x, chassisBody.position.z);
  if (chassisBody.position.y < groundHeight - 0.75 && state.terrainRecoveryCooldown === 0) {
    resetToPreviousStage();
    state.terrainRecoveryCooldown = 3;
    showToast('Jatuh dari lintasan: reset ke checkpoint sebelumnya.');
  }

  // Sync Chassis
  chassisMesh.position.copy(chassisBody.position);
  chassisMesh.quaternion.copy(chassisBody.quaternion);
  if (state.playerNameTag) {
    state.playerNameTag.position.set(chassisBody.position.x, chassisBody.position.y + 3.4, chassisBody.position.z);
  }

  // Efek getaran mesin halus
  if (engineReady) {
    const vibAmp = 0.008 + state.rpm * 0.018;
    modelHolder.position.y = Math.sin(performance.now() * 0.06) * vibAmp;
    modelHolder.position.x = Math.cos(performance.now() * 0.08) * (vibAmp * 0.6);
  } else {
    modelHolder.position.set(0, 0, 0);
  }

  // Sinkronisasi putaran roda langsung dari kecepatan maju/mundur aktual mobil
  const forwardVec = new THREE.Vector3(0, 0, 1).applyQuaternion(chassisMesh.quaternion);
  const velVec = new THREE.Vector3(
    chassisBody.velocity.x,
    chassisBody.velocity.y,
    chassisBody.velocity.z
  );
  const forwardSpeed = velVec.dot(forwardVec);

  for (let i = 0; i < 4; i++) {
    const r = vehicle.wheelInfos[i].radius || 0.45;
    if (!handbrake && Math.abs(forwardSpeed) > 0.05) {
      vehicle.wheelInfos[i].rotation -= (forwardSpeed / r) * dt;
    }
    vehicle.updateWheelTransform(i);
    const t = vehicle.wheelInfos[i].worldTransform;
    if (activeWheelGroups[i]) {
      activeWheelGroups[i].position.copy(t.position);
      activeWheelGroups[i].quaternion.copy(t.quaternion);
    } else {
      wheelMeshes[i].position.copy(t.position);
      wheelMeshes[i].quaternion.copy(t.quaternion);
    }
  }

  rutDistance += Math.abs(forwardSpeed) * dt;
  if (rutDistance >= RUT_SPACING) {
    rutDistance = 0;
    const yaw = Math.atan2(forwardVec.x, forwardVec.z);
    // Rear wheels only: they cover the front tracks and halve the decal count
    for (const i of [2, 3]) {
      const info = vehicle.wheelInfos[i];
      const wp = info.worldTransform.position;
      const groundY = getTerrainHeight(wp.x, wp.z);
      const nearGround = wp.y - (info.radius || 0.45) <= groundY + 0.35;
      if (!info.isInContact && !nearGround) continue;
      const onMud = state.mudZones.some(
        (mz) => Math.hypot(wp.x - mz.x, wp.z - mz.z) < mz.r * 1.15
      );
      if (onMud || activeMap.id === 'forest' || activeMap.id === 'swamp') {
        spawnTireRut(wp, yaw, onMud);
      }
    }
  }

  if (inWetTerrain && (state.throttle > 0.08 || Math.abs(forwardSpeed) > 1.2)) {
    mudSprayTimer += dt;
    const sprayInterval = inWater ? 0.055 : 0.075;
    if (mudSprayTimer >= sprayInterval) {
      mudSprayTimer = 0;
      for (let i = 0; i < 4; i++) {
        if (Math.random() < 0.72) {
          const wheelPos = vehicle.wheelInfos[i].worldTransform.position;
          const sprayPos = new THREE.Vector3(wheelPos.x, wheelPos.y - 0.12, wheelPos.z);
          const droplets = inWater ? 3 : 2;
          for (let j = 0; j < droplets; j++) spawnMudSpray(sprayPos, inWater);
        }
      }
    }
  } else {
    mudSprayTimer = 0;
  }

  // Kamera mengikuti mobil, bebas diputar dengan mouse
  const deltaMove = chassisMesh.position.clone().sub(prevChassisPos);
  camera.position.add(deltaMove);
  controls.target.copy(chassisMesh.position).add(new THREE.Vector3(0, 0.8, 0));
  controls.update();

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
    });
  }

  updateHUD();
  updateSunShadow(chassisMesh.position);
  renderer.render(scene, camera);
}
animate();
