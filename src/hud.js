import { getWeatherLabel, state } from './state.js';
import { computeScore, isCleanRun, rankPlayers } from './score.js';
import { getStageNumber } from './maps.js';
import { chassisBody } from './physics.js';
import { activeMap } from './mapBuilder.js';
import { WORN, describeFlats, tireWearRatio } from './damage.js';

export function createAnalogGaugesUI() {
  const hud = document.getElementById('hud');
  if (!hud || document.getElementById('analog-gauges')) return;

  const wrap = document.createElement('div');
  wrap.id = 'analog-gauges';

  const makeGauge = (id, title, unit, maxLabel, isRpm = false) => `
    <div style="text-align:center;">
      <svg width="118" height="118" viewBox="0 0 120 120">
        <circle cx="60" cy="60" r="54" fill="#0f172a" stroke="#334155" stroke-width="3" />
        ${isRpm ? `<path d="M 96 27 A 48 48 0 0 1 101 84" fill="none" stroke="#ef4444" stroke-width="5" stroke-linecap="round" />` : ''}
        <path d="M 21 88 A 48 48 0 1 1 99 88" fill="none" stroke="#475569" stroke-width="3" stroke-linecap="round" />
        <text x="27" y="99" fill="#94a3b8" font-size="9" text-anchor="middle">0</text>
        <text x="60" y="21" fill="#94a3b8" font-size="9" text-anchor="middle">${maxLabel / 2}</text>
        <text x="93" y="99" fill="${isRpm ? '#ef4444' : '#94a3b8'}" font-size="9" text-anchor="middle">${maxLabel}</text>
        <g id="needle-${id}" transform="rotate(-120 60 60)" style="transition: transform 0.06s linear;">
          <line x1="60" y1="64" x2="60" y2="18" stroke="${isRpm ? '#f59e0b' : '#38bdf8'}" stroke-width="3" stroke-linecap="round" />
        </g>
        <circle cx="60" cy="60" r="5" fill="#e2e8f0" />
        <text id="val-${id}" x="60" y="83" fill="#f8fafc" font-size="14" font-weight="800" text-anchor="middle">0</text>
        <text x="60" y="95" fill="#94a3b8" font-size="8" font-weight="700" text-anchor="middle">${unit}</text>
      </svg>
      <div style="font-size:0.68rem; font-weight:700; color:#cbd5e1; margin-top:-4px; letter-spacing:0.5px;">
        ${title}
      </div>
    </div>
  `;

  wrap.innerHTML =
    makeGauge('speed', 'KECEPATAN', 'KM/H', 100, false) +
    makeGauge('rpm', 'BEBAN MESIN', '%', 100, true);

  hud.appendChild(wrap);
}

export function showToast(msg, ms = 2200) {
  const el = document.getElementById('toast');
  if (!el) return;
  // Key names mean nothing on a phone
  el.textContent = document.body.classList.contains('touch') ? msg.replace(/ \[\w+\]/g, '') : msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add('hidden'), ms);
}

