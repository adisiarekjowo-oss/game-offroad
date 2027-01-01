import { getGraphicsLevel, renderer, setGraphicsLevel } from './scene.js';

const FPS_KEY = 'offroad-show-fps';
const select = document.getElementById('graphics-level');
const toggle = document.getElementById('show-fps');
const counter = document.getElementById('fps-counter');
let frames = 0;
let since = 0;

function readShown() {
  try {
    return localStorage.getItem(FPS_KEY) === '1';
  } catch {
    return false;
  }
}

function showCounter(shown) {
  counter.classList.toggle('hidden', !shown);
  frames = 0;
  since = performance.now();
}

select.value = getGraphicsLevel();
select.addEventListener('change', () => setGraphicsLevel(select.value));
toggle.checked = readShown();
showCounter(toggle.checked);
toggle.addEventListener('change', () => {
  showCounter(toggle.checked);
  try {
    localStorage.setItem(FPS_KEY, toggle.checked ? '1' : '0');
  } catch {
    // Without storage the choice lasts until the page closes
  }
});

/** Counts real frames, so slow ones aren't hidden by the capped game clock */
export function updateFpsCounter() {
  if (!toggle.checked) return;
  frames += 1;
  const now = performance.now();
  if (now - since < 500) return;
  const fps = Math.round((frames * 1000) / (now - since));
  counter.textContent = `${fps} FPS · ${renderer.getPixelRatio().toFixed(2)}x`;
  frames = 0;
  since = now;
}
