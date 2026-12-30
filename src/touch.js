import { state, keys, touchInput, walkInput } from './state.js';
import { chassisBody } from './physics.js';
import { cockpitView } from './scene.js';
import { initEngineAudio } from './audio.js';
import { isAimingWinch } from './winch.js';
import { isSpotterOut } from './spotter.js';

const GEARS = ['P', 'R', 'N', '1', '2', '3', '4'];
const STEER_IN = 3.5;
const STEER_BACK = 7;
const MINI_KEY = 'offroad-mini-gauges';
const labels = new Map();
let root = null;
let toggleLights = null;
let wasNight = false;
let wasOnFoot = false;
let steerTarget = 0;
let releaseSteering = () => {};
let panel = null;
let playersToggle = null;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

const button = (name, text, className = '') =>
  `<button type="button" class="touch-btn ${className}" data-touch="${name}">${text}</button>`;

const MARKUP = `
  <div class="touch-speed"><b data-label="speed">0</b> km/h</div>
  <div class="touch-top">${button('spotter', 'SPOTTER OUT')}${button('camera', 'KAMERA')}${button('more', 'LAINNYA')}</div>
  <div class="touch-drawer hidden">
    ${button('winch', 'WINCH')}${button('lights', 'LAMPU')}${button('time', 'MALAM')}
    ${button('airDown', 'PSI −')}${button('airUp', 'PSI +')}${button('service', 'SERVIS')}
    ${button('reset', 'RESET')}${button('menu', 'KE MENU')}
  </div>
  <div class="touch-steer" role="group" aria-label="Setir">
    <div class="touch-turn" data-turn="left" aria-label="Kiri"><svg viewBox="0 0 24 24"><path d="M15 4 7 12l8 8" /></svg></div>
    <div class="touch-turn" data-turn="right" aria-label="Kanan"><svg viewBox="0 0 24 24"><path d="m9 4 8 8-8 8" /></svg></div>
  </div>
  <div class="walk-stick" aria-label="Jalan kaki"><div class="walk-base"><div class="walk-knob"></div></div></div>
  <div class="touch-quick">
    ${button('engine', 'START MESIN', 'wide')}${button('drive', '4H')}${button('diff', 'DIFF')}
    ${button('hook', 'KAITKAN', 'wide hidden')}${button('pull', 'TARIK WINCH', 'wide hidden')}
  </div>
  <div class="touch-gears">
    ${button('gearUp', '+')}<span data-label="gear">N</span>${button('gearDown', '−')}
  </div>
  <div class="touch-pedals">
    ${button('handbrake', 'REM TANGAN')}
    <div class="touch-pedal brake" data-pedal="brake"><span>REM</span></div>
    <div class="touch-pedal gas" data-pedal="gas"><span>GAS</span></div>
  </div>
`;

export const isTouchMode = () => document.body.classList.contains('touch');

function releaseAll() {
  Object.assign(touchInput, { steer: 0, gas: 0, brake: 0 });
  Object.assign(walkInput, { x: 0, y: 0 });
  keys.Space = false;
  keys.KeyR = false;
  if (!root) return;
  releaseSteering();
  root.querySelector('.walk-knob').style.transform = '';
  root.querySelectorAll('.pressed').forEach((element) => element.classList.remove('pressed'));
  root.querySelectorAll('.touch-pedal').forEach((pedal) => pedal.style.removeProperty('--depth'));
}

/** Follows one finger on an element, even when it slides outside */
function trackFinger(element, onMove, onEnd) {
  let finger = null;
  element.addEventListener('pointerdown', (event) => {
    if (finger !== null) return;
    finger = event.pointerId;
    element.setPointerCapture(finger);
    element.classList.add('pressed');
    onMove(event);
  });
  element.addEventListener('pointermove', (event) => {
    if (event.pointerId === finger) onMove(event);
  });
  const end = (event) => {
    if (event.pointerId !== finger) return;
    finger = null;
    element.classList.remove('pressed');
    onEnd();
  };
  element.addEventListener('pointerup', end);
  element.addEventListener('pointercancel', end);
  element.addEventListener('lostpointercapture', end);
}

