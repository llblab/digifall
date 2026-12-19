import assert from "node:assert/strict";
import test from "node:test";

import {
  createStreak,
  degreeRate,
  digitDegree,
  foldRate,
  keyOf,
  RATE_RANGE,
  SCALES,
} from "./neon/tune.js";

test("a seed always gives the same key, and seeds differ", () => {
  assert.deepEqual(
    keyOf("tester-1700000000000"),
    keyOf("tester-1700000000000"),
  );
  const keys = new Set(
    Array.from({ length: 64 }, (_, i) => JSON.stringify(keyOf(`seed-${i}`))),
  );
  assert.ok(keys.size > 12, "seeds should spread over many keys");
  for (let i = 0; i < 64; i++) {
    const key = keyOf(`seed-${i}`);
    assert.ok(key.root >= -3 && key.root <= 2);
    assert.ok(SCALES.includes(key.scale));
  }
});

test("degrees climb the scale and repeat an octave higher", () => {
  const key = { root: 0, scale: SCALES[0], echoBeats: 0.75 };
  assert.equal(degreeRate(key, 0), 1);
  assert.ok(Math.abs(degreeRate(key, 5) - 2) < 1e-9);
  assert.ok(Math.abs(degreeRate(key, -5) - 0.5) < 1e-9);
  assert.ok(Math.abs(degreeRate(key, 3) - 2 ** (7 / 12)) < 1e-9);
  assert.ok(Math.abs(degreeRate(key, -1) - 2 ** (-3 / 12)) < 1e-9);
  for (let d = -10; d < 10; d++)
    assert.ok(degreeRate(key, d + 1) > degreeRate(key, d));
});

test("larger clusters sound deeper", () => {
  assert.ok(digitDegree(9) < digitDegree(1));
});

test("a streak climbs on repeats and starts over otherwise", () => {
  const streak = createStreak({ window: 1000, top: 3 });
  assert.equal(streak.next("a", 0), 0);
  assert.equal(streak.peek("a", 400), 1, "peeking does not count");
  assert.equal(streak.peek("b", 400), 0);
  assert.equal(streak.next("a", 500), 1);
  assert.equal(streak.next("a", 900), 2);
  assert.equal(streak.next("a", 1200), 3);
  assert.equal(streak.next("a", 1500), 3, "capped");
  assert.equal(streak.next("b", 1600), 0, "another card");
  assert.equal(streak.next("b", 5000), 0, "too late");
  streak.reset();
  assert.equal(streak.next("b", 5100), 0);
});

test("every pitched cue stays in range in every key, keeping its note", () => {
  const [low, high] = RATE_RANGE;
  for (let i = 0; i < 200; i++) {
    const key = keyOf(`seed-${i}`);
    // Streaks reach degree 10, chains about 8, digits go down to -4.
    for (let degree = -6; degree <= 12; degree++) {
      const raw = degreeRate(key, degree);
      const rate = foldRate(raw * 1.15);
      assert.ok(rate >= low && rate <= high, `${rate} at degree ${degree}`);
      const octaves = Math.log2(rate / (raw * 1.15));
      assert.ok(Math.abs(octaves - Math.round(octaves)) < 1e-9, "same note");
    }
  }
  assert.equal(foldRate(1), 1);
  assert.equal(foldRate(0), 1);
});
