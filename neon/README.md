# Digifall Neon

An alternative client and a research ground for rendering and effects. The classic client remains the default at `/`; Neon lives at `/neon/`. Both implement the same client contract ([`@digifall/client`](../packages/client/index.js)) on the same deterministic core, saves, and P2P records; the feature map is in [Client Features and Parity](../docs/classic-features.md).

## Run

```bash
npm run dev
# Open http://localhost:5173/neon/
```

`/neon` redirects to `/neon/`; `/neon/index.html` is also a direct entrypoint. All variants keep query parameters and fragments, online and offline after PWA installation. Vite uses multi-page routing: missing documents return 404 rather than loading the classic client. If `/neon/` ever shows the classic client, restart `npm run dev` and reload: the dev server retires a previously installed production worker without deleting saves or caches.

```bash
npm run build && npm run preview   # http://localhost:4173/neon/
```

## Play

There is no HUD outside the machine; every control is part of it.

- Board: hold a card for 400 ms to add one (tap in rapid mode). Keyboard: Tab to the board, arrows to choose, Enter / Space / F / J to play.
- Display (top, its own block): the menu — the display panel itself unfolds into a full-height column exactly as wide as the game, in the seed's colours, with a fixed-pitch slit-scan tear while it moves; the world beside it darkens (Escape also opens it). During a move it is the terminal that types the combo log.
- Score panel: cycles score → hi-score → hi-combo; the plain `SCORE` label shows on hover or focus.
- Energy panel: 10 sections of 10 energy; every full section carries a bolt, so the bolts count the moves left, and the meter itself shows every tenth spent. The value ends on the same right line as the score and the card digits.

## Rendering

All visuals are WebGL 2 on one full-viewport canvas; Canvas 2D only rasterizes the glyph atlas.

