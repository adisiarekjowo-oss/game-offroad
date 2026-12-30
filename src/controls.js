import * as THREE from 'three';
import { AVAILABLE_CARS, GEAR_SPECS, getWeatherLabel, keys, state } from './state.js';
import { AVAILABLE_MAPS } from './maps.js';
import { initEngineAudio, playGearShiftSound, updateEngineAudio } from './audio.js';
import { camera, cockpitView, controls, renderer, scene, setCockpitView } from './scene.js';
import { chassisBody, world } from './physics.js';
import { activeMap, buildMap, getTerrainHeight, trees } from './mapBuilder.js';
import {
  chassisMesh,
  NAME_TAG_HEIGHT,
  createPlayerNameTag,
  headLightLeft,
  headLightRight,
  loadCarModel,
  modelHolder,
  winchLine,
} from './vehicle.js';
import { WEATHER_PRESETS, applyWeatherPreset } from './effects.js';
import { createAnalogGaugesUI, hideResults, showToast, updateHUD } from './hud.js';
import { connectMultiplayer, otherPlayers } from './multiplayer.js';
import { enterFullscreen, setupTouchControls } from './touch.js';
import { resetWildlife } from './wildlife.js';

// The Docker build serves the game and the server from one address
const DEFAULT_SERVER_URL = import.meta.env.VITE_SAME_ORIGIN
  ? window.location.origin
  : `http://${window.location.hostname}:3001`;
document.getElementById('server-url').value = DEFAULT_SERVER_URL;

export function injectModMenuInStartScreen() {
  const menuOverlay = document.getElementById('menu-overlay');
  if (!menuOverlay || document.getElementById('mod-menu-box')) return;

  const box = document.createElement('div');
  box.id = 'mod-menu-box';
  box.style.cssText = `
    margin-top: 14px; padding: 12px; border-radius: 8px;
    background: rgba(15, 23, 18, 0.85); border: 1px solid rgba(255,255,255,0.2);
    color: #f8fafc; font-family: system-ui, sans-serif; text-align: left;
  `;

  box.innerHTML = `
    <div style="font-size:0.75rem; font-weight:700; color:#f59e0b; margin-bottom:6px;">
      MENU MOD — PILIH MOBIL (.GLB)
    </div>
    <select id="menu-car-select" style="width:100%; padding:8px; border-radius:6px; border:1px solid #475569; background:#0f172a; color:#f8fafc; font-weight:600; cursor:pointer; margin-bottom:10px;">
      ${AVAILABLE_CARS.map((c) => `<option value="${c.file}">${c.label}</option>`).join('')}
    </select>
    <div style="font-size:0.75rem; font-weight:700; color:#22c55e; margin-bottom:6px;">
      PILIH MAP / MEDAN
    </div>
    <select id="menu-map-select" style="width:100%; padding:8px; border-radius:6px; border:1px solid #475569; background:#0f172a; color:#f8fafc; font-weight:600; cursor:pointer; margin-bottom:6px;">
      ${AVAILABLE_MAPS.map((m) => `<option value="${m.id}">${m.label}</option>`).join('')}
    </select>
    <div id="mod-car-status" style="font-size:0.72rem; color:#94a3b8;">Memilih mobil...</div>
  `;

  const targetParent = menuOverlay.querySelector('.menu-card') || menuOverlay.firstElementChild || menuOverlay;
  const btnSolo = document.getElementById('btn-solo');
  if (btnSolo && btnSolo.parentElement === targetParent) {
    targetParent.insertBefore(box, btnSolo);
  } else {
    targetParent.appendChild(box);
  }

  document.getElementById('menu-car-select').addEventListener('change', (e) => {
    loadCarModel(e.target.value);
  });
  document.getElementById('menu-map-select').addEventListener('change', (e) => {
    buildMap(e.target.value);
    applyWeatherPreset(state.weather);
  });
}

