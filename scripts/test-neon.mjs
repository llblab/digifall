import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { DEFAULT_RELAYS } from "@digifall/leaderboard";
import { chromium } from "playwright";
import { createServer, preview } from "vite";

const production = process.argv.includes("--production");
const output =
  process.env.NEON_SCREENSHOTS || path.join(os.tmpdir(), "digifall-neon");
fs.mkdirSync(output, { recursive: true });
const server = production
  ? await preview({ preview: { host: "127.0.0.1", port: 0 } })
  : await createServer({ server: { host: "127.0.0.1", port: 0 } });
let browser;
try {
  if (!production) await server.listen();
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 1000 },
    hasTouch: true,
  });
  await context.addInitScript((defaults) => {
    if (localStorage.getItem("neon-test-initialized")) return;
    localStorage.clear();
    localStorage.setItem(
      "options",
      JSON.stringify({
        playerName: "tester",
        rapid: false,
        cluster: true,
        sound: false,
        leaderboard: false,
      }),
    );
    localStorage.setItem("timestamp", "1700000000000");
    localStorage.setItem(
      "relays",
      JSON.stringify({
        active: [
          `/ip4/127.0.0.1/tcp/1/ws/p2p/${defaults[0].split("/p2p/")[1]}`,
        ],
        applied: defaults,
      }),
    );
    localStorage.setItem("neon-test-initialized", "true");
  }, DEFAULT_RELAYS);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const ready = () => page.locator('.cabinet[data-graphics="ready"]').waitFor();
  const idle = () => page.locator('.board-input[aria-busy="false"]').waitFor();
  const game = () =>
    page.evaluate(async () => {
      const stores = await import("/src/stores.js");
      return {
        moves: stores.movesStore.get(),
        cards: stores.cardsStore
          .get()
          .map(({ x, y, value }) => ({ x, y, value })),
        rapid: stores.optionsStore.get().rapid,
      };
    });
  await page.goto(`${origin}/neon?route=online%2Fcheck#routing`);
  await ready();
  await idle();
  assert.equal(new URL(page.url()).pathname, "/neon/");
  assert.equal(new URL(page.url()).search, "?route=online%2Fcheck");
  assert.equal(new URL(page.url()).hash, "#routing");
  assert.match(
    await page.locator("canvas").evaluate((canvas) => {
      const gl = canvas.getContext("webgl2");
      if (gl.getError() !== gl.NO_ERROR)
        throw new Error("WebGL error after first frame");
      return gl.getParameter(gl.VERSION);
    }),
    /WebGL 2/,
  );
  assert.equal(await page.locator(".tile-input").count(), 36);
  const missingEntry = await page.request.get(
    `${origin}/neon/missing-entry.html`,
  );
  assert.equal(
    missingEntry.status(),
    404,
    "Missing documents must not select classic",
  );
  for (const [name, width, height] of [
    ["desktop", 1280, 1000],
    ["tablet", 768, 1024],
    ["mobile", 390, 844],
    ["small", 320, 640],
    ["landscape", 844, 390],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(100);
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
      `${name}: horizontal overflow`,
    );
    await page.screenshot({
      path: path.join(output, `${production ? "production-" : ""}${name}.png`),
    });
  }
  await page.setViewportSize({ width: 390, height: 844 });

  if (production) {
    await page.locator('[data-x="0"][data-y="2"]').focus();
    await page.keyboard.press("Enter");
    await idle();
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() =>
      Boolean(navigator.serviceWorker.controller),
    );
    const moves = await page.evaluate(() => localStorage.getItem("moves"));
    assert.notEqual(moves, null);
    await page.goto(`${origin}/`);
    await page.locator(".game").waitFor();
    await context.setOffline(true);
    for (const route of ["/neon", "/neon/", "/neon/index.html"]) {
      await page.goto(`${origin}${route}?route=offline%2Fcheck#routing`);
      await ready();
      await idle();
      assert.equal(
        new URL(page.url()).pathname,
        route === "/neon" ? "/neon/" : route,
      );
      assert.equal(new URL(page.url()).search, "?route=offline%2Fcheck");
      assert.equal(new URL(page.url()).hash, "#routing");
      assert.equal(
        await page.evaluate(() => localStorage.getItem("moves")),
        moves,
      );
      assert.equal(await page.locator(".neon-app").count(), 1);
    }
    console.log(
      "PASS: built classic/Neon routing and offline entrypoint variants preserve query/hash and saved progress",
    );
  } else {
    const target = page.locator('[data-x="0"][data-y="2"]');
    const touch = (type) =>
      target.dispatchEvent(type, {
        bubbles: true,
        cancelable: true,
        touches: type === "touchstart" ? [{ identifier: 1 }] : [],
      });
    await touch("touchstart");
    await touch("touchend");
    await page.waitForTimeout(450);
    assert.equal(
      (await game()).moves,
      "",
      "A short normal-mode tap must not spend a move",
    );
    const heldIndex = (await game()).cards.findIndex(
      ({ x, y }) => x === 0 && y === 2,
    );
    await touch("touchstart");
    await page.waitForTimeout(430);
    await touch("touchend");
    await idle();
    assert.equal(
      (await game()).moves,
      btoa(String.fromCharCode(heldIndex)),
      "A completed hold must use the shared move encoding",
    );
    console.log(
      "PASS: normal touch hold commits exactly one deterministic move; short taps cancel",
    );

    await target.focus();
    const otherTile = page.locator('[data-x="1"][data-y="2"]');
    const otherIndex = (await game()).cards.findIndex(
      ({ x, y }) => x === 1 && y === 2,
    );
    const box = await otherTile.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(430);
    await page.mouse.up();
    await idle();
    const mouseMoves = atob((await game()).moves);
    assert.equal(
      mouseMoves.length,
      2,
      "Native focus transfer must not cancel the new mouse hold",
    );
    assert.equal(mouseMoves.charCodeAt(1), otherIndex);
    console.log(
      "PASS: a real mouse hold survives focus moving from another tile",
    );

    // The selector follows the pointer even while the board is busy, so it is
    // already on the right card the moment a move becomes possible.
    const hoverCell = async (x, y) => {
      const b = await page
        .locator(`[data-x="${x}"][data-y="${y}"]`)
        .boundingBox();
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, {
        steps: 4,
      });
    };
    await hoverCell(3, 3);
    await page.evaluate(async () => {
      const stores = await import("/src/stores.js");
      stores.phaseStore.set("fall");
    });
    await hoverCell(4, 1);
    await page.evaluate(async () => {
      const stores = await import("/src/stores.js");
      stores.phaseStore.set("idle");
    });
    assert.equal(
      await page.locator(".board-input").getAttribute("data-focus"),
      "4,1",
      "Hovering during a busy board must still move the selector",
    );
    console.log("PASS: the selector follows the pointer without sticking");

    const before = await game();
    await target.dispatchEvent("mousedown", { button: 0 });
    // No actionability wait: under software GL it can outlast the 400 ms hold
    // and turn this into a race instead of testing the cancellation.
    await page.getByRole("button", { name: /^Menu/ }).click({ force: true });
    await page.waitForTimeout(450);
    assert.equal(
      (await game()).moves,
      before.moves,
      "Opening a dialog must cancel a pending hold",
    );
    // ↑/↓ walk the menu's controls and wrap, as in the classic client.
    const label = () =>
      page.evaluate(() => document.activeElement.textContent.trim());
    assert.match(await label(), /^resume/i);
    await page.keyboard.press("ArrowDown");
    assert.match(await label(), /^new game/i);
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    assert.doesNotMatch(await label(), /^(resume|new game)/i, "wraps around");
    await page.keyboard.press("ArrowDown");
    assert.match(await label(), /^resume/i);
    await page.getByRole("button", { name: /^options/i }).click();
    await page.getByRole("checkbox", { name: /^rapid mode/i }).check();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /^resume/i }).click();
    await touch("touchstart");
    await touch("touchend");
    await idle();
    assert.equal(
      atob((await game()).moves).length,
      3,
      "Rapid touch adds exactly one move",
    );
    await target.focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.locator(":focus").getAttribute("data-x"), "1");
    await page.keyboard.press("Enter");
    await idle();
    assert.equal(
      atob((await game()).moves).length,
      4,
      "Keyboard Enter must not double-activate",
    );
    // The classic arrow ring: board ↔ score ↔ display, with ←/→ cycling the score.
    const focused = () =>
      page.evaluate(() => {
        const node = document.activeElement;
        return node.dataset.y ?? node.getAttribute("aria-label");
      });
    await page.locator('[data-x="1"][data-y="5"]').focus();
    await page.keyboard.press("ArrowUp");
    assert.match(await focused(), /^SCORE/i);
    await page.keyboard.press("ArrowRight");
    assert.match(await focused(), /^HI-SCORE/i);
    await page.keyboard.press("ArrowLeft");
    assert.match(await focused(), /^SCORE/i);
    await page.keyboard.press("ArrowUp");
    assert.equal(await focused(), "Menu");
    await page.keyboard.press("ArrowUp");
    assert.equal(await focused(), "0", "the ring re-enters at the bottom row");
    await page.keyboard.press("ArrowDown");
    assert.equal(await focused(), "Menu");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    assert.equal(await focused(), "5", "down from the score is the top row");
    assert.equal(atob((await game()).moves).length, 4, "arrows never play");
    const saved = await game();
    await page.goto(`${origin}/`);
    await page.getByRole("button", { name: "resume", exact: true }).click();
    await page.locator(".board:not(.progress)").waitFor();
    assert.deepEqual(
      await game(),
      saved,
      "Classic startup replay must match Neon state",
    );
    await page.goto(`${origin}/neon/`);
    await ready();
    await idle();
    assert.deepEqual(await game(), saved);
    console.log(
      "PASS: keyboard/rapid controls and classic ↔ Neon replay preserve the same saved game",
    );

    // Records live behind the diegetic menu (log panel) when P2P is enabled.
    await page.getByRole("button", { name: /^Menu/ }).click();
    await page.getByRole("checkbox", { name: /^p2p leaderboard/i }).isHidden();
    await page.evaluate(async () => {
      const { overlayStore } = await import("/src/stores.js");
      overlayStore.set("leaderboard");
    });
    // One switch button, as in the classic client: a click trades scores and
    // combos; the active word is marked.
    const switcher = page.locator(".board-input ~ dialog .types, .types");
    await switcher.first().click();
    assert.equal(
      await page.locator(".types .type.active").textContent(),
      "combos",
    );
    // The full 1000-place board scrolls as one virtualized list.
    const info = await page.evaluate(() => {
      const list = document.querySelector(".virtual-scroll");
      return {
        height: list.scrollHeight,
        rows: document.querySelectorAll(".board-list .row").length,
      };
    });
    assert.ok(
      info.height > 5000 && info.rows < 80,
      "virtualized 1000-place list",
    );
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /^resume/i }).click();
    await page.getByRole("button", { name: /^Menu/ }).click();
    await page.getByRole("button", { name: /^options/i }).click();
    await page.getByRole("checkbox", { name: /^rapid mode/i }).uncheck();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /^resume/i }).click();
    const cards = (await game()).cards;
    const zero = cards.find(
      (card) =>
        card.value === 0 &&
        !cards.some(
          (other) =>
            other.value === 1 &&
            Math.abs(other.x - card.x) + Math.abs(other.y - card.y) === 1,
        ),
    );
    assert.ok(
      zero,
      "The seeded board must provide an isolated zero for a real match",
    );
    await page.evaluate(async () => {
      window.neonTestStores = await import("/src/stores.js");
    });
    const matchTile = page.locator(`[data-x="${zero.x}"][data-y="${zero.y}"]`);
    const matchBox = await matchTile.boundingBox();
    await page.mouse.move(
      matchBox.x + matchBox.width / 2,
      matchBox.y + matchBox.height / 2,
    );
    await page.mouse.down();
    await page.waitForFunction(
      () => window.neonTestStores.logStore.get().length > 0,
    );
    await page.waitForTimeout(100);
    await page.screenshot({ path: path.join(output, "combo.png") });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(output, "match.png") });
    await page.mouse.up();
    await idle();
    assert.equal(atob((await game()).moves).length, 5);
    const audited = await page.evaluate(async () => {
      const { recordsStore } = await import("/src/stores.js");
      const { validateRecord } = await import("/src/validation.js");
      const record = { ...recordsStore.get().highCombo, type: "highCombo" };
      try {
        return { ok: true, record: await validateRecord(record) };
      } catch (error) {
        return {
          ok: false,
          record,
          error: Array.isArray(error) ? error : error.message,
        };
      }
    });
    assert.ok(audited.ok && audited.record.value > 0, JSON.stringify(audited));
    console.log(
      "PASS: an actual core match renders its combo/fall sequence and produces a replay-valid record",
    );

    const mix = await page.evaluate(async () => {
      const sounds = await import("/src/neon/sounds.js");
      const settle = () => new Promise((resolve) => setTimeout(resolve, 1500));
      sounds.attachMusic(new Audio());
      sounds.setKey("tester-1700000000000");
      sounds.setMix({ heat: 1, overload: 1, power: 1, veil: 0, out: 0 });
      await settle();
      const hot = sounds.busState();
      sounds.setMix({ heat: 0, overload: 0, power: 0.2, veil: 1 });
      await settle();
      const cut = sounds.busState();
      sounds.setMix({ power: 1, veil: 0 });
      return { hot, cut };
    });
    assert.ok(mix.hot?.running && mix.hot.music, JSON.stringify(mix));
    assert.ok(mix.hot.send > 0.3 && mix.hot.tone > 15000, JSON.stringify(mix));
    assert.ok(mix.hot.music.air > 6, JSON.stringify(mix));
    assert.ok(mix.cut.send < 0.05 && mix.cut.tone < 1500, JSON.stringify(mix));
    assert.ok(
      mix.cut.music.tone < 1000 &&
        mix.cut.music.air < 1 &&
        mix.cut.music.level < 0.9,
      JSON.stringify(mix),
    );
    console.log(
      "PASS: chain heat, overload, power cuts, and menus drive the sound and music bus",
    );

    // The mix is rendered offline through the real limiter and measured: a
    // single match must pass untouched, and the worst stack must never clip.
    const levels = await page.evaluate(async () => {
      const { createLimiter, MIX } = await import("/src/neon/sounds.js");
      const MAP = (await import("/src/neon/sound-map.json?import")).default;
      const data = await (await fetch("/sounds/neon/map.wav")).arrayBuffer();
      const beat = 60 / MAP.bpm;
      async function peak(limited, events) {
        const ctx = new OfflineAudioContext(2, 44100 * 3, 44100);
        const buffer = await ctx.decodeAudioData(data.slice(0));
        const master = ctx.createGain();
        if (limited) {
          const limiter = createLimiter(ctx);
          master.connect(limiter.input);
          limiter.output.connect(ctx.destination);
        } else master.connect(ctx.destination);
        for (const [name, at, rate = 1, volume = 1] of events) {
          const [start, , ms] = MAP.sounds[name];
          const node = ctx.createBufferSource();
          node.buffer = buffer;
          node.playbackRate.value = rate;
          const gain = ctx.createGain();
          gain.gain.value = MIX[name] * volume;
          node.connect(gain);
          gain.connect(master);
          node.start(at, start * beat, ms / 1000);
        }
        const rendered = await ctx.startRendering();
        let top = 0;
        for (const value of rendered.getChannelData(0))
          top = Math.max(top, Math.abs(value));
        return top;
      }
      const single = [
        ["corrode", 0.1],
        ["combo", 0.1],
        ["blink", 0.1],
        ["blink", 0.3, 1.1],
        ["blink", 0.5, 1.2],
      ];
      // Three groups corrode at once on a deep chain, overloaded — twice over.
      const stack = [
        ["corrode", 0.1],
        ["corrode", 0.1, 0.75],
        ["corrode", 0.1, 1.5],
        ["corrode", 0.1, 2, 0.35],
        ["corrode", 0.1, 3, 0.35],
        ["link", 0.1, 1.5, 0.58],
        ["link", 0.16, 2, 0.58],
        ["link", 0.22, 2.5, 0.58],
        ["wave", 0.1, 1.1],
        ["combo", 0.1, 2],
        ["blink", 0.1, 2],
        ["overload", 0.12],
        ["kick", 0.1],
        ["kick", 0.15],
        ["energy", 0.14, 1, 1.6],
      ];
      const worst = [
        ...stack,
        ...stack.map(([name, at, rate = 1, volume = 1]) => [
          name,
          at + 0.02,
          rate * 1.26,
          volume,
        ]),
      ];
      return {
        single: await peak(false, single),
        singleLimited: await peak(true, single),
        worst: await peak(false, worst),
        worstLimited: await peak(true, worst),
      };
    });
    assert.ok(
      Math.abs(levels.singleLimited - levels.single) < 0.01,
      `a single match passes untouched: ${JSON.stringify(levels)}`,
    );
    assert.ok(levels.worst > 1, `the stack would clip: ${levels.worst}`);
    assert.ok(
      levels.worstLimited < 0.95,
      `the limiter holds it: ${levels.worstLimited}`,
    );
    console.log(
      "PASS: the limiter leaves a single match untouched and keeps the worst stack from clipping",
    );

    // One right line, as in the classic client: the last column's card
    // digits, the score, and the energy value end on the same vertical, by
    // their ink. Measured on the rendered frame.
    // Measured large enough that one view unit is about a device pixel.
    const viewport = page.viewportSize();
    await page.setViewportSize({ width: 1100, height: 1640 });
    await page.mouse.move(0, 0);
    await idle();
    await page.waitForTimeout(1500);
    const shot = (
      await page.screenshot({ path: path.join(output, "right-line.png") })
    ).toString("base64");
    const edges = await page.evaluate(async (png) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      // Calibrated from the board's input surface, which lies exactly over
      // the drawn board (input targets depend on it).
      const { BOARD } = await import("/src/neon/layout.js");
      const box = document
        .querySelector(".board-input")
        .getBoundingClientRect();
      const dpr = image.width / innerWidth;
      const s = box.width / BOARD.size;
      const ox = box.left - BOARD.x * s;
      const oy = box.top - BOARD.y * s;
      // The rightmost pixel column (in view units) with enough near-white ink.
      // Holograms carry scanlines (every other row at half strength), so
      // their white ink is counted from a lower floor; the min-channel test
      // still rejects their coloured glow.
      const right = (y0, y1, x0, x1, run, floor = 225) => {
        let best = null;
        for (
          let px = Math.floor((ox + x0 * s) * dpr);
          px < (ox + x1 * s) * dpr;
          px++
        ) {
          let n = 0;
          for (
            let py = Math.floor((oy + y0 * s) * dpr);
            py < (oy + y1 * s) * dpr;
            py++
          ) {
            const i = (py * canvas.width + px) * 4;
            if (Math.min(data[i], data[i + 1], data[i + 2]) > floor) n++;
          }
          if (n >= run) best = (px + 1) / dpr;
        }
        return best === null ? null : (best - ox) / s;
      };
      return {
        cards: right(380, 1200, 700, 855, 10),
        score: right(270, 345, 600, 855, 4),
        energy: right(1236, 1310, 600, 855, 4, 150),
        unit: 1 / (s * dpr),
      };
    }, shot);
    await page.setViewportSize(viewport);
    const tolerance = 2 * edges.unit + 0.5;
    assert.ok(edges.cards, JSON.stringify(edges));
    assert.ok(
      Math.abs(edges.score - edges.cards) <= tolerance &&
        Math.abs(edges.energy - edges.cards) <= tolerance,
      `one right line: ${JSON.stringify(edges)}`,
    );
    console.log(
      "PASS: card digits, score, and energy value end on one right line",
    );

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForTimeout(100);
    await page.screenshot({ path: path.join(output, "reduced-motion.png") });
    await page.evaluate(() => {
      window.testGraphicsExtension = document
        .querySelector("canvas")
        .getContext("webgl2")
        .getExtension("WEBGL_lose_context");
      if (!window.testGraphicsExtension)
        throw new Error("Context-loss test extension unavailable");
      window.testGraphicsExtension.loseContext();
    });
    await page.locator('.cabinet[data-graphics="lost"]').waitFor();
    const lostMoves = (await game()).moves;
    await page.keyboard.press("Enter");
    assert.equal((await game()).moves, lostMoves);
    await page.evaluate(() => window.testGraphicsExtension.restoreContext());
    await ready();
    assert.equal((await game()).moves, lostMoves);
    console.log(
      "PASS: reduced motion and WebGL context loss/restore preserve game progress",
    );

    const unsupported = await context.newPage();
    await unsupported.addInitScript(() => {
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        return type === "webgl2" ? null : getContext.call(this, type, ...args);
      };
    });
    await unsupported.goto(`${origin}/neon/`);
    await unsupported
      .getByText("WebGL 2 is unavailable", { exact: true })
      .waitFor();
    assert.equal(
      await unsupported
        .getByRole("link", { name: /Open classic/ })
        .getAttribute("href"),
      "/",
    );
    assert.equal(
      await unsupported.locator(".board-input").evaluate((node) => node.inert),
      true,
    );
    await unsupported.close();
    assert.deepEqual(errors, []);
    console.log(
      "PASS: unavailable WebGL 2 has an explicit, non-interactive fallback to the classic client",
    );

    const startup = await context.newPage();
    let releaseFont;
    const fontGate = new Promise((resolve) => {
      releaseFont = resolve;
    });
    let sawFont;
    const fontRequest = new Promise((resolve) => {
      sawFont = resolve;
    });
    await startup.route("**/fonts/m8stealth1212.ttf", async (route) => {
      sawFont();
      await fontGate;
      await route.continue();
    });
    await startup.addInitScript(() => {
      window.webglCreations = 0;
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        if (type === "webgl2") window.webglCreations++;
        return getContext.call(this, type, ...args);
      };
    });
    const navigating = startup.goto(`${origin}/neon/`);
    await fontRequest;
    assert.equal(
      await startup.evaluate(() => window.webglCreations),
      0,
      "GPU allocation must not span an asynchronous font load",
    );
    releaseFont();
    await navigating;
    await startup.locator('.cabinet[data-graphics="ready"]').waitFor();
    assert.equal(await startup.evaluate(() => window.webglCreations), 1);
    await startup.close();
    console.log(
      "PASS: delayed font loading cannot strand an untracked GPU context",
    );

    const welcome = await browser.newPage({
      viewport: { width: 390, height: 844 },
    });
    await welcome.addInitScript((defaults) => {
      localStorage.setItem(
        "options",
        JSON.stringify({ playerName: "", sound: false, leaderboard: false }),
      );
      localStorage.setItem(
        "relays",
        JSON.stringify({
          active: [
            `/ip4/127.0.0.1/tcp/1/ws/p2p/${defaults[0].split("/p2p/")[1]}`,
          ],
          applied: defaults,
        }),
      );
    }, DEFAULT_RELAYS);
    await welcome.goto(`${origin}/neon/`);
    await welcome.getByRole("dialog").waitFor();
    // Classic welcome: "heads up!" first, then the name.
    await welcome.getByRole("button", { name: /^continue$/i }).click();
    await welcome.screenshot({ path: path.join(output, "welcome.png") });
    await welcome.getByLabel("Player name", { exact: true }).fill("NEON PILOT");
    assert.equal(
      await welcome.getByLabel("Player name", { exact: true }).inputValue(),
      "neonpilot",
    );
    await welcome.getByRole("button", { name: /^start$/i }).click();
    await welcome.getByRole("dialog").waitFor({ state: "hidden" });
    await welcome
      .locator('.tile-input[aria-disabled="false"]')
      .first()
      .waitFor();
    await welcome.keyboard.press("Escape");
    await welcome.getByRole("button", { name: /^options/i }).click();
    await welcome.evaluate(() => {
      document.documentElement.style.zoom = "2";
    });
    assert.equal(
      await welcome.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
      "Options must survive 200% zoom",
    );
    // Screens live inside the machine; at 200% zoom the page reflows and
    // scrolls vertically, and every control stays reachable.
    for (const control of [
      welcome.getByLabel("Player name", { exact: true }),
      welcome.getByRole("button", { name: /^relays/i }),
      welcome.getByRole("dialog").getByRole("button", { name: /^menu$/i }),
    ]) {
      await control.scrollIntoViewIfNeeded();
      assert.ok(await control.isVisible(), "Zoomed options stay reachable");
    }
    await welcome.screenshot({ path: path.join(output, "options-zoom.png") });
    await welcome.evaluate(() => {
      document.documentElement.style.zoom = "1";
    });
    await welcome.getByRole("checkbox", { name: /^p2p leaderboard/i }).check();
    await welcome.getByRole("button", { name: /^relays/i }).click();
    await welcome.getByLabel("Add relay multiaddr").fill("invalid");
    await welcome.getByRole("button", { name: /^add relay$/i }).click();
    await welcome.getByRole("alert").waitFor();
    assert.equal(await welcome.locator(".relay-list li").count(), 1);
    await welcome.close();
    console.log(
      "PASS: initial name entry, options at 200% zoom, and relay validation remain accessible",
    );
  }
  console.log(`Screenshots: ${output}`);
} finally {
  await browser?.close();
  if (production)
    await new Promise((resolve) => server.httpServer.close(resolve));
  else await server.close();
}
