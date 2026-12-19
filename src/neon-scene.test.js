import assert from "node:assert/strict";
import { test } from "node:test";

import { PANELS } from "./neon/layout.js";
import { TYPE } from "./neon/painter.js";
import { createScene } from "./neon/scene.js";

/** A painter that draws nothing and records the meter's sections. */
function stubPainter() {
  const fills = [];
  const texts = [];
  const styles = [];
  const cells = [];
  const bolts = [];
  const frames = [];
  const target = {
    begin: () =>
      (fills.length =
        texts.length =
        styles.length =
        cells.length =
        bolts.length =
        frames.length =
          0),
    bolt: (x, y, w, h, color, options = {}) =>
      bolts.push({ x, alpha: options.alpha ?? 1 }),
    frame: (r) => frames.push({ ...r }),
    measure: (value) => String(value).length * 10,
    text: (value, x, y, cap, options = {}) => {
      texts.push(String(value));
      styles.push({
        text: String(value),
        cap,
        font: options.font,
        tracking: options.tracking,
      });
      return String(value).length * 10;
    },
    runs: () => 0,
    segment: (x, y, w, h, color, options = {}) => {
      fills.push(options.fill ?? 1);
      cells.push(options.alpha ?? 1);
    },
  };
  const painter = new Proxy(target, {
    get: (object, key) => object[key] ?? (() => 0),
  });
  // Ten sections of ten energy each.
  return {
    texts,
    cells,
    styles,
    bolts,
    frames,
    painter,
    shown: () => fills.reduce((sum, fill) => sum + fill, 0) * 10,
  };
}

function board() {
  // No equal neighbours anywhere, except a row of three 3s at the bottom left.
  const cards = [];
  for (let x = 0; x < 6; x++)
    for (let y = 0; y < 6; y++)
      cards.push({ x, y, value: y === 0 && x < 3 ? 3 : 4 + ((x + 2 * y) % 5) });
  return cards;
}

const state = (extra) => ({
  cards: board(),
  seed: "tester-1",
  phase: "idle",
  log: [],
  combos: [],
  moves: 0,
  plusIndex: null,
  matchedIndexes: new Set(),
  energy: { value: 50, buffer: 0 },
  score: { value: 0, buffer: 0 },
  cluster: true,
  ...extra,
});

test("the meter holds a refund back until its number reaches the energy value", () => {
  const { painter, shown } = stubPainter();
  const scene = createScene(painter);
  const view = { x0: -200, y0: 0, x1: 1100, y1: 1344 };
  let now = 1000;
  const frames = (ms, each) => {
    for (const end = now + ms; now < end; now += 16) {
      scene.frame(now, view);
      each?.();
    }
  };
  scene.setState(state(), now);
  // The new world's meter boots up first.
  frames(1500);
  assert.ok(Math.abs(shown() - 50) < 0.01, `rest: ${shown()}`);

  const cards = board();
  const matched = new Set(
    cards.flatMap((card, i) => (card.value === 3 ? [i] : [])),
  );
  assert.equal(matched.size, 3);
  const blink = { phase: "blink", matchedIndexes: matched, log: [{ sum: 9 }] };
  scene.setState(state(blink), now);
  frames(400);
  // The model credits the refund before the cards have even broken.
  scene.setState(state({ ...blink, energy: { value: 59, buffer: 0 } }), now);
  frames(32);
  assert.ok(Math.abs(shown() - 50) < 0.01, `held back: ${shown()}`);

  let last = shown();
  let steps = 0;
  const found = now - 432;
  let fullAt = null;
  frames(4000, () => {
    const value = shown();
    if (fullAt === null && value > 59 - 0.01) fullAt = now - found;
    assert.ok(value >= last - 1e-6, "the meter never steps back");
    assert.ok(value <= 59 + 1e-6, "never more than the model has");
    if (value > last + 1e-6) steps++;
    last = value;
  });
  assert.ok(Math.abs(last - 59) < 0.01, `all of it arrives: ${last}`);
  // One number arrives, and the meter eases up over many frames (a gain is a
  // transition, never a jump).
  assert.ok(steps > 8, `the gain is eased in (${steps} steps)`);
  // Presentation never outstays the move by much (the corrosion, the bone,
  // and the homing flight together take a little over two seconds).
  assert.ok(fullAt !== null && fullAt < 2600, `full after ${fullAt} ms`);
  console.log(`meter full ${fullAt} ms after the match was found`);
});