const formatDuration = (ms) => {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

/** Fills the finish screen; called again whenever other players change */
export function renderResults() {
  if (!state.result) return;
  const players = state.mode === 'mp'
    ? state.roomPlayers
    : { me: { ...state.result, name: state.playerName, score: computeScore(state.result), finishTime: state.finishedAt } };
  const ranked = rankPlayers(players);
  const [leader] = ranked;
  if (!leader) return;
  const everyoneDone = ranked.every((player) => player.finished);

  let title = 'FINISH!';
  if (state.mode === 'mp') title = `${everyoneDone ? 'Pemenang' : 'Pemimpin sementara'}: ${leader.name}`;
  let note = isCleanRun(leader)
    ? 'Lintasan bersih: tanpa reset dan tanpa kerusakan.'
    : 'Belum ada lintasan bersih, jadi urutan memakai skor tertinggi.';
  if (state.mode !== 'mp' && !isCleanRun(leader)) note = 'Selesaikan tanpa reset dan kerusakan untuk bonus lintasan bersih.';

  document.getElementById('result-title').textContent = title;
  document.getElementById('result-note').textContent = note;
  document.getElementById('result-rows').replaceChildren(
    ...ranked.map((player, index) => {
      const row = document.createElement('tr');
      if (isCleanRun(player) && player.finished) row.className = 'clean';
      const time = player.finished ? formatDuration(player.finishTime - state.raceStartedAt) : 'Di jalur';
      const cells = [index + 1, player.name, time, player.resets, player.damageEvents, player.score];
      row.append(...cells.map((value) => Object.assign(document.createElement('td'), { textContent: value })));
      return row;
    })
  );
}

export function showResults() {
  renderResults();
  document.getElementById('result-overlay').classList.remove('hidden');
}

export function hideResults() {
  document.getElementById('result-overlay').classList.add('hidden');
}

export function updateHUD() {
  const speed = Math.round(chassisBody.velocity.length() * 3.6);
  const speedEl = document.getElementById('speed-val');
  if (speedEl) speedEl.textContent = speed;

  const stageStatus = document.getElementById('stage-status');
  if (stageStatus) {
    const total = activeMap.stageCount;
    const currentStage = state.finished
      ? `FINISH · STAGE ${total} / ${total}`
      : `STAGE ${getStageNumber(activeMap, chassisBody.position.z)} / ${total}`;
    const checkpoint = state.checkpointStageIndex >= 0
      ? `Checkpoint: ${state.checkpointStageIndex + 1}`
      : 'Checkpoint: Start';
    stageStatus.textContent = `${currentStage} · ${checkpoint}`;
  }

  const onlineCount = document.getElementById('online-count');
  if (onlineCount) {
    const playerCount = state.mode === 'mp' ? Object.keys(state.roomPlayers).length : 1;
    onlineCount.textContent = `${playerCount} Pemain`;
  }

  const roomStatus = document.getElementById('room-status');
  if (roomStatus && state.mode === 'mp') {
    const countdown = state.raceStartedAt > Date.now()
      ? ` · START ${Math.ceil((state.raceStartedAt - Date.now()) / 1000)}`
      : '';
    roomStatus.textContent = `SERVER ${state.roomCode} · ${state.isHost ? 'HOST' : 'PLAYER'} · ${Object.keys(state.roomPlayers).length}/10 · ${getWeatherLabel()}${countdown}`;
  }

  state.tirePsi.forEach((psi, index) => {
    const psiEl = document.getElementById(`psi-${index}`);
    const stateEl = document.getElementById(`state-${index}`);
    const flat = state.tireFlat[index];
    const worn = tireWearRatio(index) >= WORN;
    document.getElementById(`tire-${index}`)?.classList.toggle('flat', flat);
    if (psiEl) psiEl.textContent = `${flat ? 0 : psi} PSI`;
    if (stateEl) {
      stateEl.textContent = flat ? 'BOCOR' : worn ? 'AUS' : psi <= 16 ? 'LOW PSI' : psi >= 30 ? 'ROAD' : 'OFF-ROAD';
      stateEl.className = `tire-state ${flat ? 'flat' : worn || psi <= 16 || psi >= 34 ? 'warn' : 'ok'}`;
    }
  });

  const { supplies } = state;
  for (const kind of ['tire', 'engine', 'fuel']) {
    const count = document.getElementById(`supply-${kind}`);
    if (!count) continue;
    count.textContent = supplies[kind];
    count.parentElement.classList.toggle('empty', supplies[kind] === 0);
  }
  const alert = document.getElementById('car-alert');
  if (alert) {
    const flats = describeFlats();
    const problems = [flats && `Ban bocor: ${flats}`, state.engineHealth <= 0 ? 'Mesin mogok' : state.engineHealth < 50 && 'Mesin rusak', state.fuel <= 0 ? 'Bensin habis' : state.fuel < 15 && 'Bensin tipis'];
    alert.textContent = problems.filter(Boolean).join(' · ');
  }
  document.getElementById('btn-spotter')?.classList.toggle('dim', state.gear !== 'P');

  const fuelFill = document.getElementById('fuel-fill');
  const fuelVal = document.getElementById('fuel-val');
  if (fuelFill) fuelFill.style.width = `${Math.max(0, state.fuel)}%`;
  if (fuelVal) fuelVal.textContent = `${Math.round(state.fuel)}%`;

  const engineFill = document.getElementById('engine-fill');
  const engineVal = document.getElementById('engine-val');
  if (engineFill) engineFill.style.width = `${Math.max(0, state.engineHealth)}%`;
  if (engineVal) engineVal.textContent = `${Math.round(state.engineHealth)}%`;

  const tempPct = Math.min(100, Math.max(0, ((state.engineTemp - 60) / 70) * 100));
  const tempFill = document.getElementById('temp-fill');
  const tempVal = document.getElementById('temp-val');
  if (tempFill) tempFill.style.width = `${tempPct}%`;
  if (tempVal) tempVal.textContent = `${Math.round(state.engineTemp)}°C`;

  const driveBtn = document.getElementById('btn-drive');
  if (driveBtn) driveBtn.textContent = state.driveMode;

  const diffBtn = document.getElementById('btn-diff');
  if (diffBtn) {
    diffBtn.textContent = state.diffLock ? 'DIFF: ON' : 'DIFF: OFF';
    diffBtn.classList.toggle('active', state.diffLock);
  }

  const engBtn = document.getElementById('btn-engine');
  if (engBtn) {
    engBtn.textContent = state.engineOn ? 'MATIKAN MESIN' : 'START MESIN';
    engBtn.style.background = state.engineOn ? '#166534' : '#7f1d1d';
    engBtn.style.borderColor = state.engineOn ? '#22c55e' : '#ef4444';
  }

  const lightBtn = document.getElementById('btn-lights');
  if (lightBtn) {
    lightBtn.style.background = state.lightsOn ? '#f59e0b' : '#1e293b';
    lightBtn.style.color = state.lightsOn ? '#111' : '#fff';
  }

  const timeBtn = document.getElementById('btn-time');
  if (timeBtn) timeBtn.textContent = state.isNight ? 'SIANG' : 'MALAM';

  document.querySelectorAll('.gear-btn').forEach((btn) => {
    const active = btn.dataset.gear === state.gear;
    btn.style.background = active ? '#f59e0b' : '#1e293b';
    btn.style.color = active ? '#111' : '#e2e8f0';
    btn.style.borderColor = active ? '#f59e0b' : '#475569';
  });

  const rpmPct = Math.round(state.rpm * 100);
  const rpmText = document.getElementById('rpm-text');
  const rpmBar = document.getElementById('rpm-bar');
  if (rpmText) rpmText.textContent = `${rpmPct}%`;
  if (rpmBar) {
    rpmBar.style.width = `${rpmPct}%`;
    rpmBar.style.background = rpmPct > 80 ? '#ef4444' : rpmPct > 55 ? '#f59e0b' : '#22c55e';
  }

  const speedNeedle = document.getElementById('needle-speed');
  const speedValSvg = document.getElementById('val-speed');
  if (speedNeedle) {
    const speedAngle = -120 + Math.min(1, speed / 100) * 240;
    speedNeedle.setAttribute('transform', `rotate(${speedAngle.toFixed(1)} 60 60)`);
  }
  if (speedValSvg) speedValSvg.textContent = speed;

  const rpmNeedle = document.getElementById('needle-rpm');
  const rpmValSvg = document.getElementById('val-rpm');
  if (rpmNeedle) {
    const rpmAngle = -120 + Math.min(1, Math.max(0, state.rpm)) * 240;
    rpmNeedle.setAttribute('transform', `rotate(${rpmAngle.toFixed(1)} 60 60)`);
  }
  if (rpmValSvg) rpmValSvg.textContent = rpmPct;
}
