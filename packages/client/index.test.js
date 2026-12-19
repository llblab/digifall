import assert from "node:assert/strict";
import { test } from "node:test";

import {
  addRelay,
  copyText,
  createMusic,
  fillLeaderboard,
  findSelf,
  formatPlace,
  getGameOver,
  getIdentityChange,
  getMenuItems,
  getPlaceDigit,
  getRelayParam,
  leaderboardPageAt,
  leaderboardPageTarget,
  leaderboardSelfTarget,
  shiftLeaderboardPage,
  isOptionEnabled,
  isRandomColorMode,
  nextScoreType,
  rankRecords,
  replaceRelay,
  shiftCell,
} from "./index.js";

test("every client offers the same menu, linking to the other client", () => {
  const classic = getMenuItems({
    phase: "idle",
    options: { leaderboard: true },
    client: "classic",
  });
  const neon = getMenuItems({
    phase: "idle",
    options: { leaderboard: true },
    client: "neon",
  });
  assert.deepEqual(
    classic.map(({ id }) => id),
    neon.map(({ id }) => id),
  );
  assert.deepEqual(
    classic.map(({ id }) => id),
    ["resume", "newGame", "leaderboard", "options", "rules", "client"],
  );
  assert.equal(classic.at(-1).href, "/neon/");
  assert.equal(neon.at(-1).href, "/");
  const over = getMenuItems({ phase: "gameOver", options: {}, client: "neon" });
  assert.deepEqual(
    over.map(({ id }) => id),
    ["newGame", "options", "rules", "client"],
  );
});

test("music defaults off for saved options that predate it", () => {
  assert.equal(isOptionEnabled({}, "music"), false);
  assert.equal(isOptionEnabled({ music: true }, "music"), true);
  assert.equal(isOptionEnabled({ rapid: true }, "rapid"), true);
});

test("score view cycles like the classic client", () => {
  assert.equal(nextScoreType("score"), "highScore");
  assert.equal(nextScoreType("highScore"), "highCombo");
  assert.equal(nextScoreType("highCombo"), "score");
  assert.equal(nextScoreType("score", { reverse: true }), "highCombo");
  assert.equal(
    nextScoreType("score", { newRecordHighCombo: true }),
    "highCombo",
  );
  assert.equal(
    nextScoreType("highScore", {
      newRecordHighScore: true,
      newRecordHighCombo: true,
    }),
    "highCombo",
  );
});

test("game over finishes only after energy drains, then names new records", () => {
  const base = {
    phase: "gameOver",
    score: { value: 120, buffer: 0 },
    records: { highCombo: { value: 40 }, highScore: { value: 120 } },
    highScorePrev: 100,
    highComboPrev: 40,
  };
  assert.equal(
    getGameOver({ ...base, energy: { value: 4, buffer: -4 } }).finished,
    false,
  );
  const over = getGameOver({ ...base, energy: { value: 0, buffer: 0 } });
  assert.equal(over.finished, true);
  assert.equal(over.newRecordHighScore, true);
  assert.equal(over.newRecordHighCombo, false);
  assert.equal(
    getGameOver({ ...base, phase: "idle", energy: { value: 0, buffer: 0 } })
      .out,
    false,
  );
});

test("random color matches the classic trigger set", () => {
  assert.equal(
    isRandomColorMode({ energy: { value: 101 }, phase: "idle" }),
    true,
  );
  assert.equal(
    isRandomColorMode({ energy: { value: 50 }, phase: "combo" }),
    true,
  );
  assert.equal(
    isRandomColorMode({
      energy: { value: 50 },
      phase: "idle",
      overlay: "menu",
    }),
    false,
  );
});

test("leaderboard ranks, colors by hundred, and finds the shared identity", () => {
  const ranked = rankRecords([
    { playerName: "b", value: 5, timestamp: 2, moves: "" },
    { playerName: "a", value: 9, timestamp: 1, moves: "" },
  ]);
  assert.deepEqual(
    ranked.map(({ playerName, place }) => [playerName, place]),
    [
      ["a", 1],
      ["b", 2],
    ],
  );
  assert.equal(findSelf(ranked, "b"), 1);
  assert.equal(findSelf(ranked, ""), -1);
  // The hundreds digit of the printed place, as in the classic client.
  assert.equal(getPlaceDigit(1), 0);
  assert.equal(getPlaceDigit(99), 0);
  assert.equal(getPlaceDigit(100), 1);
  assert.equal(getPlaceDigit(199), 1);
  assert.equal(getPlaceDigit(999), 9);
  assert.equal(getPlaceDigit(0), 0, "the unranked ??? slot");
  assert.equal(getPlaceDigit(1000), 0);
  assert.equal(formatPlace(7), "007");
  assert.equal(formatPlace(0), "???");
});

