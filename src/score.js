const FINISH_BONUS = 500;
// Larger than any reset or damage gap, so a clean finisher always wins
const CLEAN_BONUS = 1000;

export const isCleanRun = (run) => !run.resets && !run.damageEvents;

export function computeScore(run) {
  const finishBonus = run.finished ? FINISH_BONUS + (isCleanRun(run) ? CLEAN_BONUS : 0) : 0;
  return Math.max(0, run.stage * 100 - run.resets * 35 - run.damageEvents * 20 + finishBonus);
}

/** Highest score first; the earlier finish breaks a tie */
export function rankPlayers(players) {
  return Object.entries(players)
    .map(([id, player]) => ({ id, ...player }))
    .sort((a, b) => b.score - a.score || (a.finishTime || Infinity) - (b.finishTime || Infinity));
}
