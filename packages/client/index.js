// @digifall/client — the client contract shared by every Digifall presentation.
//
// The protocol (deterministic core, replay validation, P2P records) defines the
// game; this package defines what every client offers on top of it: the same
// menu entries, options, rules, game-over semantics, score views, leaderboard
// ranking, relay editing, and identity rules. Clients differ in rendering, UI,
// style, and effects — never in features. Framework-agnostic and side-effect free
// except for `createMusic`, which needs a browser.
import { compare } from "@digifall/leaderboard";

// CLIENTS /////////////////////////////////////////////////////////////////////

export const CLIENTS = Object.freeze([
  Object.freeze({ id: "classic", label: "classic", href: "/" }),
  Object.freeze({ id: "neon", label: "neon", href: "/neon/" }),
]);

export const SOURCE_URL = "https://github.com/llblab/digifall";

// MENU AND OPTIONS ////////////////////////////////////////////////////////////

/**
 * Menu entries in canonical order. Every client renders exactly these.
 * @param {{ phase?: string, options?: Record<string, any>, client: string }} context
 * @returns {{ id: string, label: string, href?: string }[]}
 */
export function getMenuItems({ phase, options = {}, client }) {
  const items = [];
  if (phase !== "gameOver") items.push({ id: "resume", label: "resume" });
  items.push({ id: "newGame", label: "new game" });
  if (options.leaderboard)
    items.push({ id: "leaderboard", label: "p2p leaderboard" });
  items.push({ id: "options", label: "options" });
  items.push({ id: "rules", label: "rules" });
  const other = CLIENTS.find(({ id }) => id !== client);
  if (other)
    items.push({
      id: "client",
      label: `${other.label} client`,
      href: other.href,
    });
  return items;
}

/** Game-over screen actions, in order. */
export function getGameOverItems({ options = {} }) {
  const items = [{ id: "newGame", label: "new game" }];
  if (options.leaderboard)
    items.push({ id: "leaderboard", label: "p2p leaderboard" });
  items.push({ id: "options", label: "options" });
  return items;
}

/** Boolean options, in order. `relays` is a sub-screen of `leaderboard`. */
export const OPTION_ITEMS = Object.freeze([
  {
    id: "rapid",
    label: "rapid mode",
    on: "boring animations disabled",
    off: "boring animations enabled",
  },
  {
    id: "sound",
    label: "sound effects",
    on: "making sounds enabled",
    off: "making sounds disabled",
  },
  { id: "music", label: "music", on: "afterlight is playing", off: "silence" },
  {
    id: "cluster",
    label: "cluster hints",
    on: "equal neighbors fuse",
    off: "every tile stands alone",
  },
  {
    id: "leaderboard",
    label: "p2p leaderboard",
    on: "sharing records enabled",
    off: "sharing records disabled",
  },
]);

export function isOptionEnabled(options = {}, id) {
  // `music` arrived after saved options existed: absent means off for returning players.
  return id === "music" ? options.music === true : Boolean(options[id]);
}

/** Shared rules text. A rules screen, not a tutorial: understanding is the target. */
export const RULES = Object.freeze([
  [
    "add one",
    "hold a tile to add 1 (tap in rapid mode). 9 wraps to 0. each move costs 10 energy.",
  ],
  [
    "make it fit",
    "connected equal digits vanish when the group size equals the digit: three 3s, four 4s. zeros never match.",
  ],
  [
    "let it fall",
    "new digits fall into the gaps. chained matches stack into a combo; every vanished digit refills energy.",
  ],
  ["overflow", "energy above 100 turns into extra combo rows."],
  ["survive", "below 10 energy the run ends and what is left becomes score."],
  [
    "share",
    "your name is a shared credential. records are proven by replay and spread peer to peer.",
  ],
]);

export const HEADS_UP = Object.freeze([
  "game doesn't contain tutorial mode!",
  "target: understand how to play it",
]);

// IDENTITY ////////////////////////////////////////////////////////////////////

/** The world signature: playerName + timestamp seed, written compactly. */
export function formatSeed(seed) {
  return seed ? Number(seed).toString(36).toUpperCase() : "----";
}

