// Neon's own sound set, rendered with a Mega Drive style synthesizer (YM2612
// FM + SN76489 PSG) by scripts/generate-neon-sounds.mjs into one sound map,
// public/sounds/neon/map.wav: every sound starts on a beat of a 120 BPM grid
// (see sound-map.json), so a same-tempo reinterpretation of the whole map can
// replace it and is sliced at the same offsets. Sounds are varied generatively
// at playback (pitch per digit,
// random detune, echoes). It mirrors the classic sounds API, so the shared core
// drives it unchanged, and adds the scene's own events (fragments, fusion,
// typing, energy, power, waves, links, your turn) through `playNeon`.
// The mix lives in VOLUME below.
import { Howl, Howler } from "howler";

import MAP from "./sound-map.json";
import {
  createStreak,
  degreeRate,
  foldRate,
  keyOf,
  RATE_RANGE,
} from "./tune.js";

const { random } = Math;

/** Per-sound playback volume (the mix; PSG squares run hot, so they sit lower). */
const VOLUME = Object.freeze({
  bleep: 0.3,
  blink: 0.3,
  brownout: 0.45,
  corrode: 0.6,
  charge: 0.45,
  combo: 0.5,
  console: 0.22,
  energy: 0.22,
  flip: 0.2,
  fuse: 0.22,
  "game-over": 0.55,
  generate: 0.16,
  hit: 0.4,
  hover: 0.22,
  "hover-in": 0.16,
  "hover-out": 0.14,
  kick: 0.55,
  land: 0.35,
  link: 0.55,
  "low-energy": 0.3,
  "menu-close": 0.3,
  "menu-open": 0.3,
  overload: 0.45,
  part: 0.2,
  plus: 0.6,
  ready: 0.45,
  record: 0.55,
  fizz: 0.14,
  type: 0.14,
  ui: 0.2,
  wave: 0.55,
});

/**
 * Generative variation: each play detunes the pre-rendered sound by up to
 * this fraction, so repeated events never sound identical.
 */
const JITTER = Object.freeze({
  corrode: 0.06,
  energy: 0.1,
  flip: 0.15,
  fuse: 0.08,
  hover: 0.02,
  kick: 0.15,
  land: 0.15,
  link: 0.1,
  part: 0.08,
  fizz: 0.3,
  type: 0.25,
  ui: 0.05,
  wave: 0.08,
});

/** Shortest gap (ms) between two plays of a frequent sound. */
const SPACING = Object.freeze({ fizz: 28, type: 30, energy: 40, land: 30 });

const lastPlayed = new Map();

// One file, sliced on the beat grid: [start beat, beats, duration ms] → sprite.
const BEAT_MS = 60000 / MAP.bpm;
let map = null;
function howl() {
  map ??= new Howl({
    src: "/sounds/neon/map.wav",
    sprite: Object.fromEntries(
      Object.entries(MAP.sounds).map(([name, [beat, , duration]]) => [
        name,
        [beat * BEAT_MS, duration],
      ]),
    ),
  });
  return map;
}

// THE WORLD'S KEY ///////////////////////////////////////////////////////////

let key = keyOf("");
const echoSeconds = () => (key.echoBeats * BEAT_MS) / 1000;

/** A new world: its seed sets the key every pitched cue is played in. */
export function setKey(seed) {
  key = keyOf(seed);
  chain = 0;
  streak.reset();
  if (bus)
    bus.delay.delayTime.setTargetAtTime(
      echoSeconds(),
      bus.ctx.currentTime,
      0.2,
    );
}

// THE BUS ////////////////////////////////////////////////////////////////////

// Effects live in code, not in the map. Every sound passes one bus: a tone
// filter (a power cut muffles the machine) and a tempo-synced echo whose send
// follows the chain's heat, so a long combo rings out while a single match
// stays dry. The music has its own strip: it dims under menus and game over,
// opens up with heat and overload, and ducks under every shatter.
let bus = null;
let musicElement = null;
let levels = { heat: 0, overload: 0, power: 1, veil: 0, out: 0, low: 0 };

/**
 * A big combo stacks many voices (shatters, a chord, ticks, echoes). A safety
 * limiter catches only what would clip: below about -2 dB nothing changes, so
 * a single match stays quiet and a big combo stays big. The node adds its own
 * make-up gain; `trim` takes exactly that back out. Works on any context
 * (the browser tests render through it offline and measure the result).
 */
export function createLimiter(ctx) {
  const THRESHOLD = -2;
  const RATIO = 20;
  const limit = ctx.createDynamicsCompressor();
  limit.threshold.value = THRESHOLD;
  limit.knee.value = 0;
  limit.ratio.value = RATIO;
  limit.attack.value = 0.002;
  limit.release.value = 0.12;
  const trim = ctx.createGain();
  trim.gain.value = 1 / 10 ** (((-THRESHOLD * (1 - 1 / RATIO)) / 20) * 0.6);
  limit.connect(trim);
  return { input: limit, output: trim };
}