test("energy spent while a refund is in flight comes off at once", () => {
  const { painter, shown } = stubPainter();
  const scene = createScene(painter);
  const view = { x0: -200, y0: 0, x1: 1100, y1: 1344 };
  let now = 1000;
  const frames = (ms) => {
    for (const end = now + ms; now < end; now += 16) scene.frame(now, view);
  };
  scene.setState(state(), now);
  frames(1500);
  const cards = board();
  const matched = new Set(
    cards.flatMap((card, i) => (card.value === 3 ? [i] : [])),
  );
  const blink = { phase: "blink", matchedIndexes: matched, log: [{ sum: 9 }] };
  scene.setState(state(blink), now);
  frames(100);
  scene.setState(state({ ...blink, energy: { value: 59, buffer: 0 } }), now);
  frames(32);
  scene.setState(state({ ...blink, energy: { value: 49, buffer: 0 } }), now);
  frames(32);
  assert.ok(Math.abs(shown() - 40) < 0.01, `spent at once: ${shown()}`);
  frames(5000);
  assert.ok(Math.abs(shown() - 49) < 0.01, `settles on the model: ${shown()}`);
});

test("without motion nothing is held back", () => {
  const { painter, shown } = stubPainter();
  const scene = createScene(painter);
  const view = { x0: -200, y0: 0, x1: 1100, y1: 1344 };
  const cards = board();
  const matched = new Set(
    cards.flatMap((card, i) => (card.value === 3 ? [i] : [])),
  );
  scene.setState(state({ reducedMotion: true }), 1000);
  scene.frame(1016, view);
  scene.setState(
    state({
      reducedMotion: true,
      phase: "blink",
      matchedIndexes: matched,
      log: [{ sum: 9 }],
      energy: { value: 59, buffer: 0 },
    }),
    1032,
  );
  scene.frame(1048, view);
  assert.ok(Math.abs(shown() - 59) < 0.01, `shown: ${shown()}`);
});

test("a move's net energy is shown in rapid mode too", () => {
  const { painter, texts } = stubPainter();
  const scene = createScene(painter);
  const view = { x0: -200, y0: 0, x1: 1100, y1: 1344 };
  const cards = board();
  const matched = new Set(
    cards.flatMap((card, i) => (card.value === 3 ? [i] : [])),
  );
  const rapid = { rapid: true };
  scene.setState(state(rapid), 1000);
  scene.frame(1016, view);
  scene.setState(state({ ...rapid, moves: 1, plusIndex: 0 }), 1032);
  scene.setState(
    state({
      ...rapid,
      moves: 1,
      phase: "blink",
      matchedIndexes: matched,
      log: [{ sum: 9 }],
    }),
    1048,
  );
  scene.setState(
    state({ ...rapid, moves: 1, energy: { value: 49, buffer: 0 } }),
    1064,
  );
  scene.frame(1200, view);
  // Three 3s refund 9; the move cost 10.
  assert.ok(texts.includes("-1"), texts.join(" "));
});

const VIEW = { x0: -200, y0: 0, x1: 1100, y1: 1344 };

/** Runs a scene to rest on a given state and returns the stub's records. */
function settle(extra, { view = VIEW, ms = 1500 } = {}) {
  const stub = stubPainter();
  const scene = createScene(stub.painter);
  let now = 1000;
  scene.setState(state(extra), now);
  for (const end = now + ms; now < end; now += 16) scene.frame(now, view);
  return stub;
}

