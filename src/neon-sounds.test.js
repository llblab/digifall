import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const MAP = JSON.parse(
  fs.readFileSync(new URL("./neon/sound-map.json", import.meta.url), "utf8"),
);
const BEAT_MS = 60000 / MAP.bpm;

test("the sound map is a beat grid: whole beats, no overlaps, whole bars", () => {
  const slots = Object.entries(MAP.sounds).sort((a, b) => a[1][0] - b[1][0]);
  let next = 0;
  for (const [name, [beat, beats, duration]] of slots) {
    assert.ok(Number.isInteger(beat) && Number.isInteger(beats), name);
    assert.ok(beat >= next, `${name} overlaps the previous sound`);
    assert.ok(duration <= beats * BEAT_MS, `${name} spills out of its slot`);
    next = beat + beats;
  }
  assert.ok(next <= MAP.beats);
  assert.equal(MAP.beats % MAP.beatsPerBar, 0, "the map ends on a bar line");
});

test("map.wav covers the grid (any sample rate or channels)", () => {
  // The live map may be a reinterpretation at the same tempo: it must reach the
  // end of the grid and may run on by at most one beat.
  const wav = fs.readFileSync(
    new URL("../public/sounds/neon/map.wav", import.meta.url),
  );
  const channels = wav.readUInt16LE(22);
  const rate = wav.readUInt32LE(24);
  const bits = wav.readUInt16LE(34);
  const seconds = wav.readUInt32LE(40) / ((channels * bits) / 8) / rate;
  const grid = (MAP.beats * BEAT_MS) / 1000;
  assert.ok(seconds >= grid - 0.01, `${seconds}s is shorter than the grid`);
  assert.ok(seconds <= grid + BEAT_MS / 1000, `${seconds}s overruns the grid`);
});

test("every sound the client mixes is on the map", () => {
  const source = fs.readFileSync(
    new URL("./neon/sounds.js", import.meta.url),
    "utf8",
  );
  const block = source.slice(
    source.indexOf("const VOLUME"),
    source.indexOf("});"),
  );
  const names = [...block.matchAll(/^\s+"?([\w-]+)"?:/gm)].map((m) => m[1]);
  assert.ok(names.length > 20);
  for (const name of names)
    assert.ok(MAP.sounds[name], `${name} is not on the map`);
});
