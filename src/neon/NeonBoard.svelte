<script>
  import { untrack } from "svelte";
  import {
    formatSeed,
    isLowEnergy,
    isRandomColorMode,
    nextScoreType,
    SCORE_LABELS,
    SCORE_REVERT_MS,
    getScoreValue,
    shiftCell,
  } from "@digifall/client";

  import { CORE, OVERLAYS, PHASES } from "../constants.js";
  import { createLongpress } from "../longpress.js";
  import { getSeedground } from "../seedground.js";
  import {
    control,
    playHit,
    playLowEnergy,
    playNeon,
    playPlus,
    playSlideIn,
    playSlideMove,
    playSlideOut,
    startCharge,
    stopCharge,
  } from "./sounds.js";
  import game, {
    cardsStore,
    checkSound,
    combosStore,
    energyStore,
    logStore,
    matchedIndexesStore,
    movesStore,
    optionsStore,
    overlayStore,
    phaseStore,
    plusIndexStore,
    recordsStore,
    scoreStore,
    seedStore,
  } from "../stores.js";
  import { BOARD, PANELS, cellPosition, toPercent } from "./layout.js";
  import { createNeonRenderer } from "./renderer.js";
  import { applySeedAccent, neonSeedground } from "./theme.js";

  let { brandTitle = true } = $props();
  let renderer = $state.raw(null);
  let graphicsStatus = $state("loading");
  let cabinet;
  let surface;
  let menuButton;
  let scoreButton;
  let gesture;
  let focus = $state(null);
  let hold = $state(null);
  let selected = $state({ x: 2, y: 2 });
  let reducedMotion = $state(false);
  let scoreType = $state("score");
  let scoreHover = $state(false);
  let scoreTimer = 0;

  const cells = Array.from(
    { length: CORE.columns * CORE.rows },
    (_, index) => ({
      x: index % CORE.columns,
      y: CORE.rows - 1 - Math.floor(index / CORE.columns),
    }),
  );
  const seedground = $derived(
    neonSeedground($seedStore, getSeedground($seedStore)),
  );
  const lowEnergy = $derived(isLowEnergy($energyStore, $phaseStore));
  const scene = $derived({
    cards: $cardsStore,
    energy: $energyStore,
    score: $scoreStore,
    log: $logStore,
    combos: $combosStore,
    moves: $movesStore ? atob($movesStore).length : 0,
    phase: $phaseStore,
    matchedIndexes: $matchedIndexesStore,
    plusIndex: $plusIndexStore,
    focus,
    hold,
    rapid: $optionsStore.rapid,
    cluster: $optionsStore.cluster,
    reducedMotion,
    playerName: $optionsStore.playerName,
    records: {
      highScore: $recordsStore.highScore.value,
      highCombo: $recordsStore.highCombo.value,
    },
    scoreType,
    scoreHover,
    brandTitle,
    paused: Boolean($overlayStore),
    randomMode: isRandomColorMode({
      energy: $energyStore,
      phase: $phaseStore,
      overlay: $overlayStore,
    }),
    seed: $seedStore,
    world: $seedStore ? formatSeed($seedStore) : "",
    seedground,
  });

  $effect(() => renderer?.setState(scene));
  // The shell (menus, switches, buttons) carries the world's accents too.
  $effect(() => applySeedAccent(seedground));
  $effect(() => {
    $optionsStore.rapid;
    $seedStore;
    $overlayStore;
    $phaseStore;
    $plusIndexStore;
    untrack(cancelHold);
  });
  $effect(() => {
    if (lowEnergy) untrack(() => checkSound(playLowEnergy));
  });

  function canPlay() {
    // Track store-backed gates before the core's non-reactive readiness flag.
    return (
      !graphicsStatus &&
      !$overlayStore &&
      $phaseStore === PHASES.idle &&
      $plusIndexStore === null &&
      game.ready
    );
  }

  function indexAt(cell) {
    return $cardsStore.findIndex(({ x, y }) => x === cell.x && y === cell.y);
  }

  function cellAt(event) {
    const button = event.target.closest("[data-cell]");
    if (!button || !surface.contains(button)) return null;
    return { x: Number(button.dataset.x), y: Number(button.dataset.y) };
  }

  /**
   * Focus always follows the pointer, even while the board resolves, so the
   * brackets are already on the right card the moment a move is possible (the
   * scene shows them only then). The classic slide sounds play only when a
   * move is possible: in, move (pitched by value), out.
   */
  function setFocus(cell) {
    const same = cell && focus && cell.x === focus.x && cell.y === focus.y;
    if (same) return;
    if (canPlay()) {
      if (cell) {
        if (!focus) checkSound(playSlideIn);
        const card = $cardsStore[indexAt(cell)];
        if (card) checkSound(() => playSlideMove(card.value));
      } else if (focus) checkSound(playSlideOut);
    }
    focus = cell;
  }

  function activate(cell) {
    if (!cell || !canPlay()) return;
    const index = indexAt(cell);
    if (index < 0) return;
    // The same card pressed again climbs the world's scale (see sounds.js).
    const card = `${cell.x}:${cell.y}`;
    if ($optionsStore.rapid)
      checkSound(() => playHit($cardsStore[index].value, card));
    plusIndexStore.set(index);
    checkSound(() => playPlus(card), { muteRapid: true });
  }

  function cancelHold() {
    gesture?.cancel();
    hold = null;
    stopCharge();
  }

  export function focusBoard() {
    surface?.querySelector('[tabindex="0"]')?.focus({ preventScroll: true });
  }

  function cycleScore(reverse = false) {
    scoreType = nextScoreType(scoreType, { reverse });
    clearTimeout(scoreTimer);
    if (scoreType !== "score")
      scoreTimer = setTimeout(() => (scoreType = "score"), SCORE_REVERT_MS);
  }

  function input(node) {
    surface = node;
    gesture = createLongpress(node, {
      onStart(event) {
        if (!canPlay()) return;
        const cell = cellAt(event);
        if (!cell) return;
        setFocus(cell);
        selected = cell;
        if ($optionsStore.rapid) activate(cell);
        else {
          hold = cell;
          checkSound(() => startCharge(`${cell.x}:${cell.y}`));
        }
      },
      onFire() {
        const cell = hold;
        hold = null;
        if (!$optionsStore.rapid) activate(cell);
      },
      onEnd() {
        hold = null;
        stopCharge();
      },
    });
    return {
      destroy() {
        gesture.destroy();
        gesture = null;
        clearTimeout(scoreTimer);
      },
    };
  }

  function draw(node) {
    let disposed = false;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const updateMotion = () => (reducedMotion = motion.matches);
    updateMotion();
    motion.addEventListener("change", updateMotion);
    createNeonRenderer(node, {
      anchor: cabinet,
      // Key and mix cues steer the sound even when effects are switched off
      // (the music still passes the bus); everything else is a sound effect.
      onSound: (name, options) =>
        control(name, options) || checkSound(() => playNeon(name, options)),
      onStatus(status) {
        if (disposed) return;
        graphicsStatus = status;
        if (status) cancelHold();
      },
    })
      .then((value) => {
        if (disposed) return value.destroy();
        renderer = value;
        if (import.meta.env.DEV) window.__neon = value;
        graphicsStatus = null;
      })
      .catch((error) => {
        if (disposed) return;
        graphicsStatus = "unavailable";
        console.error("Neon renderer:", error);
      });
    return {
      destroy() {
        disposed = true;
        motion.removeEventListener("change", updateMotion);
        renderer?.destroy();
        renderer = null;
      },
    };
  }

  const SHIFTS = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, 1],
    ArrowDown: [0, -1],
  };

  function keydown(event, cell) {
    if (event.code === "KeyF" || event.code === "KeyJ") {
      event.preventDefault();
      return activate(cell);
    }
    const shift = SHIFTS[event.key];
    if (!shift) return;
    event.preventDefault();
    cancelHold();
    // As in the classic client the machine is one vertical ring: up from the
    // top row is the score, down from the bottom row is the display (menu).
    if (shift[1] > 0 && cell.y === CORE.rows - 1)
      return scoreButton?.focus({ preventScroll: true });
    if (shift[1] < 0 && cell.y === 0)
      return menuButton?.focus({ preventScroll: true });
    focusCell(shiftCell(cell, shift[0], shift[1], CORE.columns, CORE.rows));
  }

  function focusCell(cell) {
    selected = cell;
    surface
      .querySelector(`[data-x="${cell.x}"][data-y="${cell.y}"]`)
      ?.focus({ preventScroll: true });
  }

  /** Arrow keys on the display and the score (the rest of the ring). */
  function panelKeydown(event, panel) {
    if (!SHIFTS[event.key]) return;
    event.preventDefault();
    const [dx, dy] = SHIFTS[event.key];
    if (panel === "score" && dx) return cycleScore(dx < 0);
    if (!dy) return;
    if (panel === "score") {
      if (dy > 0) menuButton?.focus({ preventScroll: true });
      else focusCell({ x: selected.x, y: CORE.rows - 1 });
    } else if (dy > 0) focusCell({ x: selected.x, y: 0 });
    else scoreButton?.focus({ preventScroll: true });
  }