test("one bolt per full meter section: the bolts count the moves left", () => {
  const visible = (stub) => stub.bolts.filter((b) => b.alpha > 0.01).length;
  for (const [value, moves] of [
    [100, 10],
    [91, 9],
    [40, 4],
    [19, 1],
    [5, 0],
  ])
    assert.equal(
      visible(settle({ energy: { value, buffer: 0 } })),
      moves,
      `${value} energy`,
    );
  // Above 100 the overflow fills the same ten slots: still at most ten bolts.
  assert.equal(visible(settle({ energy: { value: 130, buffer: 0 } })), 10);
});

test("out of energy the meter powers down and never turns into words", () => {
  const stub = settle({
    phase: "gameOver",
    energy: { value: 0, buffer: 0 },
  });
  assert.ok(
    !stub.texts.some((text) => /OUT|ENERGY|^[UTFNERGY]$/.test(text)),
    stub.texts.join(" "),
  );
  assert.equal(stub.bolts.filter((b) => b.alpha > 0.01).length, 0);
  // The empty cells stay: an empty meter is still a meter.
  assert.equal(stub.cells.filter((alpha) => alpha > 0.05).length, 10);
});

test("the open menu is a full-height column exactly as wide as the game", () => {
  const menu = (view) => {
    const stub = settle({ paused: true }, { view, ms: 2500 });
    // The unfolded display is the tallest frame drawn.
    return stub.frames.reduce((a, b) => (b.h > a.h ? b : a));
  };
  const game = PANELS.log;
  for (const view of [
    { x0: -1500, y0: 0, x1: 2400, y1: 1344 },
    { x0: -60, y0: 0, x1: 960, y1: 1344 },
    { x0: 0, y0: 0, x1: 900, y1: 1600 },
  ]) {
    const open = menu(view);
    assert.ok(Math.abs(open.x - game.x) < 1, `x ${open.x}`);
    assert.ok(Math.abs(open.w - game.w) < 1, `w ${open.w}`);
    assert.ok(Math.abs(open.h - (view.y1 - view.y0 - 12)) < 1, `h ${open.h}`);
  }
});

test("harvested digits shrink from card size into the energy type", () => {
  const { painter, styles } = stubPainter();
  const scene = createScene(painter);
  let now = 1000;
  const seen = new Map();
  const harvested = [];
  const frames = (ms) => {
    for (const end = now + ms; now < end; now += 16) {
      scene.frame(now, VIEW);
      for (const style of styles) {
        if (!seen.has(style.text)) seen.set(style.text, style);
        // Card digits are set without tracking; holograms in the energy type.
        if (style.text === "3" && style.tracking === TYPE.tracking)
          harvested.push(style);
      }
    }
  };
  const cards = board();
  const matched = new Set(
    cards.flatMap((card, i) => (card.value === 3 ? [i] : [])),
  );
  scene.setState(state(), now);
  frames(1500);
  scene.setState(state({ moves: 1, plusIndex: 0 }), now);
  const blink = {
    moves: 1,
    phase: "blink",
    matchedIndexes: matched,
    log: [{ sum: 9 }],
  };
  scene.setState(state(blink), now);
  frames(400);
  scene.setState(state({ ...blink, energy: { value: 49, buffer: 0 } }), now);
  frames(1200);
  scene.setState(state({ moves: 1, energy: { value: 49, buffer: 0 } }), now);
  frames(300);
  // The value at rest (before the match): on arrival it swells for a moment.
  const value = seen.get("50");
  const net = seen.get("-1");
  assert.ok(value && net && harvested.length, [...seen.keys()].join(" "));
  assert.equal(net.cap, value.cap, "net change size");
  assert.equal(net.font, value.font, "net change font");
  assert.equal(net.tracking, value.tracking, "net change tracking");
  // No "+N" sum: the card digits themselves carry the energy.
  assert.ok(![...seen.keys()].some((text) => /^\+\d/.test(text)));
  for (const style of harvested) assert.equal(style.font, value.font);
  const caps = harvested.map((style) => style.cap);
  // They leave at their card size and arrive at the value's size.
  assert.ok(Math.max(...caps) >= TYPE.tile - 0.01, `from ${Math.max(...caps)}`);
  assert.ok(Math.min(...caps) < value.cap * 1.1, `to ${Math.min(...caps)}`);
});