1. **Seedground** — generated once per seed into a cached texture: a gradient mesh of 3–7 anisotropic control points in the seed's classic hues, folded through a spiral paint warp and read through slit-scan slits. Each frame only samples the cache, then morphs it (matches, overload).
2. **Material layer** — one instanced draw of SDF components ([painter.js](../src/neon/painter.js), [shaders.js](../src/neon/shaders.js)) into an HDR target (RGBA16F when available): panels, glossy plastic cushion cards (symmetric rounded silhouettes with a chamfered front facet at the bottom right, lit by one drifting point lamp and mirroring the seedground cache), fused cluster slabs, the terminal, and broken-card chips of the cards' own plastic.
3. **Post** — dual-filter bloom (soft-knee threshold, five levels), shockwave refraction with a prismatic crest, chromatic aberration during overload, composite with exact colors below a filmic shoulder and sub-step ordered noise so dark gradients never band.
4. **Holographic layer** — floating numbers (matched digits harvested as bluish, scanlined holograms into the energy value, a move's net energy outside the energy panel) and the meter's contents, drawn after post so nothing bends or blooms them.

Frames are requested only while something moves, and render scale adapts to sustained frame time (time-based; applied when the scene is calm, or immediately on a device already crawling); `window.__neon.adaptive` exposes its state in dev; timed effects (low-energy glitches, sheen, random-color steps) wake the renderer instead of polling. DPR is capped at 2 and the canvas at ~3.2 MP. Reduced motion disables interpolation, particles, flicker, and moving post effects without changing rules or moves.

### Effect rules

- **Hidden grid**: shakes, falls, popups, and the reticle move in steps of 1/8 card. A matched slab erodes inside its outline. The refund is carried by the matched digits themselves: they home in on the energy value along an arc, which rises as each arrives. Energy is drawn as lightning, never pixels. The seedground is the one smooth layer.
- **Local vs global**: every matched cluster erodes as one body inside its own outline — a boiling gradient-noise front with a white-hot seam and scorching ahead of it, nothing flying off — with an intensity scaled by the digit; only the card's material goes, and its white digit stands until it turns into a hologram. Global responses (shockwave lens, seedground morph, shake, pulse) depend only on the size, group count, chain depth, and position of the match, never on the digit.
- **Matter vs projection**: matter corrodes on the GPU without physics; a spent meter section goes out in its own slot; energy travels as lightning; numbers are holograms and never collide.
- **Bonus layers**: simultaneity (links, per-group waves, flash) and chain heat (frame color, morph, chroma) are independent progressions with a synergy channel (heat-colored links feeding the meter).
- **Focus**: four compact 3D corner brackets follow the pointer instantly (stiff spring, no glide) and exist only while a move is possible; holding tightens them, firing throws them off. Hovering a cluster sweeps a sheen across its slab. A hold gathers crisp pixel-wide energy streaks that feed the card from behind (over its neighbours, under the card); a +1 is the same charge. `preview("charge")` plays it in the lab.
- **Power**: the first time one move remains, the machine browns out in a seeded flicker (the page around it does not); afterwards only the energy block glitches, at seeded moments. Crossing 100 energy overloads the machine.

### Lab

In development, `window.__neon.preview(n)` plays digit `n`'s corrosion and harvest on a patch of the board without touching the game; `preview("brownout")`, `preview("overload")`, and `preview("bonus")` (three groups on chain step three) play the power and bonus effects.

## Ownership

- [`main.js`](../src/neon/main.js): composition root; initializes the shared core with the shared stores, sounds, and P2P module.
- [`NeonApp.svelte`](../src/neon/NeonApp.svelte): screens built from the shared contract (menu, options, rules, leaderboard, relays, identity, game over) laid out on the machine's four sections like the classic client, music.
- [`NeonBoard.svelte`](../src/neon/NeonBoard.svelte): store snapshots for the renderer, accessible hit targets for cards and panels, input gates, focus sounds.
- [`layout.js`](../src/neon/layout.js) and [`theme.js`](../src/neon/theme.js): the U grid and design tokens, exported to CSS as custom properties.
- [`renderer.js`](../src/neon/renderer.js): GL pipeline, caches, context recovery. [`scene.js`](../src/neon/scene.js): animation model and composition. [`dissolve.js`](../src/neon/dissolve.js), [`particles.js`](../src/neon/particles.js), [`motion.js`](../src/neon/motion.js): signatures, physics, easings and springs. The renderer and scene never import the core or stores and never advance the game.

## Sound

Neon's sounds are synthesized in the Mega Drive's idiom, not recorded: `npm run sounds` renders every event with a YM2612-like FM engine and an SN76489-like PSG into one sound map, `public/sounds/neon/map.wav`, laid out on a 120 BPM beat grid (each sound starts on a beat; [`sound-map.json`](../src/neon/sound-map.json) lists the slots). The synthesized map is written to `map-source.wav`; the live `map.wav` is created when missing and replaced only with `npm run sounds -- --apply`, so a same-tempo reinterpretation dropped in as `map.wav` (any sample rate or channel count) is kept and sliced at the same beats. [`sounds.js`](../src/neon/sounds.js) mirrors the classic sound API for the core, holds the mix (`VOLUME`), the generative variation (`JITTER`, echoes) and the spacing of frequent sounds; the scene reports its own events through the renderer's `onSound` callback.

Pitch and effects are generative ([`tune.js`](../src/neon/tune.js)): each seed gives its world a key (root, five-note scale, echo time on the beat grid), and pitched cues are scale degrees — repeats on one card climb, each chain step starts higher, simultaneous groups strum a chord of their digits, crossing 100 energy runs up the scale. All sounds pass one Web Audio bus (a tone filter that follows the machine's power and a tempo-synced echo whose send follows chain heat, and a safety limiter that acts only on what would clip, leaving the balance between a single match and a big combo untouched); pitched cues are folded by octaves into a range where every sample still sounds like itself; the music has its own strip (low-pass under menus, game over, and power cuts; a high shelf that opens with heat and overload; a duck under every shatter). The scene steers both through `key` and `mix` cues.

## Validation

```bash
npx playwright install chromium
npm run test:browser
npm run build
npm run test:neon:production
```

`scripts/test-neon.mjs` runs real WebGL 2 on SwiftShader and writes screenshots to `${TMPDIR:-/tmp}/digifall-neon` (override with `NEON_SCREENSHOTS`). It covers touch cancellation, mouse focus transfer, keyboard and rapid moves, classic ↔ Neon replay equivalence, a real match with a replay-valid record, context loss and restoration, delayed font loading, the no-WebGL fallback, first-player setup, relay validation, responsive layouts, and 200% zoom; production mode adds offline resume. These checks do not establish mobile GPU performance or WebKit rendering; device verification is tracked in the [backlog](../BACKLOG.md).
