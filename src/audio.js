import { createEngineLoop, createStarterSound } from './engineSound.js';
import { state } from './state.js';

const IDLE_RPM = 650;
const TOP_RPM = 4300;
// state.rpm of a warm engine at rest
const IDLE_LEVEL = 0.16;
const LAYERS = [{ rpm: 720, roughness: 0.4 }, { rpm: 1500, roughness: 0.22 }, { rpm: 3000, roughness: 0.14 }];
const CRANK_SECONDS = 0.95;
// Enough for an exhaust note, and quick to prepare on phones
const LOOP_RATE = 24000;

let audioCtx = null;
let layers = [];
let noiseBuffer = null;
let exhaustDrive = null;
let exhaustTone = null;
let exhaustBark = null;
let engineGain = null;
let engineOut = null;
let intakeFilter = null;
let intakeGain = null;
let starterBuffer = null;
let starter = null;
let running = false;
let startedAt = 0;
let lastUpdate = 0;
let lastThrottle = 0;
// Short rev above the real engine speed after starting or changing gear
let flare = 0;
let nextPops = 0;

export function initEngineAudio() {
  if (audioCtx) {
    // Phones keep sound paused until a tap has finished
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return;
  }
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  audioCtx = new AudioCtx();

  // Exhaust loops at three engine speeds, overdriven, toned and kept from clipping
  exhaustDrive = audioCtx.createGain();
  const shaper = audioCtx.createWaveShaper();
  const rumble = audioCtx.createBiquadFilter();
  exhaustBark = audioCtx.createBiquadFilter();
  exhaustTone = audioCtx.createBiquadFilter();
  engineGain = audioCtx.createGain();
  engineOut = audioCtx.createDynamicsCompressor();
  // Lopsided, so the exhaust gains even harmonics and growls instead of buzzing
  shaper.curve = Float32Array.from({ length: 513 }, (_, i) => {
    const x = (i - 256) / 256;
    return Math.tanh(x * 3.2 + 0.35) - Math.tanh(0.35);
  });
  const blockOffset = audioCtx.createBiquadFilter();
  blockOffset.type = 'highpass';
  blockOffset.frequency.value = 32;
  rumble.type = 'lowshelf';
  rumble.frequency.value = 130;
  rumble.gain.value = 5;
  exhaustBark.type = 'peaking';
  exhaustBark.frequency.value = 420;
  exhaustBark.Q.value = 0.8;
  exhaustTone.type = 'lowpass';
  exhaustTone.Q.value = 0.6;
  exhaustDrive.gain.value = 0.5;
  engineGain.gain.value = 0;
  engineOut.threshold.value = -14;
  engineOut.ratio.value = 5;
  engineOut.attack.value = 0.006;
  engineOut.release.value = 0.16;
  exhaustDrive.connect(shaper).connect(blockOffset).connect(rumble).connect(exhaustBark).connect(exhaustTone);
  exhaustTone.connect(engineGain).connect(engineOut).connect(audioCtx.destination);

  layers = LAYERS.map(({ rpm, roughness }) => {
    const samples = createEngineLoop(rpm, LOOP_RATE, roughness);
    const buffer = audioCtx.createBuffer(1, samples.length, LOOP_RATE);
    buffer.getChannelData(0).set(samples);
    const source = audioCtx.createBufferSource();
    const gain = audioCtx.createGain();
    source.buffer = buffer;
    source.loop = true;
    gain.gain.value = 0;
    source.connect(gain).connect(exhaustDrive);
    source.start();
    return { rpm, source, gain };
  });

  const starterSamples = createStarterSound(CRANK_SECONDS, LOOP_RATE);
  starterBuffer = audioCtx.createBuffer(1, starterSamples.length, LOOP_RATE);
  starterBuffer.getChannelData(0).set(starterSamples);

  noiseBuffer = audioCtx.createBuffer(1, audioCtx.sampleRate * 2, audioCtx.sampleRate);
  const noiseData = noiseBuffer.getChannelData(0);
  for (let i = 0; i < noiseData.length; i++) noiseData[i] = Math.random() * 2 - 1;
  const intakeNoise = audioCtx.createBufferSource();
  intakeNoise.buffer = noiseBuffer;
  intakeNoise.loop = true;
  intakeFilter = audioCtx.createBiquadFilter();
  intakeFilter.type = 'bandpass';
  intakeFilter.frequency.value = 500;
  intakeFilter.Q.value = 0.7;
  intakeGain = audioCtx.createGain();
  intakeGain.gain.value = 0;
  intakeNoise.connect(intakeFilter).connect(intakeGain).connect(audioCtx.destination);
  intakeNoise.start();
}