/** Left and right buttons; the newest finger wins, and it may slide across to the other side */
function setupSteering() {
  const pad = root.querySelector('.touch-steer');
  const [left, right] = pad.children;
  const fingers = new Map();
  const update = () => {
    steerTarget = [...fingers.values()].at(-1) ?? 0;
    left.classList.toggle('pressed', steerTarget > 0);
    right.classList.toggle('pressed', steerTarget < 0);
  };
  const follow = (event) => {
    const box = pad.getBoundingClientRect();
    fingers.set(event.pointerId, event.clientX < box.left + box.width / 2 ? 1 : -1);
    update();
  };
  pad.addEventListener('pointerdown', (event) => {
    pad.setPointerCapture(event.pointerId);
    follow(event);
  });
  pad.addEventListener('pointermove', (event) => {
    if (fingers.has(event.pointerId)) follow(event);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    pad.addEventListener(type, (event) => {
      if (fingers.delete(event.pointerId)) update();
    });
  }
  releaseSteering = () => {
    fingers.clear();
    update();
  };
}

/** Short taps make small corrections because the wheel needs a moment to turn */
function moveSteering(dt) {
  const turningIn = steerTarget !== 0 && steerTarget * touchInput.steer >= 0;
  const step = dt * (turningIn ? STEER_IN : STEER_BACK);
  touchInput.steer += clamp(steerTarget - touchInput.steer, -step, step);
}

function readMini() {
  try {
    return localStorage.getItem(MINI_KEY) === '1';
  } catch {
    return false;
  }
}

/** Player list and gauges in the corner panel can both be made smaller */
function setupPanel() {
  panel = document.querySelector('#hud .top-left');
  playersToggle = document.getElementById('players-toggle');
  const vitals = document.getElementById('vitals');
  const vitalsToggle = document.getElementById('vitals-toggle');
  const setMini = (mini) => {
    panel.classList.toggle('mini', mini);
    vitalsToggle.textContent = mini ? '+' : '−';
    vitalsToggle.setAttribute('aria-label', mini ? 'Besarkan indikator' : 'Kecilkan indikator');
  };
  setMini(readMini());
  playersToggle.addEventListener('pointerdown', () => {
    const open = panel.classList.toggle('players-open');
    playersToggle.setAttribute('aria-expanded', String(open));
  });
  vitals.addEventListener('pointerdown', () => {
    if (!isTouchMode()) return;
    const mini = !panel.classList.contains('mini');
    setMini(mini);
    try {
      localStorage.setItem(MINI_KEY, mini ? '1' : '0');
    } catch {
      // Private mode has no storage; the size resets next time
    }
  });
}

function updatePlayersToggle() {
  const online = state.mode === 'mp';
  panel.classList.toggle('online', online);
  if (!online) return;
  const wait = Math.ceil((state.raceStartedAt - Date.now()) / 1000);
  const text = wait > 0 ? `START ${wait}` : `PEMAIN ${Object.keys(state.roomPlayers).length}/10`;
  const label = `${text} ${panel.classList.contains('players-open') ? '▴' : '▾'}`;
  if (playersToggle.textContent !== label) playersToggle.textContent = label;
}

/** Analog stick that walks the spotter; only shown on foot */
function setupWalkStick() {
  const base = root.querySelector('.walk-base');
  const knob = root.querySelector('.walk-knob');
  trackFinger(
    root.querySelector('.walk-stick'),
    (event) => {
      const box = base.getBoundingClientRect();
      const reach = box.width * 0.36;
      const dx = event.clientX - box.left - box.width / 2;
      const dy = event.clientY - box.top - box.height / 2;
      const scale = Math.min(1, reach / (Math.hypot(dx, dy) || 1)) / reach;
      Object.assign(walkInput, { x: dx * scale, y: -dy * scale });
      knob.style.transform = `translate(${dx * scale * reach}px, ${dy * scale * reach}px)`;
    },
    () => {
      knob.style.transform = '';
      Object.assign(walkInput, { x: 0, y: 0 });
    }
  );
}

function setupPedal(pedal) {
  const name = pedal.dataset.pedal;
  trackFinger(
    pedal,
    (event) => {
      const box = pedal.getBoundingClientRect();
      // Sliding the finger up presses the pedal deeper
      const depth = clamp(0.4 + (box.bottom - event.clientY) / box.height, 0.4, 1);
      touchInput[name] = depth;
      pedal.style.setProperty('--depth', depth);
    },
    () => {
      touchInput[name] = 0;
      pedal.style.removeProperty('--depth');
    }
  );
}

function setText(name, text) {
  const element = labels.get(name);
  if (element.textContent !== text) element.textContent = text;
}

/** iPhones ignore the viewport zoom settings, so pinch and double tap are stopped here too */
function blockBrowserZoom() {
  const block = (event) => event.preventDefault();
  for (const type of ['gesturestart', 'gesturechange', 'dblclick']) document.addEventListener(type, block, { passive: false });
  document.addEventListener('touchmove', (event) => {
    if (event.touches.length > 1 && event.cancelable) event.preventDefault();
  }, { passive: false });
}

/** Steering, pedals and buttons for phones and tablets */
export function setupTouchControls(actions) {
  toggleLights = actions.lights;
  root = document.createElement('div');
  root.id = 'touch-controls';
  root.innerHTML = MARKUP;
  document.getElementById('hud').appendChild(root);
  root.querySelectorAll('[data-touch], [data-label]').forEach((element) => {
    labels.set(element.dataset.touch || element.dataset.label, element);
  });

  blockBrowserZoom();
  setupSteering();
  setupWalkStick();
  setupPanel();
  root.querySelectorAll('.touch-pedal').forEach(setupPedal);
  const holdKey = (name, code) => trackFinger(labels.get(name), () => (keys[code] = true), () => (keys[code] = false));
  holdKey('handbrake', 'Space');
  holdKey('pull', 'KeyR');

  const drawer = root.querySelector('.touch-drawer');
  const shiftGear = (step) => {
    const gear = GEARS[GEARS.indexOf(state.gear) + step];
    if (gear) actions.setGear(gear);
  };
  const handlers = {
    ...actions,
    more: () => drawer.classList.toggle('hidden'),
    gearUp: () => shiftGear(1),
    gearDown: () => shiftGear(-1),
  };
  // Browsers send no click for a second finger, so buttons react on touch down
  root.addEventListener('pointerdown', (event) => {
    const name = event.target.closest('[data-touch]')?.dataset.touch;
    handlers[name]?.();
    if (['winch', 'reset', 'menu'].includes(name)) drawer.classList.add('hidden');
  });
  // Sound may only start once a finger lifts
  root.addEventListener('pointerup', initEngineAudio);
  root.addEventListener('contextmenu', (event) => event.preventDefault());
  // Keeps these fingers from also turning the camera
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
    root.addEventListener(type, (event) => event.stopPropagation());
  }

  document.body.classList.toggle('touch', window.matchMedia('(pointer: coarse)').matches);
  window.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'touch') document.body.classList.add('touch');
  }, true);
  window.addEventListener('keydown', (event) => {
    if (!state.started || !isTouchMode() || !/^(Key[WASD]|Arrow)/.test(event.code)) return;
    document.body.classList.remove('touch');
    releaseAll();
  });
  window.addEventListener('blur', releaseAll);
  document.addEventListener('visibilitychange', releaseAll);
}

