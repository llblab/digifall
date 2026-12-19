// Renders the Neon client's sound set into public/sounds/neon/*.wav with a
// Sega Mega Drive style synthesizer: a YM2612-like 4-operator FM engine (all
// eight algorithms, feedback on operator 1, exponential envelopes) and an
// SN76489-like PSG (square tones with 2 dB volume steps, LFSR noise), mixed
// through a 9-bit DAC for the console's grit.
//
// The sounds are static; the client adds generative variation at playback
// (pitch per digit, random detune), see src/neon/sounds.js. Every sound is a
// small recipe below, so any single file can be retuned here and regenerated,
// or replaced by hand. Deterministic: the same script writes the same files.
//
//   npm run sounds            (writes map-source.wav; map.wav if missing)
//   npm run sounds -- --apply (also replaces the live map.wav)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RATE = 32000;
const OUT = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../public/sounds/neon",
);
const TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => Math.min(Math.max(v, a), b);
/** Exponential glide from `a` to `b` over t ∈ [0, 1]. */
const glide = (a, b, t) => a * (b / a) ** clamp(t);
/** MIDI note number → Hz. */
const note = (n) => 440 * 2 ** ((n - 69) / 12);

function seeded(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// YM2612-STYLE FM ////////////////////////////////////////////////////////////

/**
 * Operator envelope in the YM2612's shape: a fast attack, decay to a sustain
 * level, a slow second decay while the key is held, release after key-off.
 * Times are in seconds; `sl` is the sustain level (0–1).
 */
function envelope(
  { ar = 0.002, dr = 0.2, sl = 0.5, sr = 2, rr = 0.08 },
  t,
  gate,
) {
  if (t < 0) return 0;
  let level;
  if (t < ar) level = t / ar;
  else if (t < ar + dr)
    level =
      1 -
      ((1 - sl) * (1 - Math.exp(-((t - ar) / dr) * 4))) / (1 - Math.exp(-4));
  else level = sl * Math.exp(-(t - ar - dr) / sr);
  if (t > gate) {
    const held = envelope({ ar, dr, sl, sr, rr }, gate, Infinity);
    level = Math.min(level, held * Math.exp(-(t - gate) / rr));
  }
  return level;
}

/** Algorithms 0–7: which operators modulate which, and which are heard. */
const ALGORITHMS = [
  { mods: [[], [0], [1], [2]], out: [3] }, // 1→2→3→4
  { mods: [[], [], [0, 1], [2]], out: [3] }, // (1+2)→3→4
  { mods: [[], [], [1], [0, 2]], out: [3] }, // (1 + 2→3)→4
  { mods: [[], [0], [], [1, 2]], out: [3] }, // (1→2 + 3)→4
  { mods: [[], [0], [], [2]], out: [1, 3] }, // 1→2, 3→4
  { mods: [[], [0], [0], [0]], out: [1, 2, 3] }, // 1→(2, 3, 4)
  { mods: [[], [0], [], []], out: [1, 2, 3] }, // 1→2, 3, 4
  { mods: [[], [], [], []], out: [0, 1, 2, 3] }, // 1 + 2 + 3 + 4
];

/**
 * Renders one FM voice.
 * patch: { alg, fb (0–7), ops: [4 × { mul, dt (cents), level, ar, dr, sl, sr, rr }] }
 * A modulator's `level` is its modulation depth (radians at full envelope);
 * a carrier's `level` is its output gain.
 * freq: Hz, or a function of time t (seconds) for sweeps.
 */
function fm(
  patch,
  { freq, length, gate = length, vibrato = 0, vibratoRate = 6 },
) {
  const n = Math.round(length * RATE);
  const out = new Float32Array(n);
  const { mods, out: carriers } = ALGORITHMS[patch.alg];
  const phase = [0, 0, 0, 0];
  const value = [0, 0, 0, 0];
  let fb1 = 0;
  let fb2 = 0;
  const fbDepth = patch.fb ? Math.PI / 2 ** (8 - patch.fb) : 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    let f = typeof freq === "function" ? freq(t) : freq;
    if (vibrato) f *= 1 + vibrato * Math.sin(TAU * vibratoRate * t);
    for (let k = 0; k < 4; k++) {
      const op = patch.ops[k];
      const ratio = (op.mul ?? 1) * 2 ** ((op.dt ?? 0) / 1200);
      phase[k] = (phase[k] + (f * ratio) / RATE) % 1;
      let mod = 0;
      for (const m of mods[k]) mod += value[m];
      if (k === 0 && fbDepth) mod += ((fb1 + fb2) / 2) * fbDepth;
      const level = envelope(op, t, gate) * (op.level ?? 1);
      value[k] = Math.sin(TAU * phase[k] + mod) * level;
    }
    fb2 = fb1;
    fb1 = value[0];
    let sum = 0;
    for (const c of carriers) sum += value[c];
    out[i] = sum / carriers.length;
  }
  return out;
}