</script>

<div
  class="cabinet"
  data-graphics={graphicsStatus || "ready"}
  data-low-energy={lowEnergy || undefined}
  bind:this={cabinet}
>
  <canvas
    class="neon-canvas"
    aria-hidden="true"
    data-renderer={renderer ? "webgl2" : undefined}
    use:draw
  ></canvas>
  <button
    type="button"
    class="panel-input"
    style:left={toPercent(PANELS.log).left}
    style:top={toPercent(PANELS.log).top}
    style:width={toPercent(PANELS.log).width}
    style:height={toPercent(PANELS.log).height}
    aria-label="Menu"
    title="[open menu]"
    disabled={!$seedStore || Boolean(graphicsStatus)}
    onclick={() => overlayStore.set(OVERLAYS.menu)}
    onkeydown={(event) => panelKeydown(event, "menu")}
    bind:this={menuButton}
  ></button>
  <button
    type="button"
    class="panel-input"
    style:left={toPercent(PANELS.score).left}
    style:top={toPercent(PANELS.score).top}
    style:width={toPercent(PANELS.score).width}
    style:height={toPercent(PANELS.score).height}
    aria-label={`${SCORE_LABELS[scoreType]} ${getScoreValue(scoreType, { score: $scoreStore, records: $recordsStore })}. Show next record`}
    title={`score: ${$scoreStore.value}\nhigh score: ${$recordsStore.highScore.value}\nhigh combo: ${$recordsStore.highCombo.value}`}
    disabled={Boolean(graphicsStatus)}
    onclick={() => cycleScore()}
    onkeydown={(event) => panelKeydown(event, "score")}
    bind:this={scoreButton}
    onmouseenter={() => (scoreHover = true)}
    onmouseleave={() => (scoreHover = false)}
    onfocus={() => (scoreHover = true)}
    onblur={() => (scoreHover = false)}
  ></button>
  <div
    class="board-input"
    data-focus={focus ? `${focus.x},${focus.y}` : undefined}
    role="group"
    aria-label="Game board. Hold a tile to add one, or use arrow keys and Enter."
    aria-busy={$phaseStore !== PHASES.idle ||
      $plusIndexStore !== null ||
      !game.ready}
    style:left={toPercent({ ...BOARD, w: BOARD.size, h: BOARD.size }).left}
    style:top={toPercent({ ...BOARD, w: BOARD.size, h: BOARD.size }).top}
    style:width={toPercent({ ...BOARD, w: BOARD.size, h: BOARD.size }).width}
    style:height={toPercent({ ...BOARD, w: BOARD.size, h: BOARD.size }).height}
    onmouseleave={() => {
      setFocus(null);
      cancelHold();
    }}
    inert={Boolean($overlayStore || graphicsStatus)}
    use:input
  >
    {#each cells as cell}
      {@const point = cellPosition(cell.x, cell.y)}
      {@const card = $cardsStore[indexAt(cell)]}
      <button
        type="button"
        class="tile-input"
        data-cell
        data-x={cell.x}
        data-y={cell.y}
        data-value={card?.value}
        aria-label={`Column ${cell.x + 1}, row ${CORE.rows - cell.y}: ${card?.value ?? "empty"}. Add one.`}
        aria-disabled={!canPlay()}
        tabindex={cell.x === selected.x && cell.y === selected.y ? 0 : -1}
        style:left={`${((point.x - BOARD.x) / BOARD.size) * 100}%`}
        style:top={`${((point.y - BOARD.y) / BOARD.size) * 100}%`}
        style:width={`${(BOARD.tile / BOARD.size) * 100}%`}
        style:height={`${(BOARD.tile / BOARD.size) * 100}%`}
        onfocus={() => {
          selected = cell;
          setFocus(cell);
        }}
        onblur={(event) => {
          if (surface.contains(event.relatedTarget)) return;
          setFocus(null);
          cancelHold();
        }}
        onpointerenter={(event) => {
          if (event.pointerType !== "touch" && !hold) setFocus(cell);
        }}
        onkeydown={(event) => keydown(event, cell)}
        onclick={(event) => {
          if (event.detail === 0) activate(cell);
        }}
      ></button>
    {/each}
  </div>
  {#if graphicsStatus}
    <div class="graphics-message" role="status">
      {#if graphicsStatus === "unavailable"}
        <strong>WebGL 2 is unavailable</strong>
        <p>Enable hardware acceleration or use the classic client.</p>
        <a href="/">Open classic Digifall →</a>
      {:else if graphicsStatus === "lost"}
        <strong>Restoring graphics…</strong>
        <p>Your game is safe. Input will resume when the GPU is ready.</p>
      {:else}
        <strong>Powering up…</strong>
      {/if}
    </div>
  {/if}
</div>
