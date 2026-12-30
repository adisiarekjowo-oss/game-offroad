const LEVELS = [1, 1.25, 1.5, 1.75, 2];
const WINDOW_MS = 1500;
const LOW_FPS = 50;
const HIGH_FPS = 57;
const RAISE_AFTER_MS = 8000;

/** Picks the sharpest pixel ratio the phone can draw smoothly; sample() returns a new ratio or null */
export function createQualityControl(maxRatio, savedRatio) {
  const levels = [...LEVELS.filter((level) => level < maxRatio), maxRatio];
  const saved = levels.indexOf(savedRatio);
  let level = saved < 0 ? levels.length - 1 : saved;
  let last = NaN;
  let frames = 0;
  let time = 0;
  let stalled = false;
  let calm = 0;
  let descent = null;
  let raisedAt = -Infinity;
  let ceiling = levels.length - 1;
  let ceilingUntil = 0;
  let holdUntil = 0;

  function judge(fps, now) {
    if (now < holdUntil) return;
    if (fps < LOW_FPS) {
      calm = 0;
      if (now - raisedAt < 10000) {
        ceiling = Math.max(0, level - 1);
        ceilingUntil = now + 60000;
      }
      descent ??= { level, fps };
      if (level > 0) {
        level = Math.max(0, level - (fps < 30 ? 2 : 1));
      } else if (descent.level > 0 && fps < descent.fps * 1.15) {
        // Fewer pixels didn't help, for example in battery saver, so stay sharp
        level = descent.level;
        descent = null;
        holdUntil = now + 300000;
      }
      return;
    }
    descent = null;
    calm = fps > HIGH_FPS ? calm + WINDOW_MS : 0;
    const top = now < ceilingUntil ? ceiling : levels.length - 1;
    if (calm < RAISE_AFTER_MS || level >= top) return;
    level += 1;
    raisedAt = now;
    calm = 0;
  }

  return {
    get ratio() {
      return levels[level];
    },
    sample(now) {
      const gap = now - last;
      last = now;
      const wasStalled = stalled;
      stalled = !(gap < 250);
      // One long gap is loading or a hidden tab; several in a row mean a slow phone
      if (stalled && !(wasStalled && gap < 2000)) {
        frames = 0;
        time = 0;
        return null;
      }
      frames += 1;
      time += gap;
      if (time < WINDOW_MS) return null;
      const before = level;
      judge((frames * 1000) / time, now);
      frames = 0;
      time = 0;
      return level === before ? null : levels[level];
    },
  };
}
