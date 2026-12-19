# [DIGIFALL](https://digifall.app)

[<img alt="Get it on Google Play" src="public/images/get-it-on-google-play.png" />](https://play.google.com/store/apps/details?id=com.llblab.digifall "Get it on Google Play")

> Entropy fighting mathematactic game

A deterministic survival puzzle game begins with a reserve of 100 energy points. Each move, which increment a card's value by one, consumes 10 points from this reserve. Adjacent cards with identical values merge to form a cluster, when a cards values matches the cluster's size, the cluster is eliminated, replenishing your energy by an amount equal to the cards values. The player's objective is to survive as long as possible while accumulating the highest score achievable. The game features a decentralized leaderboard with 1000 slots, allowing you to immortalize your string name. The integrity of game records is ensured through validation mechanisms implemented directly on each game client.

[<img alt="digifall.app" src="public/images/screenshot_alt_0.png" />](https://digifall.app "https://digifall.app")[<img alt="digifall.app" src="public/images/screenshot_alt_1.png" />](https://digifall.app "https://digifall.app")

# Clients

- Classic: `/` — the original Svelte interface.
- Neon: `/neon/` — an alternative WebGL 2 arcade machine and effects research ground: fused cluster slabs, a typed terminal log, GPU corrosion of matched clusters with holographic harvest, seed-generated backgrounds, bloom and shockwave refraction.

Both are equal implementations of one client contract ([`@digifall/client`](packages/client/index.js)) on the same deterministic core, saves, options, and P2P records; see [Client Features and Parity](docs/classic-features.md).

Run `npm run dev` and open `http://localhost:5173/neon/`. The dev server also allows the reverse-proxy hostname `app5173.digifall.app`; other custom hostnames remain blocked. See the [Neon client guide](neon/README.md) for controls, rendering architecture, graphics recovery, and production/offline checks.

# Architecture

- `Immortal Software`: A protocol-as-game designed to survive without central servers
- `Deterministic Core`: All game logic is seeded and reproducible
- `Trustless P2P`: Leaderboard data synchronizes via libp2p relays
- `Domain DAG`: `domain-dag.json` records the intended dependency layers and boundary checks; the validator skill is vendored in `.agents/skills/domain-dag`

# Project Control

- [Agent protocol](AGENTS.md)
- [Backlog](BACKLOG.md)
- [Changelog](CHANGELOG.md)
- [Docs index](docs/README.md)

# Development Checks

Use Node 24 with npm 11 to match CI and the lockfile toolchain.

```bash
npm ci
npm test
npx playwright install chromium
npm run test:browser
npm run check
npm run build
npm run test:neon:production
```

The browser check covers long-press cleanup, reused cards, overlay/dialog keyboard navigation, score switching, focus restoration, and leaderboard startup validation/persistence/sync plus concurrent local-record normalization, using real IndexedDB with fake local peer connections. It also exercises Neon's real WebGL 2 rendering, shared-game replay, native input, graphics recovery, and accessible dialogs. The production Neon check runs after the build and verifies both entrypoints plus offline resume. Set `CHROME_PATH` to use an existing Chrome executable instead of Playwright's downloaded Chromium. Android release checks and publishing are described in [Release Flow](docs/release-flow.md).

## Build dependency hardening

`package.json` overrides transitive `deepmerge` with the exact npm alias `npm:@shivammathur/deepmerge@4.3.2`. This reviewed fork preserves the deepmerge 4 API and MIT license while rejecting `__proto__` in both target and source copy loops. The lockfile pins registry tarball integrity; there are no install-time patches or new lifecycle scripts.

`npm test` exercises the merge implementation resolved from each affected consumer (Svelte plugin and Workbox's Rollup resolver), covering null-prototype targets, nested placeholders, target copying, arrays, CommonJS/ESM loading, and normal merge options. These tests fail against upstream 4.3.1. Keep them when updating or removing the override.

[CVE-2026-93753 was rejected](https://www.cve.org/CVERecord?id=CVE-2026-93753) because the CNA did not consider the behavior a security vulnerability; [GHSA-gcqx-w48m-w2h4](https://github.com/advisories/GHSA-gcqx-w48m-w2h4) remains active. This change deliberately hardens returned-object prototypes rather than claiming global `Object.prototype` pollution or an exploitable game/P2P path. Workbox's glob/minimatch advisories ([GHSA-3g3m-2fjr-6pw4](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4), [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249)) are fixed only in glob ≥ 14.0.2 and minimatch ≥ 11.0.1, while the latest `workbox-build` (7.4.1) still pins glob `^11`. `package.json` therefore overrides `glob` to 14.0.6 for `workbox-build` alone. Workbox makes one call, `globSync(pattern, { cwd, follow, ignore })`, which glob 14 serves unchanged: glob 11.1.0 and 14.0.6 select the identical file list from `dist`, the generated service worker precaches the same entries, and the production offline test passes. `scripts/workbox-glob.test.mjs` (part of `npm test`) checks the resolved versions and Workbox's exact call. Full `npm audit` is clean.

`picomatch` is pinned as an exact root dev dependency (4.0.7, the version Vite and Workbox use) only to fix the install layout: `datastore-fs` reaches `picomatch` 2.x through `it-glob` → `fast-glob` → `micromatch`, and without the pin npm hoists 2.x to the root, where `svelte-check`'s `fdir` (optional peer `^3 || ^4`) resolves it and `npm ls --all` fails. With the pin, v4 sits at the root and `micromatch` keeps its own nested 2.x. Remove the pin once nothing in the tree depends on `picomatch` 2.x and `npm ls --all` stays clean without it.

Override retirement: return to upstream deepmerge only after it rejects input-controlled prototype keys and the installed-consumer regression tests pass; drop the `workbox-build` `glob` override only once `workbox-build` itself depends on glob ≥ 14.0.2 and `scripts/workbox-glob.test.mjs` still passes. Do not remove either override solely because an advisory is withdrawn.

# Server Nodes

## Prerequisites

- A server running Linux (Debian/Ubuntu or RHEL/CentOS/Fedora)
- Root access to the server
- A domain name pointing to your server (for SSL certificate)
- Node.js v22+ with npm (the relay installer provisions Node 26 via fnm if no suitable runtime is available)

## Relay Node

Circuit relay for NAT traversal, enabling browser peers to connect.

```bash
curl -fsSL https://raw.githubusercontent.com/llblab/digifall/main/scripts/deploy-relay.sh -o deploy-relay.sh
chmod +x deploy-relay.sh
sudo ./deploy-relay.sh
```

The installer reuses an existing Node.js ≥22 with its matching npm when both work as the `digifall` service user. It does not upgrade the system Node/npm. Otherwise it installs fnm and Node **26.x** in the root-owned `/opt/digifall-runtime` directory, without changing shell profiles or global symlinks. The major is fixed; the initial installation resolves a matching patch version. Systemd runs the resolved Node binary directly, without npm or an fnm shell environment.

To remove the relay:

```bash
curl -fsSL https://raw.githubusercontent.com/llblab/digifall/main/scripts/undeploy-relay.sh -o undeploy-relay.sh
chmod +x undeploy-relay.sh
sudo ./undeploy-relay.sh
```

Uninstallation leaves Node/npm and `/opt/digifall-runtime` intact. Automatic application-directory deletion is limited to the canonical `/opt/digifall` path; custom installations require manual directory cleanup. Non-interactive removal defaults to deleting the application, service user, and certificate; set `REMOVE_APP=n`, `REMOVE_USER=n`, or `REMOVE_CERT=n` to retain them.

## Leaderboard Node

Headless leaderboard peer for network bootstrapping and data persistence.

```bash
git clone https://github.com/llblab/digifall.git
cd digifall
npm install
npm run leaderboard
```

Custom relays via environment variable:

```bash
DIGIFALL_RELAYS="/dns4/your.relay/tcp/443/wss/p2p/12D3KooW..." npm run leaderboard
```

## Ego Peer

Self-hosted, isolated network on your own machine: a localhost relay plus a headless leaderboard peer, with state in the gitignored `nodes/ego/state/` (seeded from the validated bootstrap snapshot, revalidated on load).

```bash
npm run ego   # port override: DIGIFALL_EGO_PORT=43211
```

Add the printed `/ip4/127.0.0.1/tcp/.../ws/p2p/...` address in the client's options → relays. Relay and leaderboard node paths can also be overridden with `DIGIFALL_RELAY_LISTEN`, `DIGIFALL_RELAY_PEERSTORE`, `DIGIFALL_LEADERBOARD_DATA`, and `DIGIFALL_LEADERBOARD_PEERSTORE`.
