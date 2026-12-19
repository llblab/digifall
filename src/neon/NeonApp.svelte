<script>
  import { onDestroy, onMount, tick } from "svelte";
  import { DEFAULT_RELAYS } from "@digifall/leaderboard";
  import {
    addRelay,
    copyText,
    createMusic,
    fillLeaderboard,
    findSelf,
    formatPlace,
    formatSeed,
    getGameOver,
    getGameOverItems,
    getIdentityChange,
    getMenuItems,
    getPlaceDigit,
    getRelayParam,
    HEADS_UP,
    isOptionEnabled,
    LEADERBOARD_PAGES,
    LEADERBOARD_STEP,
    leaderboardPageAt,
    leaderboardPageTarget,
    leaderboardSelfTarget,
    shiftLeaderboardPage,
    OPTION_ITEMS,
    rankRecords,
    removeRelay,
    replaceRelay,
    nextScoreType,
    getScoreValue,
    RULES,
    SCORE_LABELS,
    SCORE_REVERT_MS,
    SOURCE_URL,
  } from "@digifall/client";

  import { version } from "../../package.json";
  import {
    createInitialRecords,
    KEYS,
    OVERLAYS,
    PHASES,
  } from "../constants.js";
  import { leaderboardStores } from "../leaderboard.js";
  import { attachMusic, playNeon } from "./sounds.js";
  import game, {
    activeRelaysStore,
    checkSound,
    energyStore,
    optionsStore,
    overlayStore,
    phaseStore,
    recordsStore,
    relaysStore,
    resetGame,
    scoreStore,
    seedStore,
  } from "../stores.js";
  import {
    sanitizeMultiaddr,
    sanitizePlayerName,
    validateMultiaddr,
  } from "../validation.js";
  import { PANELS, WELL, toPercent } from "./layout.js";
  import VirtualScroll from "../VirtualScroll.svelte";
  import NeonBoard from "./NeonBoard.svelte";

  const NEW_GAME = "newGame";
  const RULES_SCREEN = "rules";
  const RENAME = "rename";
  const GAME_OVER_DELAY = 1900;

  let board;
  let dialog = $state(null);
  let name = $state(optionsStore.get().playerName || "");
  let nameSanitized = $state(false);
  let recordType = $state(KEYS.highScore);
  let page = $state(0);
  let relayDraft = $state(sanitizeMultiaddr(getRelayParam(location)));
  let relayError = $state("");
  let gameOverTimer = 0;
  // Classic welcome: "heads up!" first, then the name.
  let headsUp = $state(true);

  // Menus live inside the machine, on the same four sections as the game.
  const REGIONS = {
    title: toPercent(PANELS.log),
    sub: toPercent(PANELS.score),
    body: toPercent(WELL),
    foot: toPercent(PANELS.energy),
  };
  const region = (name) =>
    Object.entries(REGIONS[name])
      .map(([key, value]) => `${key}:${value}`)
      .join(";");

  const music = createMusic();
  // The game-over result cycles like the classic score button.
  let overType = $state("score");
  let overTimer = 0;
  function cycleOver() {
    overType = nextScoreType(overType, {
      newRecordHighScore: over.newRecord && over.newRecordHighScore,
      newRecordHighCombo: over.newRecord && over.newRecordHighCombo,
    });
    clearTimeout(overTimer);
    if (!over.newRecord && overType !== "score")
      overTimer = setTimeout(() => (overType = "score"), SCORE_REVERT_MS);
  }
  const leaderboardStore = $derived(leaderboardStores[recordType]);
  const ranked = $derived(rankRecords($leaderboardStore));
  const selfIndex = $derived(findSelf(ranked, $optionsStore.playerName));
  // All 1000 places scroll as one list (virtualized): 1 … 999, then your own.
  const rows = $derived(fillLeaderboard(ranked));
  let scroller = $state(null);
  let startIndex = $state(0);
  let endIndex = $state(0);
  let copied = $state(false);
  const over = $derived(
    getGameOver({
      phase: $phaseStore,
      energy: $energyStore,
      score: $scoreStore,
      records: $recordsStore,
      highScorePrev: game[KEYS.highScorePrev],
      highComboPrev: game[KEYS.highComboPrev],
    }),
  );  const finished = $derived(over.finished);

  // Screens whose heading is the brand keep the machine's own DIGIFALL title
  // (one place, one size, never vanishing); other screens show their own.
  const brandTitle = $derived(
    !$overlayStore ||
      $overlayStore === OVERLAYS.menu ||
      $overlayStore === NEW_GAME ||
      ($overlayStore === OVERLAYS.wellcome && !headsUp),
  );
  const menuItems = $derived(
    getMenuItems({
      phase: $phaseStore,
      options: $optionsStore,
      client: "neon",
    }),
  );

  onMount(() => {
    overlayStore.set(
      !$seedStore ? OVERLAYS.wellcome : relayDraft ? OVERLAYS.relays : null,
    );
  });
  $effect(() => {
    // A new record opens on the record itself (the high score first).
    if ($overlayStore !== OVERLAYS.gameOver) return;
    clearTimeout(overTimer);
    overType = !over.newRecord
      ? "score"
      : over.newRecordHighScore
        ? "highScore"
        : "highCombo";
  });
  onDestroy(() => {
    clearTimeout(overTimer);
    music.destroy();
    clearTimeout(gameOverTimer);
  });

  $effect(() => {
    const enabled = isOptionEnabled($optionsStore, "music");
    // The track passes Neon's bus (filters, ducking) once it may play.
    if (enabled) attachMusic(music.element);
    music.setEnabled(enabled);
  });

  $effect(() => {
    // The energy-to-score drain and the meter's power-down play on the board
    // first; the screen (which says "out of energy") opens only after them.
    // (Keyed on a boolean: `over` is a fresh object on every store tick, and
    // each tick would otherwise restart the timer.)
    clearTimeout(gameOverTimer);
    if (!finished) return;
    const delay = $optionsStore.rapid ? 500 : GAME_OVER_DELAY;
    gameOverTimer = setTimeout(() => {
      if ($phaseStore === PHASES.gameOver) overlayStore.set(OVERLAYS.gameOver);
    }, delay);
  });

  $effect(() => {
    const overlay = $overlayStore;
    if (!dialog) return;
    if (overlay && !dialog.open) dialog.show();
    if (!overlay && dialog.open) dialog.close();
    if (overlay)
      tick().then(() => dialog?.querySelector("[data-autofocus]")?.focus());
  });

  // Opening the leaderboard scrolls to your own place (or to the unranked
  // slot at the end when you are not ranked yet).
  $effect(() => {
    if ($overlayStore !== OVERLAYS.leaderboard || !scroller) return;
    scroller.scrollToIndex(leaderboardSelfTarget(selfIndex, rows.length));
  });
  // The page chips follow the scroll position, and jump on click.
  $effect(() => {
    page = leaderboardPageAt(endIndex, rows.length);
  });
  // Each record's bar is its distance from first place, on a log scale so the
  // whole board stays readable when the top runs far ahead.
  const topValue = $derived(Math.max(ranked[0]?.value ?? 0, 1));
  const share = (value) =>
    Math.log1p(Math.max(value, 0)) / Math.log1p(topValue);

  function jumpToPage(index) {
    page = index;
    scroller?.scrollToIndex(
      leaderboardPageTarget(index, selfIndex, rows.length),
    );
  }

  /** Keyboard on the board: ↑/↓ scroll, ←/→ and PageUp/PageDown page. */
  function leaderboardKey(event) {
    const pageKeys = { ArrowLeft: -1, PageUp: -1, ArrowRight: 1, PageDown: 1 };
    if (event.key in pageKeys) {
      event.preventDefault();
      jumpToPage(shiftLeaderboardPage(page, pageKeys[event.key]));
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step =
        event.key === "ArrowDown" ? LEADERBOARD_STEP : -LEADERBOARD_STEP;
      scroller?.scrollToIndex(
        Math.min(Math.max(startIndex + step, 0), rows.length - 1),
        true,
      );
    }
  }

  async function copySeed() {
    if (!(await copyText(formatSeed($seedStore)))) return;
    copied = true;
    setTimeout(() => (copied = false), 1200);
  }

  async function resume() {
    overlayStore.set(null);
    await tick();
    board?.focusBoard();
  }

  function startNewGame() {
    resetGame();
  }

  function openMenuItem(item) {
    if (item.id === "resume") return resume();
    // As in the classic client, a finished game needs no confirmation.
    if (item.id === "newGame")
      return $phaseStore === PHASES.gameOver
        ? startNewGame()
        : overlayStore.set(NEW_GAME);
    if (item.id === "leaderboard")
      return overlayStore.set(OVERLAYS.leaderboard);
    if (item.id === "options") {
      name = $optionsStore.playerName;
      return overlayStore.set(OVERLAYS.options);
    }
    if (item.id === "rules") return overlayStore.set(RULES_SCREEN);
  }

  function openGameOverItem(item) {
    if (item.id === "newGame") return startNewGame();
    openMenuItem(item);
  }

  function editName(event) {
    const sanitized = sanitizePlayerName(event.target.value);
    nameSanitized = sanitized !== event.target.value;
    event.target.value = name = sanitized;
  }

  function welcome(event) {
    event.preventDefault();
    if (getIdentityChange("", name) === "empty") return;
    optionsStore.update((options) => ({ ...options, playerName: name }));
    // The world is the seed: player name plus the moment it was claimed.
    resetGame(name);
  }

  /** Leaving options with a new name asks first, as in the classic client. */
  function leaveOptions() {
    const change = getIdentityChange($optionsStore.playerName, name);
    if (change === "empty")
      return document.getElementById("player-name")?.focus();
    if (change === "changed") return overlayStore.set(RENAME);
    overlayStore.set(OVERLAYS.menu);
  }

  function acceptRename() {
    recordsStore.set(createInitialRecords());
    resetGame(name);
  }

  function rejectRename() {
    name = $optionsStore.playerName;
    overlayStore.set(OVERLAYS.options);
  }

  function back() {
    switch ($overlayStore) {
      case OVERLAYS.wellcome:
        return;
      case OVERLAYS.options:
        return leaveOptions();
      case RENAME:
        return rejectRename();
      case OVERLAYS.relays:
        return overlayStore.set(OVERLAYS.options);
      case OVERLAYS.menu:
        return $phaseStore === PHASES.gameOver
          ? overlayStore.set(OVERLAYS.gameOver)
          : resume();
      case OVERLAYS.gameOver:
        return resume();
      default:
        return overlayStore.set(OVERLAYS.menu);
    }
  }

  /**
   * ↑/↓ walk a screen's controls and wrap, as in the classic client. A relay
   * being edited keeps its arrows.
   */
  function screenKey(event) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    if (event.target?.tagName === "TEXTAREA" || !dialog) return;
    const controls = [
      ...dialog.querySelectorAll(
        "button:not(:disabled), input:not(:disabled), textarea, a[href]",
      ),
    ].filter((node) => node.getClientRects().length > 0);
    if (!controls.length) return;
    event.preventDefault();
    const index = controls.indexOf(document.activeElement);
    const step = event.key === "ArrowDown" ? 1 : -1;
    const next =
      index < 0
        ? step > 0
          ? 0
          : controls.length - 1
        : (index + step + controls.length) % controls.length;
    controls[next].focus();
  }

  function keydown(event) {
    if ($overlayStore === OVERLAYS.leaderboard) leaderboardKey(event);
    else if ($overlayStore) screenKey(event);
    if (event.key !== "Escape" || !$seedStore) return;
    event.preventDefault();
    if ($overlayStore) back();
    else overlayStore.set(OVERLAYS.menu);
  }

  function toggle(key, event) {
    optionsStore.update((options) => ({
      ...options,
      [key]: event.target.checked,
    }));
  }

  function updateRelays(transform) {
    relaysStore.update((state) => ({
      ...state,
      active: transform(state.active),
    }));
    relayError = "";
  }

  /** As in the classic client, an address is cleaned while it is typed. */
  function sanitizeRelayInput(event) {
    const clean = sanitizeMultiaddr(event.target.value);
    if (clean !== event.target.value) event.target.value = clean;
  }

  function submitRelay(event) {
    event.preventDefault();
    const address = validateMultiaddr(sanitizeMultiaddr(relayDraft.trim()));
    if (!address)
      return (relayError = "invalid multiaddr: /p2p/ peer id required");
    updateRelays((active) => addRelay(active, address));
    relayDraft = "";
  }

  function editRelay(event, index) {
    const value = sanitizeMultiaddr(event.target.value.trim());
    if (!value)
      return updateRelays((active) => replaceRelay(active, index, ""));
    const address = validateMultiaddr(value);
    if (!address)
      return (relayError = "invalid multiaddr: the saved relay is unchanged");
    updateRelays((active) => replaceRelay(active, index, address));
  }

  function switchType(type) {
    recordType = type;
  }
