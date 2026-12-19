import { fileURLToPath } from "node:url";

import { svelte } from "@sveltejs/vite-plugin-svelte";
import Autoprefixer from "autoprefixer";
import PostcssNested from "postcss-nested";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

function redirectNeonDirectory(server) {
  server.middlewares.use((request, response, next) => {
    if (request.url?.split("?")[0] !== "/neon") return next();
    response.writeHead(308, {
      Location: request.url.replace("/neon", "/neon/"),
    });
    response.end();
  });
}

const canonicalClientRoutes = {
  name: "digifall:canonical-client-routes",
  configureServer: redirectNeonDirectory,
  configurePreviewServer: redirectNeonDirectory,
};

const retireDevelopmentWorker = {
  name: "digifall:retire-development-worker",
  apply: "serve",
  configureServer(server) {
    // A previously installed production worker must not cache-route the dev server.
    const script = `
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await self.clients.claim();
    await self.registration.unregister();
    const windows = await self.clients.matchAll({ type: 'window' });
    await Promise.allSettled(windows.map(client => client.navigate(client.url)));
  })());
});`;
    server.middlewares.use((request, response, next) => {
      if (request.url?.split("?")[0] !== "/sw.js") return next();
      response.setHeader(
        "Content-Type",
        "application/javascript; charset=utf-8",
      );
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("Service-Worker-Allowed", "/");
      response.end(request.method === "HEAD" ? undefined : script);
    });
  },
};

export default defineConfig({
  appType: "mpa",
  server: {
    allowedHosts: ["app5173.digifall.app"],
  },
  build: {
    target: "esnext",
    chunkSizeWarningLimit: 1337,
    rolldownOptions: {
      input: {
        classic: fileURLToPath(new URL("./index.html", import.meta.url)),
        neon: fileURLToPath(new URL("./neon/index.html", import.meta.url)),
      },
    },
  },
  plugins: [
    canonicalClientRoutes,
    retireDevelopmentWorker,
    svelte(),
    VitePWA({
      registerType: "autoUpdate",
      manifest: false,
      workbox: {
        globPatterns: ["**/*.{js,css,html,png,jpg,svg,json,ttf,mp3,ogg,wav}"],
        // Neon plays only the live sound map; source renders and drafts kept
        // beside it are not shipped offline.
        globIgnores: ["**/sounds/neon/!(map.wav)"],
        // The live sound map (one file holding every Neon sound) may be a
        // full-quality reinterpretation larger than Workbox's 2 MB default.
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        // Query parameters configure the client; static HTML is identical.
        ignoreURLParametersMatching: [/.*/],
        navigateFallback: null,
        runtimeCaching: [
          {
            urlPattern: ({ request, url }) =>
              request.mode === "navigate" && url.pathname === "/neon",
            handler: ({ url }) => {
              url.pathname = "/neon/";
              return Response.redirect(url.href, 308);
            },
          },
        ],
      },
    }),
  ],
  css: {
    postcss: {
      plugins: [PostcssNested, Autoprefixer],
    },
  },
});