/** Called when a run starts from a tap, the only time browsers allow fullscreen */
export async function enterFullscreen() {
  if (!isTouchMode()) return;
  try {
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    await window.screen.orientation.lock('landscape');
  } catch {
    // iPhones support neither; the layout also works without them
  }
}

export function updateTouchControls(dt) {
  if (!root || !isTouchMode()) return;
  if (isSpotterOut() !== wasOnFoot) {
    // Fingers still down belong to controls that just disappeared
    wasOnFoot = isSpotterOut();
    releaseAll();
  }
  moveSteering(dt);
  updatePlayersToggle();
  labels.get('spotter').classList.toggle('dim', state.gear !== 'P');
  // The lamp button sits in the drawer, so nightfall switches the lights on
  if (state.started && state.isNight !== wasNight) {
    wasNight = state.isNight;
    if (wasNight && !state.lightsOn) toggleLights();
  }
  setText('speed', String(Math.round(chassisBody.velocity.length() * 3.6)));
  setText('gear', state.gear);
  setText('drive', state.driveMode);
  setText('engine', state.engineOn ? 'MATIKAN' : 'START MESIN');
  setText('time', state.mode === 'mp' ? 'CUACA' : state.isNight ? 'SIANG' : 'MALAM');
  setText('winch', state.winchActive ? 'LEPAS WINCH' : isAimingWinch() ? 'BATAL WINCH' : 'WINCH');
  labels.get('engine').classList.toggle('off', !state.engineOn);
  labels.get('diff').classList.toggle('active', state.diffLock);
  labels.get('lights').classList.toggle('active', state.lightsOn);
  labels.get('camera').classList.toggle('active', cockpitView);
  labels.get('more').classList.toggle('active', !root.querySelector('.touch-drawer').classList.contains('hidden'));
  labels.get('hook').classList.toggle('hidden', !isAimingWinch());
  labels.get('pull').classList.toggle('hidden', !state.winchActive);
}