/** Unburnt fuel going off in the hot exhaust: a crack with a thump under it */
function playPop(start, volume) {
  const length = 0.05 + Math.random() * 0.06;
  const crack = audioCtx.createBufferSource();
  const filter = audioCtx.createBiquadFilter();
  const crackGain = audioCtx.createGain();
  crack.buffer = noiseBuffer;
  filter.type = 'bandpass';
  filter.frequency.value = 480 + Math.random() * 700;
  filter.Q.value = 0.8;
  crackGain.gain.setValueAtTime(volume, start);
  crackGain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  crack.connect(filter).connect(crackGain).connect(engineOut);
  const thump = audioCtx.createOscillator();
  const thumpGain = audioCtx.createGain();
  thump.frequency.setValueAtTime(170, start);
  thump.frequency.exponentialRampToValueAtTime(65, start + length);
  thumpGain.gain.setValueAtTime(volume * 0.7, start);
  thumpGain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  thump.connect(thumpGain).connect(engineOut);
  crack.start(start, Math.random());
  crack.stop(start + length);
  thump.start(start);
  thump.stop(start + length);
}

/** Starter motor turning the engine over until it fires */
function playStarter(now) {
  const source = audioCtx.createBufferSource();
  const gain = audioCtx.createGain();
  source.buffer = starterBuffer;
  // No two starts sound quite the same
  source.playbackRate.value = 0.97 + Math.random() * 0.06;
  gain.gain.value = 0.42;
  source.connect(gain).connect(audioCtx.destination);
  source.start(now);
  starter = source;
}

export function updateEngineAudio(active, rpm, throttle = 0, speed = 0, inMud = false) {
  if (!audioCtx || !engineGain) return;
  const now = audioCtx.currentTime;
  if (!active) {
    // Switched off while still cranking
    if (running && now < startedAt) starter?.stop();
    running = false;
    engineGain.gain.setTargetAtTime(0, now, 0.12);
    intakeGain.gain.setTargetAtTime(0, now, 0.12);
    return;
  }
  if (audioCtx.state === 'suspended') audioCtx.resume();
  if (!running) {
    running = true;
    startedAt = now + CRANK_SECONDS;
    flare = 0.42;
    lastThrottle = 0;
    playStarter(now);
  }
  const dt = Math.min(0.1, Math.max(0, now - lastUpdate));
  lastUpdate = now;
  if (now < startedAt) {
    engineGain.gain.setTargetAtTime(0, now, 0.03);
    return;
  }

  flare *= Math.exp(-dt * 3.2);
  const level = Math.min(1, Math.max(0, (rpm - IDLE_LEVEL) / (1 - IDLE_LEVEL)) + flare);
  const engineRpm = IDLE_RPM + level * (TOP_RPM - IDLE_RPM);
  const load = Math.min(1, throttle + flare * 0.6);
  layers.forEach(({ rpm: own, source, gain }, index) => {
    // Neighbouring loops blend by pitch distance
    const from = layers[index - 1]?.rpm ?? 1;
    const to = layers[index + 1]?.rpm ?? 1e6;
    const near = engineRpm < own
      ? index === 0 ? 1 : Math.log(engineRpm / from) / Math.log(own / from)
      : index === layers.length - 1 ? 1 : Math.log(to / engineRpm) / Math.log(to / own);
    source.playbackRate.setTargetAtTime(engineRpm / own, now, 0.05);
    gain.gain.setTargetAtTime(Math.sin(Math.max(0, Math.min(1, near)) * Math.PI * 0.5), now, 0.06);
  });
  // Throttle opens the exhaust: dirtier, brighter and louder
  exhaustDrive.gain.setTargetAtTime(0.8 + load * 0.5, now, 0.06);
  exhaustTone.frequency.setTargetAtTime(1500 + level * 1200 + load * 2800, now, 0.07);
  exhaustBark.gain.setTargetAtTime(3 + load * 5, now, 0.07);
  engineGain.gain.setTargetAtTime(0.15 + level * 0.04 + load * 0.05, now, 0.06);
  intakeFilter.frequency.setTargetAtTime(380 + level * 500 + Math.min(speed, 22) * 20, now, 0.12);
  intakeGain.gain.setTargetAtTime((0.002 + load * 0.022 + level * 0.006) * (inMud ? 1.2 : 1), now, 0.12);

  // Lifting off after pulling hard crackles for a moment
  if (lastThrottle > 0.6 && throttle < 0.4) {
    if (level > 0.25 && now > nextPops) {
      nextPops = now + 1.6;
      const count = 2 + Math.floor(Math.random() * 3 + level * 3);
      let at = now + 0.05;
      for (let i = 0; i < count; i++) {
        playPop(at, (0.16 + level * 0.3) * (0.5 + Math.random() * 0.5));
        at += 0.045 + Math.random() * 0.13;
      }
    }
    lastThrottle = 0;
  }
  lastThrottle = Math.max(throttle, lastThrottle - dt * 0.6);
}

