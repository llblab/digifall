import assert from "node:assert/strict";
import test from "node:test";

import { getSeedground } from "./seedground.js";
import { ACCENT, neonAccent, neonSeedground } from "./neon/theme.js";

const vivid = (c) => Math.max(...c) - Math.min(...c);
const world = (seed) => neonSeedground(seed, getSeedground(seed));

test("without a seed the house accents apply", () => {
  assert.deepEqual(neonAccent(null), { from: ACCENT.cyan, to: ACCENT.violet });
});

test("seed accents stay vivid neon and differ between worlds", () => {
  const seeds = [1700000000000, 1712345678901, 1723456789012, 42, 99991];
  const accents = seeds.map((seed) => neonAccent(world(seed)));
  for (const { from, to } of accents) {
    assert.ok(vivid(from) > 0.5, "never grey");
    assert.ok(vivid(to) > 0.5, "never grey");
  }
  const distinct = new Set(accents.map(({ from }) => from.join()));
  assert.ok(distinct.size >= 3, "worlds carry their own accents");
});
