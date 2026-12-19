# Changelog

## Unreleased

- `Neon Corrosion and Harvest`: Matched clusters no longer shatter into physics pixels: each slab erodes as one body on the GPU, strictly inside its own outline — a domain-warped gradient-noise front that gnaws the rim and opens pits, scorching ahead and a white-hot seam at the edge — while the white digits stand as bones, then turn into bluish, scanlined holograms that home in on the energy value along an arc, each carrying its own value (no `+N` sum), shrinking into the energy type and climbing the scale as they arrive. The collision physics, glyph sampler, and pixel-shatter code are gone (leaner frames); the match sound is re-voiced as digital corrosion with crackles, spliced into the live sound map at its own beats
- `Neon Energy Overflow`: Energy above 100 is now a blatant rainbow (saturated, overdriven, crackling filaments, a pulse on the beat) over a dimmed base meter; the overflow layer covers the base bolts and carries its own. The meter now starts a little further in from the panel edge
- `Neon Cards and Menu`: Card digits are about 14% larger and the shared right line moved with them; a held digit now draws in slightly and linearly over the hold instead of ballooning early. The menu is a full-height column exactly as wide as the game, grown from the display panel in the seed's colours, with the world beside it darkened, and the title no longer jumps when it closes
- `Neon World Moods`: The seedground now evolves its own pattern with the world's state instead of drawing overlays: it drains and cools when energy is low, warms and brightens on long chains, and above 100 energy its ridges ignite as flowing rainbow lines with lamps. Overflow meter cells shimmer iridescent (a GPU mode of the cell shape) against a slightly calmer base fill, and the menu buttons are seed-tinted glass, tuned halfway between the former dark fill and a light pane
- `Neon Seedground`: The background's colour edges now flow in smooth curves: the paint warp folds more calmly, its slit sweep is one long gentle wave, and the composite no longer slits or pixel-snaps the background (only the machine and cards), telling them apart by the scene's coverage
- `Neon Overload`: Crossing 100 energy no longer fires shockwaves, a spark burst, a shake, or chromatic splitting — canvas lensing now belongs to card matches only. Instead the world comes alive: GPU illuminations (rainbow garlands along the seedground's contours, travelling beads of light, twinkling lamps) run while the overflow lasts. The meter's fill is lighter (lifted toward white with a minimum brightness), and its empty cells stay visible when energy runs out. When a refund number arrives the meter now fills in smoothly instead of jumping
- `Neon Meter Bolts`: The bolts in full meter sections are larger and drawn as crisp near-black cut-outs (a flat ink mode of the bolt shape), so the moves left read at a glance
- `Neon Energy Type`: The energy value, the refund numbers flying into it, and a move's net change now share one font, size, and tracking, and refund numbers keep their size in flight, so all of them read as the same quantity
- `Backlog`: The tester confirmed the classic card-hold highlight fix on the affected iPhone; the Rust/WASM scene-kernel research was dropped (frames build in 0.2–0.7 ms and heavy frames are smooth on the owner's devices)
- `Tooling Cleanup`: Removed Stylelint (six packages, its override, `.stylelintrc.json`, and the `lint` script; 99 packages fewer installed) at the owner's request, and pinned `picomatch` 4.0.7 at the root so `svelte-check` no longer resolves the 2.x copy that `datastore-fs` pulls in: `npm ls --all` is clean. Quality validation is now `npm run check`, `npm test`, and `npm ls --all`
- `Architecture Guards`: The domain graph now forbids the Neon scene and renderer from importing the sound module (they only name events) and keeps the world's tuning module free of app imports; the validator passes. The Neon browser suite also checks the shared right line on a rendered frame
- `Build Hardening`: Resolved the remaining glob/minimatch advisories in the Workbox chain by overriding `glob` to 14.0.6 for `workbox-build` only (the latest Workbox still pins glob ^11); full `npm audit` is now clean. The service worker precaches the identical file list, and a regression test guards the override and Workbox's one glob call
- `Classic Energy Ghost`: In the classic client an energy gain within 0–100 first shows as a colour-cycling ghost segment between the old and the new value; the bar and its number take it in a moment later, then the ghost fades. Spending, overflow above 100, the low-energy warning, and the game-over flip are unchanged; rapid mode shows gains at once
- `Neon Owner Verification`: The owner checked Neon on devices (plastic material, refund numbers flying into the energy value, phone layout, game-over timing, heavy-frame smoothness) and listened to the generative sound layer (world keys, streak and chain steps, chords, the overload run, echo, music processing): accepted as is; the animation snap grid stays at 1/8 card
- `Leaderboard Colors`: Place colours come from one shared rule again — the hundreds digit of the place as printed, as the classic client always drew it (`100` takes digit 1); Neon had coloured `100` as 0 and the unranked `???` row as 9
- `Neon Energy Panel`: Every full meter section now carries a bolt, so counting bolts counts the moves left; the bolt is no longer a unit sign (values and refunds are plain numbers). The display's combo totals, the score, the last column's card digits, and the energy value end on one right line, as in the classic client (a bold total was also measured with the regular font and sat off by a few units). At game over the meter powers down instead of turning into text; the game-over screen says "out of energy" and opens only after the power-down (its timer can no longer be restarted by store updates)
- `Neon Menu Column`: The open menu is a centred column instead of a full-screen panel — a third of the screen where there is room beside the machine, otherwise a little wider than the game column, full width on phones — so the world's background stays in view on both sides
- `Neon Refunds`: Broken cards now shatter into chips of their own plastic (not holograms), a little larger, that simply scatter: they no longer bounce or twitch at the bottom of the screen (it is open), and a strike ends a pixel half the time. The refund is the `+N` number itself — it flies from the matched cluster to the energy value, and the meter rises when it arrives, with a swell of the value and a note answering the shatter. The bolt icon moved to the panel's right edge, after the energy value, and a move's net energy is a plain signed number outside the panel (to the right on desktop, below on phones), in rapid mode as well
- `Neon Living Plastic`: Cards are glossy plastic lit by one key lamp that drifts above the board, leans toward the card in focus, and swings with the camera; their clear coat mirrors the seedground. Broken-card pixels (8 × 8 per card) now vary in size from 1/12 to 1/16 of the card and no longer shrink on impact; their collisions test only nearby bodies (a bucketed mid phase cut the heaviest shatter's p95 frame cost by about a third). Dark gradients no longer band, and an adaptive resolution change no longer shows a black frame
- `Neon Generative Sound`: Every world sounds in its own key (root, scale, and echo time from the seed). Repeated pluses on one card climb the scale, each chain step starts higher and rings out longer, simultaneous groups strum a chord of their digits, and crossing 100 energy runs up the scale and doubles cues an octave above. Sounds and music pass a Web Audio bus: power cuts muffle everything, menus and game over dim the music, heat and overload brighten it, and every shatter ducks it, and low energy takes the music's top away. A safety limiter keeps a big combo's stacked sounds from clipping without changing quieter moments, and long streaks or deep chains fold by octaves instead of turning shrill. The "out of energy" turn now keeps the classic 800 ms timing; the game-over result cycles the records like the classic score button, and a new record wears the random colour. Arrow keys now walk the classic ring in Neon too (board ↔ score ↔ display, ←/→ cycling the score) and ↑/↓ walk every screen's controls with wrap-around; starting a new game from the menu after a game over no longer asks for confirmation, as in the classic client; relay addresses are cleaned while typed, as in the classic client
- `Ego Peer`: Added `npm run ego`, a one-command self-hosted local network (localhost relay plus headless leaderboard peer with isolated, gitignored state seeded from the validated bootstrap data); relay and leaderboard nodes accept path/listen env overrides
- `Neon Client`: Added an alternative `/neon/` WebGL 2 client — a neon arcade machine with lit cushion cards that fuse into cluster slabs, a typed terminal combo log, nine digit-specific pixel destructions, physics particles that land on the energy block, holographic energy numbers, a charge-up aiming reticle, seed-generated backgrounds that morph with every match, overload and low-power effects, bloom and shockwave refraction; touch/keyboard controls, accessible dialogs, graphics recovery, and offline resume. The classic client remains the default and shares the same core, saves, and P2P records
- `Neon Sound`: Neon has its own sound set in the Mega Drive's voice (YM2612-style FM and SN76489-style PSG, pre-rendered by a script into one 120 BPM beat-grid sound map that a same-tempo reinterpretation can replace, varied generatively at playback) covering every animation: charging, fragments, fusion and parting, landings, console typing, energy, links, shockwaves, overload, brownout, menus, buttons, and a cue when it is your turn again
- `Turn and Generation`: Neon makes the end of a move unmistakable (the board frame powers back up and two comets close its circuit) and shows every intermediate generation of a new world, as in the classic client
- `Leaderboard`: Both clients page the leaderboard through the shared contract (ten hundreds, then your own row); Neon adds two-line rows with a bar to each record (its log share of first place), a larger podium, a pulsing own row, tooltips, and ↑/↓, ←/→, PageUp/PageDown navigation
- `Neon Identity`: Each world's seed now tints the whole interface except the cards (frames, translucent energy-glass panels, title, console, score, energy meter, menus, switches); energy is drawn on the brighter hologram layer over a slightly dimmer machine; slit-scan runs in three depth layers; the title stays in place at all times; the console fades in with a single scan sweep and a caret only while typing; the focus brackets never stick; card digits are optically centred; options use neon switches
- `Neon Polish`: Larger cards with a narrow gap; cards are symmetric rounded cushions with a chamfered front facet; clusters now fuse and part like liquid (edges reach and meet, then the neck widens; parting pinches first), with one shared shading box per slab; card fragments are holographic, organic chips (8 × 8 per card, worn down by every impact, a third flying through cards) that rebound from the energized energy block; flashes are hot tinted light; bloom is reserved for highlights; energy cells are exact parallelograms with wider sections and no marker lines; the bolt glows within its outline; overflow is a calm light sweep; the display and the body stand apart with open air between; the slit-scan background stays strictly horizontal; the `SCORE` label appears on hover; the charge of a held card rings out from that card's own centre even inside a cluster; a brownout is felt in depth (holograms vanish, background and machine go dark, cards only dim)
- `Neon Bonuses`: Simultaneous matches link their groups with lightning (×2), add per-group shockwaves (×3), and flash the machine (×4+); chained matches raise a heat that recolors the machine frame, deepens the background morph, and splits the frame chromatically; links carry energy to the meter on longer chains
- `Client Parity`: Both clients now offer the same menu (rules screen, link to the other client), options (music, cluster hints), and world signature, defined once in the new `@digifall/client` contract; optional ambient music ("afterlight") starts after the first interaction
- `Hold Reliability`: A hold of 400 ms or longer now always adds one, in both clients, even when the device is busy; a release processed ahead of the overdue hold timer no longer cancels the move
- `Record Validation`: Isolated live personal-record initialization and player-name resets from replay defaults, preventing a first valid personal best from contaminating the validator's baseline and timing out
- `Leaderboard Reliability`: Replay corrections now preserve newer personal bests and unrelated local score/combo records; accepted leaderboard updates again trigger throttled peer synchronization. Startup snapshots are validated once, and personal bests no longer cause duplicate persistence writes or redundant root computation; browser regressions cover IndexedDB hydration, validation, fake-peer sync, and concurrent local updates
- `Engine Maintenance`: Match logs and energy credit now share one matched-card total, removing duplicate aggregation and repeated digit-list allocation; added rapid/animated accounting and timing checks, with unchanged replay results for all 531 bootstrap records
- `Dependency Cleanup`: Removed unused Gossipsub and its legacy libp2p dependency branch (45 lockfile package entries); browser, relay, and headless leaderboard retain their active Floodsub implementation
- `Client Contract`: Added the framework-agnostic `@digifall/client` workspace (menu/options/rules definitions, score cycle, game-over and new-record semantics, leaderboard ranking and place colors, relay editing, identity rules, music) with unit tests; classic score cycling and seedground generation now use shared modules, with a regression test proving identical classic backgrounds
- `Client Routing`: Canonicalized slashless `/neon` instead of falling through to classic HTML; missing documents now return 404, and all Neon entrypoint variants preserve queries/fragments online and offline. Previously installed PWA workers retire in dev without clearing browser data; routing and migration regressions cover both paths

## 0.15.8 Build Dependency Hardening

- `Build Hardening`: Prevented merged build configuration objects from inheriting input-controlled prototype properties by pinning a reviewed, compatible deepmerge fork; added regression checks through both Svelte and Workbox/Rollup dependency paths, without changing gameplay or saved records

## 0.15.7 Keyboard Controls and Cleanup

- `Keyboard Controls`: Fixed Tab navigation between the game and overlays, dismissing the new-game confirmation without closing the menu, score switching with arrows/Enter/Space, and horizontal card-focus restoration after returning from the menu
- `Maintenance`: Card-hold handling uses direct callbacks and native AbortController-owned listeners instead of a custom event bridge and manual listener teardown; Android release metadata and publish guards are computed once, and SDK setup is simplified without changing gesture timing or release safety checks

## 0.15.6 Card Hold Highlight Hotfix

- `Touch Controls`: Fixed a long-press highlight that could stay on a reused card after changing rapid mode; interrupted holds now clear their highlight and timer on reset, focus loss, backgrounding, and opening an overlay
- `Android Compatibility`: Production Android delivery targets Android 16 (API 36), verified in the signed APK before upload; CI explicitly provisions a compatible Bubblewrap SDK/toolchain while preserving minimum API 21 device support
- `Dependencies`: Refreshed compatible Svelte, Vite, libp2p, and tooling versions and their lockfile dependencies; production dependencies have no known audit vulnerabilities, while remaining low/moderate build-tool advisories are tracked separately
- `Regression Coverage`: Added deterministic gesture-lifecycle tests and browser coverage for mode changes, interrupted holds, resets, and matched-card reuse; browser checks run in PR validation and Android release CI
- `P2P Infrastructure`: Updated default relays to `r2.digifall.app` and `r4.digifall.app`, removing `r1` and `r3` from the default list
- `Relay Deployment`: Successful installation prints the complete public relay multiaddr for adding it to the game, using the Peer ID from the current systemd invocation rather than stale logs
- `Relay Deployment`: Reuses accessible Node.js ≥22 and matching npm without global upgrades, with isolated fnm-managed Node 26 fallback and its required system libatomic dependency; systemd runs the selected Node directly and startup verification checks the actual service without disabling SELinux
- `Relay Deployment`: Webroot certificate issuance no longer installs the unnecessary Certbot nginx plugin, and both package-manager paths supply `python3-pyparsing` to repair existing plugin installations missing that dependency; redeployment scopes Git's ownership exception to the application repository
- `Relay Removal`: Optional cleanup can be skipped without aborting uninstallation, and canonical-path validation prevents automatic deletion outside `/opt/digifall`; shared runtimes are retained

## 0.15.5 Match Animation Smoothness

- `Rendering`: Matched cards visibly blink again — the match flash was hidden by a rendering issue with filtered layers on composited cards and now draws directly on the card layer
- `Rendering`: Matched cards dissolve with a soft blur-and-shrink effect instead of a hard cut
- `Rendering`: Match highlight sliders animate with GPU transforms and opacity instead of per-frame clipping, removing the stutter during match resolution on mobile

## 0.15.4 Mobile Fall Animation Smoothness

- `Rendering`: Card fall animations now use GPU-composited transforms instead of layout offsets, removing per-frame reflow on mobile — falling cards stay smooth during match resolution on low-end devices
- `Rendering`: Leaderboard type switching (combos/scores) animates with transforms instead of layout offsets
- `Engine`: Match collapse in the deterministic core dropped from quadratic filter-and-sort to a single pass, speeding up match resolution and record replay validation
- `Dependencies`: Refreshed the libp2p stack, Svelte, Vite, PostCSS, and related lockfile dependencies; fixed the high-severity `brace-expansion` advisory (0 known vulnerabilities)

## 0.15.3 Android 16 Compatibility Hotfix

- `Android Compatibility`: Android release builds now compile against and target Android 16 (API level 36) while preserving Bubblewrap's minimum-device compatibility, satisfying the Google Play target API requirement
- `Dependencies`: Refreshed Svelte, Vite, Stylelint, Prettier, libp2p, and related lockfile dependencies to their latest compatible releases

## 0.15.2 Relay and Leaderboard Reliability

- `P2P Infrastructure`: Updated default relays with the refreshed `r1.digifall.app` peer id and added `r3.digifall.app` as a third built-in relay path for better network resilience
- `P2P Infrastructure`: Relay share links can now open the Relays overlay with a sanitized `?relay=` or `#relay=` multiaddr preview before adding it to user relay settings
- `Leaderboard Reliability`: Headless leaderboard persistence now writes snapshots atomically through a serialized save queue, preventing interrupted or overlapping saves from corrupting `nodes/leaderboard/data.json`
- `Leaderboard Reliability`: Headless leaderboard startup now fails closed on malformed persisted JSON instead of silently treating corrupted persistence as empty data
- `Relay Deployment`: Relay deployment now respects an existing Node.js runtime, installs NodeSource Node.js 26 only when no `node` is available, refreshes npm to the latest stable release, and fails if the relay smoke test exits before verification completes
- `Leaderboard Reliability`: Local personal-best records are now replay-audited before leaderboard promotion, valid records can be normalized upward to replay-derived values, and invalid records stay local-only with debug diagnostics instead of being published or deleted
- `Developer Experience`: Added generated high-score replay coverage that compares validation-style replay with live-like core startup replay and rejects non-energy-sized inflated local-record values while preserving replay-value diagnostics

## 0.15.1 Leaderboard Hotfix

- `Leaderboard Reliability`: Local personal bests are now replay-validated and synced into the IndexedDB-backed leaderboard regardless of the current game phase, so high-combo records saved during combo resolution are not stranded in localStorage

## 0.15.0 Android Play Release Pipeline

- `Android`: Added a Bubblewrap Trusted Web Activity configuration for package `com.llblab.digifall`, version-synced from `package.json`, so Digifall can ship to Google Play as a hosted PWA wrapper
- `CI`: Added pull request validation and an idempotent Android release workflow that detects package version bumps, creates or updates GitHub Releases, builds signed Android App Bundles, and can upload to Google Play
- `Release Automation`: Added Android version-code, version-bump detection, TWA version sync, and release-notes generation scripts with manual dispatch support for the first internal catch-up release
- `Documentation`: Added Android/Google Play release documentation covering required secrets, Play Console setup, manual dry run/internal publish commands, asset links verification, and device checks
- `Safety`: Expanded ignore rules for keystores, service account files, signed APKs/AABs, and local secret material so release credentials and artifacts stay out of git
- `Node Entrypoints`: Renamed server node entry files to explicit `.mjs` names (`relay.mjs`, `leaderboard.mjs`, `validate-records.mjs`) while keeping npm scripts as the operational interface

## 0.14.5 iOS Energy Reliability

- `Reliability`: Startup replay now marks the game as not ready while persisted moves are being rehydrated, preventing iOS rapid-mode touches from being ignored during the restore window instead of being mistaken for valid moves
- `Reliability`: Rapid-mode user moves now debit energy directly in the move transaction, matching replay behavior and avoiding dependence on the energy-buffer drain subscriber
- `Input`: Board long-press actions now check both game readiness and phase progress before committing a plus action, hardening startup/reset races
- `Input`: Rapid-mode touch starts now commit a card move immediately, restoring tap-to-plus behavior on touch devices while preserving long-press protection for normal mode
- `Developer Experience`: Added core state-machine regression tests covering rapid and animated energy debit, replay readiness, ignored live input during replay, and reset readiness
- `Dependencies`: Refreshed Svelte, Vite, Stylelint, Prettier, libp2p, and related lockfile dependencies for the 0.14.5 release
- `Build`: Removed the deprecated Vite dependency optimization override; Vite 8 now builds cleanly without the old `esbuildOptions` setting

## 0.14.4 Architecture Guardrails

- `Architecture`: Added project-local Domain DAG validation config and vendored the Domain DAG skill under `.agents/skills/domain-dag`, covering browser source, shared leaderboard package, server nodes, scripts, layer direction, and core boundary rules
- `Documentation`: Linked Domain DAG validation from the root README architecture overview and added a docs index for project-control navigation

## 0.14.3 Mobile Safari Hotfix

- `Reliability`: Board/card long-press surfaces now explicitly disable native selection/callout gestures and cancel touch defaults so iOS long taps remain gameplay actions
- `Reliability`: localStorage reads and writes now fail soft so unavailable, full, private-mode restricted, or corrupt browser storage cannot block gameplay state updates such as energy drain after moves
- `Dependencies`: Refreshed the root package lock metadata for the 0.14.3 release and preserved npm's optional peer placeholder for `svelte-check`'s nested `fdir` dependency
- `Developer Experience`: Added Node test coverage for localStorage fallback behavior and leaderboard protocol helpers so `npm test` and `npm test --workspaces` have passing validation paths

## 0.14.2 Dependency Lock Refresh

- `Dependencies`: Regenerated `package-lock.json` from the upgraded `package.json` dependency set so clean `npm install` resolves `@sveltejs/vite-plugin-svelte@7.1.2` with `vite@8.0.13` instead of the stale Vite 7 tree
- `P2P`: Removed the `use-all-relays` localStorage debug flag; browser clients always use relay rotation gating
- `Validation`: Kept replay validation in `src/validation.js` as the single source for record replay validation and input sanitizers, with isolated initial store state for parallel replay checks
- `Validation`: Added `npm run validate-records` for replay-validating leaderboard record JSON from a file path or stdin
- `Validation`: Leaderboard nodes now replay-validate inbound and persisted records instead of trusting received data
- `Validation`: Removed invalid `vggjj` highCombo record whose replay value is 3, not the persisted 303

## 0.14.1 Second Default Relay

- `P2P Infrastructure`: Added `r2.digifall.app` to `DEFAULT_RELAYS`, giving clients and nodes a second built-in relay path for better network resilience
- `P2P Infrastructure`: Bumped `@digifall/leaderboard` to 1.1.1 alongside the app version
- `P2P Infrastructure`: Refreshed tracked leaderboard node data for bootstrap/backup continuity
- `CI`: Deploy workflow now uses Node.js 24 with latest checkout/setup-node actions so `npm ci` runs under npm 11, matching the lockfile-generating local toolchain and avoiding npm 10 optional peer lockfile drift
- `Context`: Removed rolling completed-work history from durable agent protocol; completed delivery history now belongs in this changelog per ABC context split

## 0.14.0 Bump Deps + New Default Relay

- `Leaderboard Protocol`: `LeaderboardCore` now reads queue snapshots through a compatibility helper, supporting current `snapshot()` and older iterable/data-based Uniqueue instances
- `Leaderboard Protocol`: Adapted `LeaderboardCore` to documented `snapshot()` and `get()` APIs instead of private `.data` / `.indexes` internals
- `Leaderboard Protocol`: Fixed persisted leaderboard loading after dependency upgrades
- `Leaderboard Protocol`: Preserved top-N behavior by treating self-evicted low-priority records as no-op updates
- `Relay Deployment`: GitHub Pages deploy now uses Node.js 22; `package.json` and lockfile declare `node >=22`; lockfile includes npm 10-compatible optional peer entries
- `Relay Deployment`: Overrode `stylelint-order` to a Stylelint 17-compatible version and narrowed lint globs to source/html inputs so generated `dist/` assets are not linted
- `Relay Deployment`: Inlined the needed shell helpers into both relay lifecycle scripts so one-file `curl` installs do not depend on local or remote helper scripts
- `Relay Deployment`: Relay deployment now verifies both Node.js 22+ and npm, installing NodeSource Node.js when a distro provides node without npm
- `Relay Deployment`: Fedora/RHEL/CentOS deployment now supports both `dnf` and `yum`, with optional EPEL, certbot-nginx, and SELinux utility fallbacks
- `Relay Deployment`: Relay service now uses the resolved absolute npm binary instead of relying on `which npm` during unit generation
- `Relay Deployment`: Temporary relay smoke test now uses `runuser` before falling back to `sudo`
- `Relay Deployment`: Refactored removal into safer idempotent steps with explicit confirmation, safe app-directory deletion guard, nginx reload validation, and shared helpers

## 0.13.0 Svelte 5 + Dynamic Relays

- `P2P Infrastructure`: Users can add, remove, and reset relay servers via new Relays overlay in Options
- `P2P Infrastructure`: New default relays auto-inject on app update; removed defaults auto-cleanup; custom user relays preserved
- `P2P Infrastructure`: Migrated to libp2p v3 with floodsub, replacing gossipsub, and updated stream handling from it-pipe to event-based API
- `P2P Infrastructure`: Added `nodes/relay/` for self-hosted relay servers with `scripts/deploy-relay.sh` for one-command deployment
- `P2P Infrastructure`: Added `nodes/leaderboard/` headless peer with persistent storage, with `data.json` tracked in git for bootstrap and backup
- `P2P Infrastructure`: Added `DIGIFALL_RELAYS` and `DIGIFALL_RELAY` env vars for custom relay configuration in server nodes
- `Svelte 5 Migration`: Full migration from Svelte 4 reactive statements to Svelte 5 runes
- `Svelte 5 Migration`: Migrated from `on:event` directive syntax to `onevent` attribute syntax
- `Svelte 5 Migration`: Replaced slots with `{@render children()}` snippet pattern in Dialog and VirtualScroll components
- `Validation & Security`: Added `MAX_MOVES_LENGTH` early rejection before replay to prevent DoS via oversized records
- `Validation & Security`: Added `validateMultiaddr()` and `sanitizeMultiaddr()` for relay address validation
- `Architecture`: Added `@digifall/leaderboard` shared npm workspace package for P2P leaderboard protocol
- `Architecture`: Renamed stores with `Store` suffix, added `.get()` synchronous accessor, created `createStore()` and `createDerivedStore()` factories
- `Architecture`: Refactored persistence to `createLocalStorageStore()` and `createIndexedDBFactory()` with custom load/save support
- `Architecture`: Added derived relay store chains from `relaysStore` to `activeRelaysStore` to `relayPeerIdsStore`
- `Architecture`: Restructured `nodes/` into separate `nodes/relay/` and `nodes/leaderboard/` folders
- `Developer Experience`: Added comprehensive project context documentation for AI-assisted development
- `Developer Experience`: Added JSDoc typedefs for core entities such as Card, GameRecord, ComboRow, and LogEntry
- `Developer Experience`: Added scripts for `npm run check`, `npm run format`, `npm run relay`, and `npm run leaderboard`