/** The mix: per-sound volumes, for tools and tests that render it. */
export const MIX = VOLUME;

function ensureBus() {
  if (bus) return bus;
  const ctx = Howler.ctx;
  if (!ctx || !Howler.masterGain || !Howler.usingWebAudio) return null;
  try {
    const tone = ctx.createBiquadFilter();
    tone.type = "lowpass";
    tone.frequency.value = 20000;
    const send = ctx.createGain();
    send.gain.value = 0;
    const delay = ctx.createDelay(1);
    delay.delayTime.value = echoSeconds();
    const damp = ctx.createBiquadFilter();
    damp.type = "lowpass";
    damp.frequency.value = 2400;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.4;
    const limiter = createLimiter(ctx);
    Howler.masterGain.disconnect();
    Howler.masterGain.connect(tone);
    tone.connect(limiter.input);
    tone.connect(send);
    send.connect(delay);
    delay.connect(damp);
    damp.connect(feedback);
    feedback.connect(delay);
    damp.connect(limiter.input);
    limiter.output.connect(ctx.destination);
    bus = { ctx, tone, send, delay, music: null };
  } catch {
    bus = null;
    return null;
  }
  connectMusic();
  applyLevels();
  return bus;
}

function connectMusic() {
  if (!bus || bus.music || !musicElement) return;
  const { ctx } = bus;
  try {
    const source = ctx.createMediaElementSource(musicElement);
    const tone = ctx.createBiquadFilter();
    tone.type = "lowpass";
    tone.frequency.value = 20000;
    const air = ctx.createBiquadFilter();
    air.type = "highshelf";
    air.frequency.value = 3200;
    air.gain.value = 0;
    const level = ctx.createGain();
    const duck = ctx.createGain();
    source.connect(tone);
    tone.connect(air);
    air.connect(level);
    level.connect(duck);
    duck.connect(ctx.destination);
    bus.music = { tone, air, level, duck };
    // The music now runs through the context: it must never be put to sleep.
    Howler.autoSuspend = false;
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
  } catch {
    // The element keeps playing directly, without effects.
    bus.music = null;
  }
}

function applyLevels() {
  if (!bus) return;
  const { heat, overload, power, veil, out, low } = levels;
  const t = bus.ctx.currentTime;
  const cut = power ** 3;
  bus.tone.frequency.setTargetAtTime(400 + 19600 * cut, t, 0.03);
  bus.send.gain.setTargetAtTime(
    Math.min(0.3 * heat + 0.14 * overload, 0.45),
    t,
    0.08,
  );
  const music = bus.music;
  if (!music) return;
  // Running out of energy, the world closes in: the music loses its top.
  const ceiling = out ? 420 : veil ? 900 : low ? 2600 : 20000;
  music.tone.frequency.setTargetAtTime(
    Math.max(200, Math.min(ceiling, 300 + 19700 * cut)),
    t,
    out ? 0.5 : 0.18,
  );
  music.air.gain.setTargetAtTime(
    out || veil ? 0 : 5 * heat + 4 * overload,
    t,
    0.25,
  );
  music.level.gain.setTargetAtTime(out ? 0.6 : veil ? 0.75 : 1, t, 0.2);
}

/** The scene's continuous state, as the mix hears it (all 0–1; power 1 = on). */
export function setMix(next) {
  levels = { ...levels, ...next };
  ensureBus();
  applyLevels();
}

/** The bus as it currently sounds (null before any sound), for tests. */
export function busState() {
  if (!bus) return null;
  const music = bus.music;
  return {
    running: bus.ctx.state === "running",
    tone: bus.tone.frequency.value,
    send: bus.send.gain.value,
    echo: bus.delay.delayTime.value,
    music: music && {
      tone: music.tone.frequency.value,
      air: music.air.gain.value,
      level: music.level.gain.value,
    },
  };
}

/** Routes the ambient track through the bus (call once it may play). */
export function attachMusic(element) {
  if (!element || element === musicElement) return;
  musicElement = element;
  // The context exists once the map does; its unlock listeners come with it.
  howl();
  ensureBus();
  connectMusic();
}

function duckMusic(amount) {
  const duck = bus?.music?.duck;
  if (!duck) return;
  const t = bus.ctx.currentTime;
  duck.gain.cancelScheduledValues(t);
  duck.gain.setTargetAtTime(1 - amount, t, 0.012);
  duck.gain.setTargetAtTime(1, t + 0.09, 0.16);
}

/**
 * Cues that steer the sound rather than make one: the world's key and the mix.
 * @returns {boolean} whether `name` was such a cue
 */
export function control(name, options = {}) {
  if (name === "key") setKey(options.seed);
  else if (name === "mix") setMix(options);
  else return false;
  return true;
}

