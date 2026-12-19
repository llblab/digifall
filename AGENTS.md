# Project Context

## Meta-Protocol Principles

Living protocol for continuous self-improvement and knowledge evolution:

1. Mandatory Enhancement: Every task ends with context updates
2. Protocol Evolution: Rules improve when better workflows emerge
3. Context Optimization: Prevent growth through cleanup protocols
4. Knowledge Consolidation: Preserve insights from rotated entries
5. Single Source Authority: Create navigation, not duplication
6. Wisdom Distillation: Transform experiences into architectural guidance
7. Decreasing Abstraction: Organize general → specific
8. Garbage Collection: Audit and remove obsolete information
9. Evolutionary Design: Build protocols for their own enhancement

## 1. Overall Concept

Trustless P2P puzzle game with deterministic replay-based validation and serverless leaderboard synchronization.

### Philosophical Foundation

Not a traditional game-as-product, but a protocol-as-game:

- Collective Identity: PlayerName is shared credential—multiple players cooperate under single name, collectively improving leaderboard position. Gaming becomes collaborative achievement rather than individual competition
- Immortal Software: Open source + anyone-can-run-relay = game survives creator's disappearance. No central authority, no shutdown switch, no single point of failure
- Protocol Autonomy: Not "decentralized app with P2P feature" but "self-sustaining protocol that happens to be a game". Infrastructure is democratized—participants are peers, not users

## 2. Core Entities