// SN76489-STYLE PSG ///////////////////////////////////////////////////////////

/** PSG volume: 4-bit attenuation in 2 dB steps. */
const psgVolume = (v) => {
  const steps = Math.round(clamp(1 - v) * 15);
  return steps >= 15 ? 0 : 10 ** ((-2 * steps) / 20);
};

/** A PSG square tone; freq and volume may be functions of time. */
function square({ freq, length, volume = () => 1 }) {
  const n = Math.round(length * RATE);
  const out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const f = typeof freq === "function" ? freq(t) : freq;
    phase = (phase + f / RATE) % 1;
    out[i] = (phase < 0.5 ? 1 : -1) * psgVolume(volume(t));
  }
  return out;
}

/** The PSG noise channel: a 15-bit LFSR clocked at `rate` Hz (white or periodic). */
function noise({ rate, length, volume = () => 1, periodic = false }) {
  const n = Math.round(length * RATE);
  const out = new Float32Array(n);
  let lfsr = 0x4000;
  let acc = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    acc += (typeof rate === "function" ? rate(t) : rate) / RATE;
    while (acc >= 1) {
      acc -= 1;
      const bit = periodic ? lfsr & 1 : (lfsr ^ (lfsr >> 1)) & 1;
      lfsr = (lfsr >> 1) | (bit << 14);
    }
    out[i] = (lfsr & 1 ? 1 : -1) * psgVolume(volume(t));
  }
  return out;
}

/** Linear-in-time decay volume curve for the PSG (it steps in 2 dB). */
const fall =
  (seconds, from = 1) =>
  (t) =>
    clamp(from * (1 - t / seconds));

// MIXING //////////////////////////////////////////////////////////////////////

/** Mixes [buffer, gain, offset seconds] layers into one buffer. */
function mix(...layers) {
  const length = Math.max(
    ...layers.map(([b, , at = 0]) => b.length + Math.round(at * RATE)),
  );
  const out = new Float32Array(length);
  for (const [b, gain = 1, at = 0] of layers) {
    const o = Math.round(at * RATE);
    for (let i = 0; i < b.length; i++) out[o + i] += b[i] * gain;
  }
  return out;
}

/**
 * Normalizes, passes through the console's output stage (a gentle low-pass and
 * a 9-bit DAC), and fades the ends against clicks.
 */
function finish(samples, peak = 0.7) {
  let max = 0;
  for (const s of samples) max = Math.max(max, Math.abs(s));
  const k = max > 0 ? peak / max : 1;
  const a = 1 - Math.exp((-TAU * 9000) / RATE);
  const fade = Math.round(0.003 * RATE);
  let y = 0;
  return samples.map((s, i) => {
    y += a * (s * k - y);
    const dac = Math.round(y * 255) / 255;
    return dac * Math.min(1, i / fade, (samples.length - 1 - i) / fade);
  });
}

function writeWav(name, samples) {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) =>
    data.writeInt16LE(Math.round(clamp(s, -1, 1) * 32767), i * 2),
  );
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  fs.writeFileSync(
    path.join(OUT, `${name}.wav`),
    Buffer.concat([header, data]),
  );
}

// PATCHES ///////////////////////////////////////////////////////////////////
// Classic Mega Drive timbres, as 4-operator FM patches.

const op = (mul, level, env = {}, dt = 0) => ({ mul, level, dt, ...env });