export function playThunder(delay) {
  if (!audioCtx) return;
  const start = audioCtx.currentTime + delay;
  const source = audioCtx.createBufferSource();
  const filter = audioCtx.createBiquadFilter();
  const gain = audioCtx.createGain();
  source.buffer = noiseBuffer;
  source.loop = true;
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(420, start);
  filter.frequency.exponentialRampToValueAtTime(70, start + 2.4);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.35, start + 0.06);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + 2.6);
  source.connect(filter);
  filter.connect(gain);
  gain.connect(audioCtx.destination);
  source.start(start);
  source.stop(start + 2.7);
  source.onended = () => {
    source.disconnect();
    filter.disconnect();
    gain.disconnect();
  };
}

/** Crunch plus a low thump; power runs from 0 to 1 */
export function playCrash(power) {
  if (!audioCtx || audioCtx.state !== 'running') return;
  const now = audioCtx.currentTime;
  const length = 0.18 + power * 0.5;
  const crunch = audioCtx.createBufferSource();
  const filter = audioCtx.createBiquadFilter();
  const crunchGain = audioCtx.createGain();
  crunch.buffer = noiseBuffer;
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(1400 + power * 2600, now);
  filter.frequency.exponentialRampToValueAtTime(160, now + length);
  crunchGain.gain.setValueAtTime(0.06 + power * 0.32, now);
  crunchGain.gain.exponentialRampToValueAtTime(0.0001, now + length);
  crunch.connect(filter).connect(crunchGain).connect(audioCtx.destination);

  const thump = audioCtx.createOscillator();
  const thumpGain = audioCtx.createGain();
  thump.frequency.setValueAtTime(110, now);
  thump.frequency.exponentialRampToValueAtTime(34, now + length);
  thumpGain.gain.setValueAtTime(0.1 + power * 0.35, now);
  thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + length);
  thump.connect(thumpGain).connect(audioCtx.destination);

  crunch.start(now, Math.random());
  crunch.stop(now + length);
  thump.start(now);
  thump.stop(now + length);
}

export function playGearShiftSound() {
  if (!audioCtx || !state.engineOn) return;
  // A stab of throttle between gears
  flare = Math.max(flare, 0.14);
  const now = audioCtx.currentTime;
  const oscillator = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  oscillator.type = 'triangle';
  oscillator.frequency.setValueAtTime(185, now);
  oscillator.frequency.exponentialRampToValueAtTime(78, now + 0.16);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.07, now + 0.018);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);
  oscillator.connect(gain);
  gain.connect(audioCtx.destination);
  oscillator.start(now);
  oscillator.stop(now + 0.2);
  oscillator.onended = () => {
    oscillator.disconnect();
    gain.disconnect();
  };
}
