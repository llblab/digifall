import { getRandom } from "./core.js";

// prettier-ignore
const PRIMES = Object.freeze([
  2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71,
  73, 79, 83, 89, 97, 101, 103, 107, 109, 113, 127, 131, 137, 139, 149,
]);

/**
 * The seed's visual identity: four stripe layers with prime periods (in classic
 * rem units) and seeded hues. Every world (playerName + timestamp) gets its own.
 * Draw order matches the classic client: periods first, then hues.
 * @param {number|undefined} seed
 * @returns {{ sizes: number[], hues: number[] } | null}
 */
export function getSeedground(seed) {
  if (!seed) return null;
  let random = seed;
  const next = () => (random = getRandom(random));
  const primes = PRIMES.slice();
  const sizes = Array.from(
    { length: 4 },
    () => primes.splice(next() % primes.length, 1)[0],
  );
  const hues = Array.from({ length: 4 }, () => next() % 360);
  return { sizes, hues };
}
