import { state } from './state.js';

let audioCtx = null;
let engineOsc = null;
let lopeOsc = null;
let knockGain = null;
let knockFilter = null;
let engineGain = null;
let engineFilter = null;
let turboOsc = null;
let turboGain = null;
let lastThrottle = 0;
let intakeNoise = null;
let intakeFilter = null;
let intakeGain = null;

export function initEngineAudio() {
  if (audioCtx) {
    // Phones keep sound paused until a tap has finished
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return;
  }
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  audioCtx = new AudioCtx();

  engineOsc = audioCtx.createOscillator();
  lopeOsc = audioCtx.createOscillator();
  engineGain = audioCtx.createGain();
  engineFilter = audioCtx.createBiquadFilter();
  const drive = audioCtx.createWaveShaper();
  const lopeGain = audioCtx.createGain();

  // Sharp pulses at the firing rate, with a slower uneven beat like a big diesel
  const harmonics = new Float32Array([0, 1, 0.85, 0.7, 0.62, 0.45, 0.4, 0.28, 0.24, 0.16, 0.12, 0.08]);
  engineOsc.setPeriodicWave(audioCtx.createPeriodicWave(new Float32Array(harmonics.length), harmonics));
  lopeOsc.setPeriodicWave(audioCtx.createPeriodicWave(new Float32Array(5), new Float32Array([0, 1, 0.3, 0.55, 0.2])));
  drive.curve = Float32Array.from({ length: 257 }, (_, i) => Math.tanh(((i - 128) / 128) * 2.6));
  lopeGain.gain.value = 0.55;
  engineFilter.type = 'lowpass';
  engineFilter.Q.value = 1.1;
  engineGain.gain.value = 0;
  engineOsc.connect(drive);
  lopeOsc.connect(lopeGain).connect(drive);
  drive.connect(engineFilter).connect(engineGain).connect(audioCtx.destination);
  engineOsc.start();
  lopeOsc.start();

  turboOsc = audioCtx.createOscillator();
  turboGain = audioCtx.createGain();
  turboOsc.type = 'sine';
  turboGain.gain.value = 0;
  turboOsc.connect(turboGain).connect(audioCtx.destination);
  turboOsc.start();

  const noiseBuffer = audioCtx.createBuffer(1, audioCtx.sampleRate * 2, audioCtx.sampleRate);
  const noiseData = noiseBuffer.getChannelData(0);
  for (let i = 0; i < noiseData.length; i++) noiseData[i] = Math.random() * 2 - 1;
  intakeNoise = audioCtx.createBufferSource();
  intakeNoise.buffer = noiseBuffer;
  intakeNoise.loop = true;
  intakeFilter = audioCtx.createBiquadFilter();
  intakeFilter.type = 'bandpass';
  intakeFilter.frequency.value = 700;
  intakeFilter.Q.value = 0.7;
  intakeGain = audioCtx.createGain();
  intakeGain.gain.value = 0;
  intakeNoise.connect(intakeFilter);
  intakeFilter.connect(intakeGain);
  intakeGain.connect(audioCtx.destination);
  intakeNoise.start();

  // Diesel clatter: noise that opens on every firing pulse
  const knockGate = audioCtx.createGain();
  knockFilter = audioCtx.createBiquadFilter();
  knockGain = audioCtx.createGain();
  knockFilter.type = 'bandpass';
  knockFilter.frequency.value = 1150;
  knockFilter.Q.value = 1.4;
  knockGate.gain.value = 0;
  knockGain.gain.value = 0;
  engineOsc.connect(knockGate.gain);
  intakeNoise.connect(knockFilter).connect(knockGate).connect(knockGain).connect(audioCtx.destination);
  knockGain.gain.value = 0;
}

/** Short burst of air, like truck brakes or a turbo letting go */
function playAirHiss(volume, length) {
  if (!audioCtx || audioCtx.state !== 'running') return;
  const now = audioCtx.currentTime;
  const source = audioCtx.createBufferSource();
  const filter = audioCtx.createBiquadFilter();
  const gain = audioCtx.createGain();
  source.buffer = intakeNoise.buffer;
  filter.type = 'highpass';
  filter.frequency.setValueAtTime(3800, now);
  filter.frequency.exponentialRampToValueAtTime(1500, now + length);
  gain.gain.setValueAtTime(volume, now);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + length);
  source.connect(filter).connect(gain).connect(audioCtx.destination);
  source.start(now, Math.random());
  source.stop(now + length);
}

export function updateEngineAudio(active, rpm, throttle = 0, speed = 0, inMud = false) {
  if (!audioCtx || !engineGain) return;
  const now = audioCtx.currentTime;
  if (!active) {
    engineGain.gain.setTargetAtTime(0, now, 0.12);
    intakeGain.gain.setTargetAtTime(0, now, 0.12);
    knockGain.gain.setTargetAtTime(0, now, 0.12);
    turboGain.gain.setTargetAtTime(0, now, 0.12);
    return;
  }
  if (audioCtx.state === 'suspended') audioCtx.resume();
  // Six cylinders from about 600 to 2400 rpm
  const firingRate = 27 + rpm * 88;
  engineOsc.frequency.setTargetAtTime(firingRate, now, 0.09);
  lopeOsc.frequency.setTargetAtTime(firingRate / 3, now, 0.09);
  engineFilter.frequency.setTargetAtTime(480 + rpm * 700 + throttle * 650, now, 0.1);
  engineGain.gain.setTargetAtTime(0.09 + rpm * 0.05 + throttle * 0.09, now, 0.08);
  knockGain.gain.setTargetAtTime(0.3 + throttle * 0.3 - rpm * 0.1, now, 0.08);
  turboOsc.frequency.setTargetAtTime(1500 + rpm * 3400, now, 0.35);
  turboGain.gain.setTargetAtTime(0.007 * throttle * rpm, now, 0.3);
  if (lastThrottle > 0.6 && throttle < 0.45) {
    playAirHiss(0.05, 0.3);
    lastThrottle = 0;
  }
  lastThrottle = Math.max(throttle, lastThrottle - 0.01);
  intakeFilter.frequency.setTargetAtTime(520 + Math.min(speed, 22) * 32, now, 0.12);
  intakeGain.gain.setTargetAtTime((0.002 + throttle * 0.014 + rpm * 0.004) * (inMud ? 1.2 : 1), now, 0.12);
}

export function playThunder(delay) {
  if (!audioCtx) return;
  const start = audioCtx.currentTime + delay;
  const source = audioCtx.createBufferSource();
  const filter = audioCtx.createBiquadFilter();
  const gain = audioCtx.createGain();
  source.buffer = intakeNoise.buffer;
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
  crunch.buffer = intakeNoise.buffer;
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
  playAirHiss(0.09, 0.42);
  const now = audioCtx.currentTime;
  const oscillator = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  oscillator.type = 'triangle';
  oscillator.frequency.setValueAtTime(185, now);
  oscillator.frequency.exponentialRampToValueAtTime(78, now + 0.16);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.035, now + 0.018);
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
