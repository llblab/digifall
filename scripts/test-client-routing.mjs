import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { DEFAULT_RELAYS } from "@digifall/leaderboard";
import { chromium } from "playwright";
import { createServer } from "vite";

let legacy = true;
const shell = `<!doctype html><html><head><title>Cached classic Digifall</title></head>
<body><main class="legacy-classic">Classic cached shell</main>
<script>navigator.serviceWorker.register('/sw.js').catch(() => {});</script></body></html>`;
const worker = `
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  if (event.request.mode === 'navigate') {
    event.respondWith(Promise.resolve(new Response(${JSON.stringify(shell)}, {
      headers: { 'Content-Type': 'text/html' }
    })));
  }
});`;
const cacheDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "digifall-routing-vite-"),
);
const server = await createServer({
  cacheDir,
  server: { host: "127.0.0.1", port: 0 },
  plugins: [
    {
      name: "test-legacy-service-worker",
      enforce: "pre",
      configureServer(server) {
        server.middlewares.use((request, response, next) => {
          const pathname = request.url?.split("?")[0];
          if (pathname === "/legacy-shell") {
            response.setHeader("Content-Type", "text/html");
            response.end(shell);
          } else if (pathname === "/sw.js" && legacy) {
            response.setHeader("Content-Type", "application/javascript");
            response.setHeader("Cache-Control", "no-store");
            response.end(worker);
          } else next();
        });
      },
    },
  ],
});
let browser;
try {
  await server.listen();
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const query = "?route=check%2Fvalue&keep=1";
  const redirect = await page.request.get(`${origin}/neon${query}`, {
    maxRedirects: 0,
  });
  assert.equal(
    redirect.status(),
    308,
    "The slashless Neon route must redirect, not serve classic HTML",
  );
  assert.equal(redirect.headers().location, `/neon/${query}`);
  for (const route of ["/neon", "/neon/", "/neon/index.html"]) {
    await page.goto(`${origin}${route}${query}#routing`);
    assert.equal(await page.title(), "Digifall / Neon", route);
    await page.locator('.cabinet[data-graphics="ready"]').waitFor();
    const url = new URL(page.url());
    assert.equal(url.pathname, route === "/neon" ? "/neon/" : route);
    assert.equal(url.search, query);
    assert.equal(url.hash, "#routing");
  }
  const classic = await page.request.get(`${origin}/`);
  assert.match(await classic.text(), /src="\/src\/main.js"/);
  const missing = await page.request.get(`${origin}/neon/missing-entry.html`);
  assert.equal(
    missing.status(),
    404,
    "Missing entrypoints must not serve classic HTML",
  );
  console.log(
    "PASS: all Neon entrypoint variants preserve query/hash and never fall through to classic",
  );
  await page.goto(`${origin}/legacy-shell`);
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await page.evaluate(async (defaults) => {
    localStorage.setItem(
      "options",
      JSON.stringify({
        playerName: "tester",
        rapid: true,
        sound: false,
        leaderboard: false,
      }),
    );
    localStorage.setItem("timestamp", "1700000000000");
    localStorage.setItem("moves", JSON.stringify("Aw=="));
    localStorage.setItem("route-recovery-probe", "saved");
    localStorage.setItem(
      "relays",
      JSON.stringify({
        active: [
          `/ip4/127.0.0.1/tcp/1/ws/p2p/${defaults[0].split("/p2p/")[1]}`,
        ],
        applied: defaults,
      }),
    );
    const cache = await caches.open("route-recovery-probe");
    await cache.put("/recovery-sentinel", new Response("cached data"));
    await new Promise((resolve, reject) => {
      const request = indexedDB.open("route-recovery-probe", 1);
      request.onupgradeneeded = () =>
        request.result.createObjectStore("values");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const database = request.result;
        const transaction = database.transaction("values", "readwrite");
        transaction.objectStore("values").put("indexed data", "sentinel");
        transaction.oncomplete = () => {
          database.close();
          resolve();
        };
        transaction.onerror = () => reject(transaction.error);
      };
    });
  }, DEFAULT_RELAYS);
  legacy = false;
  await page.goto(`${origin}/neon${query}#routing`);
  await page
    .locator('.cabinet[data-graphics="ready"]')
    .waitFor({ timeout: 10000 });
  assert.equal(await page.title(), "Digifall / Neon");
  assert.equal(new URL(page.url()).pathname, "/neon/");
  assert.equal(new URL(page.url()).search, query);
  assert.equal(new URL(page.url()).hash, "#routing");
  assert.equal(await page.locator(".legacy-classic").count(), 0);
  assert.deepEqual(
    await page.evaluate(async () => ({
      registrations: (await navigator.serviceWorker.getRegistrations()).length,
      moves: localStorage.getItem("moves"),
      local: localStorage.getItem("route-recovery-probe"),
      cache: await (
        await caches.open("route-recovery-probe")
      )
        .match("/recovery-sentinel")
        .then((response) => response?.text()),
      indexed: await new Promise((resolve, reject) => {
        const request = indexedDB.open("route-recovery-probe", 1);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const database = request.result;
          const value = database
            .transaction("values")
            .objectStore("values")
            .get("sentinel");
          value.onsuccess = () => {
            database.close();
            resolve(value.result);
          };
          value.onerror = () => reject(value.error);
        };
      }),
    })),
    {
      registrations: 0,
      moves: JSON.stringify("Aw=="),
      local: "saved",
      cache: "cached data",
      indexed: "indexed data",
    },
  );
  await page.reload();
  await page.locator('.cabinet[data-graphics="ready"]').waitFor();
  assert.equal(await page.locator(".neon-app").count(), 1);
  assert.deepEqual(errors, []);
  console.log(
    "PASS: a cached classic navigation fallback retires in dev and opens Neon without deleting browser data",
  );
} finally {
  await browser?.close();
  await server.close();
  fs.rmSync(cacheDir, { recursive: true, force: true });
}