- Card: Positioned game piece with value (1-9), coordinates, and animation state
  - See: [Card typedef](src/core.js#L8-L16)
- Game State: Reactive store collection (cards, energy, score, phase, moves, options)
  - See: [game object](src/stores.js#L94-L107), [INITIAL_VALUES](src/constants.js#L56-L93)
- Phase: Game loop state machine (initial → idle → plus → blink → match → fall → extra → combo → score → gameOver)
  - See: [PHASES enum](src/constants.js#L48-L58), [PHASE_LOGICS](src/core.js#L606-L617)
- Seed: Deterministic PRNG root derived from playerName + timestamp
  - See: [getSeed()](src/core.js#L727-L739)
- Record: Validated game result with type, moves sequence, playerName, timestamp, and value
  - See: [GameRecord typedef](src/validation.js), [RECORD_TYPES](src/constants.js#L60)
- Client Contract: Framework-agnostic `@digifall/client` package defining what every client offers (menu, game-over actions, options, rules, score views, game-over/new-record semantics, leaderboard ranking, relay editing, identity rules, music)
  - See: [@digifall/client](packages/client/index.js), [Client Features and Parity](docs/classic-features.md)
- Neon Client: Alternative WebGL 2 implementation at `/neon/` and an effects research ground, on the same core, stores, saves, P2P protocol, and client contract as the classic client
  - See: [Neon client guide](neon/README.md), [renderer](src/neon/renderer.js), [scene](src/neon/scene.js), [input surface](src/neon/NeonBoard.svelte)
- Seedground: Seed-derived visual identity of a world (four prime periods, four hues); classic draws stripes, Neon builds a cached gradient mesh from the same data
  - See: [getSeedground()](src/seedground.js), [neonSeedground()](src/neon/theme.js)
- Relays Config: Atomically-managed relay state with active list and applied defaults tracking
  - See: [relaysStore](src/stores.js#L80-L85), [INITIAL_VALUES.relays](src/constants.js#L89-L93)
- UniQueue: Priority heap + unique key map for leaderboard deduplication and sorting
  - See: [@llblab/uniqueue](https://www.npmjs.com/package/@llblab/uniqueue)
- LeaderboardCore: Shared protocol logic class managing queues, root hashes, and handler factories
  - See: [@digifall/leaderboard](packages/leaderboard/index.js)
- libp2p Node: Browser-based P2P networking with relay transport and floodsub
  - See: [initP2PLeaderboard()](src/leaderboard.js#L139-L210)
- Relay Node: Server-side libp2p circuit relay + pubsub peer discovery
  - See: [nodes/relay/relay.mjs](nodes/relay/relay.mjs), [scripts/deploy-relay.sh](scripts/deploy-relay.sh)
- Leaderboard Node: Headless server-side leaderboard peer with persistent storage
  - See: [nodes/leaderboard/leaderboard.mjs](nodes/leaderboard/leaderboard.mjs), [data.json](nodes/leaderboard/data.json)
- Ego Peer: Self-hosted isolated local network (localhost relay + headless leaderboard peer) with gitignored state
  - See: [nodes/ego/ego.mjs](nodes/ego/ego.mjs), `npm run ego`

## 3. Architectural Decisions

### Critical (Core invariants - changes require architectural review)

- Deterministic Core Logic: All game mechanics use seeded PRNG for full reproducibility
  - Rationale: Enables validation through replay without cryptographic signatures
  - Trade-offs: CPU cost of re-simulation vs cryptographic verification overhead
  - See: [getRandom()](src/core.js#L96-L98), [getSeed()](src/core.js#L727-L739)
- Validation Through Replay: Records validated by re-executing game with same seed and moves
  - Rationale: Mathematical proof of legitimacy without trusted authority
  - Trade-offs: 3-second timeout limit constrains maximum game length
  - See: [validateRecord](src/validation.js)
- P2P Leaderboard: Floodsub + eventual consistency without consensus algorithm
  - Rationale: Zero hosting cost, censorship resistance, community ownership
  - Trade-offs: No global ordering guarantees, requires relay infrastructure for NAT traversal
  - Note: Floodsub is temporary—reintroduce a libp2p v3-compatible Gossipsub dependency with its implementation migration, not as an unused installed fallback
  - See: [leaderboard.js](src/leaderboard.js)

### Tactical (Implementation details - can evolve with justification)

- Plaintext Encryption: libp2p configured without encryption layer
  - Rationale: Validation layer makes encryption redundant—MITM cannot inject invalid records, only waste bandwidth. Defense-by-validation eliminates need for defense-by-encryption.
  - Trade-offs: No privacy (acceptable for public leaderboard), visible traffic (irrelevant since validation is sole trust boundary)
  - See: [plaintext() config](src/leaderboard.js#L270), [relay config](nodes/relay/relay.mjs)
- Svelte 5 Runes: Modern reactive primitives ($state, $derived, $effect)
  - Rationale: Simplified reactivity compared to stores-only approach
  - Trade-offs: Requires Svelte 5+ (no backward compatibility)
  - Pattern: Exported component actions must also work without DOM events; read parent-owned bindable state from its local binding rather than assuming props are exposed by `bind:this`
- Single Core File: All game logic concentrated in core.js (~900 lines)
  - Rationale: Simplifies validation runtime, ensures deterministic execution
  - Trade-offs: Monolithic structure reduces modularity
- Atomic Relay State: Relays stored as `{ active, applied }` object for migration consistency
  - Rationale: Enables bidirectional relay updates—new defaults auto-inject, removed defaults auto-cleanup, user custom relays preserved
  - Trade-offs: Idempotent migration runs on every load (no persistence until user action)
  - See: [loadRelays()](src/stores.js#L107-L125), [relaysStore](src/stores.js#L104-L126)

## 4. Project Structure

- `/src/`: Application source code
  - `core.js`: Pure deterministic game logic and phase state machine (~900 LOC)
  - `stores.js`: Svelte reactive state containers with .get() extension, relay state management
  - `leaderboard.js`: P2P sync protocol (root hash exchange, preview diffing)
  - `validation.js`: Record replay validation, player name sanitizing, and multiaddr validation
  - `persistence.js`: localStorage and IndexedDB store factories (business-logic-agnostic)
  - `sounds.js`: Howler.js audio management
  - `constants.js`: Frozen configuration objects (CORE, KEYS, PHASES, etc.)
  - `*.svelte`: UI components (App, Game, Board, Card, overlays)
- `/neon/`: Alternative client HTML entrypoint and human guide; `/src/neon/` owns its WebGL 2 renderer, scene, effects, accessible input, and dialogs
- `/docs/classic-features.md`: Client feature inventory and classic ↔ Neon parity map
- `/packages/`: Shared npm workspaces
  - `client/`: Client contract shared by all presentations (no framework, no app imports)
  - `leaderboard/`: Shared P2P leaderboard protocol logic
    - `LeaderboardCore` class with queues, root hashes, handler factories
    - Protocol constants (`PROTOCOLS`), utilities (`compare`, `parseMessage`, `toMessage`)
    - Hash functions (`squashIntegers`, `getSeed`, `computeRootHash`)
    - `DEFAULT_RELAYS` as single source of truth
- `/nodes/`: Server-side infrastructure (each node in own folder with colocated data)
  - `relay/`: Standalone libp2p circuit relay for NAT traversal
    - `relay.mjs`: Relay server implementation
    - `peerstore/`: Persistent peer identity (gitignored)
  - `leaderboard/`: Headless leaderboard node for bootstrapping peers
    - `leaderboard.mjs`: Node implementation with replay validation for inbound and persisted records
    - `data.json`: Persistent leaderboard storage (tracked in git for bootstrap/backup)
    - `peerstore/`: Persistent peer identity (gitignored)
- `/scripts/`: Deployment and operations automation
  - `deploy-relay.sh`: One-command relay deployment with systemd + SSL + certbot renewal hooks
  - `undeploy-relay.sh`: Clean removal of relay services, certificates, and user
  - `validate-records.mjs`: CLI validator for replay-checking leaderboard records from JSON files or stdin
- `/public/`: Static assets (fonts, images, sounds, manifest.json)
- `/dist/`: Vite build output (generated)
- `vite.config.js`: Build configuration with PWA plugin
- `package.json`: Dependencies (Svelte 5, libp2p, datastore-idb, howler)

## 5. Development Conventions

### Mandatory (Violations break core guarantees)

- Determinism First: Never use Math.random(), Date.now(), or non-seeded randomness in core logic
  - Rationale: Breaks replay validation if any non-deterministic operation enters core.js
  - See: [getRandom()](src/core.js#L96-L98)
- Reactive Stores with .get(): Extend stores with synchronous getter alongside subscriptions
  - Rationale: Phase logic needs instant state reads without subscription overhead
  - Pattern: `store.get = () => get(store)`
  - See: [createStore()](src/stores.js#L13-L17)
- Validation Timeout: 3-second limit for replay prevents DoS through artificially long games
  - Rationale: Malicious peer could send infinite-length game record; game mechanics naturally constrain legitimate games well below timeout
  - Note: Game difficulty makes 1000+ move records practically unreachable before energy depletion
  - See: [createRecordValidator() timeout](src/validation.js)
- Replay-Compatible State Gates: Core phase/reset guards must not assume UI-only fields exist in validation runtimes
  - Rationale: `createRecordValidator()` constructs a minimal replay game object; broad falsy checks like `!game.ready` can freeze `initial → idle` and reject or hang valid records
  - Pattern: Check explicit UI gate states (`game.ready === false`) when absence should mean “not applicable”; run `timeout 10s npm run validate-records -- nodes/leaderboard/data.json` after core phase/reset/replay changes
  - See: [createRecordValidator()](src/validation.js), [doInitialPhase()](src/core.js)

### Infrastructure (Node Operations)

- Idempotent Deployment: Relay setup must be single-command, creating systemd services and SSL certs automatically
  - Rationale: Radical simplification allows non-technical users to host relays, preventing centralization
  - Validation: Cover fresh installs, repeat deployment, interrupted/legacy installs, and partial or repeated removal on both DEB and RPM paths. Repair known missing dependencies automatically; preserve unrelated services, credentials, and data. Unsupported states must fail with actionable diagnostics rather than destructive guesses; static checks alone do not prove cross-distribution deployment.
  - See: [scripts/deploy-relay.sh](scripts/deploy-relay.sh)
- Early Rejection: Validate record constraints (moves length, field types) before expensive replay
  - Rationale: O(1) rejection of malformed records prevents DoS via crafted payloads
  - See: [MAX_MOVES_LENGTH](src/constants.js#L9), [createRecordValidator()](src/validation.js)
- Symmetric Deploy/Undeploy: Both scripts support interactive and non-interactive modes for deb/rpm systems
  - Rationale: Automated CI/CD pipelines need non-interactive; manual ops need confirmation prompts
  - See: [deploy-relay.sh](scripts/deploy-relay.sh), [undeploy-relay.sh](scripts/undeploy-relay.sh)
- Environment-First Configuration: Server nodes read `DIGIFALL_RELAYS` env var before falling back to hardcoded defaults
  - Rationale: Enables staging/prod separation, custom relay testing without code changes
  - See: [parseRelaysFromEnv()](nodes/leaderboard/leaderboard.mjs#L28-L35)
- Deployment Runtime Validation: Relay deployment must validate both Node.js and npm before installing app dependencies
  - Rationale: Distros can provide a usable `node` binary without `npm`; systemd units should use resolved absolute runtime paths
  - Pattern: Keep curl-installed lifecycle scripts self-contained; reuse Node ≥22 with matching npm only after checking access as `digifall`; otherwise provision Node 26 via fnm in root-owned `/opt/digifall-runtime` without changing system Node/npm or shell profiles. Bind systemd directly to the resolved Node executable and check the real service after startup; keep SELinux enforcing. Undeploy skips must return success under `set -e`, and recursive deletion is limited to canonical `/opt/digifall`.
  - See: [ensure_node_runtime()](scripts/deploy-relay.sh)
- CI Toolchain Parity: Keep GitHub Actions Node/npm aligned with the local lockfile-generating toolchain
  - Rationale: npm 10 and npm 11 serialize optional peer dependencies differently; mismatched npm majors can make `npm ci` reject an otherwise valid lockfile
  - Pattern: Build/deploy workflow uses Node 24/npm 11; if CI Node changes, regenerate and validate `package-lock.json` with that npm major
- Android Target SDK: Apply API-level requirements after Bubblewrap project generation
  - Rationale: Bubblewrap exposes minimum SDK but hardcodes target SDK in its generated Gradle template
  - Pattern: Pin Bubblewrap CLI/core together and align `android/prepare-sdk.mjs` build-tools with that core; provision its SDK layout/packages explicitly. Run `android/configure-sdk.mjs` after `bubblewrap update`, preserve minimum SDK, and verify the signed APK's actual target SDK before publishing
- Git-Tracked Bootstrap Data: Leaderboard `data.json` committed to repo for disaster recovery and new node bootstrap
  - Rationale: P2P network may be empty; git provides backup and historical record of leaderboard evolution
  - Trade-off: Manual commits required to update backup (acceptable for low-frequency changes)
  - Constraint: Bootstrap data must pass `npm run validate-records -- nodes/leaderboard/data.json` before commit
- Release Note Ordering: Version sections in `CHANGELOG.md` must list the most player-visible and user-important changes first, then operational/CI/internal details
  - Rationale: Android release notes are generated from the current changelog section; Google Play truncates `whatsnew-*` text to 500 Unicode characters, so the first bullets become the public store copy
  - Pattern: Start with gameplay, compatibility, platform availability, fixes, and user-facing behavior; put build automation, docs, safety, and refactors later
  - See: [Release flow notes](docs/release-flow.md#release-notes)
- Release Workflow Idempotence: Published version rewrites must not re-upload the same Android versionCode
  - Rationale: Google Play rejects replacing an already published APK; release-commit amend/force-push workflows must detect `vX.Y.Z` already pointing at `HEAD` and skip publish unless manually forced
  - Pattern: Compute Android release metadata and publish eligibility once in `scripts/detect-version-bump.mjs`; workflows consume its decision instead of repeating it in YAML. Preserve tag/prerelease/force guards and consistent `run-name` labels
  - See: [Release flow lever](docs/release-flow.md#release-lever)

### Recommended (Performance and maintainability)

- Phase-Driven Animation: All visual timing derives from phase transitions and duration calculations
  - Rationale: Keeps animation synchronized with deterministic game state
  - See: [checkRapid()](src/core.js#L138-L151)
- Game Surface Owns Touch Gestures: Long-press gameplay zones must suppress browser-native selection/callout/scroll gestures at both CSS and event-listener boundaries
  - Rationale: Mobile Safari can otherwise treat a long tap as text selection or callout instead of the game action; touch listeners that call `preventDefault()` must not be passive
  - Pattern: Scope native-gesture suppression to the board/card surface. `src/longpress.js` owns one cancellable gesture timer and AbortController-managed listeners, and judges a release by event timestamps (browsers may run input before an overdue timer); Board must clear hold state independently of rapid mode and invalidate it on game/mode/overlay changes. Preserve deterministic mechanics and cover state/DOM reuse with `npm run test:browser`
- Alternative Renderer Boundary: Renderers consume state snapshots and phase timing; only composition roots initialize the shared core, and only guarded input writes moves
  - Pattern: Keep WebGL resources, interpolation, context recovery, and logical hit-target coordinates under `src/neon/`; never fork mechanics, save formats, or validation for a visual client. Keep store-backed gates ahead of plain `game.ready` in reactive predicates so startup readiness cannot hide their dependencies
- Client Parity Through the Contract: Features come from `@digifall/client`; clients differ only in rendering, UI idiom, style, and effects
  - Rationale: The classic client is not legacy; parity is structural, so a feature added to the contract reaches every client. Ideas travel both ways and are adapted to each client's idiom (convergent evolution); client-specific accents are allowed if they remove no feature
  - Pattern: Add menu/options/rules/game-over changes to the package first, then render them in both clients; update [the parity map](docs/classic-features.md) and both clients' browser tests together
- Blocking vs Non-Blocking Animation: Only core phase timings (blink, match, fall, score drain) may gate play; every presentation effect is non-blocking
  - Rationale: The move cycle is part of the deterministic protocol; effects are decoration over it. A flashing, flying, or typing effect must never delay the next legal move
  - Pattern: Input gates read store state only (`phase === idle`, no pending `plusIndex`, no overlay, renderer available); effects may outlive their phase and keep running while the player moves
- Neon Design Direction: Owner-voiced principles (layered cake of concepts, bonus progressions, meaning on several levels, diegetic UI, hidden pixel grid) are canonical in [Design Principles](docs/classic-features.md#12-design-principles-owner-direction-neon); record every new direction there before or with implementation. Neon sound is pre-rendered (Mega Drive style FM/PSG, `npm run sounds`) into one 120 BPM beat-grid map (`map.wav` + generated `sound-map.json`, never hand-edited) and varied at playback. Pitch and audio effects are code, not samples: pitched cues are scale degrees in the seed's key (`src/neon/tune.js`), and the scene steers one Web Audio bus through `key`/`mix` cues (`control()` in `src/neon/sounds.js`), which bypass the sound-effects option because the music passes the same bus
- Neon Effect Layers: Material layer (cabinet, panels, board, cards; bloom and refraction apply; kept a step darker) vs holographic layer (numbers and all energy: meter contents, the bolts in full sections, value, lightning, streaks; composited after post, brighter, never colliding). The seed tints everything but the cards (`neonAccent()`); slit-scan has three depth layers (console finest, global, holograms widest)
  - Pattern: Every animated offset snaps to the hidden card-pixel grid (1/8 tile); only card material comes apart in pixels (energy is lightning): a matched slab erodes as one body in the card shader and never leaves its outline (a remnant independent of the cards, so it outlives the blink phase); its white digits stand as bones, then turn into strong holograms (`holo: 2`) that home in on the energy value along an arc, each carrying its own value (the shown energy may lag the model: it rises on arrival, never exceeds the real value, and game logic reads only the model); cards are lit by the scene's one key lamp (`result.lamp`), which lights the board as a whole and never singles out a card; the seedground is the only smooth layer. Digit-specific effects stay inside the matched cluster; global responses (shockwave, seedground morph, shake, pulse) scale with match size, groups, chain, and position only. Hints live inside the machine (diegetic), never as page HUD. Bolts appear only inside full meter sections (one per move left), never as a unit sign; the body column's right line (`INK_LINE` in `src/neon/scene.js`) is shared by display totals, card digits, score, and energy value, aligned by ink (bearings measured per size in rendered frames). Fused tile quads overlap: each member paints only up to the middle of a fused gap, the SDF reach is capped (huge extents lose float precision and seam), and masks apply after derivatives, never as early returns
- Effects on the GPU: new Neon effects are shaders from the start; JavaScript only assembles the frame. The particle engine keeps only small collision-free effects (charge streaks, landing dust, combo sparks); anything larger, such as match effects, is a shader (see [Design Principles](docs/classic-features.md#12-design-principles-owner-direction-neon))
- Rendering Language Choice: Neon stays JavaScript + GLSL; Rust/WASM scene kernels were considered and dropped (2026-11-13: scene frames build in 0.2–0.7 ms on desktop and the owner confirmed smooth heavy frames on devices); reopen only if device profiling shows JS scene building is the bottleneck
  - Rationale: The core must not fork (replay validation authority); per-frame CPU work is a few hundred instances; canvas-only UI frameworks would replace native dialogs, focus, and text input. The painter API (`state + time → instance buffer`) is the swap boundary if profiling ever justifies WASM
- Multi-Client Route Ownership: `/neon`, `/neon/`, and `/neon/index.html` must select Neon online and offline, preserving client query parameters and fragments
  - Pattern: Use MPA routing, never a classic-shell fallback for missing documents. Canonicalize the slashless directory in dev, preview, and the installed worker; static HTML does not vary by query. Retire old production workers only in dev without deleting browser data. Test cached-classic migration and the actual running URL, not only clean test contexts
- Browser Regression Evidence: Use real pointer input for native focus-transfer behavior; synthetic events omit browser default actions
  - Pattern: Keep `page.waitForFunction()` predicates synchronous; import modules with `page.evaluate()` before polling their live state, since a returned Promise can pass the truthiness check before its value is true. Give fixture-specific Vite servers private optimizer caches so tests cannot invalidate an active dev session
- Move Encoding: Game actions serialized as base64-encoded integer arrays for compactness
  - Rationale: Reduces localStorage size and P2P bandwidth
  - See: [getBase64FromArray()](src/core.js#L103-L105)
- Root Hash Optimization: Leaderboard state compressed via squashIntegers() for efficient sync
  - Rationale: Prevents sending full leaderboard on every connection
  - See: [squashIntegers()](packages/leaderboard/index.js#L32-L38), [computeRootHash()](packages/leaderboard/index.js#L48-L56)
- Connection Gating: Limit simultaneous P2P connections (3-5) to prevent resource exhaustion
  - Rationale: Browser tab resource constraints
  - See: [connectionGater.denyDialPeer](src/leaderboard.js#L170-L186)
- Blacklist Invalid Peers: Disconnect and ban nodes failing protocol negotiation
  - Rationale: Prevents repeated connection attempts from incompatible clients
  - See: [blacklist Set](src/leaderboard.js#L49)

### Development Only

- Debug Flags: localStorage gates for development features
  - `debug`: Enable console logging
  - `reload`: Auto-reload interval in seconds
  - See: [constants.js](src/constants.js#L1-L5)
- Relay Fallback: Automatic relay switching on connection failure with 73-second retry interval
  - See: [restoreRelay()](src/leaderboard.js#L125-L137)

### Store Architecture Principles

- Separation of Concerns: `stores.js` declares stores only; `persistence.js` provides generic utilities; business logic lives in components or domain modules
  - Rationale: Prevents circular dependencies, keeps persistence layer reusable
  - Pattern: Load functions passed to store factories, not embedded in persistence.js
- Derived Store Chains: Use derived stores for computed values (e.g., `relaysStore` → `activeRelaysStore` → `relayPeerIdsStore`)
  - Rationale: Automatic reactivity without manual change detection
  - Anti-pattern: Manual `prevValue` tracking in subscriptions
- Idempotent Migration: Relay migration runs on every load without persisting until user action
  - Rationale: localStorage is source of truth only when it differs from defaults; migration is cheap and deterministic
  - Pattern: `load()` transforms data, `save()` happens only on explicit `set()`/`update()`
- LocalStorage as Cache: Client persistence must degrade to in-memory stores when localStorage is unavailable, full, private-mode restricted, or contains invalid JSON
  - Rationale: Mobile Safari can throw on storage reads/writes; gameplay must continue because local persistence is not part of deterministic validation
  - Pattern: Catch storage failures at persistence boundaries, keep reactive store updates synchronous, and reuse safe JSON loaders for custom migrations
- Personal-Best Leaderboard Sync: localStorage personal records must be replay-validated and queued into the IndexedDB leaderboard without phase gating
  - Rationale: highCombo is saved during combo resolution; idle/gameOver-only sync can strand a valid local best until the user beats it again
  - Pattern: Add record type on a copy, replay-validate and normalize the local value, then call `LeaderboardCore.handleRecord()`; its accepted-update callback owns persistence and peer sync
  - Async normalization: Record entries are replaced on updates; apply a replay correction only while the captured entry is still current, merging into the latest store state rather than restoring a pre-validation snapshot
  - Replay baseline isolation: Use `createInitialRecords()` for live initialization and identity resets; never assign `INITIAL_VALUES.records` to a mutable live store, since replay validators must start from unmodified defaults

### Shared Package Principles

- Protocol vs Infrastructure Separation: Shared packages contain protocol logic (message formats, handlers); platform-specific code (libp2p config, storage backends) stays in consumers
  - Rationale: `@digifall/leaderboard` works in browser and Node.js; `createLibp2p()` config differs per environment
  - Pattern: Package exports handler factories; consumer wires them to platform-specific libp2p instance
- Single Source of Truth for Constants: `DEFAULT_RELAYS` lives in `@digifall/leaderboard`, re-exported by `src/constants.js`
  - Rationale: Adding/removing relay requires change in one place
  - Anti-pattern: Duplicating relay lists across files
- Callback-Based Integration: `LeaderboardCore` accepts `onUpdate` callback instead of hardcoding persistence
  - Rationale: Client persists to IndexedDB, server to JSON file—same core, different storage
  - Pattern: Persist and notify peers from `onUpdate`; hydrate saved snapshots once instead of feeding persistence notifications back into core-owned root computation
- Public Dependency Surfaces: Shared protocol packages must consume dependency APIs through documented methods and compatibility shims before falling back to historical internals
  - Rationale: Deployed nodes can run stale dependency builds; `getQueueSnapshot()` supports current `snapshot()` and older iterable/data-based `@llblab/uniqueue` instances

## 6. Pre-Task Preparation Protocol

- Step 1: Review affected entity definitions in section 2 (Core Entities)
- Step 2: Verify alignment with determinism and P2P sync constraints (section 3)
- Step 3: Check relevant conventions from section 5 for implementation patterns
- Step 4: Identify knowledge gaps requiring context enhancement post-task

## 7. Task Completion Protocol

- Step 1: Verify architectural consistency (no non-deterministic operations in core.js)
- Step 2: Execute quality validation: `npm run check` (svelte-check), `npm test`, and `npm ls --all` (dependency graph must stay clean)
- Step 3: Update affected Core Entities (section 2) if data structures changed
- Step 4: Sync root context by responsibility:
  - `AGENTS.md`: durable rules, conventions, architecture, reusable constraints
  - `BACKLOG.md`: open, blocked, gated, or next work only
  - `CHANGELOG.md`: completed delivery history only
  - `README.md` and subtree README files: human navigation and usage entrypoints
- Step 5: Size Management (if AGENTS.md exceeds 300 lines):
  - Trigger garbage collection phase
  - Move completed-delivery history to `CHANGELOG.md`
  - Preserve architectural decisions, rationale, philosophical foundations, and active conventions
  - Remove implementation minutiae superseded by code, resolved open questions, and dated references
