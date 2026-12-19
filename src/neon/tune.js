// The world's own tuning. A seed gives its world a key: a root, a five-note
// scale, and an echo time on the 120 BPM grid. Pitched sound cues are scale
// degrees, not free rates, so whatever a seed leads to — a streak on one card,
// a chain of matches, several clusters at once — sounds like a phrase in that
// world's key, and never the same in two worlds. Pure and framework-free.

/** Five-note scales (semitones from the root): any two degrees are consonant. */
export const SCALES = Object.freeze([
  Object.freeze([0, 2, 4, 7, 9]), // major pentatonic
  Object.freeze([0, 3, 5, 7, 10]), // minor pentatonic
  Object.freeze([0, 2, 5, 7, 10]), // suspended
  Object.freeze([0, 3, 5, 8, 10]), // dusk
]);

/** Echo times in beats: dotted eighth, eighth, quarter. */
export const ECHO_BEATS = Object.freeze([0.75, 0.5, 1]);

function hash(seed) {
  const text = String(seed ?? "");
  let h = 2166136261;
  for (let i = 0; i < text.length; i++)
    h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** @returns {{ root: number, scale: readonly number[], echoBeats: number }} */
export function keyOf(seed) {
  const h = hash(seed);
  return {
    // Within a fourth of the recorded pitch, so every sound keeps its timbre.
    root: (h % 6) - 3,
    scale: SCALES[(h >>> 8) % SCALES.length],
    echoBeats: ECHO_BEATS[(h >>> 16) % ECHO_BEATS.length],
  };
}

/** Playback rate of a scale degree (0 = the root; negative degrees go below). */
export function degreeRate(key, degree) {
  const size = key.scale.length;
  const step = Math.round(degree);
  const octave = Math.floor(step / size);
  const note = key.scale[((step % size) + size) % size];
  return 2 ** ((key.root + note + 12 * octave) / 12);
}

/** Playback rates stay where every sample still sounds like itself. */
export const RATE_RANGE = Object.freeze([0.5, 3.2]);

/**
 * Folds a rate into RATE_RANGE by octaves, so a long streak or a deep chain
 * keeps its note (the pitch class) instead of turning shrill or muddy.
 */
export function foldRate(rate) {
  const [low, high] = RATE_RANGE;
  if (!(rate > 0)) return 1;
  let folded = rate;
  while (folded > high) folded /= 2;
  while (folded < low) folded *= 2;
  return folded;
}

/** A matched digit's degree: larger clusters (higher digits) sound deeper. */
export const digitDegree = (value) => 5 - value;

/**
 * Counts repeats: pressing the same thing again within `window` ms climbs one
 * step (up to `top`); anything else starts over.
 */
export function createStreak({ window = 6000, top = 10 } = {}) {
  let last = null;
  let at = -Infinity;
  let step = 0;
  return {
    next(id, now) {
      step = id === last && now - at <= window ? Math.min(step + 1, top) : 0;
      last = id;
      at = now;
      return step;
    },
    /** The step `next` would return, without counting the press. */
    peek(id, now) {
      return id === last && now - at <= window ? Math.min(step + 1, top) : 0;
    },
    reset() {
      last = null;
      step = 0;
    },
  };
}
