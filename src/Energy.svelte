<script>
  import { onDestroy, untrack } from "svelte";

  import { PHASES } from "./constants.js";
  import { playLowEnergy } from "./sounds.js";
  import {
    checkSound,
    energyStore,
    optionsStore,
    phaseStore,
  } from "./stores.js";

  /** How long a gain shows as a ghost before the bar takes it in (ms). */
  const GHOST_MS = 600;

  let { gameOver = false } = $props();

  let zeroFlipped = $state(false);

  // A gain within 0–100 first appears as a colour-cycling ghost segment
  // between the old and the new value; the bar and its number follow once
  // the ghost has been seen. Spending and overflow show at once, as before.
  // `shown` is only ever written from the store's value (never read back in
  // the same effect), so no reactive loop can form.
  let shown = $state($energyStore.value);
  let ghost = $state(null);
  let ghostTimer = 0;

  $effect(() => {
    const next = $energyStore.value;
    untrack(() => {
      clearTimeout(ghostTimer);
      const gain = next > shown && next <= 100;
      if (!gain || $optionsStore.rapid) {
        ghost = null;
        shown = next;
        return;
      }
      // The core raises energy in small steps: one ghost grows with them,
      // and the bar takes it in once the steps have stopped.
      ghost = { from: shown, to: next, fading: false };
      ghostTimer = setTimeout(() => {
        shown = next;
        if (ghost) ghost = { ...ghost, fading: true };
      }, GHOST_MS);
    });
  });

  onDestroy(() => clearTimeout(ghostTimer));

  let value = $derived(shown);
  let extra = $derived(value > 100);
  let warning = $derived(value < 20 && $phaseStore === PHASES.idle);

  let leftBarStyle = $derived(`
    z-index: ${extra ? 0 : 1};
    flex: ${(extra ? 200 - value : value) / 100};
  `);
  let leftValueStyle = $derived(`
    position: ${extra ? "absolute" : "relative"};
  `);
  let rightBarStyle = $derived(`
    z-index: ${extra ? 1 : 0};
    flex: ${extra ? (value - 100) / 100 : 0};
  `);
  let rightValueStyle = $derived(`
    position: ${extra ? "relative" : "absolute"};
    left: ${
      extra ? `calc(${value > 119 ? 0 : (value - 120) / 100} * 128rem)` : 0
    };
  `);

  $effect(() => {
    if (warning) checkSound(playLowEnergy);
  });

  $effect(() => {
    if (gameOver && !zeroFlipped) {
      setTimeout(() => (zeroFlipped = true));
    }
  });
</script>

<div class="energy">
  {#if ghost}
    <div
      class="ghost"
      class:fading={ghost.fading}
      style:left="{ghost.from}%"
      style:width="{ghost.to - ghost.from}%"
      aria-hidden="true"
      onanimationend={(event) => {
        if (event.animationName.endsWith("ghost-out")) ghost = null;
      }}
    ></div>
  {/if}
  <div class="left-bar" class:warning style={leftBarStyle}>
    <span class="left-value" class:warning style={leftValueStyle}>
      {value}
    </span>
  </div>
  <div class="right-bar" class:extra style={rightBarStyle}>
    <span
      class="right-value"
      class:warning
      class:flip={zeroFlipped}
      style={rightValueStyle}
    >
      <span class="front">{value}</span>
      {#if gameOver}
        <span class="back">O</span>
      {/if}
    </span>
  </div>
  {#if gameOver}
    <span class="energy-out">
      {#each "ut of energy" as letter, index}
        <span
          class={letter === " " ? "space" : "letter"}
          style:animation-delay="{400 + index * 100}ms"
        >
          {letter}
        </span>
      {/each}
    </span>
  {/if}
</div>

<style lang="postcss">
  :global .energy {
    position: relative;
    display: flex;
    width: 100%;
    height: 9rem;
    background-color: var(--color-dark);
    box-shadow: var(--shadow-inset), var(--gloss-inset);
    font-size: 7rem;
    letter-spacing: 0;
    text-indent: 1rem;

    .left-bar,
    .right-bar {
      overflow: hidden;
      padding: 1rem 0;
      box-shadow: var(--gloss), var(--shadow-1);
    }

    .left-bar {
      background-color: white;
      text-align: right;

      .left-value {
        right: 0;
        color: var(--color-dark);
        transition: color 200ms ease;
      }
    }

    .right-bar {
      &.extra {
        background-color: var(--color-random);
      }

      .right-value {
        width: 7rem;
        height: 7rem;
        backface-visibility: hidden;
        color: white;
        transform-style: preserve-3d;
        transition: transform 800ms ease-in-out;

        &.flip {
          transform: rotateY(180deg);
        }

        .front,
        .back {
          width: 100%;
          height: 100%;
          backface-visibility: hidden;
          color: white;
        }

        .back {
          position: absolute;
          top: 0;
          transform: rotateY(180deg);
        }
      }
    }

    .energy-out {
      position: absolute;
      width: 100%;
      height: 7rem;
      padding-top: 3rem;
      padding-left: 9rem;
      color: white;
      font-size: 5rem;
      font-weight: bold;
      letter-spacing: 1rem;
      text-indent: 0;

      .letter,
      .space {
        display: inline-block;
        width: 7rem;
        padding-left: 1rem;
        animation: flip 400ms ease-in-out forwards;
        opacity: 0;
        perspective: 128rem;
        transform-style: preserve-3d;
      }
    }

    .warning {
      animation: flick 2s infinite;
    }

    .ghost {
      position: absolute;
      z-index: 2;
      top: 0;
      bottom: 0;
      animation: ghost 600ms steps(1, end) infinite;
      pointer-events: none;

      &.fading {
        animation:
          ghost 600ms steps(1, end) infinite,
          ghost-out 300ms ease-in forwards;
      }
    }
  }

  @keyframes ghost {
    0% {
      background-color: var(--color-1);
    }

    20% {
      background-color: var(--color-3);
    }

    40% {
      background-color: var(--color-5);
    }

    60% {
      background-color: var(--color-7);
    }

    80% {
      background-color: var(--color-8);
    }
  }

  @keyframes ghost-out {
    to {
      opacity: 0;
    }
  }

  @keyframes flick {
    20%,
    25%,
    30%,
    35% {
      opacity: 1;
    }

    21%,
    24%,
    31%,
    34% {
      opacity: 0;
    }
  }

  @keyframes flip {
    0% {
      opacity: 1;
      transform: rotateY(90deg);
    }
    100% {
      opacity: 1;
      transform: rotateY(0);
    }
  }
</style>
