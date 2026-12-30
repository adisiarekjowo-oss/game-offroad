import { state } from './state.js';

let audioCtx = null;
let engineOsc = null;
let engineOsc2 = null;
let engineOsc3 = null;
let engineGain = null;
let engineFilter = null;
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
  engineOsc2 = audioCtx.createOscillator();
  engineOsc3 = audioCtx.createOscillator();
  engineGain = audioCtx.createGain();
  engineFilter = audioCtx.createBiquadFilter();

  engineOsc.type = 'sawtooth';
  engineOsc2.type = 'triangle';
  engineOsc3.type = 'triangle';
  engineOsc.frequency.value = 42;
  engineOsc2.frequency.value = 84;
  engineOsc3.frequency.value = 21;

  engineFilter.type = 'lowpass';
  engineFilter.frequency.value = 380;

  engineGain.gain.value = 0.0;

  engineOsc.connect(engineFilter);
  engineOsc2.connect(engineFilter);
  engineOsc3.connect(engineFilter);
  engineFilter.connect(engineGain);
  engineGain.connect(audioCtx.destination);

  engineOsc.start();
  engineOsc2.start();
  engineOsc3.start();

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
}

export function updateEngineAudio(active, rpm, throttle = 0, speed = 0, inMud = false) {
  if (!audioCtx || !engineGain) return;
  const now = audioCtx.currentTime;
  if (!active) {
    engineGain.gain.setTargetAtTime(0, now, 0.12);
    intakeGain.gain.setTargetAtTime(0, now, 0.12);
    return;
  }
  if (audioCtx.state === 'suspended') audioCtx.resume();
  const baseFreq = 28 + rpm * 112;
  engineOsc.frequency.setTargetAtTime(baseFreq, now, 0.06);
  engineOsc2.frequency.setTargetAtTime(baseFreq * 2.01, now, 0.06);
  engineOsc3.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.08);
  engineFilter.frequency.setTargetAtTime(360 + rpm * 450 + throttle * 220, now, 0.1);
  engineGain.gain.setTargetAtTime(0.025 + rpm * 0.025 + throttle * 0.055, now, 0.08);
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

export function playGearShiftSound() {
  if (!audioCtx || !state.engineOn) return;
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