function createExtraControlsUI() {
  const hud = document.getElementById('hud');
  if (!hud || document.getElementById('custom-cockpit-panel')) return;

  const oldTirePanel = document.querySelector('.panel.top-right');
  if (oldTirePanel) oldTirePanel.style.display = 'block';

  const panel = document.createElement('div');
  panel.id = 'custom-cockpit-panel';

  panel.innerHTML = `
    <div style="display:flex; gap:6px; margin-bottom:8px;">
      <button id="btn-engine" style="flex:1; padding:7px; border-radius:6px; border:1px solid #ef4444; background:#7f1d1d; color:#fff; font-weight:700; cursor:pointer;">START MESIN</button>
      <button id="btn-lights" style="padding:7px 10px; border-radius:6px; border:1px solid #475569; background:#1e293b; color:#fff; font-weight:700; cursor:pointer;">LAMPU</button>
      <button id="btn-time" style="padding:7px 10px; border-radius:6px; border:1px solid #475569; background:#1e293b; color:#fff; font-weight:700; cursor:pointer;">MALAM</button>
    </div>
    <div style="font-size:0.72rem; color:#94a3b8; margin-bottom:4px;">TRANSMISI (R / N / 1 / 2 / 3 / 4)</div>
    <div id="gear-row" style="display:grid; grid-template-columns:repeat(6, 1fr); gap:4px; margin-bottom:8px;">
      ${['R', 'N', '1', '2', '3', '4']
        .map(
          (g) =>
            `<button data-gear="${g}" class="gear-btn" style="padding:6px 0; border-radius:5px; border:1px solid #475569; background:#1e293b; color:#e2e8f0; font-weight:800; cursor:pointer;">${g}</button>`
        )
        .join('')}
    </div>
    <div style="display:flex; justify-content:space-between; font-size:0.75rem; margin-bottom:3px;">
      <span>RPM / GETARAN</span>
      <span id="rpm-text">0%</span>
    </div>
    <div style="width:100%; height:7px; background:#0f172a; border-radius:4px; overflow:hidden;">
      <div id="rpm-bar" style="width:0%; height:100%; background:#22c55e; transition:width 0.08s;"></div>
    </div>
    <div style="font-size:0.65rem; color:#94a3b8; margin-top:7px; line-height:1.3;">
      Mouse: Geser bebas / Scroll Zoom • H: Lampu • M: Siang/Malam • 1-4 / 0(N) / V(R): Gigi
    </div>
  `;
  hud.appendChild(panel);

  document.getElementById('btn-engine').addEventListener('click', toggleEngine);
  document.getElementById('btn-lights').addEventListener('click', toggleLights);
  document.getElementById('btn-time').addEventListener('click', toggleDayNight);
  document.querySelectorAll('.gear-btn').forEach((btn) => {
    btn.addEventListener('click', () => setGear(btn.dataset.gear));
  });
}

function toggleEngine() {
  initEngineAudio();
  state.engineOn = !state.engineOn;
  if (!state.engineOn) {
    state.gear = 'N';
    showToast('Mesin dimatikan');
  } else {
    showToast('Mesin hidup! Pilih gigi (1–4 atau R) lalu gas.');
  }
  updateHUD();
}

function adjustTirePressure(delta) {
  const speedKph = chassisBody.velocity.length() * 3.6;
  if (speedKph > 5) {
    showToast('Air down/up hanya bisa dilakukan saat hampir berhenti.');
    return;
  }

  const nextPsi = Math.max(12, Math.min(36, state.tirePsi[0] + delta));
  state.tirePsi = state.tirePsi.map(() => nextPsi);
  showToast(`Tekanan semua ban: ${nextPsi} PSI`);
  updateHUD();
}

function resetTirePressure(index) {
  if (chassisBody.velocity.length() * 3.6 > 5) {
    showToast('Atur tekanan ban hanya bisa dilakukan saat hampir berhenti.');
    return;
  }
  state.tirePsi[index] = 32;
  showToast(`Ban ${index + 1} dikembalikan ke 32 PSI.`);
  updateHUD();
}

function setGear(g) {
  if (!GEAR_SPECS[g]) return;
  const speedKph = chassisBody.velocity.length() * 3.6;
  if (g === 'R' && speedKph > 5) {
    showToast('Berhenti dulu sebelum masuk gigi mundur.');
    return;
  }
  if (state.gear !== g) playGearShiftSound();
  state.gear = g;
  showToast(`Transmisi: ${g}`);
  updateHUD();
}