const PATCH = {
  /** Glassy bell: inharmonic ratios, fast-decaying modulators. */
  glass: {
    alg: 4,
    fb: 3,
    ops: [
      op(7, 2.2, { dr: 0.08, sl: 0.1, sr: 0.3 }),
      op(1, 1, { dr: 0.3, sl: 0.3, sr: 0.6, rr: 0.2 }),
      op(13, 1.6, { dr: 0.05, sl: 0.05, sr: 0.2 }, 7),
      op(3, 0.6, { dr: 0.2, sl: 0.2, sr: 0.4, rr: 0.2 }),
    ],
  },
  /** Slap bass: a punchy, bright attack that closes fast. */
  bass: {
    alg: 0,
    fb: 5,
    ops: [
      op(1, 1.6, { dr: 0.04, sl: 0.2, sr: 0.3 }),
      op(2, 1.2, { dr: 0.06, sl: 0.3, sr: 0.4 }),
      op(1, 1.4, { dr: 0.05, sl: 0.25, sr: 0.3 }, -5),
      op(1, 1, { dr: 0.12, sl: 0.4, sr: 0.5, rr: 0.05 }),
    ],
  },
  /** Brass lead: slow-ish attack, sustained, rich in odd partials. */
  brass: {
    alg: 4,
    fb: 4,
    ops: [
      op(1, 2.4, { ar: 0.02, dr: 0.2, sl: 0.6, sr: 2 }),
      op(1, 1, { ar: 0.015, dr: 0.3, sl: 0.7, sr: 2, rr: 0.12 }),
      op(2, 1.8, { ar: 0.02, dr: 0.2, sl: 0.5, sr: 2 }, 6),
      op(1, 0.8, { ar: 0.015, dr: 0.3, sl: 0.7, sr: 2, rr: 0.12 }, -6),
    ],
  },
  /** Electric zap: a feedback-driven, buzzing carrier. */
  zap: {
    alg: 6,
    fb: 7,
    ops: [
      op(1, 3, { dr: 0.08, sl: 0.2, sr: 0.2 }),
      op(2, 1, { dr: 0.1, sl: 0.3, sr: 0.3, rr: 0.03 }),
      op(4, 0.5, { dr: 0.05, sl: 0.1, sr: 0.2, rr: 0.03 }),
      op(0.5, 0.6, { dr: 0.1, sl: 0.3, sr: 0.3, rr: 0.03 }),
    ],
  },
  /** Soft organ/pad: all carriers, gentle and round. */
  pad: {
    alg: 7,
    fb: 2,
    ops: [
      op(1, 1, { ar: 0.01, dr: 0.2, sl: 0.7, sr: 3, rr: 0.1 }),
      op(2, 0.5, { ar: 0.01, dr: 0.2, sl: 0.6, sr: 3, rr: 0.1 }),
      op(4, 0.25, { ar: 0.01, dr: 0.15, sl: 0.4, sr: 3, rr: 0.1 }),
      op(1, 0.8, { ar: 0.01, dr: 0.2, sl: 0.7, sr: 3, rr: 0.1 }, 8),
    ],
  },
  /** Plucked synth: bright pluck, quick decay. */
  pluck: {
    alg: 5,
    fb: 4,
    ops: [
      op(3, 2.2, { dr: 0.05, sl: 0.05, sr: 0.2 }),
      op(1, 1, { dr: 0.12, sl: 0.2, sr: 0.4, rr: 0.06 }),
      op(2, 0.6, { dr: 0.1, sl: 0.15, sr: 0.3, rr: 0.06 }),
      op(1, 0.7, { dr: 0.12, sl: 0.2, sr: 0.4, rr: 0.06 }, 5),
    ],
  },
  /** Deep power: a dark, growling bass for surges and shutdowns. */
  power: {
    alg: 1,
    fb: 6,
    ops: [
      op(0.5, 2, { ar: 0.01, dr: 0.3, sl: 0.7, sr: 3 }),
      op(1, 1.8, { ar: 0.01, dr: 0.3, sl: 0.6, sr: 3 }, 9),
      op(1, 1.6, { ar: 0.01, dr: 0.3, sl: 0.6, sr: 3 }),
      op(1, 1, { ar: 0.005, dr: 0.4, sl: 0.8, sr: 3, rr: 0.15 }),
    ],
  },
};

// SOUNDS ////////////////////////////////////////////////////////////////////