/**
 * Copies text to the clipboard (modern API, then the legacy fallback).
 * @returns {Promise<boolean>} whether the copy succeeded
 */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.cssText = "position:fixed;opacity:0;pointer-events:none";
      document.body.append(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

// NAME CHANGES ///////////////////////////////////////////////////////////////

/**
 * Classifies a player-name edit. A changed name starts a new world (seed) and
 * resets local personal bests; shared leaderboard records are untouched.
 * @returns {"empty" | "same" | "changed"}
 */
export function getIdentityChange(current, draft) {
  if (!draft) return "empty";
  return draft === current ? "same" : "changed";
}

// SCORE VIEW //////////////////////////////////////////////////////////////////

export const SCORE_TYPES = Object.freeze(["score", "highScore", "highCombo"]);
export const SCORE_LABELS = Object.freeze({
  score: "score",
  highScore: "hi-score",
  highCombo: "hi-combo",
});
export const SCORE_REVERT_MS = 3200;

/**
 * Cycles the score view. During a new-record game over only the new records
 * participate, as in the classic client.
 */
export function nextScoreType(
  type,
  {
    reverse = false,
    newRecordHighScore = false,
    newRecordHighCombo = false,
  } = {},
) {
  if (newRecordHighScore || newRecordHighCombo) {
    if (newRecordHighScore && newRecordHighCombo)
      return type === "highScore" ? "highCombo" : "highScore";
    return newRecordHighScore ? "highScore" : "highCombo";
  }
  const index = SCORE_TYPES.indexOf(type);
  const shift = reverse ? SCORE_TYPES.length - 1 : 1;
  return SCORE_TYPES[(Math.max(index, 0) + shift) % SCORE_TYPES.length];
}

export function getScoreValue(type, { score, records }) {
  return type === "score" ? (score?.value ?? 0) : (records?.[type]?.value ?? 0);
}

// GAME STATE VIEWS ////////////////////////////////////////////////////////////

export const LOW_ENERGY = 20;

export function isLowEnergy(energy, phase) {
  return (energy?.value ?? 100) < LOW_ENERGY && phase === "idle";
}

/** The classic "random color" moments: overflow, combos, records, game over. */
export function isRandomColorMode({ energy, phase, overlay }) {
  return (
    (energy?.value ?? 0) > 100 ||
    phase === "extra" ||
    phase === "combo" ||
    overlay === "leaderboard" ||
    overlay === "gameOver"
  );
}

/**
 * Game-over view. `finished` becomes true once the remaining energy has been
 * drained into the score; new records compare against the bests at game start.
 */
export function getGameOver({
  phase,
  energy,
  score,
  records,
  highScorePrev = 0,
  highComboPrev = 0,
}) {
  const out = phase === "gameOver" && energy?.value === 0;
  const finished = out && energy?.buffer === 0;
  const newRecordHighCombo =
    finished && (records?.highCombo?.value ?? 0) > highComboPrev;
  const newRecordHighScore = finished && (score?.value ?? 0) > highScorePrev;
  return {
    out,
    finished,
    newRecordHighScore,
    newRecordHighCombo,
    newRecord: newRecordHighScore || newRecordHighCombo,
  };
}

// BOARD NAVIGATION ////////////////////////////////////////////////////////////

export function shiftCell(cell, dx, dy, columns = 6, rows = 6) {
  return {
    x: (((cell.x + dx) % columns) + columns) % columns,
    y: (((cell.y + dy) % rows) + rows) % rows,
  };
}

// LEADERBOARD /////////////////////////////////////////////////////////////////

export const LEADERBOARD_MAX = 1000;
export const LEADERBOARD_PAGE = 100;
/** Ten pages of a hundred places, then "you": your own row (or unranked slot). */
export const LEADERBOARD_PAGES = 11;
/** Rows an arrow key scrolls the list. */
export const LEADERBOARD_STEP = 8;

/** The page a list scrolled down to `endIndex` is on (the last is "you"). */
export function leaderboardPageAt(endIndex, max = LEADERBOARD_MAX) {
  if (endIndex >= max - 2) return LEADERBOARD_PAGES - 1;
  return Math.min(
    Math.floor(Math.max(endIndex, 0) / LEADERBOARD_PAGE),
    LEADERBOARD_PAGES - 2,
  );
}

/** Where a page jump scrolls to: a hundred's first place, or your own row. */
export function leaderboardPageTarget(
  page,
  selfIndex = -1,
  max = LEADERBOARD_MAX,
) {
  if (page >= LEADERBOARD_PAGES - 1)
    return leaderboardSelfTarget(selfIndex, max);
  return page <= 0 ? 0 : page * LEADERBOARD_PAGE - 1;
}

/** Opening the board shows your row a few places down, or the unranked slot. */
export function leaderboardSelfTarget(selfIndex, max = LEADERBOARD_MAX) {
  return selfIndex < 0 ? max - 1 : Math.max(selfIndex - 5, 0);
}

/** Next/previous page with wrap-around (keyboard paging). */
export function shiftLeaderboardPage(page, delta) {
  return (page + delta + LEADERBOARD_PAGES) % LEADERBOARD_PAGES;
}

/** Sorted top records with 1-based places. */
export function rankRecords(records = [], max = LEADERBOARD_MAX) {
  return records
    .slice()
    .sort((a, b) => compare(b, a))
    .slice(0, max)
    .map((record, index) => ({ ...record, place: index + 1 }));
}

/**
 * The full board of `max` places: ranked records first, then empty slots, so a
 * list can scroll from 1 to 999 even when few players exist. The last slot has
 * place 0 and stands for "your own, unranked" (shown as ???).
 */
export function fillLeaderboard(ranked, max = LEADERBOARD_MAX) {
  const rows = ranked.slice(0, max).map((record) => ({
    ...record,
    place: record.place === max ? 0 : record.place,
  }));
  for (let index = rows.length; index < max; index++)
    rows.push({
      place: index === max - 1 ? 0 : index + 1,
      playerName: "",
      value: 0,
    });
  return rows;
}

/**
 * Place color = the hundreds digit of the place as printed, as in the classic
 * client: `099` is 0, `100` is 1, `999` is 9; the unranked `???` slot is 0.
 */
export function getPlaceDigit(place, max = LEADERBOARD_MAX) {
  if (!place || place < 1 || place >= max) return 0;
  return Math.min(Math.floor(place / (max / 10)), 9);
}

export function formatPlace(place) {
  if (!place) return "???";
  return String(place).padStart(3, "0");
}

export function findSelf(ranked, playerName) {
  if (!playerName) return -1;
  return ranked.findIndex((record) => record.playerName === playerName);
}

// RELAYS //////////////////////////////////////////////////////////////////////

/** A relay offered through `?relay=` or `#relay=` opens the relay screen prefilled. */
export function getRelayParam(location) {
  const search = new URLSearchParams(location.search).get("relay");
  const hash = new URLSearchParams(
    String(location.hash || "").replace(/^#/, ""),
  ).get("relay");
  return search || hash || "";
}

export function addRelay(active, address) {
  return active.includes(address) ? active : [...active, address];
}

export function replaceRelay(active, index, address) {
  if (!address) return active.filter((_, i) => i !== index);
  return active.map((relay, i) => (i === index ? address : relay));
}

export function removeRelay(active, index) {
  return active.filter((_, i) => i !== index);
}

// MUSIC ///////////////////////////////////////////////////////////////////////

export const MUSIC_SRC = "/sounds/afterlight.m4a";

/**
 * Streams the ambient track. Autoplay policies require a gesture: playback
 * starts on the first pointer or key press after it is enabled, stops at once
 * while the page is hidden (animation frames, and so fades, do not run there),
 * and fades in and out otherwise. A track that fails to load stays silent until
 * music is enabled again.
 */
export function createMusic({ src = MUSIC_SRC, volume = 0.32 } = {}) {
  const audio = new Audio();
  audio.preload = "none";
  audio.loop = true;
  audio.volume = 0;
  let enabled = false;
  let unlocked = false;
  let failed = false;
  let fade = 0;
  let target = 0;
  const lifetime = new AbortController();
  const gestures = new AbortController();

  function ramp(to, done) {
    cancelAnimationFrame(fade);
    target = to;
    const from = audio.volume;
    const start = performance.now();
    const tick = (now) => {
      const t = Math.min((now - start) / 900, 1);
      audio.volume = from + (to - from) * t;
      if (t < 1) fade = requestAnimationFrame(tick);
      else done?.();
    };
    fade = requestAnimationFrame(tick);
  }

  function silence() {
    cancelAnimationFrame(fade);
    target = 0;
    audio.volume = 0;
    audio.pause();
  }

  const audible = () => enabled && unlocked && !failed && !document.hidden;

  function sync() {
    if (document.hidden || failed) return silence();
    if (!enabled) {
      if (!audio.paused && target !== 0) ramp(0, () => audio.pause());
      return;
    }
    if (!unlocked || (!audio.paused && target === volume)) return;
    if (!audio.src) audio.src = src;
    audio.play().then(
      () => {
        // Activation is sticky for the page: no more gestures are needed.
        gestures.abort();
        if (audible()) ramp(volume);
        else silence();
      },
      () => {},
    );
  }

  audio.addEventListener(
    "error",
    () => {
      failed = true;
      audio.removeAttribute("src");
      silence();
    },
    { signal: lifetime.signal },
  );
  const unlock = () => {
    unlocked = true;
    sync();
  };
  for (const type of ["pointerdown", "keydown", "touchend"])
    window.addEventListener(type, unlock, {
      signal: gestures.signal,
      passive: true,
    });
  document.addEventListener("visibilitychange", sync, {
    signal: lifetime.signal,
  });

  return {
    /** The media element, for a client that routes the track through effects. */
    element: audio,
    setEnabled(value) {
      if (value && !enabled) failed = false;
      enabled = Boolean(value);
      sync();
    },
    destroy() {
      lifetime.abort();
      gestures.abort();
      silence();
      audio.removeAttribute("src");
    },
  };
}
