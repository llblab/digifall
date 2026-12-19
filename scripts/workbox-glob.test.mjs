import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";

// workbox-build pins glob ^11, whose glob/minimatch advisories are fixed only
// in glob >= 14.0.2 (minimatch >= 11.0.1). package.json overrides glob for
// workbox-build alone; these checks keep that override from being dropped or
// from breaking the one call Workbox makes.
const require = createRequire(import.meta.url);
const fromWorkbox = createRequire(require.resolve("workbox-build"));
const globEntry = fromWorkbox.resolve("glob");
const fromGlob = createRequire(globEntry);
/** The version of package `name` as resolved from `from` (walks up to its manifest). */
const versionOf = (from, name) => {
  let dir = path.dirname(from.resolve(name));
  for (;;) {
    const file = path.join(dir, "package.json");
    if (fs.existsSync(file)) {
      const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
      if (manifest.name === name) return manifest.version;
    }
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error(`no manifest for ${name}`);
    dir = parent;
  }
};
const atLeast = (version, minimum) => {
  const a = version.split(".").map(Number);
  const b = minimum.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
};

test("workbox-build resolves glob and minimatch past their advisories", () => {
  const glob = versionOf(fromWorkbox, "glob");
  const minimatch = versionOf(fromGlob, "minimatch");
  assert.ok(atLeast(glob, "14.0.2"), `glob ${glob}`);
  assert.ok(atLeast(minimatch, "11.0.1"), `minimatch ${minimatch}`);
});

test("the overridden glob still serves Workbox's precache call", () => {
  const { globSync } = fromWorkbox("glob");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "workbox-glob-"));
  try {
    for (const file of [
      "index.html",
      "neon/index.html",
      "assets/app.js",
      "sounds/neon/map.wav",
      "sounds/neon/map-source.wav",
      ".well-known/assetlinks.json",
      "notes.txt",
    ]) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), "x");
    }
    // The same pattern, ignores, and options vite.config.js gives Workbox.
    const files = globSync(
      "**/*.{js,css,html,png,jpg,svg,json,ttf,mp3,ogg,wav}",
      {
        cwd: root,
        follow: undefined,
        ignore: ["**/sounds/neon/!(map.wav)"],
      },
    )
      .map((file) => file.split(path.sep).join("/"))
      .sort();
    assert.deepEqual(files, [
      "assets/app.js",
      "index.html",
      "neon/index.html",
      "sounds/neon/map.wav",
    ]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