const SOUNDS = {
  /** The brackets land on a card: a short glass blip (pitched per digit at playback). */
  hover: () => fm(PATCH.glass, { freq: note(88), length: 0.07, gate: 0.02 }),

  /** The pointer enters the board: a rising PSG chirp. */
  "hover-in": () =>
    square({
      freq: (t) => glide(700, 1400, t / 0.08),
      length: 0.09,
      volume: fall(0.09, 0.6),
    }),

  /** The pointer leaves the board: the chirp falls. */
  "hover-out": () =>
    square({
      freq: (t) => glide(1300, 650, t / 0.08),
      length: 0.09,
      volume: fall(0.09, 0.5),
    }),

  /** Holding a card: a classic rising FM charge with a PSG noise hiss. */
  charge: () =>
    mix(
      [
        fm(PATCH.zap, {
          freq: (t) => glide(110, 660, t / 0.42),
          length: 0.46,
          gate: 0.44,
          vibrato: 0.01,
          vibratoRate: 18,
        }),
        0.8,
      ],
      [
        noise({
          rate: (t) => glide(4000, 24000, t / 0.42),
          length: 0.44,
          volume: (t) => 0.3 + 0.5 * clamp(t / 0.42),
        }),
        0.25,
      ],
    ),

  /** The move fires: a laser zap into a slap. */
  plus: () =>
    mix(
      [
        fm(PATCH.zap, {
          freq: (t) => glide(1760, 220, t / 0.1),
          length: 0.16,
          gate: 0.06,
        }),
        0.8,
      ],
      [fm(PATCH.bass, { freq: note(36), length: 0.2, gate: 0.05 }), 0.7],
    ),

  /** A card turns over: a PSG noise swish. */
  flip: () =>
    noise({
      rate: (t) => glide(6000, 30000, t / 0.12),
      length: 0.13,
      volume: (t) => Math.sin(Math.PI * clamp(t / 0.13)) * 0.8,
    }),

  /** A matched cluster flashes: one bright PSG tick (the core plays it in rhythm). */
  blink: () =>
    square({ freq: note(84), length: 0.07, volume: fall(0.07, 0.8) }),

  /**
   * A matched cluster corrodes: digital rot. A crushed noise sizzle sinks in
   * steps over a glitching FM buzz whose pitch jumps every 32nd of a second,
   * the whole thing stuttering out; a bright PSG tick marks the first bite.
   */
  corrode: () => {
    const random = seeded(7);
    const steps = Array.from({ length: 48 }, () => (random() < 0.7 ? 1 : 0.2));
    const jumps = Array.from({ length: 24 }, () => 0.7 + random() * 0.6);
    const length = 0.75;
    return mix(
      [
        noise({
          rate: (t) => glide(18000, 900, t / length),
          length,
          volume: (t) => clamp(t / 0.03) * clamp(1 - t / length),
        }),
        0.6,
      ],
      [
        fm(PATCH.zap, {
          freq: (t) =>
            glide(note(72), note(48), t / length) *
            jumps[Math.floor(t * 32) % jumps.length],
          length: 0.6,
          gate: 0.45,
        }),
        0.7,
      ],
      [
        square({
          freq: (t) => glide(note(96), note(84), t / 0.08),
          length: 0.08,
          volume: fall(0.08, 0.8),
        }),
        0.35,
      ],
    ).map((s, i) => s * steps[Math.floor((i / RATE) * 64) % steps.length]);
  },

  /** A corroded pixel crackles off: a tiny bit-crushed tick. */
  fizz: () =>
    mix(
      [noise({ rate: 11000, length: 0.05, volume: fall(0.05, 0.8) }), 0.6],
      [
        square({ freq: note(103), length: 0.025, volume: fall(0.025, 0.6) }),
        0.4,
      ],
    ),

  /** Equal neighbours fuse: a soft rising pad bloop. */
  fuse: () =>
    fm(PATCH.pad, {
      freq: (t) => glide(note(57), note(69), t / 0.12),
      length: 0.2,
      gate: 0.12,
    }),

  /** A cluster parts: the bloop falling. */
  part: () =>
    fm(PATCH.pad, {
      freq: (t) => glide(note(69), note(57), t / 0.12),
      length: 0.18,
      gate: 0.1,
    }),

  /** A falling card lands: a low slap-bass thud. */
  land: () =>
    fm(PATCH.bass, {
      freq: (t) => glide(note(40), note(31), t / 0.06),
      length: 0.12,
      gate: 0.03,
    }),

  /** The console switches on: a PSG sweep with a periodic-noise buzz. */
  console: () =>
    mix(
      [
        square({
          freq: (t) => glide(300, 2400, t / 0.22),
          length: 0.24,
          volume: fall(0.24, 0.6),
        }),
        0.6,
      ],
      [
        noise({
          rate: 9000,
          periodic: true,
          length: 0.2,
          volume: fall(0.2, 0.5),
        }),
        0.3,
      ],
    ),

  /** The console types a character: a dry PSG noise click. */
  type: () => noise({ rate: 18000, length: 0.022, volume: fall(0.022, 0.7) }),

  /** A combo row resolves: two bright plucks up a fifth. */
  combo: () =>
    mix(
      [fm(PATCH.pluck, { freq: note(79), length: 0.18, gate: 0.06 }), 0.8],
      [
        fm(PATCH.pluck, { freq: note(86), length: 0.22, gate: 0.08 }),
        0.8,
        0.09,
      ],
    ),

  /** Refunded energy reaches the meter: a quick PSG arpeggio up. */
  energy: () =>
    square({
      freq: (t) => note(84 + [0, 4, 7, 12][Math.min(Math.floor(t / 0.03), 3)]),
      length: 0.13,
      volume: fall(0.13, 0.6),
    }),

  /** Energy crosses 100: a growling FM surge with a rising siren. */
  overload: () =>
    mix(
      [
        fm(PATCH.power, {
          freq: (t) => glide(note(28), note(52), t / 0.7),
          length: 0.95,
          gate: 0.75,
          vibrato: 0.02,
          vibratoRate: 12,
        }),
        0.9,
      ],
      [
        square({
          freq: (t) =>
            glide(400, 1600, t / 0.7) * (1 + 0.05 * Math.sin(TAU * 20 * t)),
          length: 0.8,
          volume: fall(0.8, 0.5),
        }),
        0.3,
      ],
    ),

  /** The machine browns out: a power hum that stutters and sags. */
  brownout: () => {
    const flick = seeded(111);
    const steps = Array.from({ length: 40 }, () => (flick() < 0.35 ? 0.1 : 1));
    return fm(PATCH.power, {
      freq: (t) => glide(note(33), note(26), t / 0.75),
      length: 0.78,
      gate: 0.6,
    }).map((s, i) => s * steps[Math.floor((i / RATE) * 50) % steps.length]);
  },

  /** Low energy: a two-tone PSG alarm. */
  "low-energy": () =>
    mix(
      [square({ freq: note(81), length: 0.12, volume: fall(0.12, 0.8) }), 0.7],
      [
        square({ freq: note(76), length: 0.16, volume: fall(0.16, 0.8) }),
        0.7,
        0.14,
      ],
    ),

  /** Out of energy: the classic falling power-down. */
  "game-over": () =>
    mix(
      [
        fm(PATCH.power, {
          freq: (t) => glide(note(57), note(21), t / 1.3),
          length: 1.5,
          gate: 1.2,
        }),
        0.9,
      ],
      [
        square({
          freq: (t) => glide(880, 55, t / 1.2),
          length: 1.3,
          volume: fall(1.3, 0.6),
        }),
        0.25,
      ],
    ),

  /** A new record: a brass fanfare up the major chord. */
  record: () =>
    mix(
      ...[60, 64, 67, 72].map((n, k) => [
        fm(PATCH.brass, {
          freq: note(n + 12),
          length: k === 3 ? 0.9 : 0.35,
          gate: k === 3 ? 0.6 : 0.12,
        }),
        0.7,
        k * 0.11,
      ]),
      [noise({ rate: 26000, length: 0.5, volume: fall(0.5, 0.25) }), 0.2, 0.33],
    ),

  /** A world is generated: a PSG random-tone burble, the generator at work. */
  generate: () => {
    const pick = seeded(131);
    const steps = Array.from({ length: 24 }, () => 300 + pick() * 1500);
    return square({
      freq: (t) => steps[Math.min(Math.floor(t / 0.028), 23)],
      length: 0.68,
      volume: (t) => (t < 0.6 ? 0.6 : 0.6 * (1 - (t - 0.6) / 0.08)),
    });
  },

  /** A move is possible again: two soft bell notes close the circuit. */
  ready: () =>
    mix(
      [fm(PATCH.pluck, { freq: note(76), length: 0.18, gate: 0.05 }), 0.6],
      [
        fm(PATCH.pluck, { freq: note(83), length: 0.26, gate: 0.07 }),
        0.7,
        0.08,
      ],
    ),

  /** The menu unfolds: a rising PSG sweep over a pad chord. */
  "menu-open": () =>
    mix(
      [
        square({
          freq: (t) => glide(330, 1320, t / 0.25),
          length: 0.27,
          volume: fall(0.27, 0.5),
        }),
        0.4,
      ],
      [fm(PATCH.pad, { freq: note(64), length: 0.32, gate: 0.15 }), 0.5],
    ),

  /** The menu folds back: the sweep falls. */
  "menu-close": () =>
    mix(
      [
        square({
          freq: (t) => glide(1320, 330, t / 0.22),
          length: 0.24,
          volume: fall(0.24, 0.5),
        }),
        0.4,
      ],
      [fm(PATCH.pad, { freq: note(57), length: 0.28, gate: 0.12 }), 0.5],
    ),

  /** A button or switch: a crisp PSG blip. */
  ui: () => square({ freq: note(91), length: 0.035, volume: fall(0.035, 0.7) }),

  /** Simultaneous groups link with lightning: a stuttering FM zap. */
  link: () => {
    const gate = seeded(172);
    const steps = Array.from({ length: 40 }, () => (gate() < 0.6 ? 1 : 0.15));
    return mix(
      [
        fm(PATCH.zap, {
          freq: (t) => note(60) * (1 + 0.5 * Math.sin(TAU * 31 * t)),
          length: 0.3,
          gate: 0.2,
        }),
        0.8,
      ],
      [noise({ rate: 15000, length: 0.28, volume: fall(0.28, 0.7) }), 0.3],
    ).map((s, i) => s * steps[Math.floor((i / RATE) * 120) % steps.length]);
  },

  /** A shockwave bends the machine: a deep slap with a noise rumble. */
  wave: () =>
    mix(
      [
        fm(PATCH.bass, {
          freq: (t) => glide(note(36), note(24), t / 0.4),
          length: 0.55,
          gate: 0.15,
        }),
        0.9,
      ],
      [noise({ rate: 2500, length: 0.3, volume: fall(0.3, 0.6) }), 0.35],
    ),

  /** A matched cluster lands its blow (the core's kick): a tight slap. */
  kick: () =>
    fm(PATCH.bass, {
      freq: (t) => glide(note(45), note(33), t / 0.05),
      length: 0.15,
      gate: 0.04,
    }),

  /** Rapid-mode tap on a card: a short pluck (pitched per digit at playback). */
  hit: () => fm(PATCH.pluck, { freq: note(72), length: 0.08, gate: 0.02 }),

  /** A short confirmation tone. */
  bleep: () =>
    square({ freq: note(84), length: 0.09, volume: fall(0.09, 0.7) }),
};