function toggleLights() {
  state.lightsOn = !state.lightsOn;
  const intensity = state.lightsOn ? 95 : 0;
  headLightLeft.intensity = intensity;
  headLightRight.intensity = intensity;
  showToast(`Lampu Mobil: ${state.lightsOn ? 'NYALA' : 'MATI'}`);
  updateHUD();
}

function toggleDayNight() {
  if (state.mode === 'mp') {
    if (!state.isHost || !state.socket) {
      showToast('Cuaca dan waktu dikendalikan host server.');
      return;
    }
    const weatherIndex = WEATHER_PRESETS.indexOf(state.weather);
    const nextWeather = WEATHER_PRESETS[(weatherIndex + 1) % WEATHER_PRESETS.length];
    state.socket.emit('setWeather', nextWeather);
    return;
  }

  const [kind] = state.weather.split('-');
  applyWeatherPreset(`${kind}-${state.isNight ? 'day' : 'night'}`);
  showToast(state.isNight ? 'Mode Malam aktif — nyalakan lampu [H]!' : 'Mode Siang aktif');
}

function cycleDriveMode() {
  const order = ['2WD', '4H', '4L'];
  const nextMode = order[(order.indexOf(state.driveMode) + 1) % order.length];
  const speedKph = chassisBody.velocity.length() * 3.6;
  if (nextMode === '4L' && speedKph > 8) {
    showToast('Pindah ke 4L saat kecepatan di bawah 8 km/jam.');
    return;
  }
  state.driveMode = nextMode;
  showToast(`Mode Penggerak: ${state.driveMode}`);
}

function toggleDiffLock() {
  state.diffLock = !state.diffLock;
  showToast(`Differential Lock: ${state.diffLock ? 'AKTIF' : 'NONAKTIF'}`);
}

function toggleWinch() {
  if (state.winchActive) {
    state.winchActive = false;
    state.winchAnchor = null;
    winchLine.visible = false;
    showToast('Winch dilepas');
    return;
  }
  const p = new THREE.Vector3(chassisBody.position.x, chassisBody.position.y, chassisBody.position.z);
  let nearest = null;
  let bestDist = 20;
  for (const t of trees) {
    const d = p.distanceTo(t);
    if (d < bestDist) {
      bestDist = d;
      nearest = t;
    }
  }
  if (nearest) {
    state.winchActive = true;
    state.winchAnchor = nearest.clone();
    winchLine.visible = true;
    showToast('Winch terkunci ke pohon! Tahan tombol tarik [R].');
  } else {
    showToast('Tidak ada pohon dalam jangkauan 20m!');
  }
}

export function resetToPreviousStage(reason = 'Reset') {
  const checkpointStage = activeMap.stages[state.checkpointStageIndex] ?? null;
  const spawnZ = checkpointStage ? checkpointStage.z - 3 : 4;
  const spawnX = activeMap.routeX(spawnZ);
  const spawnY = getTerrainHeight(spawnX, spawnZ) + 0.95;
  chassisBody.position.set(spawnX, spawnY, spawnZ);
  const heading = Math.atan2(activeMap.routeX(spawnZ + 0.5) - activeMap.routeX(spawnZ - 0.5), 1);
  chassisBody.quaternion.setFromEuler(0, heading, 0);
  chassisBody.velocity.set(0, 0, 0);
  chassisBody.angularVelocity.set(0, 0, 0);
  chassisBody.aabbNeedsUpdate = true;
  chassisBody.wakeUp();
  state.gear = 'N';
  state.throttle = 0;
  state.rpm = state.engineOn ? 0.16 : 0;
  if (!state.finished) state.resetCount += 1;
  state.parked = true;
  // Enough to reach the rest area or finish after a breakdown
  state.fuel = Math.max(state.fuel, 40);
  if (state.engineHealth <= 0) state.engineHealth = 60;
  state.engineTemp = Math.min(state.engineTemp, 95);
  state.winchActive = false;
  state.winchAnchor = null;
  winchLine.visible = false;
  state.terrainRecoveryCooldown = 2;
  showToast(
    checkpointStage
      ? `${reason}: kembali ke checkpoint Stage ${checkpointStage.id}.`
      : `${reason}: kembali ke titik start.`
  );
  updateHUD();
}

