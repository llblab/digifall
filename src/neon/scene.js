// Scene composition: turns store snapshots plus time into component draws.
// Owns presentation-only animation state (tracks, flips, bands, particles,
// springs). It never imports the core and never advances the game.
import { FONTS } from "./glyphs.js";
import { BOARD, PANELS, SPACE, U, VIEW, WELL, cellPosition } from "./layout.js";
import { clamp, createSpring, ease, lerp, progress } from "./motion.js";
import { HOLD_MS } from "../longpress.js";
import { TYPE } from "./painter.js";
import { createStreak, digitDegree } from "./tune.js";
import { drawArcs, groupMatches, meltPower } from "./dissolve.js";
import { BEHAVIOR, SHAPE, createParticles } from "./particles.js";
import {
  ACCENT,
  DIGITS,
  DIGIT_TEXT,
  mix,
  randomColor,
  randomHue,
  scale,
  hsl,
  neonAccent,
} from "./theme.js";

const WHITE = [1, 1, 1];
/**
 * A colour lifted for light: mixed toward white and raised to a minimum
 * luminance, so a dark seed accent still reads as bright energy.
 */
function brighten(color, minimum = 0.4) {
  const lifted = mix(color, WHITE, 0.1);
  const luminance =
    0.2126 * lifted[0] + 0.7152 * lifted[1] + 0.0722 * lifted[2];
  return luminance >= minimum
    ? lifted
    : mix(lifted, WHITE, (minimum - luminance) / (1 - luminance));
}
const nextValue = (value) => (value < 9 ? value + 1 : 0);
const rand = (a, b) => a + Math.random() * (b - a);

/** Small deterministic PRNG (mulberry32) for seeded presentation effects. */
function seededRandom(seed) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A flicker: alternating dips with seeded lengths and depths, ending powered. */
function flickerPattern(random, steps, [minMs, maxMs], floor) {
  const pattern = [];
  for (let i = 0; i < steps; i++)
    pattern.push({
      ms: minMs + random() * (maxMs - minMs),
      level: i % 2 ? 1 - random() * 0.3 : floor + random() * 0.35,
    });
  return pattern;
}

function patternLevel(pattern, elapsed) {
  let t = 0;
  for (const step of pattern) {
    t += step.ms;
    if (elapsed < t) return step.level;
  }
  return null;
}

const LOG = PANELS.log;
const SCORE = PANELS.score;
const ENERGY = PANELS.energy;
const LEFT = LOG.x + SPACE.inset;
const RIGHT = LOG.x + LOG.w - SPACE.inset;
// The terminal has its own, roomier inset inside the display block, with equal
// padding above and below its five rows.
const ROW = 5.5 * U;
const SLOTS = 5;
const ROW_TOP = LOG.y + (LOG.h - SLOTS * ROW) / 2;
const TERM_LEFT = LEFT + 2 * U;
const TERM_RIGHT = RIGHT - 2 * U;
const CHAR_MS = 14;

// The body column's right line, as in the classic client: the digits on the
// cards of the last column, the score, and the energy value all end on it.
// Text is aligned by its ink, not its advance box: the bold digits carry a
// wide right bearing (measured, in caps). The line follows the card digits'
// ink (half its width right of the card's centre), so resizing the digits
// moves every total with them.
const DIGIT_HALF_INK = 14 / 66;
const INK_LINE =
  BOARD.x + 5 * BOARD.step + BOARD.tile / 2 + DIGIT_HALF_INK * TYPE.tile;
// (The score's display size and the value size round differently onto the
// glyph grid, so each has its own measured bearing.)
const BEARING = Object.freeze({
  display: 0.55,
  value: 0.655,
  // (Measured in rendered frames; the offset is nearly constant across
  // sizes, about 15 units + 0.23 cap, hence the larger ratios when small.)
  body: 0.867,
  bodyRegular: 0.816,
});
/** Where right-aligned bold digits of height `cap` must be placed to end on the line. */
const inkRight = (cap, bearing = BEARING.value) => INK_LINE + bearing * cap;

// 10 sections of 10 energy: one section is exactly one move, and every full
// section carries a bolt, so counting the bolts counts the moves left. The
// sections take the room up to the value.
// The meter starts a little in from the panel's text line (half the way to
// the first column's digit ink, tuned by eye with the owner); the last
// section ends a tight gap before the value (127 units left of the right line).
const METER_SKEW = 11;
const METER_GAP = U;
const METER_X = LEFT + 2.5 * U;
const METER_STEP = (INK_LINE - 127 - METER_X + METER_GAP) / 10;
const METER = Object.freeze({
  x: METER_X,
  y: ENERGY.y + ENERGY.h / 2 - (7 * U) / 2,
  h: 7 * U,
  step: METER_STEP,
  face: METER_STEP - METER_GAP,
  skew: METER_SKEW,
  count: 10,
});
const SECTION = 100 / METER.count;
// Every number that counts energy — the meter's value, a cluster's refund
// flying into it, a move's net change — is set in one type: the same font,
// size, and tracking, so the player reads them as the same quantity.
const VALUE_CAP = TYPE.value - U;
const ENERGY_TYPE = Object.freeze({
  font: FONTS.bold,
  tracking: TYPE.tracking,
});
// Where refunds are taken in: the energy value, bottom right.
const ENERGY_VALUE = Object.freeze({
  x: INK_LINE - 9 * U,
  y: ENERGY.y + ENERGY.h / 2,
});
/** After the classic two blinks (ms), a matched cluster starts to corrode. */
const MELT_START = 400;
/**
 * The corrosion outlives the blink phase (an effect never blocks): the eaten
 * slab is a remnant of its own, done before the new cards fall in (ms).
 */
const CORRODE_MS = 750;
/** The white bone of the digits stands alone this long, then turns hologram (ms). */
const BONE_MS = 430;
/**
 * The harvest: each hologram holds a beat where its card stood, then flies to
 * the energy value, shrinking into the energy type. Seconds it holds, and the
 * stagger between the digits of one cluster (their arrivals are a run).
 */
const HARVEST_HOLD = 0.08;
const HARVEST_STAGGER = 0.05;
/**
 * A harvested digit does not take the shortest way: it homes in. It leaves to
 * the right and down along an arc and drops into the energy value from above
 * and to its right (control points kept inside the view).
 */
function homingPath(x, y, to) {
  const edge = VIEW.width - 40;
  const points = [
    { x, y },
    {
      x: Math.min(x + 220 + 0.25 * Math.max(0, to.x - x), edge),
      y: y + 60,
    },
    { x: Math.min(to.x + 120, edge), y: to.y - 220 },
    { x: to.x, y: to.y },
  ];
  let length = 0;
  let last = points[0];
  for (let i = 1; i <= 16; i++) {
    const at = bezier({ points }, i / 16);
    length += Math.hypot(at.x - last.x, at.y - last.y);
    last = at;
  }
  return { points, length };
}

function bezier({ points: [a, b, c, d] }, t) {
  const u = 1 - t;
  const w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return {
    x: w[0] * a.x + w[1] * b.x + w[2] * c.x + w[3] * d.x,
    y: w[0] * a.y + w[1] * b.y + w[2] * c.y + w[3] * d.y,
  };
}

/** A harvested digit is a plain projection: bluish light. */
const HOLO = Object.freeze({
  color: [0.62, 0.88, 1],
  glow: [0.25, 0.6, 1],
});
const SQUARE = U / 2;
// A card is an 8 × 8 pixel grid: the hidden grid of every animated offset.
const PIXEL = BOARD.tile / 8;
// Hidden grid: every animated offset is a whole number of card pixels.
const snap = (value, origin = 0) =>
  origin + Math.round((value - origin) / PIXEL) * PIXEL;
const ROUND = 2.5 * U;
// Measured offset (in cap heights) from the bold digits' advance box to their
// ink centre; applied so every card digit sits optically centred.
const DIGIT_INK = Object.freeze({ x: 0.08, y: -0.045 });
// The bottom-right chamfer marks where a cluster (or a lone tile) ends.
const CHAMFER = 3 * U;
const FLIP_MS = 400;

function tileCenter(card) {
  const p = cellPosition(card.x, card.y);
  return { x: p.x + BOARD.tile / 2, y: p.y + BOARD.tile / 2 };
}

function meterPoint(value) {
  return {
    x: METER.x + (clamp(value, 0, 100) / 100) * METER.count * METER.step,
    y: ENERGY.y + ENERGY.h / 2,
  };
}

// The body block that encloses score, board, and energy.
const BODY = Object.freeze({
  x: PANELS.score.x - U,
  y: PANELS.score.y - U,
  w: PANELS.score.w + 2 * U,
  h: PANELS.energy.y + PANELS.energy.h - PANELS.score.y + 2 * U,
});

// The key lamp's rest position: above the board, up and to the left.
const LAMP = Object.freeze({
  x: BOARD.x - BOARD.size * 0.2,
  y: BOARD.y - BOARD.size * 0.9,
  z: BOARD.size,
});