// THE SOUND MAP ///////////////////////////////////////////////////////////////
// All sounds live in one file, like a sprite sheet: each starts exactly on a
// beat of a 120 BPM 4/4 grid and occupies whole beats, and the file ends on a
// bar line. A reinterpretation of map.wav at the same tempo (for example by a
// music model) can be dropped in and is sliced at the very same offsets.

const BPM = 120;
const BEAT = 60 / BPM;
const BEATS_PER_BAR = 4;

const rendered = Object.entries(SOUNDS).map(([name, make]) => [
  name,
  finish(make()),
]);
const sprite = {};
let beat = 0;
for (const [name, samples] of rendered) {
  const beats = Math.max(1, Math.ceil(samples.length / RATE / BEAT));
  sprite[name] = [beat, beats, Math.round((samples.length / RATE) * 1000)];
  beat += beats;
}
const totalBeats = Math.ceil(beat / BEATS_PER_BAR) * BEATS_PER_BAR;
const map = new Float32Array(Math.round(totalBeats * BEAT * RATE));
for (const [name, samples] of rendered)
  map.set(samples, Math.round(sprite[name][0] * BEAT * RATE));

fs.mkdirSync(OUT, { recursive: true });
// The map replaced the per-sound files of earlier versions of this script;
// only those exact files are removed, nothing else in the folder.
for (const name of Object.keys(SOUNDS)) {
  const old = path.join(OUT, `${name}.wav`);
  if (fs.existsSync(old)) fs.rmSync(old);
}
// The synthesized source map is always written. The live map.wav may be a
// reinterpretation (same tempo, same grid): it is created when missing and
// replaced only on request (`--apply`).
writeWav("map-source", map);
const live = path.join(OUT, "map.wav");
const apply = process.argv.includes("--apply");
if (apply || !fs.existsSync(live)) writeWav("map", map);
else console.log("kept the existing map.wav (pass --apply to replace it)");
// Slots stay on one line each ([beat, beats, ms]), as the formatter keeps them.
const manifest = JSON.stringify(
  { bpm: BPM, beatsPerBar: BEATS_PER_BAR, beats: totalBeats, sounds: sprite },
  null,
  2,
).replace(
  /\[\s+([\d.,\s-]+?)\s+\]/g,
  (_, items) => `[${items.split(/,\s*/).join(", ")}]`,
);
fs.writeFileSync(
  path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "../src/neon/sound-map.json",
  ),
  `${manifest}\n`,
);
console.log(
  `rendered the sound map: ${rendered.length} sounds, ${totalBeats} beats (${totalBeats / BEATS_PER_BAR} bars at ${BPM} BPM)`,
);