function toggleCamera() {
  setCockpitView(!cockpitView, chassisMesh);
  // Tinted glass makes the driver view too dark
  modelHolder.traverse((part) => {
    if (part.isMesh && part.material.transparent) part.visible = !cockpitView;
  });
  document.getElementById('btn-camera')?.classList.toggle('active', cockpitView);
  document.getElementById('hud')?.classList.toggle('compact', cockpitView);
  showToast(cockpitView ? 'Kamera: kursi pengemudi (geser layar untuk melihat sekitar)' : 'Kamera: belakang mobil');
}

function serviceAtBaseCamp() {
  const { x, z, r } = state.baseCamp;
  if (Math.hypot(chassisBody.position.x - x, chassisBody.position.z - z) >= r) {
    showToast('Servis ada di Base Camp (lingkaran hijau) atau Rest Area di tengah jalur.');
    return;
  }
  state.fuel = 100;
  state.engineHealth = 100;
  state.engineTemp = 80;
  state.engineDamageActive = false;
  showToast('Base Camp: Bensin & mesin terisi penuh!');
}

function resetRun() {
  Object.assign(state, {
    fuel: 100,
    engineHealth: 100,
    engineTemp: 82,
    engineDamageActive: false,
    checkpointStageIndex: -1,
    resetCount: 0,
    damageEvents: 0,
    finished: false,
    finishedAt: 0,
    result: null,
    parked: false,
    winchActive: false,
    winchAnchor: null,
  });
  winchLine.visible = false;
}

function getMenuWeather() {
  const kind = document.getElementById('room-weather')?.value || 'clear';
  const time = document.getElementById('room-time')?.value || 'day';
  return `${kind}-${time}`;
}

function returnToMenu() {
  state.engineOn = false;
  state.gear = 'N';
  state.throttle = 0;
  state.rpm = 0;
  updateEngineAudio(false, 0);
  if (state.socket) {
    state.socket.disconnect();
    state.socket = null;
  }
  for (const [id, player] of otherPlayers.entries()) {
    scene.remove(player.mesh);
    scene.remove(player.nameTag);
    world.removeBody(player.body);
    otherPlayers.delete(id);
  }
  if (state.playerNameTag) {
    scene.remove(state.playerNameTag);
    state.playerNameTag = null;
  }
  state.started = false;
  state.mode = 'solo';
  state.roomCode = '';
  state.isHost = false;
  state.roomPlayers = {};
  resetRun();
  hideResults();
  if (cockpitView) toggleCamera();
  chassisBody.position.set(0, getTerrainHeight(0, 4) + 0.78, 4);
  chassisBody.quaternion.set(0, 0, 0, 1);
  chassisBody.velocity.set(0, 0, 0);
  chassisBody.angularVelocity.set(0, 0, 0);
  chassisBody.aabbNeedsUpdate = true;
  chassisBody.wakeUp();
  document.getElementById('leaderboard')?.replaceChildren();
  document.getElementById('hud')?.classList.add('hidden');
  document.getElementById('menu-overlay')?.classList.remove('hidden');
  const statusEl = document.getElementById('mp-status');
  if (statusEl) statusEl.textContent = '';
}

function startGame(badge) {
  resetRun();
  resetWildlife();
  state.started = true;
  if (state.mode === 'solo') state.raceStartedAt = Date.now();
  document.getElementById('menu-overlay')?.classList.add('hidden');
  document.getElementById('hud')?.classList.remove('hidden');
  camera.position.set(chassisBody.position.x, chassisBody.position.y + 5.2, chassisBody.position.z - 10);
  controls.target.set(chassisBody.position.x, chassisBody.position.y + 1.1, chassisBody.position.z + 7);
  controls.update();
  const badgeEl = document.getElementById('mode-badge');
  if (badgeEl) badgeEl.textContent = badge;
  const roomStatus = document.getElementById('room-status');
  if (roomStatus) {
    roomStatus.textContent = state.mode === 'mp'
      ? `SERVER ${state.roomCode} · ${state.isHost ? 'HOST' : 'PEMAIN'} · ${getWeatherLabel()}`
      : 'SOLO';
  }
  if (state.mode === 'mp') {
    if (state.playerNameTag) scene.remove(state.playerNameTag);
    state.playerNameTag = createPlayerNameTag(state.playerName);
    scene.add(state.playerNameTag);
    state.playerNameTag.position.set(chassisBody.position.x, chassisBody.position.y + NAME_TAG_HEIGHT, chassisBody.position.z);
    if (Date.now() < state.raceStartedAt) {
      showToast(`Berkumpul di Stage 1. Start dalam ${Math.ceil((state.raceStartedAt - Date.now()) / 1000)} detik.`, 6000);
    }
  }
  if (state.mode === 'solo' && state.isNight) showToast('Malam hari — nyalakan lampu [H]!', 4000);
  createExtraControlsUI();
  createAnalogGaugesUI();
  updateHUD();
}

