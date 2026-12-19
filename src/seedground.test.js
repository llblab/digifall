import assert from "node:assert/strict";
import { test } from "node:test";

import { getRandom } from "./core.js";
import { getSeedground } from "./seedground.js";

// The original classic implementation, kept verbatim as the reference.
function classicSeedground(random) {
  const getNextRandom = () => (random = getRandom(random));
  const arr = [
    2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71,
    73, 79, 83, 89, 97, 101, 103, 107, 109, 113, 127, 131, 137, 139, 149,
  ];
  let count = 4;
  const sizes = [];
  while (count--) sizes.push(arr.splice(getNextRandom() % arr.length, 1)[0]);
  const hues = [0, 1, 2, 3].map(() => getNextRandom() % 360);
  return { sizes, hues };
}

test("shared seedground reproduces the classic generation", () => {
  for (const seed of [1, 42, 1700000000000 % 2147483647, 987654321]) {
    assert.deepEqual(getSeedground(seed), classicSeedground(seed));
  }
  assert.equal(getSeedground(undefined), null);
});