export function createScene(painter, { onSound = () => {} } = {}) {
  // Sound cues: the scene names its events; the client decides what plays.
  const sound = (name, options) => onSound(name, options);
  let state = {
    cards: [],
    log: [],
    energy: { value: 100, buffer: 0 },
    score: { value: 0, buffer: 0 },
    combos: [],
  };
  const tiles = [];
  // When the current world began materializing (null: no reveal running).
  let revealAt = null;
  // Eased slab boxes, shared by every member of a fused group (keyed by its
  // members), so the whole slab shades as one body at every instant.
  const slabs = new Map();
  const particles = createParticles();
  // Visible area in view units; effects may use all of it.
  let viewport = { x0: 0, y0: 0, x1: VIEW.width, y1: VIEW.height };
  const rings = [];
  // Corroding slabs: matched cards as they were when the bite began, eaten
  // away on their own clock (the cards themselves move on).
  const remnants = [];
  const rows = [];
  const comboTimes = new Map();
  const shakeX = createSpring(0, { stiffness: 520, damping: 14 });
  const shakeY = createSpring(0, { stiffness: 520, damping: 14 });
  const scorePulse = createSpring(0, { stiffness: 380, damping: 16 });
  const energyPulse = createSpring(0, { stiffness: 380, damping: 16 });
  const meterGlow = createSpring(0, { stiffness: 140, damping: 18 });
  const screen = createSpring(0, { stiffness: 320, damping: 34 });
  let phaseStart = 0;
  let blink = null;
  let holdStart = 0;
  let band = null;
  let ghostStart = -1e9;
  let scoreTypeStart = -1e9;
  // The plain "SCORE" label is shown only on hover or focus (eased 0–1).
  let scoreLabel = 0;
  let scoreLabelAt = null;
  let outStart = null;
  let pulse = 0;
  let lastFrame = 0;
  let scoreTickAt = -1e9;
  let lineCount = 0;
  const terminal = { on: false, at: -1e9 };
  let reticle = null;
  // Selector follow: stiff, nearly critically damped.
  const selX = createSpring(0, { stiffness: 2600, damping: 102 });
  const selY = createSpring(0, { stiffness: 2600, damping: 102 });
  let selOn = false;
  let selAt = 0;
  let frameDt = 0.016;
  let hoverSheen = null;
  let previewFeed = -1;
  let previewFeedUntil = 0;
  let groups = [];
  let groupOf = new Map();
  let groupsFor = null;
  let cellAt = new Map();
  // Chain heat: rises with each chained match, cools when the move ends.
  const heat = createSpring(0, { stiffness: 40, damping: 9 });
  let heatTarget = 0;
  let lastReticle = null;
  let armedAt = -1e9;
  let focusAt = -1e9;
  let firedAt = -1e9;
  let awaitingTurn = false;
  let wasArmed = false;
  let reaction = null;
  let energyPower = 1;
  let cabinetPower = 1;
  // A power cut is felt in depth: projections nearly vanish, the machine and
  // the background go dark, the cards (solid matter) only dim a little.
  const holoPower = () => 0.04 + 0.96 * cabinetPower ** 2;
  const cardPower = () => 0.72 + 0.28 * cabinetPower;
  // Power: the first time only one move is left, the whole table browns out
  // (a seeded flicker pattern); afterwards only the energy block glitches.
  let lowSeen = false;
  let brownout = null;
  let glitch = null;
  let nextGlitch = 0;
  let powerRandom = seededRandom(1);
  const arcs = [];
  const popups = [];
  let move = null;
  const overload = createSpring(0, { stiffness: 60, damping: 14 });
  // The world's low-energy mood (dying), eased in and out.
  const dying = createSpring(0, { stiffness: 30, damping: 11 });
  // Menus open inside the machine: panel contents fade under a veil.
  const veil = createSpring(0, { stiffness: 220, damping: 26 });
  // Organic camera: leans into events, breathes with zoom, always settles back
  // to rest before the next move (input targets stay exact).
  const camX = createSpring(0, { stiffness: 70, damping: 11 });
  const camY = createSpring(0, { stiffness: 70, damping: 11 });
  const camZoom = createSpring(0, { stiffness: 90, damping: 12 });
  let scrollStart = -1e9;
  let mixKey = "";
  let previewOverloadUntil = -1e9;
  // The meter's displayed energy, eased toward what has arrived.
  let meterValue = null;
  let meterAt = null;
  // Repeats on one card, counted as the sound counts them (see tune.js).
  const plusStreak = createStreak();
  // Energy on its way: refunded by the model, still travelling as numbers.
  // The meter shows `shownBase` (what has arrived) until all of it is in.
  let escrow = 0;
  let escrowUntil = 0;
  let shownBase = 0;
  const shownEnergy = () => {
    const real = state.energy?.value ?? 0;
    return escrow > 0 ? Math.min(real, shownBase) : real;
  };
  const deliver = (amount) => {
    if (!(amount > 0) || escrow <= 0) return;
    shownBase += amount;
    escrow -= amount;
    if (escrow < 0.01) escrow = 0;
  };
  // The move's net energy, shown outside the energy panel.
  let delta = null;
  // The key lamp over the board: it drifts slowly on its own, leans a little
  // toward the card in focus, and swings against the camera, so the plastic's
  // highlights are never frozen. It lights the board, never one card.
  const lamp = { x: LAMP.x, y: LAMP.y };

  const reduced = () => Boolean(state.reducedMotion);
  const animated = () => !state.reducedMotion && !state.rapid;

  // EVENTS //////////////////////////////////////////////////////////////////

  function trackTo(
    tile,
    x,
    y,
    start,
    duration,
    curve = ease.gravity,
    land = true,
  ) {
    const from = tilePosition(tile, start);
    tile.track = {
      fx: from.x,
      fy: from.y,
      tx: x,
      ty: y,
      start,
      duration,
      curve,
      land: land && duration > 0 && y > from.y + 1,
      landed: false,
    };
  }

  function tilePosition(tile, now) {
    const t = tile.track;
    if (!t) return { x: 0, y: 0 };
    const k = t.duration > 0 ? t.curve(progress(now, t.start, t.duration)) : 1;
    return { x: lerp(t.fx, t.tx, k), y: lerp(t.fy, t.ty, k) };
  }

  /**
   * A new world is generated as in the classic client: the core issues several
   * seeds in quick succession and every intermediate board is shown, so the
   * generator is seen at work. Each generation appears at once with a brief hot
   * flash and a slight snap; the first of a series ignites a shockwave, and
   * the meter charges up after the last. Presentation only.
   */
  let lastDeal = -1e9;
  function deal(cards, now) {
    const series = now - lastDeal < 300;
    lastDeal = now;
    cards.forEach((card, i) => {
      const p = cellPosition(card.x, card.y);
      const tile = (tiles[i] = newTile(card, p));
      if (animated()) tile.reveal = { start: now, duration: 140 };
    });
    if (!animated()) return (revealAt = null);
    revealAt = now;
    if (series) return;
    const center = {
      x: BOARD.x + BOARD.size / 2,
      y: BOARD.y + BOARD.size / 2,
    };
    rings.push({
      x: center.x,
      y: center.y,
      start: now + 40,
      duration: 1100,
      radius: BOARD.size * 0.95,
      strength: 1.2,
    });
    pulse = Math.max(pulse, 0.8);
    camZoom.kick(-0.12);
    sound("wave");
  }

  function newTile(card, p) {
    const tile = {
      value: card.value,
      flip: null,
      pop: null,
      land: null,
      radii: [ROUND, ROUND, CHAMFER, ROUND],
      // Fusion with equal neighbours, eased per side (top, right, bottom, left),
      // and the slab box relative to the tile, so slabs grow and part smoothly.
      join: [0, 0, 0, 0],
      // The charge drawing the digit in (0–1, linear over the hold, reversible).
      grow: 0,
      rel: null,
      shown: null,
      easedAt: null,
      track: null,
    };
    tile.track = {
      fx: p.x,
      fy: p.y,
      tx: p.x,
      ty: p.y,
      start: 0,
      duration: 0,
      curve: ease.gravity,
      land: false,
      landed: true,
    };
    return tile;
  }

  const kickPulse = (amount) => (pulse = Math.min(1.8, pulse + amount));
  const kickShake = (amount) => {
    shakeX.kick(rand(-1, 1) * amount * 60);
    shakeY.kick(amount * 70);
  };

  /**
   * The harvest. The cluster's material burns away (the card shader's plasma
   * dissolve); its digits stay where they stood, become holograms, and fly
   * one after another to the energy value, shrinking into the energy type.
   * Each digit carries its own value: the meter rises as each one arrives.
   */
  function harvest(group, now) {
    sound("corrode", { degree: digitDegree(group.value) });
    const cap = TYPE.tile;
    // Nearest the energy value first, so the stream reads as one run.
    const members = [...group.members].sort(
      (a, b) =>
        Math.hypot(a.x - ENERGY_VALUE.x, a.y - ENERGY_VALUE.y) -
        Math.hypot(b.x - ENERGY_VALUE.x, b.y - ENERGY_VALUE.y),
    );
    let held = 0;
    members.forEach((m, k) => {
      const sent = popup(
        String(m.value),
        m.x + DIGIT_INK.x * cap,
        m.y + DIGIT_INK.y * cap,
        HOLO.color,
        {
          cap,
          capTo: VALUE_CAP,
          to: ENERGY_VALUE,
          energy: m.value,
          // It takes over from the bone once the slab is mostly eaten.
          appear: BONE_MS / 1000,
          hold: HARVEST_HOLD + k * HARVEST_STAGGER,
          glowColor: HOLO.glow,
          holo: 2,
          homing: true,
          // The arrivals climb the world's scale, one step per digit.
          note: digitDegree(group.value) + 5 + k,
        },
      );
      if (!sent) held += m.value;
    });
    // (Held back since the match was found; with no number to carry it, it
    // shows at once.)
    if (held) deliver(held);
    else escrowUntil = Math.max(escrowUntil, now + 3500);
  }

  /** Floating numbers (RPG damage style): pop in, fly with physics, fade. */
  function popup(text, x, y, color, options = {}) {
    if (reduced()) return false;
    popups.push({
      // A courier: it holds for a beat, then flies to `to` and delivers.
      to: options.to ?? null,
      hold: options.hold ?? 0.34,
      path: options.homing ? homingPath(x, y, options.to) : null,
      capTo: options.capTo ?? null,
      energy: options.energy ?? 0,
      note: options.note ?? null,
      x0: x,
      y0: y,
      text,
      x,
      y,
      color,
      start: (lastFrame || performance.now()) + (options.appear ?? 0) * 1000,
      holo: options.holo ?? 1,
      vx: options.vx ?? 0,
      vy: options.vy ?? -300,
      gravity: options.gravity ?? 600,
      spin: options.spin ?? 0,
      angle: 0,
      life: options.life ?? 1,
      cap: options.cap ?? TYPE.value,
      clamp: options.clamp ?? false,
      glowColor: options.glowColor ?? color,
    });
    return true;
  }

  /**
   * Bonus layers of the cake. Simultaneity (groups matched at once) is spatial:
   * ×2 links the groups with lightning, ×3 adds a wave from every group, ×4+
   * adds a white flash. Chain (matches in one move) is temporal heat: the body
   * frame heats cyan → violet → random hue, the seedground morph grows, from
   * step 4 the frame splits chromatically. Synergy: links take the heat color
   * and thickness, and from chain step 2 energy runs along them into the meter.
   */
  function bonuses(now, groupsN, chain) {
    if (chain > 0) heat.kick(2.2 * chain);
    heatTarget = Math.min(chain / 4, 1.25);
    if (groupsN < 2) return;
    // Groups matched at once are one chord: each sounds its own digit.
    sound("link", {
      chord: blink.groups.map((group) => digitDegree(group.value) + 5),
    });
    if (groupsN >= 3) sound("wave", { rate: 1.1 });
    const centres = blink.groups.map((group) => [group.cx, group.cy]);
    const color = heatColor(now, heatTarget);
    arcs.push({
      points: centres,
      color,
      until: now + 520,
      width: 1 + 0.35 * chain,
    });
    if (groupsN >= 3)
      for (const group of blink.groups)
        rings.push({
          x: group.cx,
          y: group.cy,
          start: now + 60,
          duration: 700,
          radius: BOARD.tile * 2.2,
          strength: 0.9,
        });
    if (groupsN >= 4) kickPulse(0.8);
    if (chain >= 2) {
      const target = meterPoint(state.energy.value);
      for (let i = 0; i < centres.length - 1; i++) {
        const [x0, y0] = centres[i];
        const [x1, y1] = centres[i + 1];
        for (let k = 0; k < 6 + 2 * chain; k++) {
          const t = Math.random();
          particles.emit({
            x: x0 + (x1 - x0) * t,
            y: y0 + (y1 - y0) * t,
            behavior: BEHAVIOR.homing,
            tx: target.x,
            ty: target.y,
            delay: 0.15 + Math.random() * 0.3,
            life: 0.6,
            size: 8,
            stretch: 0.03,
            color,
            glow: 2.6,
          });
        }
      }
    }
  }

  /** Chain heat: cyan → violet → the classic random hue. */
  function heatColor(now, level) {
    if (level <= 0.5) return mix(seedAccent().from, seedAccent().to, level * 2);
    return mix(
      seedAccent().to,
      randomColor(now),
      Math.min((level - 0.5) * 2, 1),
    );
  }

  /** Plus is a charge, not a blast: energy streaks converge radially into the card. */
  function chargeInto(c, color) {
    for (let k = 0; k < 11; k++) {
      const a = (k / 11) * Math.PI * 2 + rand(-0.12, 0.12);
      const r = rand(150, 260);
      particles.emit({
        x: c.x + Math.cos(a) * r,
        y: c.y + Math.sin(a) * r,
        behavior: BEHAVIOR.homing,
        tx: c.x,
        ty: c.y,
        delay: rand(0, 0.14),
        life: 0.34,
        size: 8,
        stretch: 0.03,
        color: mix(color, WHITE, 0.45),
        glow: 2.2,
        // Feeds the card from behind: it never lands on top of it.
        behind: true,
      });
    }
  }

  function setState(next, now) {
    const prev = state;
    state = next;
    const cards = next.cards || [];
    const anim = animated();
    if (prev.phase !== next.phase) phaseStart = now;
    // Every world sounds in its own key.
    if (next.seed !== prev.seed) sound("key", { seed: next.seed });
    if (next.seed !== prev.seed || tiles.length !== cards.length) {
      tiles.length = 0;
      particles.clear();
      remnants.length = 0;
      escrow = 0;
      delta = null;
      // Within a generation series the first shockwave keeps running.
      if (now - lastDeal >= 300) rings.length = 0;
      deal(cards, now);
      blink = null;
      outStart = null;
      lowSeen = false;
      brownout = null;
      glitch = null;
      powerRandom = seededRandom(Number(next.seed) || 1);
      if (prev.seed !== undefined && next.seed !== prev.seed)
        pulse = Math.max(pulse, 0.5);
    } else {
      cards.forEach((card, i) => {
        const tile = tiles[i];
        const p = cellPosition(card.x, card.y);
        const moved = tile.track.tx !== p.x || tile.track.ty !== p.y;
        if (moved) {
          const duration =
            anim && Number.isFinite(card.duration) ? card.duration : 0;
          trackTo(tile, p.x, p.y, now, duration);
          tile.flip = null;
          tile.pop = null;
        } else if (card.value !== tile.value && !tile.flip) {
          if (!reduced()) tile.pop = now;
          if (!reduced()) chargeInto(tileCenter(card), DIGITS[card.value]);
        }
        tile.value = card.value;
      });
    }

    if (next.plusIndex != null && next.plusIndex !== prev.plusIndex) {
      const tile = tiles[next.plusIndex];
      const card = cards[next.plusIndex];
      if (card) plusStreak.next(`${card.x}:${card.y}`, now);
      if (tile && card && anim) {
        tile.flip = { start: now, from: card.value, to: nextValue(card.value) };
        chargeInto(tileCenter(card), DIGITS[nextValue(card.value)]);
      }
    }

    const matched = next.matchedIndexes;
    if (
      matched &&
      matched.size > 0 &&
      matched !== prev.matchedIndexes &&
      next.phase === "blink"
    ) {
      const groups = groupMatches([...matched], cards, tileCenter);
      const byIndex = new Map();
      for (const group of groups)
        for (const m of group.members) byIndex.set(m.index, { m, group });
      const chain = Math.min(Math.max((next.log?.length ?? 1) - 1, 0), 6);
      blink = {
        start: now,
        burst: false,
        first: (next.log?.length ?? 0) === 1,
        groups,
        byIndex,
        intensity: Math.min(
          (1 + 0.3 * (groups.length - 1)) * (1 + 0.15 * chain),
          2.4,
        ),
        chain,
      };
      // The move's payback counts every matched card, animated or not, so
      // rapid mode shows its net energy too.
      if (move)
        for (const index of matched) move.gain += cards[index]?.value ?? 0;
      if (!anim) blink.burst = true;
      else if (!reduced()) {
        // The refund is held back from the meter the moment the match is
        // found (the model credits it before the cards break) and released
        // as each cluster's refund number reaches the energy value.
        let refund = 0;
        for (const index of matched) refund += cards[index]?.value ?? 0;
        if (escrow <= 0) shownBase = shownEnergy();
        escrow += refund;
        escrowUntil = now + 4700;
      }
    }
    if (
      next.phase !== "blink" &&
      blink &&
      !blink.preview &&
      now - blink.start > 900
    )
      blink = null;

    const log = next.log || [];
    if (log.length === 0) rows.length = 0;
    for (let i = rows.length; i < log.length; i++) rows[i] = now;

    // A move costs one meter section; the section going out tells the cost.
    if (next.moves === (prev.moves ?? -1) + 1 && next.seed === prev.seed) {
      move = { gain: 0 };
      if (!reduced()) {
        camZoom.kick(-0.08);
        camY.kick(70);
      }
    }
    if (
      move &&
      (next.phase === "idle" || next.phase === "gameOver") &&
      prev.phase !== next.phase
    ) {
      const net = move.gain - 10;
      if (move.gain > 0) {
        // The move's net energy: a hologram right beside the energy value,
        // out over the background when there is room, clamped on phones.
        delta = { text: `${net >= 0 ? "+" : "-"}${Math.abs(net)}`, start: now };
      }
      move = null;
    }
    const lowNow =
      next.phase === "idle" &&
      (next.energy?.value ?? 100) < 20 &&
      (next.energy?.value ?? 0) >= 10;
    if (lowNow && !lowSeen && next.seed === prev.seed && !reduced()) {
      lowSeen = true;
      sound("brownout");
      brownout = {
        start: now,
        pattern: flickerPattern(
          powerRandom,
          12 + Math.floor(powerRandom() * 6),
          [40, 190],
          0.02,
        ),
      };
      nextGlitch = now + 3000 + powerRandom() * 4000;
    } else if (lowNow) lowSeen = true;
    // Energy spent or drained while a refund is still in flight comes off what
    // the meter shows at once.
    const spent = (prev.energy?.value ?? 0) - (next.energy?.value ?? 0);
    if (escrow > 0 && spent > 0) shownBase = Math.max(0, shownBase - spent);
    // Crossing 100: overload.
    if (
      (prev.energy?.value ?? 0) <= 100 &&
      (next.energy?.value ?? 0) > 100 &&
      next.seed === prev.seed &&
      !reduced()
    )
      overloadBurst(now);

    if (!reduced()) {
      // Spent energy needs no effect of its own: the meter shows the exact
      // value, down to a tenth of a section, as it changes. Game-over and
      // overflow drains are told by the neighbouring counters changing in step.
      const prevScore = prev.score?.value ?? 0;
      const score = next.score?.value ?? 0;
      if (score > prevScore && next.seed === prev.seed) {
        scorePulse.kick(Math.min(4 + (score - prevScore) * 0.4, 14));
        scoreTickAt = now;
        // The combo total flowing into the score is shown by the two adjacent
        // numbers changing together — never by a particle stream.
      }
    }

    if (next.focus?.x !== prev.focus?.x || next.focus?.y !== prev.focus?.y) {
      const target = next.focus || next.hold;
      if (target) {
        const from = band && prev.focus ? bandPosition(now) : target;
        band = {
          fx: from.x,
          fy: from.y,
          tx: target.x,
          ty: target.y,
          start: now,
        };
        ghostStart = now;
      }
    }
    if (
      next.hold &&
      (next.hold.x !== prev.hold?.x || next.hold.y !== prev.hold?.y)
    )
      holdStart = now;
    if (next.focus && !prev.focus) focusAt = now;
    const armedNow = isArmed(next);
    if (next.plusIndex != null && prev.plusIndex == null) awaitingTurn = true;
    if (armedNow && !wasArmed) {
      armedAt = now;
      // Your turn again: heard only after a move resolves.
      if (awaitingTurn) sound("ready");
      awaitingTurn = false;
    }
    if (Boolean(next.paused) !== Boolean(prev.paused))
      sound(next.paused ? "menu-open" : "menu-close");
    if (!armedNow && wasArmed) firedAt = now;
    wasArmed = armedNow;
    if (next.scoreType !== prev.scoreType) scoreTypeStart = now;

    const out =
      next.phase === "gameOver" &&
      next.energy?.value === 0 &&
      next.energy?.buffer === 0;
    if (out && outStart === null) outStart = now;
    if (next.phase !== "gameOver") outStart = null;

    for (const { key } of next.combos || []) {
      if (comboTimes.has(key)) continue;
      comboTimes.set(key, now);
      if (prev.combos && !reduced()) {
        pulse = Math.max(pulse, 0.6);
        for (let k = 0; k < 40; k++)
          particles.emit({
            x: rand(WELL.x, WELL.x + WELL.w),
            y: rand(WELL.y, WELL.y + WELL.h * 0.6),
            vx: rand(-120, 120),
            vy: rand(-500, -100),
            gravity: 1600,
            drag: 1.2,
            floor: WELL.y + WELL.h - U,
            life: rand(0.5, 1),
            size: BOARD.tile / 12,
            stretch: 0.02,
            color: mix(DIGITS[Math.floor(rand(0, 10))], WHITE, 0.3),
            glow: 2.4,
            shape: SHAPE.pixel,
          });
      }
    }
  }

  /**
   * Crossing 100 is not an explosion: nothing bends the canvas (lensing
   * belongs to matches alone) and nothing bursts. The world comes alive
   * instead — illuminations run through the seedground on the GPU while the
   * overflow lasts (see the background shader) — and the camera breathes in.
   */
  function overloadBurst(now) {
    sound("overload");
    camZoom.kick(-0.25);
    overload.kick(6);
  }

  let armedLevelAt = null;
  let armedLevel = 0;

  /** A point `d` along the board frame, clockwise from its top centre. */
  function framePoint(d) {
    const r = PANELS.board;
    const edges = [
      [r.x + r.w / 2, r.y, 1, 0, r.w / 2],
      [r.x + r.w, r.y, 0, 1, r.h],
      [r.x + r.w, r.y + r.h, -1, 0, r.w],
      [r.x, r.y + r.h, 0, -1, r.h],
      [r.x, r.y, 1, 0, r.w / 2],
    ];
    const perimeter = 2 * (r.w + r.h);
    let left = ((d % perimeter) + perimeter) % perimeter;
    for (const [x, y, dx, dy, length] of edges) {
      if (left <= length) return { x: x + dx * left, y: y + dy * left, dx, dy };
      left -= length;
    }
    return { x: r.x + r.w / 2, y: r.y, dx: 1, dy: 0 };
  }

  /**
   * Your turn: when a move becomes possible, two comets run from the top
   * centre around the board frame in opposite directions and meet at the
   * bottom, closing the circuit.
   */
  function drawReady(now, color) {
    if (!isArmed() || reduced()) return false;
    const k = (now - armedAt) / 380;
    if (k >= 1.25) return false;
    const r = PANELS.board;
    const half = r.w + r.h;
    const travel = ease.inOutCubic(clamp(k)) * half;
    const fade = k < 1 ? 1 : 1 - (k - 1) / 0.25;
    for (const sign of [1, -1]) {
      const p = framePoint(sign * travel);
      painter.light(p.x, p.y, 1.2 * U, mix(color, WHITE, 0.5), {
        alpha: 0.95 * fade,
        angle: Math.atan2(p.dy, p.dx),
        length: 10 * U,
        hard: 1,
      });
      painter.light(p.x, p.y, 6 * U, color, { alpha: 0.35 * fade });
    }
    return true;
  }

  function isArmed(s = state) {
    return (
      s.phase === "idle" &&
      s.plusIndex == null &&
      !s.paused &&
      (s.cards?.length ?? 0) > 0
    );
  }

  function bandPosition(now) {
    if (!band) return { x: 0, y: 0 };
    const t = state.reducedMotion
      ? 1
      : ease.slider(progress(now, band.start, 200));
    const unit = PIXEL / BOARD.step;
    return {
      x: Math.round(lerp(band.fx, band.tx, t) / unit) * unit,
      y: Math.round(lerp(band.fy, band.ty, t) / unit) * unit,
    };
  }

  // DRAWING /////////////////////////////////////////////////////////////////

  function frame(now, view) {
    if (view) viewport = view;
    const dt = lastFrame ? Math.min((now - lastFrame) / 1000, 0.1) : 0;
    frameDt = dt || 0.016;
    lastFrame = now;
    let active = false;
    let wakeAt = Infinity;
    const wake = (time) => (wakeAt = Math.min(wakeAt, time));
    const random =
      state.randomMode && !reduced()
        ? randomColor(now)
        : mix(seedAccent().to, WHITE, 0.25);
    if (state.randomMode && !reduced()) wake((Math.floor(now / 70) + 1) * 70);

    particles.step(dt);
    if (escrow > 0 && now > escrowUntil) escrow = 0;
    for (const hit of particles.takeArrivals()) {
      if (hit.behind) continue;
      if (hit.y > ENERGY.y)
        sound("energy", { rate: 0.9 + Math.random() * 0.3 });
      if (hit.y > ENERGY.y) meterGlow.kick(6);
      else if (hit.y > SCORE.y && hit.y < SCORE.y + SCORE.h)
        scorePulse.kick(1.5);
      particles.emit({
        x: hit.x,
        y: hit.y,
        life: 0.16,
        size: 28,
        color: [hit.r, hit.g, hit.b],
        glow: 1.6,
      });
    }
    let power = 1;
    if (brownout) {
      const level = patternLevel(brownout.pattern, now - brownout.start);
      if (level === null) brownout = null;
      else {
        power = level;
        active = true;
      }
    }
    const overflowing =
      (state.energy?.value ?? 0) > 100 || state.phase === "extra";
    overload.set(
      (overflowing || now < previewOverloadUntil) && motion() ? 1 : 0,
    );
    if (state.phase === "idle" || state.phase === "gameOver") heatTarget = 0;
    heat.set(reduced() ? 0 : heatTarget);
    dying.set(
      (state.energy?.value ?? 100) < 20 || state.phase === "gameOver" ? 1 : 0,
    );
    veil.set(state.paused ? 1 : 0);
    if (reduced()) veil.snap(state.paused ? 1 : 0);
    for (const spring of [
      shakeX,
      shakeY,
      scorePulse,
      energyPulse,
      meterGlow,
      screen,
      overload,
      veil,
      camX,
      camY,
      camZoom,
      heat,
      dying,
    ])
      spring.step(dt);
    pulse *= Math.exp(-dt * 3.5);
    if (pulse > 0.01) active = true;

    let lampX = LAMP.x;
    let lampY = LAMP.y;
    if (!reduced()) {
      const t = now / 1000;
      lampX += Math.sin(t * 0.37) * 70 + Math.sin(t * 0.13 + 1.3) * 50;
      lampY += Math.cos(t * 0.29) * 45;
      const cell = state.hold || state.focus;
      if (cell && !state.paused) {
        lampX += (cell.x - 2.5) * BOARD.step * 0.35;
        lampY += (2.5 - cell.y) * BOARD.step * 0.35;
      }
      lampX -= camX.value * 5;
      lampY -= camY.value * 5;
      const follow = 1 - Math.exp(-dt / 0.35);
      lamp.x += (lampX - lamp.x) * follow;
      lamp.y += (lampY - lamp.y) * follow;
    } else {
      lamp.x = lampX;
      lamp.y = lampY;
    }

    // The mix follows the machine: chain heat, overload, power, menus, the end.
    const mixNow = [
      Math.round(heatTarget * 4) / 4,
      overflowing ? 1 : 0,
      Math.round(power * 10) / 10,
      state.paused ? 1 : 0,
      state.phase === "gameOver" ? 1 : 0,
      (state.energy?.value ?? 100) < 20 ? 1 : 0,
    ];
    if (mixNow.join() !== mixKey) {
      mixKey = mixNow.join();
      const [heatLevel, overloadLevel, powerLevel, veilLevel, out, low] =
        mixNow;
      sound("mix", {
        heat: Math.min(heatLevel, 1),
        overload: overloadLevel,
        power: powerLevel,
        veil: veilLevel,
        out,
        low,
      });
    }

    cabinetPower = power;
    painter.begin();
    painter.power(power);
    active = drawCabinet(now, random) || active;
    active = drawLog(now, random) || active;
    active = drawScore(now) || active;
    const board = drawBoard(now, random);
    active = board.active || active;
    if (board.wakeAt) wake(board.wakeAt);
    // Projections are drawn after the menu veil, so they fade as it opens.
    painter.fade((1 - clamp(veil.value * 3)) * holoPower());
    const energy = drawEnergy(now, random);
    painter.fade(1);
    active = energy.active || active;
    if (energy.wakeAt) wake(energy.wakeAt);
    drawUnfold(now);
    // The unfolding menu passes under the title, never over it: the one title
    // stays in place at full strength, opening and closing alike.
    if (veil.value > 0.005 && state.brandTitle !== false) drawTitle(1);
    painter.power(1);
    drawLights(now);
    painter.layer("holo");
    painter.fade(holoPower());
    drawPopups(now);
    painter.fade(1);
    painter.layer("world");

    if (particles.count > 0 || rings.length > 0) active = true;
    for (const spring of [
      shakeX,
      shakeY,
      scorePulse,
      energyPulse,
      meterGlow,
      screen,
      overload,
      veil,
      camX,
      camY,
      camZoom,
      heat,
      dying,
    ])
      if (!spring.settled) active = true;
    if (overload.value > 0.01) active = true;
    if (arcs.length || popups.length) active = true;
    if (reaction && now - reaction.start < reaction.duration) active = true;
    // Shockwaves are not drawn: they bend the rendered surface (see renderer).
    const waves = [];
    for (let i = rings.length - 1; i >= 0; i--) {
      const ring = rings[i];
      const k = progress(now, ring.start, ring.duration);
      if (k >= 1) {
        rings.splice(i, 1);
        continue;
      }
      if (now < ring.start || reduced()) continue;
      waves.push({
        x: ring.x + shakeX.value,
        y: ring.y + shakeY.value,
        radius: ring.radius * ease.outCubic(k),
        amplitude: (ring.strength ?? 1) * 16 * (1 - k) ** 1.6,
        width: 18 + 40 * k,
      });
    }
    return {
      active,
      wakeAt: wakeAt === Infinity ? null : wakeAt,
      shake: { x: snap(shakeX.value), y: snap(shakeY.value) },
      power: cabinetPower,
      pulse,
      overload: clamp(overload.value, 0, 2),
      heat: clamp(heat.value, 0, 1.25),
      // The seedground's mood: one pattern evolving through the world's states.
      mood: reduced()
        ? { charge: 0, low: clamp(dying.value), joy: 0 }
        : {
            charge: clamp(overload.value),
            low: clamp(dying.value),
            joy: clamp(heat.value),
          },
      lamp: {
        x: lamp.x,
        y: lamp.y,
        z: LAMP.z,
        power: (1 + Math.min(pulse, 1.5) * 0.5) * (0.35 + 0.65 * power),
      },
      waves: waves.slice(0, 8),
      camera: reduced()
        ? { x: 0, y: 0, zoom: 1 }
        : {
            x: camX.value,
            y: camY.value,
            zoom: 1 + Math.max(-0.08, Math.min(camZoom.value, 0.08)),
          },
      reaction:
        reaction && !reduced() && now - reaction.start < reaction.duration
          ? { ...reaction, k: (now - reaction.start) / reaction.duration }
          : null,
      time: now / 1000,
      hue: state.randomMode && motion() ? randomHue(now) : 0,
    };
  }

  // The world's own accents (see neonAccent): every interface element but the
  // cards carries the seed.
  let accentKey = null;
  let accent = neonAccent(null);
  function seedAccent() {
    const ground = state.seedground;
    if (!ground || ground.key === accentKey) return accent;
    accentKey = ground.key;
    accent = neonAccent(ground);
    return accent;
  }

  function drawCabinet(now, random) {
    const combo = state.phase === "combo" || state.phase === "extra";
    const { from, to } = seedAccent();
    // Two separate objects with open air between them: the display is its own
    // block, and score, board, and energy share one body with its own backdrop.
    // Nothing spans the gap, so the seedground shows through it.
    painter.rect(BODY.x, BODY.y, BODY.w, BODY.h, ACCENT.body, {
      alpha: 0.76,
      bottom: [0.02, 0.03, 0.08],
      radius: SPACE.radius + U,
    });
    painter.panel(LOG, combo ? { from: random, to } : { from, to });
    const h = clamp(heat.value, 0, 1.25);
    painter.frame(BODY, {
      from: h > 0.01 ? heatColor(now, h) : from,
      to,
      alpha: 0.9,
      glow: 1 + pulse * 1.2 + h * 0.8,
      radius: SPACE.radius + U,
      spread: 4 * U,
    });
    // The score strip has no frame of its own: it is part of the body column.
    painter.rect(SCORE.x, SCORE.y, SCORE.w, SCORE.h, ACCENT.panel, {
      bottom: ACCENT.panelDeep,
      alpha: 0.7,
      radius: SPACE.radius,
    });
    // The board's frame tells whose turn it is: dimmed while a move resolves,
    // at full power the instant a move is possible.
    const armed = isArmed();
    const step = clamp(now - (armedLevelAt ?? now), 0, 100);
    armedLevelAt = now;
    armedLevel +=
      ((armed ? 1 : 0) - armedLevel) *
      (1 - Math.exp(-step / (armed ? 90 : 60)));
    painter.panel(PANELS.board, {
      from,
      to,
      alpha: 0.35 + 0.35 * armedLevel,
      glow: 0.25 + 0.55 * armedLevel + pulse,
    });
    const ready = drawReady(now, from);
    painter.panel(ENERGY, {
      from,
      to,
      alpha: (0.25 + 0.75 * energyPower) * 0.6,
      glow: 0.5 * energyPower,
    });
    return ready || Math.abs(armedLevel - (isArmed() ? 1 : 0)) > 0.01;
  }

  /**
   * Opening the menu unfolds the display over the whole machine, torn by a
   * slit-scan while it moves; menus then live on the display. It is the same
   * panel throughout — the world's own glass and frame colours — so it leaves
   * the display and folds back into it without a seam.
   */
  function drawUnfold(now) {
    const e = clamp(veil.value);
    if (e < 0.005) return;
    const k = ease.inOutCubic(e);
    const { from, to } = seedAccent();
    // The menu is a column exactly as wide as the game, over the full height;
    // the world beside it steps back into the dark.
    const full = {
      x: LOG.x,
      y: viewport.y0 + U,
      w: LOG.w,
      h: viewport.y1 - viewport.y0 - 2 * U,
    };
    const shade = { alpha: 0.6 * k };
    painter.rect(
      viewport.x0,
      viewport.y0,
      full.x - viewport.x0,
      viewport.y1 - viewport.y0,
      [0, 0, 0],
      shade,
    );
    painter.rect(
      full.x + full.w,
      viewport.y0,
      viewport.x1 - full.x - full.w,
      viewport.y1 - viewport.y0,
      [0, 0, 0],
      shade,
    );
    const r = {
      x: lerp(LOG.x, full.x, k),
      y: lerp(LOG.y, full.y, k),
      w: lerp(LOG.w, full.w, k),
      h: lerp(LOG.h, full.h, k),
    };
    // It grows out of the display panel itself: glass at the display's own
    // opacity, thickening as it opens; its frame merges into the display's.
    const fill = lerp(0.74, 0.97, k);
    const merge = clamp(e * 6);
    const glass = mix(ACCENT.panel, to, 0.1);
    const deep = mix(ACCENT.panelDeep, from, 0.06);
    const tear = Math.sin(Math.PI * e) * (reduced() ? 0 : 1);
    if (tear < 0.02) {
      painter.rect(r.x, r.y, r.w, r.h, glass, {
        bottom: deep,
        alpha: fill * merge,
        radius: SPACE.radius,
      });
    } else {
      // Slit-scan: strips of a fixed height anchored to the screen (not to the
      // growing panel), each torn sideways by its own amount, so the pitch and
      // the pattern stay put while the display unfolds.
      const slice = 3 * U;
      const first = Math.floor(r.y / slice);
      const last = Math.ceil((r.y + r.h) / slice);
      for (let i = first; i < last; i++) {
        const top = Math.max(i * slice, r.y);
        const bottom = Math.min((i + 1) * slice, r.y + r.h);
        const shift = snap(
          tear *
            7 *
            U *
            Math.sin(i * 1.7 + now / 45) *
            Math.sin(i * 0.37 + 1.3),
        );
        painter.rect(r.x + shift, top, r.w, bottom - top + 1, glass, {
          bottom: deep,
          alpha: fill * merge,
        });
        if (i % 3 === 0)
          painter.rect(r.x + shift, top, r.w, 1.5, from, {
            alpha: 0.25 * tear,
            additive: true,
          });
      }
    }
    painter.frame(r, { from, to, alpha: merge, glow: 1 + tear });
  }

  // LOG PANEL ///////////////////////////////////////////////////////////////

  function logItems(now, random) {
    const log = state.log || [];
    const items = [];
    const phase = state.phase;
    if (phase !== "score")
      log.forEach((entry, i) => {
        const n = i + 1;
        const runs = [
          { text: n, color: ACCENT.muted },
          { text: "[", color: ACCENT.muted },
        ];
        let total;
        if (entry.extra !== undefined) {
          runs.push(
            { text: entry.extra, color: random },
            { text: "]=", color: ACCENT.muted },
          );
          total = n * entry.extra;
        } else {
          const keys = Object.keys(entry).filter((key) => /^\d$/.test(key));
          keys.forEach((key, k) => {
            runs.push({ text: entry[key], color: DIGIT_TEXT[key] });
            if (k < keys.length - 1)
              runs.push({ text: "+", color: ACCENT.muted });
          });
          runs.push({ text: "]", color: ACCENT.muted });
          if (entry.counts > 1)
            runs.push({
              text: entry.counts,
              color: cycleColor(entry.digits, now),
            });
          runs.push({ text: "=", color: ACCENT.muted });
          total = n * entry.sum * entry.counts;
        }
        items.push({
          runs,
          total,
          color: WHITE,
          start: rows[i] ?? now,
          cycling: entry.counts > 1,
        });
      });
    if (phase === "combo" && log.length > 1)
      items.push({
        runs: [{ text: "COMBO:", color: WHITE }],
        total: state.score?.buffer ?? 0,
        color: seedAccent().from,
        start: phaseStart,
        strong: true,
      });
    if (phase === "score") {
      const buffer = state.score?.buffer ?? 0;
      items.push({
        runs: [],
        total: (buffer > 0 ? "+" : "") + buffer,
        color: seedAccent().from,
        start: -1e9,
        strong: true,
      });
    }
    if (!items.length && state.rapid)
      (state.combos || []).forEach(({ combo, key }, i, all) =>
        items.push({
          runs: [],
          total: `+${combo}`,
          color: i === all.length - 1 ? seedAccent().from : WHITE,
          alpha: 0.45 + 0.55 * ((i + 1) / all.length),
          start: comboTimes.get(key) ?? now,
          strong: i === all.length - 1,
        }),
      );
    return items;
  }

  function cycleColor(digits = [], now) {
    const n = Math.min(digits.length, 4);
    if (!n || reduced()) return WHITE;
    const period = 200 + 200 * n;
    const step = Math.floor(((now % period) / period) * (n + 1));
    return step === 0 ? WHITE : DIGIT_TEXT[digits[step - 1]];
  }

  // Characters typed so far on the console's last line (for the key ticks).
  let typedCount = 0;

  /** The DIGIFALL title: one place, one size, always visible. */
  function drawTitle(alpha) {
    if (alpha <= 0.01) return;
    painter.text(
      "DIGIFALL",
      LOG.x + LOG.w / 2,
      LOG.y + (LOG.h - TYPE.row) / 2,
      TYPE.row,
      {
        align: "center",
        color: seedAccent().from,
        glow: 0.35,
        tracking: 0.3,
        alpha,
      },
    );
  }

  function drawLog(now, random) {
    let active = false;
    if (!state.log?.length) typedCount = 0;
    let consoleOpen = 1;
    const items = logItems(now, random);
    const on = items.length > 0;
    if (on !== terminal.on) {
      terminal.on = on;
      terminal.at = now;
    }
    drawTitle(1);
    if (state.rapid)
      badge("RAPID", LEFT, LOG.y + 3 * U, seedAccent().from, 0.9);

    // A move switches the console on over the title: the screen fades in at
    // full size while one thin scan line sweeps down across it once; when the
    // log clears, screen and lines fade out together and the title returns.
    const t = reduced()
      ? 1
      : progress(now, terminal.at, terminal.on ? 240 : 260);
    if (t < 1) active = true;
    let open = terminal.on ? ease.outCubic(t) : 1 - ease.inOutCubic(t);
    if (!terminal.on && t >= 1) open = 0;
    if (open <= 0.001) return active;
    const pane = {
      x: LOG.x + U,
      y: LOG.y + U,
      w: LOG.w - 2 * U,
      h: LOG.h - 2 * U,
    };
    const { x: px, y: py, w, h } = pane;
    painter.rect(px, py, w, h, [0.02, 0.05, 0.1], {
      bottom: [0.01, 0.025, 0.06],
      radius: 2 * U,
      alpha: 0.95 * open,
    });
    for (let line = py + U; line < py + h - U / 2; line += 0.75 * U)
      painter.rect(px + U, line, w - 2 * U, 1.5, seedAccent().from, {
        alpha: 0.035 * open,
      });
    if (terminal.on && t < 1 && !reduced())
      painter.rect(
        px + U,
        py + h * ease.outCubic(t) - 1,
        w - 2 * U,
        2,
        seedAccent().from,
        {
          alpha: 0.7 * (1 - t),
          additive: true,
        },
      );
    // The title never leaves: as the console opens it fades to a watermark in
    // the very same place and size, under the printed lines.
    drawTitle(1 - 0.84 * open);
    consoleOpen = open;
    for (const [gx, gy, cols, rowsN] of [
      [LOG.x + 79 * U, LOG.y + 4 * U, 7, 3],
      [LOG.x + 105 * U, LOG.y + 26 * U, 5, 3],
    ])
      for (let i = 0; i < cols; i++)
        for (let j = 0; j < rowsN; j++)
          painter.rect(
            gx + i * 2 * U,
            gy + j * 2 * U,
            U / 2,
            U / 2,
            seedAccent().from,
            { alpha: 0.12 * consoleOpen, radius: U / 4 },
          );

    // Terminal: lines print character by character at the bottom and scroll up.
    if (items.length > lineCount && !reduced() && !state.rapid)
      scrollStart = now;
    lineCount = items.length;
    const scroll = ROW * (1 - ease.outCubic(progress(now, scrollStart, 150)));
    if (scroll > 0.01) active = true;
    const visible = items.slice(-(SLOTS + 1));
    const rowsFade =
      state.phase === "score" ? 1 - progress(now, phaseStart, 200) : 1;
    if (state.phase === "score" && rowsFade > 0) active = true;
    painter.clip({ x: LOG.x, y: ROW_TOP, w: LOG.w, h: SLOTS * ROW });
    visible.forEach((item, k) => {
      const slot = SLOTS - visible.length + k;
      const y = ROW_TOP + slot * ROW + (ROW - TYPE.body) / 2 + scroll;
      const last = k === visible.length - 1;
      const instant = state.rapid || reduced();
      const budget = instant
        ? Infinity
        : Math.floor((now - item.start) / CHAR_MS);
      const total = String(item.total);
      const runChars = item.runs.reduce(
        (n, run) => n + String(run.text).length,
        0,
      );
      const typing = budget < runChars + total.length;
      if (typing) active = true;
      if (last && typing && budget > typedCount) sound("type");
      if (last) typedCount = Math.max(budget, 0);
      if (item.cycling && !reduced()) active = true;
      const alpha =
        (item.alpha ?? 1) * (item.runs.length ? rowsFade : 1) * consoleOpen;
      const glow = typing ? 1.1 : 0.5;
      const totalFont = { font: item.strong ? FONTS.bold : FONTS.regular };
      const totalWidth = painter.measure(total, TYPE.body, totalFont);
      let left = budget;
      const runs = [];
      for (const run of item.runs) {
        if (left <= 0) break;
        const text = String(run.text).slice(0, left);
        left -= text.length;
        runs.push({ ...run, text });
      }
      const width = painter.runs(runs, TERM_LEFT, y, TYPE.body, {
        alpha,
        glow,
        gap: 0.42,
        maxWidth: TERM_RIGHT - TERM_LEFT - totalWidth - 4 * U,
      });
      const shown = total.slice(0, Math.max(0, budget - runChars));
      // Totals end on the body column's right line, like the score below.
      const totalX =
        inkRight(TYPE.body, BEARING[item.strong ? "body" : "bodyRegular"]) -
        totalWidth;
      if (shown)
        painter.text(shown, totalX, y, TYPE.body, {
          color: item.color,
          alpha,
          glow: item.strong ? 1.1 : glow,
          font: item.strong ? FONTS.bold : FONTS.regular,
        });
      // The caret exists only while it types: it travels with the characters,
      // left to right. A caret resting at the end of a line means nothing.
      if (last && typing && alpha > 0.05) {
        const caretX = shown
          ? totalX +
            painter.measure(shown, TYPE.body, {
              font: item.strong ? FONTS.bold : FONTS.regular,
            }) +
            U
          : TERM_LEFT +
            Math.max(width - 0.42 * TYPE.body, 0) +
            (runs.length ? U : 0);
        painter.rect(
          caretX,
          y - U / 2,
          TYPE.body * 0.62,
          TYPE.body + U,
          seedAccent().from,
          { alpha: 0.85 * alpha, additive: false },
        );
      }
    });
    painter.clip(null);
    return active;
  }

  function badge(label, x, y, color, alpha) {
    const w = painter.measure(label, TYPE.micro) + 3 * U;
    painter.rect(x, y, w, 4 * U, color, { alpha: 0.12 * alpha, radius: U });
    painter.frame(
      { x, y, w, h: 4 * U },
      {
        from: color,
        to: color,
        alpha,
        glow: 0.5,
        radius: U,
        width: 1.5,
        spread: U,
      },
    );
    painter.text(label, x + 1.5 * U, y + U, TYPE.micro, {
      color,
      alpha,
      glow: 0.8,
    });
  }

  // SCORE PANEL /////////////////////////////////////////////////////////////

  const SCORE_LABELS = {
    score: "SCORE",
    highScore: "HI-SCORE",
    highCombo: "HI-COMBO",
  };

  function drawScore(now) {
    let active = false;
    const cy = SCORE.y + SCORE.h / 2;
    const counting =
      (state.phase === "score" || state.phase === "gameOver") &&
      (state.score?.buffer ?? 0) !== 0;
    if (counting) active = true;
    const type = state.scoreType || "score";
    const value =
      type === "score"
        ? (state.score?.value ?? 0)
        : (state.records?.[type] ?? 0);
    const fade = reduced()
      ? 1
      : ease.outCubic(progress(now, scoreTypeStart, 220));
    if (fade < 1) active = true;
    // The value speaks for itself: "SCORE" appears only on hover or focus;
    // record views keep their label, since it tells which value is shown.
    const labelTarget = type !== "score" || state.scoreHover ? 1 : 0;
    const step = clamp(now - (scoreLabelAt ?? now), 0, 50);
    scoreLabelAt = now;
    scoreLabel = reduced()
      ? labelTarget
      : scoreLabel + (labelTarget - scoreLabel) * (1 - Math.exp(-step / 80));
    if (Math.abs(scoreLabel - labelTarget) > 0.01) active = true;
    else scoreLabel = labelTarget;
    if (scoreLabel > 0.01)
      painter.text(SCORE_LABELS[type], LEFT, cy - TYPE.label / 2, TYPE.label, {
        color: type === "score" ? ACCENT.muted : seedAccent().to,
        alpha: fade * scoreLabel,
        glow: 0.4,
      });
    const swell = clamp(scorePulse.value * 0.012, -0.05, 0.14);
    const cap = TYPE.display * (1 + swell);
    const flash = clamp(1 - (now - scoreTickAt) / 260);
    if (flash > 0) active = true;
    painter.text(value, inkRight(cap, BEARING.display), cy - cap / 2, cap, {
      align: "right",
      font: FONTS.bold,
      color:
        type === "score"
          ? mix(WHITE, seedAccent().from, flash * 0.4)
          : seedAccent().to,
      glow: 0.7 + flash * 1.2,
      glowColor: seedAccent().from,
      alpha: fade,
      maxWidth: 70 * U,
    });
    return active;
  }

  // BOARD ///////////////////////////////////////////////////////////////////

  function drawBoard(now, random) {
    // Cards are solid matter: a power cut only dims them a little.
    painter.power(cardPower());
    let active = false;
    let wakeAt = null;
    const cards = state.cards || [];
    const idle = state.phase === "idle" && state.plusIndex == null;
    const gameOver = state.phase === "gameOver";
    const dim =
      gameOver && !reduced()
        ? 0.6 * ease.outCubic(progress(now, phaseStart, 700))
        : gameOver
          ? 0.6
          : 0;
    if (gameOver && dim < 0.6) active = true;

    painter.rect(WELL.x, WELL.y, WELL.w, WELL.h, ACCENT.well, {
      bottom: [0.03, 0.06, 0.13],
      radius: WELL.radius,
    });
    painter.rect(WELL.x, WELL.y, WELL.w, 4 * U, [0, 0, 0], {
      alpha: 0.55,
      bottomAlpha: 0,
      radius: WELL.radius,
    });
    for (let x = 0; x < 6; x++)
      for (let y = 0; y < 6; y++) {
        const p = cellPosition(x, y);
        painter.rect(p.x, p.y, BOARD.tile, BOARD.tile, [0.06, 0.1, 0.2], {
          alpha: 0.55,
          bottom: [0.03, 0.06, 0.13],
          radius: BOARD.radius,
        });
      }

    // Crosshair sliders, reinterpreted as a charge: they exist only while a
    // move is possible. When the board settles the system recharges — beams
    // converge from the edges onto the focused tile and pulses run along them.
    const focusCell = state.hold || state.focus;
    const blinkBand = blink && blink.first && state.phase === "blink";
    reticle = null;
    if (blinkBand && band) {
      const e = now - blink.start;
      const p = bandPosition(now);
      const flicker = Math.floor(e / 100) % 2 === 0 ? 0.9 : 0.35;
      const thin = 1 - 0.98 * ease.standard(clamp((e - 400) / 400));
      const cw = BOARD.step * thin;
      const colX = BOARD.x + p.x * BOARD.step - BOARD.gap / 2;
      const rowY = BOARD.y + (5 - p.y) * BOARD.step - BOARD.gap / 2;
      painter.band(colX + (BOARD.step - cw) / 2, WELL.y, cw, WELL.h, WHITE, {
        alpha: 0.12 * flicker,
        vertical: true,
      });
      painter.band(WELL.x, rowY + (BOARD.step - cw) / 2, WELL.w, cw, WHITE, {
        alpha: 0.12 * flicker,
      });
      if (e < 800) active = true;
    }
    // Focus selector: follows the pointer at once (a stiff spring, no glide) and
    // exists only while a move is possible.
    const armed = isArmed();
    const target =
      focusCell && armed
        ? {
            x: BOARD.x + focusCell.x * BOARD.step + BOARD.tile / 2,
            y: BOARD.y + (5 - focusCell.y) * BOARD.step + BOARD.tile / 2,
          }
        : null;
    if (target) {
      if (!selOn) {
        selX.snap(target.x);
        selY.snap(target.y);
        selOn = true;
        selAt = now;
      } else {
        selX.set(target.x);
        selY.set(target.y);
      }
      selX.step(frameDt);
      selY.step(frameDt);
      const appear = motion() ? progress(now, selAt, 110) : 1;
      if (appear < 1 || !selX.settled || !selY.settled) active = true;
      reticle = {
        x: selX.value,
        y: selY.value,
        charge: ease.outBack(appear),
        armed: true,
      };
      lastReticle = reticle;
    } else {
      if (selOn) {
        selOn = false;
        firedAt = now;
      }
      if (lastReticle && motion() && now - firedAt < 150) {
        reticle = {
          ...lastReticle,
          armed: false,
          fired: progress(now, firedAt, 150),
        };
        active = true;
      }
    }

    painter.clip(WELL);
    // The card being fed (held, or just raised) is drawn last; the energy that
    // feeds it is drawn right before it: over its neighbours, under the card.
    const feed = feedIndex(now);
    const rank = (i) => (i === feed ? 2 : isFocus(cards[i]) ? 1 : 0);
    const order = cards
      .map((card, i) => i)
      .sort(
        (a, b) =>
          rank(a) - rank(b) ||
          cards[b].y - cards[a].y ||
          cards[a].x - cards[b].x,
      );
    let feedDrawn = false;
    const sheen = clusterSheens(now, idle);
    if (sheen.active) active = true;
    if (sheen.wakeAt) wakeAt = sheen.wakeAt;
    const drawn = [];
    for (const i of order) {
      const v = tileVisual(i, now, sheen.sheen.get(i), dim);
      if (!v) continue;
      if (v.w < 1 || v.h < 1 || v.digitAlpha < 0.01) {
        if (v.active) active = true;
        continue;
      }
      if (v.active) active = true;
      drawn[i] = v;
      if (i === feed) {
        // The charge is an overlay over the board and its frames (never
        // clipped by the well), yet still under the card it feeds.
        painter.clip(null);
        drawBehindParticles();
        painter.clip(WELL);
        feedDrawn = true;
      }
      if (v.angle) painter.rotate(v.angle, v.x + v.w / 2, v.y + v.h / 2);
      painter.tile(v.x, v.y, v.w, v.h, v.color, v.options);
      painter.rotate(0);
    }
    if (!feedDrawn) {
      painter.clip(null);
      drawBehindParticles();
      painter.clip(WELL);
    }
    if (remnants.length) active = true;
    drawRemnants(now);
    drawBones(now);
    particles.setWalls(
      viewport.x0 + PIXEL / 2,
      viewport.y0 + PIXEL / 2,
      viewport.x1 - PIXEL / 2,
      viewport.y1 - PIXEL / 2,
    );
    for (const i of order) {
      const v = drawn[i];
      if (!v || v.digitAlpha <= 0.02) continue;
      const cap = TYPE.tile * v.sy * v.digitScale;
      // Optical centre: the bold digits' advances carry a right bearing and
      // their ink sits low in the cap box, so centre the ink, not the box.
      const cx = v.x + v.w / 2 + DIGIT_INK.x * cap;
      const top = v.y + (v.h - cap) / 2 + DIGIT_INK.y * cap;
      if (v.angle) painter.rotate(v.angle, cx, v.y + v.h / 2);
      painter.text(v.digit, cx, top + 0.75 * U, cap, {
        align: "center",
        font: FONTS.bold,
        color: [0, 0, 0],
        alpha: 0.6 * v.digitAlpha,
        glow: 0,
        scaleX: v.sx,
        tracking: 0,
      });
      painter.text(v.digit, cx, top, cap, {
        align: "center",
        font: FONTS.bold,
        color: mix(WHITE, v.color, v.options.dim * 0.5),
        alpha: v.digitAlpha,
        glow: v.options.flash * 0.6,
        glowColor: WHITE,
        scaleX: v.sx,
        tracking: 0,
      });
      painter.rotate(0);
    }
    drawSelector(now);
    painter.clip(null);

    if (blink && motion()) {
      const e = now - blink.start;
      // After the two blinks every cluster's material starts to burn and its
      // digits are harvested.
      for (const group of blink.groups) {
        if (group.burst || e < MELT_START) continue;
        group.burst = true;
        // The slab as it stands becomes a remnant that corrodes on its own.
        const seed = (group.cx * 0.0131 + group.cy * 0.0077) % 1;
        for (const m of group.members) {
          const v = drawn[m.index];
          if (v)
            remnants.push({
              start: now,
              x: v.x,
              y: v.y,
              w: v.w,
              h: v.h,
              color: v.color,
              digit: m.value,
              options: {
                ...v.options,
                flash: 0,
                meltSeed: seed,
                meltPower: meltPower(group.value),
              },
            });
        }
        harvest(group, now);
      }
      blink.burst = blink.groups.every((group) => group.burst);
      if (!blink.reacted && blink.groups.some((group) => group.burst)) {
        blink.reacted = true;
        // Global response to the match event: scaled by its size and chain
        // depth, varied by its shape — never by which digits matched.
        const tiles = blink.byIndex.size;
        const groupsN = blink.groups.length;
        const chain = blink.chain ?? 0;
        const cx =
          blink.groups.reduce(
            (sum, group) => sum + group.cx * group.members.length,
            0,
          ) / tiles;
        const cy =
          blink.groups.reduce(
            (sum, group) => sum + group.cy * group.members.length,
            0,
          ) / tiles;
        const magnitude = Math.min(
          0.5 + tiles * 0.09 + groupsN * 0.2 + chain * 0.18,
          2.6,
        );
        rings.push({
          x: cx,
          y: cy,
          start: now,
          duration: 600 + 70 * tiles,
          radius: BOARD.tile * (1.3 + magnitude * 1.4),
          strength: magnitude,
        });
        if (groupsN > 1 || chain > 1)
          rings.push({
            x: cx,
            y: cy,
            start: now + 110,
            duration: 900 + 60 * tiles,
            radius: BOARD.tile * (2 + magnitude * 2),
            strength: magnitude * 0.6,
          });
        kickPulse(0.2 + magnitude * 0.3);
        bonuses(now, groupsN, chain);
        camX.kick((cx - VIEW.width / 2) * 0.5 * magnitude);
        camY.kick((cy - VIEW.height / 2) * 0.5 * magnitude);
        camZoom.kick(0.12 + 0.06 * chain + 0.04 * groupsN);
        kickShake(0.5 + magnitude * 0.9);
        const cell =
          Math.round(cx / BOARD.step) * 7 + Math.round(cy / BOARD.step) * 13;
        reaction = {
          start: now,
          duration: 1100 + 70 * tiles,
          x: cx,
          y: cy,
          angle:
            (((cell * 37 + groupsN * 53 + chain * 97) % 360) * Math.PI) / 180,
          frequency: 1 + ((tiles + chain) % 3),
          twist: (chain + groupsN) % 2 ? 1 : -1,
          amplitude: Math.min(0.5 + magnitude * 0.55, 1.9),
        };
      }
    } else if (blink && !blink.burst && now - blink.start >= MELT_START)
      blink.burst = true;
    if (blink && now - blink.start < 900) active = true;
    if (blink?.preview && now - blink.start >= 1000) blink = null;
    painter.power(cabinetPower);
    return { active, wakeAt };
  }

  /**
   * Corroding slabs: the material is eaten away (the card shader's corrosion)
   * while the white bone of each digit stands, until its hologram takes over.
   */
  function drawRemnants(now) {
    for (let i = remnants.length - 1; i >= 0; i--) {
      const r = remnants[i];
      const t = (now - r.start) / CORRODE_MS;
      if (t >= 1) {
        remnants.splice(i, 1);
        continue;
      }
      painter.tile(r.x, r.y, r.w, r.h, r.color, {
        ...r.options,
        melt: Math.max(t, 0.001),
      });
    }
  }

  /** The white bone of each eaten card's digit, until its hologram takes over. */
  function drawBones(now) {
    for (const r of remnants) {
      const bone = 1 - clamp((now - r.start - BONE_MS) / 120);
      if (bone <= 0) continue;
      const cap = TYPE.tile;
      const cx = r.x + r.w / 2 + DIGIT_INK.x * cap;
      const top = r.y + (r.h - cap) / 2 + DIGIT_INK.y * cap;
      painter.text(r.digit, cx, top + 0.75 * U, cap, {
        align: "center",
        font: FONTS.bold,
        color: [0, 0, 0],
        alpha: 0.6 * bone * (1 - clamp((now - r.start) / (BONE_MS * 0.6))),
        glow: 0,
        tracking: 0,
      });
      painter.text(r.digit, cx, top, cap, {
        align: "center",
        font: FONTS.bold,
        color: WHITE,
        alpha: bone,
        glow: 0.2,
        glowColor: WHITE,
        tracking: 0,
      });
    }
  }

  function motion() {
    return !reduced();
  }

  function isFocus(card) {
    const f = state.focus;
    return Boolean(f && f.x === card.x && f.y === card.y);
  }

  /** Index of the card currently being fed with energy, or -1. */
  function feedIndex(now) {
    const cards = state.cards || [];
    const cell = state.hold;
    if (cell) return cards.findIndex((c) => c.x === cell.x && c.y === cell.y);
    if (state.plusIndex != null) return state.plusIndex;
    if (now < previewFeedUntil) return previewFeed;
    return -1;
  }

  /** The smallest box holding every `[x, y, w, h]` box given. */
  function unionBox(boxes) {
    const x0 = Math.min(...boxes.map((b) => b[0]));
    const y0 = Math.min(...boxes.map((b) => b[1]));
    const x1 = Math.max(...boxes.map((b) => b[0] + b[2]));
    const y1 = Math.max(...boxes.map((b) => b[1] + b[3]));
    return [x0, y0, x1 - x0, y1 - y0];
  }

  /** Fused slabs (connected equal neighbours), memoized per board snapshot. */
  function clusterGroups() {
    const cards = state.cards || [];
    if (groupsFor === cards) return groups;
    groupsFor = cards;
    groups = [];
    groupOf = new Map();
    const at = new Map(cards.map((card, i) => [card.x * 16 + card.y, i]));
    cellAt = at;
    const seen = new Set();
    cards.forEach((card, start) => {
      if (seen.has(start)) return;
      const members = [];
      const queue = [start];
      seen.add(start);
      while (queue.length) {
        const i = queue.pop();
        const c = cards[i];
        members.push(i);
        const next = [
          c.cluster?.top && at.get(c.x * 16 + c.y + 1),
          c.cluster?.right && at.get((c.x + 1) * 16 + c.y),
          c.cluster?.bottom && at.get(c.x * 16 + c.y - 1),
          c.cluster?.left && at.get((c.x - 1) * 16 + c.y),
        ];
        for (const j of next)
          if (j !== undefined && j !== false && !seen.has(j)) {
            seen.add(j);
            queue.push(j);
          }
      }
      const cols = members.map((i) => cards[i].x);
      const rows = members.map((i) => cards[i].y);
      const minX = Math.min(...cols);
      const maxX = Math.max(...cols);
      const minY = Math.min(...rows);
      const maxY = Math.max(...rows);
      const group = {
        members,
        value: card.value,
        key: members
          .slice()
          .sort((a, b) => a - b)
          .join(","),
        // Whole-slab box in view units: shading runs across it as one body.
        box: [
          BOARD.x + minX * BOARD.step,
          BOARD.y + (5 - maxY) * BOARD.step,
          (maxX - minX) * BOARD.step + BOARD.tile,
          (maxY - minY) * BOARD.step + BOARD.tile,
        ],
      };
      groups.push(group);
      for (const i of members) groupOf.set(i, group);
    });
    return groups;
  }

  /**
   * Hover sheen — one wave on three levels: it runs across the fused slab as one
   * body (identity), it answers the pointer (feedback), and it is quicker the
   * nearer the group is to its match size (readiness). A lone card gets the
   * same wave; it simply crosses one card, while a cluster's is more visible.
   * Part of the labelled "cluster hints" option.
   */
  function clusterSheens(now, idle) {
    const sheen = new Map();
    const focus = state.focus;
    if (
      !idle ||
      state.paused ||
      !state.cluster ||
      reduced() ||
      !focus ||
      state.phase === "gameOver"
    ) {
      hoverSheen = null;
      return { sheen };
    }
    const cards = state.cards || [];
    const index = cards.findIndex((c) => c.x === focus.x && c.y === focus.y);
    clusterGroups();
    const group = groupOf.get(index);
    if (!group) return { sheen };
    if (hoverSheen?.key !== group.key)
      hoverSheen = { key: group.key, start: now };
    const readiness =
      group.value > 0 ? Math.min(group.members.length / group.value, 1) : 0.2;
    const duration = 1100 - 400 * readiness + 110 * group.members.length;
    const since = now - hoverSheen.start;
    let active = false;
    if (since < duration) {
      active = true;
      // One value for the whole slab: the shader runs the band across its box.
      const value = -0.35 + ease.inOutSine(since / duration) * 1.7;
      for (const i of group.members) sheen.set(i, value);
    }
    return { sheen, active, wakeAt: null };
  }

  function tileVisual(i, now, sheenT, dim) {
    const card = state.cards[i];
    const tile = tiles[i];
    if (!card || !tile) return null;
    let active = false;
    const t = tile.track;
    const pos = tilePosition(tile, now);
    const moving = now < t.start + t.duration;
    if (t.duration > 0 && now < t.start + t.duration) active = true;
    if (t.start > now) active = true;
    if (t.land && !t.landed && now >= t.start + t.duration) {
      sound("land", { rate: 0.9 + Math.random() * 0.25 });
      t.landed = true;
      tile.land = now;
      if (motion() && pos.y > WELL.y)
        dust(pos.x, pos.y + BOARD.tile, DIGITS[card.value]);
    }
    let x = pos.x;
    let y = pos.y;
    let w = BOARD.tile;
    let h = BOARD.tile;
    let sx = 1;
    let sy = 1;
    let shade = 0;
    let flash = 0;
    let alpha = 1;
    let value = card.value;
    if (tile.reveal) {
      // A generation flashes in: hot for an instant, snapping into place.
      const k = progress(now, tile.reveal.start, tile.reveal.duration);
      if (k < 1) {
        active = true;
        const s = 0.94 + 0.06 * ease.outCubic(k);
        sx *= s;
        sy *= s;
        flash = Math.max(flash, 0.75 * (1 - k));
      } else tile.reveal = null;
    }
    if (tile.land != null) {
      const k = progress(now, tile.land, 220);
      if (k < 1) {
        active = true;
        const squash = Math.sin(Math.PI * k) * (1 - k) * 0.16;
        sy *= 1 - squash;
        sx *= 1 + squash * 0.6;
      } else tile.land = null;
    }
    if (tile.pop != null) {
      const k = progress(now, tile.pop, 260);
      if (k < 1) {
        active = true;
        const s = 1 + 0.14 * Math.sin(Math.PI * k) * (1 - k);
        sx *= s;
        sy *= s;
        flash = Math.max(flash, 0.5 * (1 - k));
      } else tile.pop = null;
    }
    if (tile.flip) {
      const k = progress(now, tile.flip.start, FLIP_MS);
      const angle = Math.PI * ease.inOutCubic(k);
      sx *= Math.max(Math.abs(Math.cos(angle)), 0.02);
      shade = 0.4 * Math.sin(angle);
      value = k < 0.5 ? tile.flip.from : tile.flip.to;
      if (k < 1) active = true;
      else if (card.value === tile.flip.to || state.plusIndex !== i)
        tile.flip = null;
    }
    const hit =
      blink && (state.phase === "blink" || blink.preview)
        ? blink.byIndex.get(i)
        : null;
    const matched = Boolean(hit);
    let angle = 0;
    let digitAlpha = 1;
    if (matched) {
      const e = now - blink.start;
      // Classic rhythm first: two white blinks in 400 ms. Then the slab is
      // handed over to its corroding remnant (see drawRemnants).
      if (e < MELT_START || !motion())
        flash = Math.floor(e / 100) % 2 === 0 ? 0.85 : 0.3;
      else if (hit.group.burst) alpha = digitAlpha = 0;
      if (!motion()) {
        x = pos.x;
        y = pos.y;
        sx = sy = 1;
        flash = 0.35;
      }
    }
    const focus =
      isFocus(card) && state.phase === "idle" && state.plusIndex == null
        ? 1
        : 0;
    const holding =
      state.hold && state.hold.x === card.x && state.hold.y === card.y;
    const hold = holding
      ? motion()
        ? ease.outCubic(progress(now, holdStart, HOLD_MS))
        : 1
      : 0;
    if (holding && hold < 1) {
      active = true;
      const c = { x: x + w / 2, y: y + h / 2 };
      if (motion()) {
        // The charge gathers: streaks pour in from a wide ring, denser as the
        // hold completes.
        // Raising the same card again and again is a rhythm: each repeat
        // gathers a denser charge (the sound climbs a step with it).
        const repeat = plusStreak.peek(`${card.x}:${card.y}`, now);
        const rate = (0.5 + hold) * (1 + 0.3 * Math.min(repeat, 6));
        const count = Math.floor(rate) + (Math.random() < rate % 1 ? 1 : 0);
        for (let n = 0; n < count; n++) {
          const a = rand(0, Math.PI * 2);
          const r = rand(120, 190);
          particles.emit({
            x: c.x + Math.cos(a) * r,
            y: c.y + Math.sin(a) * r,
            behavior: BEHAVIOR.homing,
            tx: c.x,
            ty: c.y,
            life: 0.38,
            size: 10,
            stretch: 0.03,
            color: mix(DIGITS[card.value], WHITE, 0.5),
            glow: 2,
            behind: true,
          });
        }
      }
    }
    const lift = focus && motion() ? 1.03 : 1;
    sx *= lift;
    sy *= lift;
    w *= sx;
    h *= sy;
    x += (BOARD.tile - w) / 2;
    y += tile.land != null ? BOARD.tile - h : (BOARD.tile - h) / 2;

    // A matched cluster stays one slab: it burns as one body.
    const radii = clusterRadii(card, i, state.plusIndex === i || tile.flip);
    // Fusion is liquid. Merging, the edges reach out first and the corners square
    // after, so a neck forms and widens; parting, the neck pinches first and the
    // bodies then pull apart. Steps are clamped so a pause never makes a jump.
    const dt = clamp(now - (tile.easedAt ?? now), 0, 100);
    tile.easedAt = now;
    const approach = (from, to, ms) =>
      from + (to - from) * (1 - Math.exp(-dt / ms));
    for (let r = 0; r < 4; r++) {
      const diff = radii[r] - tile.radii[r];
      if (Math.abs(diff) > 0.05 && motion()) {
        tile.radii[r] = approach(tile.radii[r], radii[r], diff < 0 ? 150 : 55);
        active = true;
      } else tile.radii[r] = radii[r];
    }

    const sheen = sheenT ?? -2;
    clusterGroups();
    const joins = joinFlags(
      card,
      Boolean(tile.reveal) ||
        state.plusIndex === i ||
        tile.flip ||
        moving ||
        tile.pop != null ||
        tile.land != null,
    );
    // Snap the animated box to the card-pixel grid of its own cell.
    if (!reduced()) {
      const cx = x + w / 2;
      const cy = y + h / 2;
      w = Math.round(w / (2 * PIXEL)) * 2 * PIXEL;
      h = Math.round(h / (2 * PIXEL)) * 2 * PIXEL;
      x = snap(cx - w / 2, t.tx);
      y = snap(cy - h / 2, t.ty);
    }
    // Fusing and parting are heard once per change of the card's joins.
    if (motion() && tile.joinBits !== undefined && joins !== tile.joinBits) {
      if (joins & ~tile.joinBits)
        sound("fuse", { rate: 0.9 + Math.random() * 0.2 });
      else sound("part", { rate: 0.9 + Math.random() * 0.2 });
    }
    tile.joinBits = joins;
    for (let s = 0; s < 4; s++) {
      const target = joins & (1 << s) ? 1 : 0;
      const diff = target - tile.join[s];
      if (Math.abs(diff) > 0.004 && motion()) {
        tile.join[s] = approach(tile.join[s], target, diff > 0 ? 110 : 150);
        active = true;
      } else tile.join[s] = target;
    }
    // Charging draws the digit in with the hold; it stays drawn in while the
    // plus turns the card, then settles. Released early, it eases straight
    // back. The change is linear over the hold, from touch to firing.
    const charged = state.plusIndex === i || tile.flip;
    const drawIn = holding
      ? motion()
        ? progress(now, holdStart, HOLD_MS)
        : 1
      : 0;
    const growTarget = holding ? drawIn : charged ? 1 : 0;
    if (Math.abs(growTarget - tile.grow) > 0.003 && motion()) {
      tile.grow = holding
        ? growTarget
        : approach(tile.grow, growTarget, growTarget > tile.grow ? 60 : 90);
      active = true;
    } else tile.grow = growTarget;
    const fused = Math.max(...tile.join) > 0;
    const group = joins ? groupOf.get(i) : null;
    let slab;
    if (group) {
      let shared = slabs.get(group.key);
      if (!shared) {
        // A new slab grows out of the boxes its members showed until now.
        const prior = group.members.map((m) => tiles[m]?.shown).filter(Boolean);
        shared = {
          box: prior.length && motion() ? unionBox(prior) : [...group.box],
          at: now,
        };
        slabs.set(group.key, shared);
        for (const [key, other] of slabs)
          if (other.at < now - 1000) slabs.delete(key);
      }
      if (shared.at !== now) {
        const step = clamp(now - shared.at, 0, 100);
        shared.box = shared.box.map(
          (value, k) =>
            value + (group.box[k] - value) * (1 - Math.exp(-step / 90)),
        );
        shared.at = now;
      }
      if (shared.box.some((value, k) => Math.abs(value - group.box[k]) > 0.2))
        active = true;
      else shared.box = [...group.box];
      slab = shared.box;
      tile.rel = [slab[0] - x, slab[1] - y, slab[2], slab[3]];
    } else {
      // Parting: the tile's own shading box returns from the slab it left.
      const own = [0, 0, w, h];
      if (!tile.rel || !motion() || !fused) tile.rel = own;
      else
        tile.rel = tile.rel.map((value, k) => {
          const next = approach(value, own[k], 150);
          if (Math.abs(next - own[k]) > 0.2) active = true;
          else return own[k];
          return next;
        });
      slab = [x + tile.rel[0], y + tile.rel[1], tile.rel[2], tile.rel[3]];
    }
    tile.shown = slab;
    return {
      x,
      y,
      w,
      h,
      sx,
      sy,
      angle,
      active,
      joinBits: joins,
      // Charging draws the digit in a little (the energy compresses it).
      digitScale: 1 - 0.1 * tile.grow,
      digit: value,
      color: DIGITS[value] || WHITE,
      digitAlpha: alpha * digitAlpha,
      rest:
        (!active && !matched && !tile.flip && t.duration === 0) ||
        (!active && !matched && !tile.flip),
      options: {
        alpha,
        flash,
        hold,
        // The card itself is never lit by focus: the corner brackets do that.
        diag: fused ? diagFlags(card, i) : 0,
        shade,
        sheen,
        dim,
        radii: [...tile.radii],
        margin: 3 * U,
        joins: [...tile.join],
        // Fused tiles shade in slab space so overlapping quads agree exactly;
        // a lone tile's slab is itself, so the gradient grows as slabs form.
        cluster: fused ? slab : [0, 0, 0, 0],
      },
    };
  }

  /**
   * Concave corners: both adjacent sides fused but the diagonal cell is not part
   * of the slab (TL 1, TR 2, BR 4, BL 8). The shader carves that empty cell out.
   */
  function diagFlags(card, i) {
    const c = card.cluster;
    if (!c) return 0;
    const own = groupOf.get(i);
    const outside = (dx, dy) =>
      groupOf.get(cellAt.get((card.x + dx) * 16 + card.y + dy)) !== own;
    return (
      (c.top && c.left && outside(-1, 1) ? 1 : 0) |
      (c.top && c.right && outside(1, 1) ? 2 : 0) |
      (c.bottom && c.right && outside(1, -1) ? 4 : 0) |
      (c.bottom && c.left && outside(-1, -1) ? 8 : 0)
    );
  }

  /** Sides fused with equal neighbors: top 1, right 2, bottom 4, left 8. */
  function joinFlags(card, plain) {
    if (!state.cluster || !card.cluster || plain) return 0;
    const { top, right, bottom, left } = card.cluster;
    return (top ? 1 : 0) | (right ? 2 : 0) | (bottom ? 4 : 0) | (left ? 8 : 0);
  }

  /** [top-left, top-right, bottom-right chamfer, bottom-left] in view px. */
  function clusterRadii(card, i, plain) {
    const r = ROUND;
    if (!state.cluster || !card.cluster || plain) return [r, r, CHAMFER, r];
    const { top, right, bottom, left } = card.cluster;
    return [
      top || left ? SQUARE : r,
      top || right ? SQUARE : r,
      bottom || right ? SQUARE : CHAMFER,
      bottom || left ? SQUARE : r,
    ];
  }

  function dust(x, y, color) {
    for (let k = 0; k < 6; k++) {
      const side = k % 2 ? 1 : -1;
      particles.emit({
        x: x + (side > 0 ? BOARD.tile : 0) + rand(-6, 6),
        y: y - rand(2, 8),
        vx: side * rand(120, 320),
        vy: rand(-180, -40),
        gravity: 900,
        drag: 4,
        life: rand(0.25, 0.45),
        size: rand(4, 7),
        color: mix(color, WHITE, 0.4),
        glow: 1.2,
        shape: SHAPE.pixel,
      });
    }
  }

  // ENERGY PANEL ////////////////////////////////////////////////////////////

  /** Overflow colour: a flowing rainbow (static when motion is reduced). */
  function rainbow(now, offset = 0) {
    const hue = ((((reduced() ? 0 : now / 12) + offset) % 360) + 360) % 360;
    return hsl(hue, 0.85, 0.62);
  }

  function drawEnergy(now, random) {
    let active = false;
    let wakeAt = null;
    const real = state.energy?.value ?? 0;
    if (escrow > 0) active = true;
    // A new world boots the meter: it charges up as the board materializes.
    const boot =
      revealAt == null || reduced()
        ? 1
        : ease.inOutCubic(clamp((now - revealAt - 180) / 820));
    if (boot < 1) active = true;
    else revealAt = null;
    // Gains fill in smoothly (a refund arriving eases the meter up); losses
    // show at once, since the core already drains them step by step.
    const target = shownEnergy();
    const step = clamp(now - (meterAt ?? now), 0, 100);
    meterAt = now;
    if (meterValue === null || reduced() || target <= meterValue)
      meterValue = target;
    else {
      meterValue += (target - meterValue) * (1 - Math.exp(-step / 110));
      if (target - meterValue < 0.05) meterValue = target;
      else active = true;
    }
    const value = meterValue * boot;
    const low = real < 20 && state.phase === "idle";
    const extra = value > 100;
    let level = 1;
    if (low && motion() && !brownout) {
      // After the table-wide brownout, the energy block alone keeps glitching
      // at seeded, irregular moments (the classic flick, made generative).
      if (!glitch && now >= nextGlitch)
        glitch = {
          start: now,
          pattern: flickerPattern(
            powerRandom,
            3 + Math.floor(powerRandom() * 4),
            [30, 110],
            0.05,
          ),
        };
      if (glitch) {
        const l = patternLevel(glitch.pattern, now - glitch.start);
        if (l === null) {
          glitch = null;
          nextGlitch = now + 1800 + powerRandom() * 4200;
        } else {
          level = l;
          active = true;
        }
      }
      if (!glitch) wakeAt = Math.max(nextGlitch, now + 16);
    }
    energyPower = level;
    const base = low ? ACCENT.red : extra ? rainbow(now) : seedAccent().from;
    const glow = 0.8 + clamp(meterGlow.value * 0.05, 0, 1.5);
    const flicker = 0.1 + 0.9 * level;
    const out = outStart != null;
    const outT = out ? now - outStart : 0;
    if (out && outT < 900) active = true;
    // Out of energy the meter simply powers down: sections and value dim, and
    // nothing else takes their place (the game-over screen says it).
    // The cells themselves stay: an empty meter is still a meter.
    const meterFade = 1;
    const powerMs = animated() ? 800 : 300;
    const powerDown = out
      ? 1 - 0.72 * ease.inOutSine(clamp(outT / powerMs))
      : 1;

    // Overflow is shown by the meter itself (rainbow sections flowing); a slow
    // light sweeps across the overflow, no particles.
    const overflowEnd = extra
      ? METER.x + Math.min((value - 100) / SECTION, METER.count) * METER.step
      : 0;
    if (extra && motion()) active = true;
    // The meter's contents are energy, projected: the hologram layer keeps
    // them as bright as every other projection. The block itself is matter.
    painter.layer("holo");
    // An animation trick for contrast: above 100 the full base meter steps
    // back (dimmed, its glow cut), so the overflow over it reads as a blaze.
    const surge = extra ? (motion() ? clamp(overload.value) : 1) : 0;
    // One bolt per full section: one bolt, one move.
    const bolt = (s, full) => {
      const shown = clamp((full - 0.97) / 0.03) * flicker * meterFade;
      if (shown <= 0) return;
      const h = METER.h * 0.8;
      const w = h * 0.62;
      painter.bolt(
        METER.x + s * METER.step + (METER.face - w) / 2,
        METER.y + (METER.h - h) / 2,
        w,
        h,
        // Near-black ink at full strength: the clearest mark on a lit cell.
        [0.01, 0.015, 0.04],
        { ink: true, alpha: shown },
      );
    };
    // The base meter with its bolts…
    for (let s = 0; s < METER.count; s++) {
      const fill = clamp((Math.min(value, 100) - s * SECTION) / SECTION);
      // Energy is light: the fill is lifted toward white (never a dark tone
      // of the seed), with only a gentle rise across the sections.
      const lit = brighten(seedAccent().from);
      const tone = low
        ? ACCENT.red
        : mix(scale(lit, 0.88), lit, s / (METER.count - 1));
      painter.segment(
        METER.x + s * METER.step,
        METER.y,
        METER.face,
        METER.h,
        mix(tone, scale(tone, 0.65), surge),
        {
          fill,
          skew: METER.skew,
          glow: glow * fill * (1 - 0.4 * surge),
          alpha: flicker * meterFade,
        },
      );
      // (A base bolt under a full overflow section is covered whole.)
      const covered = extra && value - 100 >= (s + 1) * SECTION;
      if (!covered) bolt(s, fill);
    }
    // …and the overflow as a layer over it: it covers the base bolts, and
    // carries its own bolts where its sections are full.
    if (extra)
      for (let s = 0; s < METER.count; s++) {
        const over = clamp((value - 100 - s * SECTION) / SECTION);
        if (over <= 0) continue;
        painter.segment(
          METER.x + s * METER.step,
          METER.y,
          METER.face,
          METER.h,
          rainbow(now, s * 34),
          {
            fill: over,
            skew: METER.skew,
            glow: glow * 2.2,
            emptyAlpha: 0,
            iridescent: true,
          },
        );
        bolt(s, over);
      }
    if (extra && motion()) {
      const k = (now % 1400) / 1400;
      const sweepX = lerp(METER.x - METER.face, overflowEnd + METER.face, k);
      painter.light(sweepX, METER.y + METER.h / 2, METER.h * 0.9, WHITE, {
        alpha: 0.9 * Math.sin(Math.PI * k),
        angle: Math.PI / 2 + 0.2,
        length: METER.h * 1.6,
      });
    }

    const cap = VALUE_CAP;
    const y = ENERGY.y + (ENERGY.h - cap) / 2;
    {
      // Taking a refund in, the value swells for a moment, like the score.
      const swell = clamp(energyPulse.value * 0.012, 0, 0.1);
      const vcap = cap * (1 + swell);
      const vy = ENERGY.y + (ENERGY.h - vcap) / 2;
      const right = inkRight(vcap);
      // Always three digits: leading zeros are shown, pale.
      const digits = String(Math.max(0, Math.round(value))).padStart(3, "0");
      const lead = Math.min(
        digits.search(/[1-9]/) === -1 ? 2 : digits.search(/[1-9]/),
        2,
      );
      const font = ENERGY_TYPE;
      const rest = digits.slice(lead);
      const restW = painter.measure(rest, vcap, font);
      const color = low ? ACCENT.red : extra ? rainbow(now, 120) : WHITE;
      if (lead > 0)
        painter.text(
          digits.slice(0, lead),
          right - restW - vcap * 0.04,
          vy,
          vcap,
          {
            align: "right",
            ...font,
            color,
            glowColor: base,
            glow: glow * 0.4,
            alpha: flicker * 0.28,
          },
        );
      painter.text(rest, right, vy, vcap, {
        align: "right",
        ...font,
        color,
        glowColor: base,
        glow: glow * powerDown,
        alpha: flicker * powerDown,
      });
    }
    if (delta && !out) {
      // The move's net energy: just a signed number, outside the machine.
      // With room to the right it sits on the meter's own line; on a phone it
      // sits below, ending on the body column's right line.
      const e = now - delta.start;
      const k = reduced()
        ? 1
        : ease.outCubic(clamp(e / 160)) *
          (1 - ease.inOutSine(clamp((e - 1500) / 450)));
      if (e > 1950) delta = null;
      else {
        active = true;
        const size = VALUE_CAP;
        const font = ENERGY_TYPE;
        const width = painter.measure(delta.text, size, font);
        const edge = ENERGY.x + ENERGY.w;
        const beside = viewport.x1 - edge >= width + 8 * U;
        painter.text(
          delta.text,
          beside ? edge + 5 * U : inkRight(size),
          beside
            ? y + (cap - size) / 2
            : Math.min(ENERGY.y + ENERGY.h + 5 * U, viewport.y1 - size - U),
          size,
          {
            ...font,
            align: beside ? "left" : "right",
            color: delta.text[0] === "-" ? ACCENT.red : seedAccent().from,
            glow: 0.8,
            alpha: k * flicker,
          },
        );
      }
    }
    if (low && !motion()) active = active || false;
    painter.layer("world");
    return { active, wakeAt };
  }

  /** The aiming projection: brackets snap onto the target, a rune ring turns. */
  /**
   * Focus selector: four 3D corner brackets wrapping the hovered card slightly
   * above it. They exist only while a move is possible, snap on as the system
   * recharges, tighten while holding, and spring off when the move fires.
   */
  function drawSelector(now) {
    if (!reticle) return;
    const { x, y, charge } = reticle;
    const fired = reticle.fired ?? 0;
    const holding = state.hold && reticle.armed;
    const hold = holding ? ease.outCubic(progress(now, holdStart, HOLD_MS)) : 0;
    const alpha = reticle.armed ? clamp(charge) : 1 - fired;
    const pull = reticle.armed ? charge : 1;
    const half = BOARD.tile / 2;
    // Compact corners whose stroke straddles the card edge: half of its
    // thickness over the card, half hanging outside.
    const arm = 5 * U;
    const t = 1.5 * U;
    const d = snap(
      half + t / 2 + 3 * U * (1 - pull) - hold * U + fired * 4 * U,
    );
    const lift = (1 - hold) * U;
    const face = mix(WHITE, seedAccent().from, 0.25 + 0.5 * hold);
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      const cx = x + sx * d;
      const cy = y + sy * d;
      // Each corner: horizontal and vertical arm, shadow first, then the lit body.
      const bars = [
        [sx < 0 ? cx : cx - arm, sy < 0 ? cy : cy - t, arm, t],
        [sx < 0 ? cx : cx - t, sy < 0 ? cy : cy - arm, t, arm],
      ];
      for (const [bx, by, bw, bh] of bars)
        painter.rect(bx + lift * 0.6, by + lift, bw, bh, [0, 0, 0], {
          alpha: 0.5 * alpha,
          radius: U / 2,
        });
      for (const [bx, by, bw, bh] of bars) {
        painter.rect(bx, by, bw, bh, face, {
          alpha,
          bottom: scale(face, 0.62),
          bottomAlpha: alpha,
          radius: U / 2,
        });
        painter.rect(bx, by, bw, Math.min(bh, U / 2), WHITE, {
          alpha: 0.7 * alpha,
          radius: U / 4,
          additive: true,
        });
      }
    }
  }

  /** Holographic projections: numbers with an explicit caption, no physics contact. */
  function drawPopups(now) {
    const dt = 1 / 60;
    for (let i = popups.length - 1; i >= 0; i--) {
      const p = popups[i];
      const age = (now - p.start) / 1000;
      if (age < 0) continue;
      const pop = ease.outCubic(clamp(age / 0.16));
      let fade = 1;
      let flown = 0;
      if (p.to) {
        // A courier: it holds for a beat where the match was, then
        // accelerates along an arc into its target and is taken in.
        const reach = Math.hypot(p.to.x - p.x0, p.to.y - p.y0);
        const flight = p.path
          ? 0.3 + p.path.length / 3600
          : 0.34 + reach / 4200;
        const k = clamp((age - p.hold) / flight);
        flown = k;
        if (k >= 1) {
          popups.splice(i, 1);
          deliver(p.energy);
          meterGlow.kick(8);
          energyPulse.kick(Math.min(5 + p.energy * 0.4, 14));
          sound(
            "energy",
            p.note == null
              ? { rate: 0.9 + Math.random() * 0.3 }
              : { degree: p.note, volume: 1.5 },
          );
          continue;
        }
        const e = ease.inCubic(k);
        if (p.path) {
          // A harvested digit stays exactly where it stood until it flies,
          // then homes in along its curve.
          const at = bezier(p.path, e);
          p.x = at.x;
          p.y = at.y;
        } else {
          const lift =
            -3 * U * ease.outCubic(clamp(age / Math.max(p.hold, 0.01)));
          // The arc bows outward (up and to the side it started on).
          const bow = Math.sin(Math.PI * e) * reach * 0.12;
          p.x = lerp(p.x0, p.to.x, e) - bow * 0.5;
          p.y = lerp(p.y0 + lift, p.to.y, e) - bow;
        }
      } else {
        if (age > p.life) {
          popups.splice(i, 1);
          continue;
        }
        // Fixed-step integration keeps the arc identical at any frame rate.
        while ((p.t ?? 0) < age) {
          p.vy += p.gravity * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.angle += p.spin * dt;
          p.t = (p.t ?? 0) + dt;
        }
        // Smooth and brief: a short ease-in, no flicker and no overshoot, then
        // a long eased fade.
        const fadeT = clamp((age - p.life * 0.35) / (p.life * 0.65));
        fade = 1 - fadeT * fadeT * (3 - 2 * fadeT);
      }
      // Energy numbers only fade in (other floating numbers swell in). A
      // harvested digit leaves at its card size and shrinks in flight into the
      // energy type, arriving as the value's own size.
      const cap = p.capTo
        ? lerp(p.cap, p.capTo, ease.inOutCubic(flown))
        : p.energy
          ? p.cap
          : p.cap * (0.75 + 0.25 * pop);
      const type = p.energy ? ENERGY_TYPE : { font: FONTS.bold };
      const alpha = fade * pop;
      const color = p.holo > 1 ? p.color : mix(p.color, WHITE, 0.3);
      if (p.clamp) {
        // Readable numbers stay on screen: on phones the edge holds them.
        const half = p.cap * 2.2;
        p.x = Math.min(Math.max(p.x, viewport.x0 + half), viewport.x1 - half);
        p.y = Math.max(p.y, viewport.y0 + p.cap);
      }
      // The number alone (the bolt is never a unit sign), centred.
      const textW = painter.measure(p.text, cap, type);
      // Offsets snap to the hidden grid; the number starts exactly in place.
      const px = p.x0 + snap(p.x - p.x0);
      const py = p.y0 + snap(p.y - p.y0);
      const left = px - textW / 2;
      const tx = left;
      painter.rotate(p.angle, px, py);
      // A soft dark plate behind the projection keeps it legible over cards
      // (a harvested digit gains it as it leaves its burning card).
      const plate = p.capTo ? clamp(flown * 4) : 1;
      painter.rect(
        left - cap * 0.35,
        py - cap * 0.95,
        textW + cap * 0.7,
        cap * 1.9,
        [0, 0, 0],
        {
          alpha: 0.42 * alpha * plate,
          radius: cap * 0.5,
          feather: cap * 0.45,
        },
      );
      painter.text(p.text, tx - 2, py - cap / 2, cap, {
        ...type,
        color: [1, 0.2, 0.4],
        alpha: 0.22 * alpha,
        glow: 0,
        holo: 1,
      });
      painter.text(p.text, tx + 2, py - cap / 2, cap, {
        ...type,
        color: [0.2, 0.6, 1],
        alpha: 0.22 * alpha,
        glow: 0,
        holo: 1,
      });
      painter.text(p.text, tx, py - cap / 2, cap, {
        ...type,
        color,
        glowColor: p.glowColor,
        glow: p.holo > 1 ? 1.6 : 1,
        alpha,
        holo: p.holo,
      });
      painter.rotate(0);
    }
  }

  // LIGHT ///////////////////////////////////////////////////////////////////

  function drawParticle(
    x,
    y,
    size,
    angle,
    length,
    r,
    g,
    b,
    alpha,
    shape,
    phase,
  ) {
    if (shape === SHAPE.pixel) {
      // Dust and sparks are chips of plastic, one crisp square each.
      const quad = size / 0.94;
      return painter.light(x, y, quad, [r, g, b], {
        alpha,
        angle,
        length: quad,
        square: 3,
        phase,
      });
    }
    // Energy streaks are crisp rectangles exactly one card pixel wide (not soft
    // dots); length follows speed, in whole card pixels.
    const flicker = 0.8 + 0.2 * Math.random();
    const pixels = Math.round(1.5 + Math.min(length / 24, 2.5));
    const unit = PIXEL * 0.55;
    painter.light(x, y, unit, mix([r, g, b], WHITE, 0.25), {
      alpha: alpha * flicker,
      angle,
      length: unit * pixels,
      square: 2,
    });
  }

  function drawBehindParticles() {
    particles.render(drawParticle, true);
  }

  function drawLights(now) {
    // Energy is light, projected on the hologram layer (bright, crisp, never
    // dimmed with the machine); card matter stays in the world.
    painter.layer("holo");
    painter.fade(holoPower());
    drawArcs(painter, arcs, now);
    painter.fade(1);
    painter.layer("world");
    // Energy is never pixels: it travels as flickering lightning streaks.
    particles.render(drawParticle, false, true);
    painter.layer("holo");
    painter.fade(holoPower());
    particles.render(drawParticle, false, false);
    painter.fade(1);
    painter.layer("world");
  }

  /** Lab: plays a digit's dissolve (1–9), "brownout", or "overload" without game state. */
  function preview(digit, now) {
    if (digit === "brownout") {
      brownout = {
        start: now,
        pattern: flickerPattern(powerRandom, 14, [40, 190], 0.02),
      };
      return;
    }
    if (digit === "overload") {
      // The lab holds the overflow for a while, so the illuminations show.
      previewOverloadUntil = now + 4000;
      return overloadBurst(now);
    }
    if (digit === "charge") {
      // A held card gathering energy: streaks feed it from behind.
      const cards = state.cards || [];
      const card = cards.find((c) => c.x === 3 && c.y === 2);
      if (card) {
        previewFeed = cards.indexOf(card);
        previewFeedUntil = now + 900;
        for (let k = 0; k < 8; k++)
          setTimeout(
            () => chargeInto(tileCenter(card), DIGITS[card.value]),
            k * 60,
          );
      }
      return;
    }
    if (digit === "bonus") {
      // Three groups at once on chain step three: links, waves, heat, synergy.
      const cards = state.cards || [];
      const picks = [
        [0, 0],
        [5, 2],
        [2, 5],
      ]
        .map(([x, y]) => cards.findIndex((c) => c.x === x && c.y === y))
        .filter((i) => i >= 0);
      const fake = cards.map((card, i) =>
        picks.includes(i) ? { ...card, value: 1 } : card,
      );
      const groups = groupMatches(picks, fake, tileCenter);
      const byIndex = new Map();
      for (const group of groups)
        for (const m of group.members) byIndex.set(m.index, { m, group });
      blink = {
        start: now,
        burst: false,
        first: false,
        groups,
        byIndex,
        intensity: 1.6,
        chain: 3,
        preview: true,
      };
      return;
    }
    const cards = state.cards || [];
    if (!cards.length || !(digit >= 1 && digit <= 9)) return;
    const at = new Map(cards.map((card, i) => [`${card.x},${card.y}`, i]));
    const picked = [];
    const queue = [[2, 2]];
    const seen = new Set(["2,2"]);
    while (queue.length && picked.length < digit) {
      const [x, y] = queue.shift();
      if (at.has(`${x},${y}`)) picked.push(at.get(`${x},${y}`));
      for (const [dx, dy] of [
        [1, 0],
        [0, 1],
        [-1, 0],
        [0, -1],
      ]) {
        const key = `${x + dx},${y + dy}`;
        if (
          x + dx < 0 ||
          x + dx > 5 ||
          y + dy < 0 ||
          y + dy > 5 ||
          seen.has(key)
        )
          continue;
        seen.add(key);
        queue.push([x + dx, y + dy]);
      }
    }
    const fake = cards.map((card, i) =>
      picked.includes(i) ? { ...card, value: digit } : card,
    );
    const groups = groupMatches(picked, fake, tileCenter);
    const byIndex = new Map();
    for (const group of groups)
      for (const m of group.members) byIndex.set(m.index, { m, group });
    blink = {
      start: now,
      burst: false,
      first: false,
      groups,
      byIndex,
      intensity: 1,
      chain: 0,
      preview: true,
    };
  }

  return {
    setState,
    frame,
    preview,
    get state() {
      return state;
    },
  };
}