/**
 * Plays one Neon sound. `rate` pitches it (1 = as recorded) and `degree`
 * places it on the world's scale; `chord` strums several degrees on the 32nd
 * grid. Frequent sounds are spaced so a burst of events stays a texture, not a
 * roar.
 * @returns {number | undefined} the Howler sound id
 */
export function playNeon(name, { rate = 1, volume = 1, degree, chord } = {}) {
  if (chord?.length) {
    const each = volume / Math.sqrt(chord.length);
    chord.forEach((note, k) =>
      setTimeout(
        () => playNeon(name, { rate, volume: each, degree: note }),
        k * (BEAT_MS / 8),
      ),
    );
    return undefined;
  }
  const now = performance.now();
  const gap = SPACING[name];
  if (gap && now - (lastPlayed.get(name) ?? -1e9) < gap) return undefined;
  lastPlayed.set(name, now);
  if (!MAP.sounds[name]) return undefined;
  const sound = howl();
  ensureBus();
  const pitch =
    degree == null ? rate : foldRate(rate * degreeRate(key, degree));
  const jitter = 1 + (random() - 0.5) * (JITTER[name] ?? 0);
  const id = sound.play(name);
  sound.rate(pitch * jitter, id);
  sound.volume((VOLUME[name] ?? 0.5) * volume, id);
  // Overloaded, the machine sings an octave above itself.
  if (degree != null && levels.overload > 0.5 && pitch * 2 <= RATE_RANGE[1]) {
    const twin = sound.play(name);
    sound.rate(pitch * 2 * jitter, twin);
    sound.volume((VOLUME[name] ?? 0.5) * volume * 0.35, twin);
  }
  if (name === "corrode") {
    duckMusic(0.45);
    // Digital rot is never the same twice: its pixels crackle off at random
    // over the corrosion.
    for (let k = 0; k < 4; k++)
      setTimeout(
        () => playNeon("fizz", { rate: 0.7 + random() * 0.8, volume: 0.8 }),
        60 + random() * 560,
      );
  }
  // Crossing 100 runs up the world's scale, on the 32nd grid.
  if (name === "overload")
    for (let k = 0; k < 6; k++)
      setTimeout(
        () => playNeon("energy", { degree: k * 2, volume: 1.6 - k * 0.12 }),
        (k + 1) * (BEAT_MS / 8),
      );
  return id;
}

// The charge whine runs while a card is held and is cut when it is released.
let chargeId = null;

/** The whine is tuned to the step the coming plus will sound. */
export function startCharge(card) {
  stopCharge();
  chargeId =
    playNeon("charge", { degree: streak.peek(card, performance.now()) }) ??
    null;
}

export function stopCharge() {
  if (chargeId === null) return;
  const sound = howl();
  const id = chargeId;
  chargeId = null;
  sound.fade(sound.volume(id), 0, 60, id);
  setTimeout(() => sound.stop(id), 70);
}

// CLASSIC API (driven by the shared core) ///////////////////////////////////

export function playBleep() {
  playNeon("bleep");
}

// A move is a phrase. Every match in its chain is one step higher on the
// world's scale than the last: three ticks in the classic blink rhythm climbing
// from that step, so a long chain is heard as a rising progression.
let chain = 0;
export function playBlink() {
  const step = chain++;
  const tick = (k) => playNeon("blink", { degree: step + k });
  tick(0);
  setTimeout(() => tick(1), 200);
  setTimeout(() => tick(2), 400);
}

export function playLowEnergy() {
  playNeon("low-energy");
}

// Raising the same card again and again is a rhythm of its own: each repeat
// climbs one step of the world's scale; another card (or a pause) starts over.
const streak = createStreak();
let hitBase = 1;

export function playPlus(card) {
  stopCharge();
  playNeon("plus", { degree: streak.next(card, performance.now()) });
}

export function playGameOver() {
  playNeon("game-over");
}

export function playGenerate() {
  playNeon("generate");
}

/** Rapid-mode tap, pitched by the card's digit. */
export function playHit(value = 0, card) {
  const step = streak.next(card, performance.now());
  if (!step) hitBase = 1.15 - (value || 10) / 30;
  playNeon("hit", { rate: hitBase, degree: step });
}

export function playKick() {
  playNeon("kick", { rate: 1 - (random() - 0.5) / 3 });
}

export function playNewRecord() {
  playNeon("record");
}

export function playSlideIn() {
  playNeon("hover-in");
}

/** The brackets land on a card, pitched by its digit. */
export function playSlideMove(value = 0) {
  playNeon("hover", { rate: 0.85 + value / 20 });
}

export function playSlideOut() {
  playNeon("hover-out");
}

export function playTurnOn() {
  playNeon("console", { rate: 1 - (random() - 0.5) / 10 });
}

export function playWordUp() {
  playNeon("combo", { degree: chain });
}

/** The move is over: the next phrase starts from the root again. */
export function reset() {
  chain = 0;
}