window.addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (!state.started) return;
  // Space is the handbrake, so it must not click the focused button
  if (e.code === 'Space') e.preventDefault();

  if (e.code === 'KeyG') cycleDriveMode();
  if (e.code === 'KeyL') toggleDiffLock();
  if (e.code === 'KeyE') toggleWinch();
  if (e.code === 'KeyH') toggleLights();
  if (e.code === 'KeyM') toggleDayNight();
  if (e.code === 'Digit0') setGear('N');
  if (e.code === 'Digit1') setGear('1');
  if (e.code === 'Digit2') setGear('2');
  if (e.code === 'Digit3') setGear('3');
  if (e.code === 'Digit4') setGear('4');
  if (e.code === 'KeyV') setGear('R');
  if (e.code === 'KeyP') toggleCamera();

  if (e.code === 'KeyC') {
    resetToPreviousStage();
  }
  if (e.code === 'Escape') returnToMenu();
  if (e.code === 'KeyF') serviceAtBaseCamp();
});

window.addEventListener('keyup', (e) => {
  keys[e.code] = false;
  if (state.started && e.code === 'Space') e.preventDefault();
});
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

document.getElementById('btn-solo')?.addEventListener('click', () => {
  enterFullscreen();
  state.playerName = document.getElementById('player-name')?.value || 'Driver4x4';
  state.mode = 'solo';
  state.roomCode = '';
  state.isHost = false;
  applyWeatherPreset(getMenuWeather());
  startGame('SOLO');
});
document.getElementById('btn-mp')?.addEventListener('click', () => {
  enterFullscreen();
  state.playerName = document.getElementById('player-name')?.value || 'Driver4x4';
  const url = document.getElementById('server-url')?.value.trim() || DEFAULT_SERVER_URL;
  connectMultiplayer(url, state.playerName, { weather: getMenuWeather(), startGame, returnToMenu });
});
document.getElementById('room-code')?.addEventListener('input', (event) => {
  for (const id of ['room-weather', 'room-time']) {
    document.getElementById(id).disabled = Boolean(event.target.value.trim());
  }
});

setupTouchControls({
  setGear,
  engine: toggleEngine,
  drive: cycleDriveMode,
  diff: toggleDiffLock,
  winch: toggleWinch,
  lights: toggleLights,
  time: toggleDayNight,
  camera: toggleCamera,
  service: serviceAtBaseCamp,
  reset: () => resetToPreviousStage(),
  menu: returnToMenu,
  airDown: () => adjustTirePressure(-2),
  airUp: () => adjustTirePressure(2),
});

document.getElementById('btn-drive')?.addEventListener('click', cycleDriveMode);
document.getElementById('btn-diff')?.addEventListener('click', toggleDiffLock);
document.getElementById('btn-winch')?.addEventListener('click', toggleWinch);
document.getElementById('btn-reset-stage')?.addEventListener('click', () => resetToPreviousStage());
document.getElementById('btn-camera')?.addEventListener('click', toggleCamera);
document.getElementById('btn-menu')?.addEventListener('click', returnToMenu);
document.getElementById('btn-result-menu')?.addEventListener('click', returnToMenu);
document.getElementById('btn-result-close')?.addEventListener('click', hideResults);
document.getElementById('btn-air-down')?.addEventListener('click', () => adjustTirePressure(-2));
document.getElementById('btn-air-up')?.addEventListener('click', () => adjustTirePressure(2));
document.querySelectorAll('.fix-btn').forEach((button) => {
  button.addEventListener('click', () => resetTirePressure(Number(button.dataset.tire)));
});