test("identity, navigation, and relay helpers", () => {
  assert.equal(getIdentityChange("a", ""), "empty");
  assert.equal(getIdentityChange("a", "a"), "same");
  assert.equal(getIdentityChange("a", "b"), "changed");
  assert.deepEqual(shiftCell({ x: 0, y: 5 }, -1, 1), { x: 5, y: 0 });
  assert.deepEqual(addRelay(["x"], "x"), ["x"]);
  assert.deepEqual(replaceRelay(["x", "y"], 0, ""), ["y"]);
  assert.equal(getRelayParam({ search: "", hash: "#relay=abc" }), "abc");
  assert.equal(getRelayParam({ search: "?relay=q", hash: "" }), "q");
});

test("the leaderboard fills to 1000 places with an unranked last slot", () => {
  const rows = fillLeaderboard(
    rankRecords([{ playerName: "a", value: 9, timestamp: 1, moves: "" }]),
  );
  assert.equal(rows.length, 1000);
  assert.equal(rows[0].playerName, "a");
  assert.equal(rows[1].place, 2);
  assert.equal(rows[998].place, 999);
  assert.equal(rows[999].place, 0);
});

test("copyText reports failure where no clipboard exists", async () => {
  assert.equal(await copyText("x"), false);
});

function fakeBrowser(t) {
  const frames = [];
  const audios = [];
  class FakeAudio extends EventTarget {
    paused = true;
    volume = 1;
    plays = 0;
    src = "";
    fail = false;
    constructor() {
      super();
      audios.push(this);
    }
    play() {
      this.plays++;
      if (this.fail) {
        queueMicrotask(() => this.dispatchEvent(new Event("error")));
        return Promise.reject(new Error("unsupported"));
      }
      this.paused = false;
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
    }
    removeAttribute(name) {
      if (name === "src") this.src = "";
    }
  }
  const globals = {
    Audio: FakeAudio,
    window: new EventTarget(),
    document: Object.assign(new EventTarget(), { hidden: false }),
    requestAnimationFrame: (callback) => frames.push(callback),
    cancelAnimationFrame: () => {},
  };
  const saved = Object.fromEntries(
    Object.keys(globals).map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { value, configurable: true });
  t.after(() => {
    for (const [key, descriptor] of Object.entries(saved))
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
  });
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    while (frames.length) frames.shift()(performance.now() + 1e4);
  };
  return { audios, settle, ...globals };
}

test("music waits for a gesture, stops at once when hidden, and stays quiet on failure", async (t) => {
  const { audios, settle, window, document } = fakeBrowser(t);
  const music = createMusic({ src: "/track.m4a", volume: 0.5 });
  const [audio] = audios;
  music.setEnabled(true);
  await settle();
  assert.equal(audio.plays, 0, "autoplay needs a gesture");

  window.dispatchEvent(new Event("pointerdown"));
  await settle();
  assert.equal(audio.paused, false);
  assert.equal(audio.volume, 0.5);
  window.dispatchEvent(new Event("keydown"));
  await settle();
  assert.equal(audio.plays, 1, "later gestures must not restart playback");

  document.hidden = true;
  document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(audio.paused, true, "hidden pages pause without a fade frame");
  assert.equal(audio.volume, 0);
  document.hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  await settle();
  assert.equal(audio.paused, false);

  music.setEnabled(false);
  await settle();
  assert.equal(audio.paused, true);
  assert.equal(audio.volume, 0);

  audio.fail = true;
  music.setEnabled(true);
  await settle();
  assert.equal(audio.paused, true);
  assert.equal(audio.src, "", "a failed track is released");
  const attempts = audio.plays;
  music.setEnabled(true);
  window.dispatchEvent(new Event("keydown"));
  await settle();
  assert.equal(
    audio.plays,
    attempts,
    "a failed track is not retried by itself",
  );
  music.setEnabled(false);
  audio.fail = false;
  music.setEnabled(true);
  await settle();
  assert.equal(audio.paused, false, "enabling music again retries the track");
  assert.equal(audio.src, "/track.m4a");

  music.destroy();
  assert.equal(audio.paused, true);
});

test("leaderboard pages: ten hundreds, then your own row", () => {
  assert.equal(leaderboardPageAt(0), 0);
  assert.equal(leaderboardPageAt(99), 0);
  assert.equal(leaderboardPageAt(100), 1);
  assert.equal(leaderboardPageAt(950), 9);
  assert.equal(leaderboardPageAt(998), 10);
  assert.equal(leaderboardPageTarget(0), 0);
  assert.equal(leaderboardPageTarget(3), 299);
  assert.equal(leaderboardPageTarget(10, -1), 999, "unranked: the last slot");
  assert.equal(leaderboardPageTarget(10, 250), 245, "ranked: your row");
  assert.equal(leaderboardSelfTarget(2), 0);
  assert.equal(shiftLeaderboardPage(10, 1), 0);
  assert.equal(shiftLeaderboardPage(0, -1), 10);
});
