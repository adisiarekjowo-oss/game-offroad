// Firing order of a V8 puts two shots in a row into the same bank, which gives the uneven burble
const BANKS = [0, 1, 0, 0, 1, 0, 1, 1];
const CYLINDER_POWER = [1, 0.72, 0.94, 0.58, 1, 0.68, 0.9, 0.8];
// Each bank has its own pipe: [frequency, loudness, decay in seconds]
const PIPES = [
  [[74, 1, 0.03], [148, 0.85, 0.022], [265, 0.6, 0.014], [430, 0.38, 0.009], [790, 0.2, 0.005]],
  [[83, 0.95, 0.028], [163, 0.8, 0.02], [295, 0.62, 0.013], [480, 0.36, 0.008], [900, 0.18, 0.005]],
];
const PULSE_LENGTH = 0.13;
const LOOP_SECONDS = 2;

/** Ringing of one exhaust pipe after a single shot */
function createPulse(pipe, sampleRate) {
  const pulse = new Float32Array(Math.round(PULSE_LENGTH * sampleRate));
  for (const [frequency, loudness, decay] of pipe) {
    for (let i = 0; i < pulse.length; i++) {
      const t = i / sampleRate;
      pulse[i] += Math.sin(t * frequency * 2 * Math.PI) * loudness * Math.exp(-t / decay);
    }
  }
  return pulse;
}

/**
 * Seamless loop of an open V8 exhaust at a steady speed, as samples from -1 to 1.
 * roughness is how much the shots differ from cycle to cycle.
 */
export function createEngineLoop(rpm, sampleRate, roughness) {
  const cycleSeconds = 120 / rpm;
  const cycles = Math.max(4, Math.round(LOOP_SECONDS / cycleSeconds));
  const length = Math.round(cycles * cycleSeconds * sampleRate);
  const samples = new Float32Array(length);
  const pulses = PIPES.map((pipe) => createPulse(pipe, sampleRate));
  const gasFade = Math.exp(-1 / (0.006 * sampleRate));
  let seed = Math.round(rpm) * 31 + 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  for (let shot = 0; shot < cycles * 8; shot++) {
    const cylinder = shot % 8;
    const pulse = pulses[BANKS[cylinder]];
    const power = CYLINDER_POWER[cylinder] * (1 - roughness * random());
    const late = (random() - 0.5) * roughness * 0.12;
    // The tail of the last shots wraps around, so the loop has no seam
    let at = (Math.round(((shot + late) / (cycles * 8)) * length) + length) % length;
    // Hot gas tearing out of the pipe
    let gas = power * 0.5;
    let smooth = 0;
    for (let i = 0; i < pulse.length; i++) {
      samples[at] += pulse[i] * power;
      if (gas > 0.001) {
        smooth += (random() * 2 - 1 - smooth) * 0.5;
        samples[at] += smooth * gas;
        gas *= gasFade;
      }
      if (++at === length) at = 0;
    }
  }

  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  for (let i = 0; i < length; i++) samples[i] /= peak;
  return samples;
}

const CRANKS_PER_SECOND = 10.5;

/**
 * Starter of a big V8: the solenoid clacks, the geared motor labours against each
 * compression stroke, and the last strokes already fire. Lasts `seconds` plus a short run-out.
 */
export function createStarterSound(seconds, sampleRate) {
  const samples = new Float32Array(Math.round((seconds + 0.2) * sampleRate));
  const pulses = PIPES.map((pipe) => createPulse(pipe, sampleRate));
  let seed = 4177;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let motor = 0;
  let stroke = 0;
  let rattle = 0;
  let breath = 0;

  for (let i = 0; i < samples.length; i++) {
    const t = i / sampleRate;
    const spinUp = 1 - Math.exp(-Math.max(0, t - 0.05) / 0.06);
    const runOut = t > seconds ? Math.exp(-(t - seconds) / 0.04) : 1;
    const before = Math.floor(stroke);
    stroke += (CRANKS_PER_SECOND * (0.75 + 0.35 * (t / seconds)) * spinUp) / sampleRate;
    const phase = stroke % 1;
    // Squeezing slows the motor, then the piston goes over the top and it runs free
    const squeeze = Math.sin(Math.min(1, phase / 0.62) * Math.PI) ** 2;
    const weight = 0.8 + 0.2 * CYLINDER_POWER[Math.floor(stroke) % 8];
    const pitch = (330 + 60 * (t / seconds)) * spinUp * (1 - 0.24 * squeeze * weight);
    motor += (pitch * 2 * Math.PI) / sampleRate;

    const noise = random() * 2 - 1;
    rattle += (noise - rattle) * 0.45;
    breath += (noise - breath) * 0.06;
    const gears = Math.sin(motor) * 0.5 + Math.sin(motor * 2 + 0.6) * 0.34 + Math.sin(motor * 3.02) * 0.24 + Math.sin(motor * 5.03) * 0.12;
    const effort = 0.3 + 0.7 * squeeze * weight;
    samples[i] += (Math.tanh(gears * 1.8) * 0.34 + rattle * 0.16 + breath * 1.1 * squeeze) * effort * spinUp * runOut;

    // Solenoid and pinion hitting the ring gear
    if (t < 0.09) samples[i] += (noise * 0.5 * Math.exp(-t / 0.004) + Math.sin(t * 2 * Math.PI * 190) * 0.55 * Math.exp(-t / 0.018));

    if (Math.floor(stroke) > before && t < seconds) {
      const fires = t > seconds * 0.72;
      const pulse = pulses[BANKS[before % 8]];
      const power = fires ? 0.42 : 0.13;
      for (let k = 0; k < pulse.length && i + k < samples.length; k++) samples[i + k] += pulse[k] * power;
    }
  }

  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  // Short fade so the end doesn't click
  const fade = Math.round(0.02 * sampleRate);
  for (let i = 0; i < samples.length; i++) samples[i] *= Math.min(1, (samples.length - i) / fade) / peak;
  return samples;
}