</script>

<svelte:window
  onkeydown={keydown}
  onstorage={() => {
    if (!document.hasFocus()) location.reload();
  }}
/>

<main class="neon-app">
  <NeonBoard bind:this={board} {brandTitle} />
  <p class="sr-only" role="status" aria-live="polite">
    {$phaseStore === PHASES.idle
      ? `Score ${$scoreStore.value}. Energy ${$energyStore.value}.`
      : $phaseStore === PHASES.gameOver
        ? "Out of energy."
        : "Resolving move."}
  </p>
  <dialog
    bind:this={dialog}
    onclickcapture={(event) => {
      if (event.target.closest("button, a, input, label"))
        checkSound(() => playNeon("ui"));
    }}
    class="machine-screen"
    class:celebrate={$overlayStore === OVERLAYS.gameOver && over.newRecord}
    aria-labelledby="screen-title"
  >
    {#if $overlayStore === OVERLAYS.wellcome && headsUp}
      <h2 id="screen-title" class="title" style={region("title")}>heads up!</h2>
      <div class="body" style={region("body")}>
        {#each HEADS_UP as line}<p>{line}</p>{/each}
        <button onclick={() => (headsUp = false)} data-autofocus
          >continue</button
        >
      </div>
    {:else if $overlayStore === OVERLAYS.wellcome}
      <h2 id="screen-title" class="title brand" style={region("title")}>
        digifall
      </h2>
      <form class="body" style={region("body")} onsubmit={welcome}>
        {@render nameField(true)}
        <button type="submit" disabled={!name}>start</button>
      </form>
    {:else if $overlayStore === OVERLAYS.menu}
      <h2 id="screen-title" class="title brand" style={region("title")}>
        digifall
        {#if $optionsStore.rapid}<span class="rapid">rapid</span>{/if}
      </h2>
      <div class="body" style={region("body")}>
        {#each menuItems as item, index}
          {#if item.href}
            <a class="button" href={item.href}>{item.label}</a>
          {:else}
            <button
              data-autofocus={index === 0 || undefined}
              onclick={() => openMenuItem(item)}>{item.label}</button
            >
          {/if}
        {/each}
      </div>
      <footer class="foot meta" style={region("foot")}>
        <span
          class="seed"
          role="button"
          tabindex="0"
          title={copied ? "copied" : "[copy seed]"}
          onclick={copySeed}
          onkeydown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              copySeed();
            }
          }}>{copied ? "copied" : formatSeed($seedStore)}</span
        >
        <a href={SOURCE_URL} target="_blank" rel="noreferrer">source</a>
        <span>{version}</span>
      </footer>
    {:else if $overlayStore === NEW_GAME}
      <div class="body" style={region("body")}>
        <p id="screen-title">start a new game?</p>
        <div class="row">
          <button onclick={startNewGame} data-autofocus>yes</button>
          <button onclick={() => overlayStore.set(OVERLAYS.menu)}>no</button>
        </div>
      </div>
    {:else if $overlayStore === OVERLAYS.options}
      <h2 id="screen-title" class="title" style={region("title")}>options</h2>
      <div class="body options" style={region("body")}>
        {@render nameField(false)}
        {#each OPTION_ITEMS as option, index}
          <label
            class="check"
            title={isOptionEnabled($optionsStore, option.id)
              ? option.on
              : option.off}
          >
            <span>{option.label}</span>
            <input
              type="checkbox"
              checked={isOptionEnabled($optionsStore, option.id)}
              onchange={(event) => toggle(option.id, event)}
              data-autofocus={index === 0 || undefined}
            />
          </label>
        {/each}
        <button
          class="suboption"
          disabled={!$optionsStore.leaderboard}
          onclick={() => overlayStore.set(OVERLAYS.relays)}>relays</button
        >
      </div>
      <div class="foot" style={region("foot")}>
        <button onclick={leaveOptions}>menu</button>
      </div>
    {:else if $overlayStore === RENAME}
      <h2 id="screen-title" class="title name" style={region("title")}>
        {name}
      </h2>
      <div class="body" style={region("body")}>
        <p>new name detected!</p>
        <p>progress will be lost!</p>
        <div class="row">
          <button onclick={acceptRename} data-autofocus>accept</button>
          <button onclick={rejectRename}>reject</button>
        </div>
      </div>
    {:else if $overlayStore === RULES_SCREEN}
      <h2 id="screen-title" class="title" style={region("title")}>rules</h2>
      <p class="sub" style={region("sub")}>{HEADS_UP[1]}</p>
      <ol class="body rules" style={region("body")}>
        {#each RULES as [title, text], index}
          <li style:--digit={`var(--digit-${(index + 1) % 10})`}>
            <strong>{index + 1} {title}</strong>
            <span>{text}</span>
          </li>
        {/each}
      </ol>
      <div class="foot" style={region("foot")}>
        <button onclick={back} data-autofocus>menu</button>
      </div>
    {:else if $overlayStore === OVERLAYS.leaderboard}
      <!-- One button, like the classic client: the two words trade places. -->
      <button
        class="title types"
        style={region("title")}
        title="[switch leaderboard]"
        onclick={() =>
          switchType(
            recordType === KEYS.highScore ? KEYS.highCombo : KEYS.highScore,
          )}
        data-autofocus
      >
        <h2 id="screen-title" class="sr-only">p2p leaderboard</h2>
        <span class="type" class:active={recordType === KEYS.highCombo}
          >combos</span
        >
        <span class="high">high &gt;<i></i>&lt;</span>
        <span class="type" class:active={recordType === KEYS.highScore}
          >scores</span
        >
      </button>
      <div
        class="sub pages"
        style={region("sub")}
        role="group"
        aria-label="Leaderboard page"
      >
        {#each Array.from({ length: LEADERBOARD_PAGES }) as _, index}
          {@const you = index === LEADERBOARD_PAGES - 1}
          <button
            class="page"
            class:you
            style:--digit={you ? "var(--cyan)" : `var(--digit-${index})`}
            aria-pressed={index === page}
            aria-label={you
              ? "Your place"
              : `Places ${index * 100 + 1} to ${(index + 1) * 100}`}
            onclick={() => jumpToPage(index)}>{you ? "you" : index}</button
          >
        {/each}
      </div>
      <div class="body board-list" style={region("body")}>
        <VirtualScroll
          items={rows}
          bind:startIndex
          bind:endIndex
          bind:this={scroller}
        >
          {#snippet children(record)}
            {@const self = record.playerName === $optionsStore.playerName}
            {@const unranked = record.place === 0 && selfIndex < 0}
            {@const shownName = unranked
              ? $optionsStore.playerName
              : record.playerName}
            {@const shownValue = unranked
              ? $recordsStore[recordType].value
              : record.value}
            <div
              class="row"
              class:self={self || unranked}
              class:empty={!shownName}
              class:first={record.place === 1}
              class:second={record.place === 2}
              class:third={record.place === 3}
              style:--digit={`var(--digit-${getPlaceDigit(record.place)})`}
              style:--share={Math.min(share(shownValue), 1)}
              title={`place: ${formatPlace(unranked || record.place ? record.place : 0)}\nname: ${shownName || "—"}\nscore: ${shownValue}`}
            >
              <span class="rank"
                >{formatPlace(
                  unranked || record.place ? record.place : 0,
                )}</span
              >
              <span class="record-name">{shownName}</span>
              <span class="record-bar" aria-hidden="true"><i></i></span>
              <strong>{shownValue}</strong>
            </div>
          {/snippet}
        </VirtualScroll>
      </div>
      <div class="foot" style={region("foot")}>
        <button onclick={back}>menu</button>
      </div>
    {:else if $overlayStore === OVERLAYS.relays}
      <h2 id="screen-title" class="title" style={region("title")}>relays</h2>
      <div class="body relays" style={region("body")}>
        <ul class="relay-list">
          {#each $activeRelaysStore as relay, index}
            <li>
              <textarea
                aria-label={`Relay ${index + 1}`}
                rows="2"
                value={relay}
                oninput={sanitizeRelayInput}
                onblur={(event) => editRelay(event, index)}></textarea>
              <button
                aria-label={`Remove relay ${index + 1}`}
                onclick={() =>
                  updateRelays((active) => removeRelay(active, index))}
                >×</button
              >
            </li>
          {/each}
        </ul>
        <form onsubmit={submitRelay}>
          <textarea
            id="relay-address"
            aria-label="Add relay multiaddr"
            rows="2"
            bind:value={relayDraft}
            oninput={(event) => {
              sanitizeRelayInput(event);
              relayDraft = event.target.value;
            }}
            placeholder="/dns4/relay.example/tcp/443/wss/p2p/…"></textarea>
          {#if relayError}<p class="form-error" role="alert">
              {relayError}
            </p>{/if}
          <div class="row">
            <button type="submit" disabled={!relayDraft.trim()}
              >add relay</button
            >
            <button
              type="button"
              onclick={() => {
                relaysStore.set({
                  active: [...DEFAULT_RELAYS],
                  applied: [...DEFAULT_RELAYS],
                });
                relayError = "";
              }}>defaults</button
            >
          </div>
        </form>
      </div>
      <div class="foot" style={region("foot")}>
        <button onclick={back}>options</button>
      </div>
    {:else if $overlayStore === OVERLAYS.gameOver}
      <h2
        id="screen-title"
        class="title"
        class:random={over.newRecord}
        style={region("title")}
      >
        {over.newRecord ? "new record!" : "game over"}
      </h2>
      <!-- As in the classic client the result is the score button: it cycles
           score → hi-score → hi-combo, or only the new records after one. -->
      <button
        class="sub score"
        class:random={over.newRecord}
        style={region("sub")}
        title={`score: ${$scoreStore.value}\nhigh score: ${$recordsStore.highScore.value}\nhigh combo: ${$recordsStore.highCombo.value}`}
        onclick={cycleOver}
      >
        <span>{SCORE_LABELS[overType]}:</span>
        <strong
          >{getScoreValue(overType, {
            score: $scoreStore,
            records: $recordsStore,
          })}</strong
        >
      </button>
      <div class="body" style={region("body")}>
        {#each getGameOverItems({ options: $optionsStore }) as item, index}
          <button
            data-autofocus={index === 0 || undefined}
            onclick={() => openGameOverItem(item)}>{item.label}</button
          >
        {/each}
      </div>
      <!-- Where the energy panel was: the meter itself never turns into text. -->
      <p class="foot out" style={region("foot")}>out of energy</p>
    {/if}
  </dialog>
</main>

{#snippet nameField(autofocus)}
  <span class="symbols" class:visible={nameSanitized}>a-z 0-9 @&$!?-+=.:/_</span
  >
  <input
    id="player-name"
    aria-label="Player name"
    maxlength="42"
    inputmode="url"
    autocomplete="nickname"
    autocapitalize="off"
    spellcheck="false"
    required
    value={name}
    oninput={editName}
    placeholder="player name"
    data-autofocus={autofocus || undefined}
  />
{/snippet}
