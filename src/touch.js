import { state, keys, touchInput } from './state.js';
import { chassisBody } from './physics.js';
import { cockpitView } from './scene.js';
import { initEngineAudio } from './audio.js';
import { isAimingWinch } from './winch.js';

const GEARS = ['R', 'N', '1', '2', '3', '4'];
const DEAD_ZONE = 0.08;
const labels = new Map();
let root = null;
let toggleLights = null;
let wasNight = false;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

const button = (name, text, className = '') =>
  `<button type="button" class="touch-btn ${className}" data-touch="${name}">${text}</button>`;

const MARKUP = `
  <div class="touch-speed"><b data-label="speed">0</b> km/h</div>
  <div class="touch-top">${button('camera', 'KAMERA')}${button('more', 'LAINNYA')}</div>
  <div class="touch-drawer hidden">
    ${button('winch', 'WINCH')}${button('lights', 'LAMPU')}${button('time', 'MALAM')}
    ${button('airDown', 'PSI −')}${button('airUp', 'PSI +')}${button('service', 'SERVIS')}
    ${button('reset', 'RESET')}${button('menu', 'KE MENU')}
  </div>
  <div class="touch-stick" aria-label="Setir"><div class="touch-base"><div class="touch-knob"></div></div></div>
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
  keys.Space = false;
  keys.KeyR = false;
  if (!root) return;
  root.querySelector('.touch-knob').style.transform = '';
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

function setupStick() {
  const base = root.querySelector('.touch-base');
  const knob = root.querySelector('.touch-knob');
  trackFinger(
    root.querySelector('.touch-stick'),
    (event) => {
      const box = base.getBoundingClientRect();
      const reach = box.width * 0.36;
      const dx = event.clientX - box.left - box.width / 2;
      const dy = event.clientY - box.top - box.height / 2;
      const scale = Math.min(1, reach / (Math.hypot(dx, dy) || 1));
      knob.style.transform = `translate(${dx * scale}px, ${dy * scale}px)`;
      const amount = clamp(dx / reach, -1, 1);
      const eased = Math.max(0, Math.abs(amount) - DEAD_ZONE) / (1 - DEAD_ZONE);
      // Softer near the center for small corrections; left is positive
      touchInput.steer = -Math.sign(amount) * eased ** 1.4;
    },
    () => {
      knob.style.transform = '';
      touchInput.steer = 0;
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

/** Joystick, pedals and buttons for phones and tablets */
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
  setupStick();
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

export function updateTouchControls() {
  if (!root || !isTouchMode()) return;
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
