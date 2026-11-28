export const MOTION_QUERY = "(min-width: 760px) and (prefers-reduced-motion: no-preference)";

/** @param {string} text @param {number} seed @param {number} count */
export function scatterLetters(text, seed, count) {
  const letters = Array.from(text.toUpperCase().replace(/\s/g, ""));
  let state = seed;
  function random() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  }
  return Array.from({ length: count }, (_, index) => ({
    letter: letters[index % letters.length] ?? "·",
    x: 0.02 + random() * 0.96,
    y: 0.02 + random() * 0.96,
    alpha: 0.15 + random() * 0.18,
  }));
}

/** @param {number} top @param {number} viewport @param {number} count */
export function wordsInView(top, viewport, count) {
  const distance = (viewport * 0.88 - top) / (viewport * 0.32);
  return Math.round(Math.min(1, Math.max(0, distance)) * count);
}
