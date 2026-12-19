<script>
  import { HEADS_UP, RULES } from "@digifall/client";
  import { blur, fly } from "svelte/transition";

  import { OVERLAYS } from "./constants.js";
  import { overlayStore } from "./stores.js";

  function showMenu() {
    $overlayStore = OVERLAYS.menu;
  }
</script>

<div class="rules content" in:blur|global>
  <div class="section-1">
    <span in:fly|global={{ y: -48 }}>rules</span>
  </div>
  <div class="section-2">
    <p class="heads-up">{HEADS_UP[1]}</p>
  </div>
  <div class="section-3" in:fly|global={{ y: 24 }}>
    <ol class="list">
      {#each RULES as [title, text], index}
        <li style:--color="var(--color-{(index + 1) % 10})">
          <span class="title">{index + 1} {title}</span>
          <span class="text">{text}</span>
        </li>
      {/each}
    </ol>
  </div>
  <div class="section-4">
    <div class="col">
      <button onclick={showMenu} title="[open menu]" in:fly|global={{ y: 48 }}>
        menu
      </button>
    </div>
  </div>
</div>

<style lang="postcss">
  .heads-up {
    color: var(--color-0);
    font-size: 3rem;
  }

  .list {
    display: flex;
    flex-direction: column;
    padding: 0 2rem;
    margin: 0;
    gap: 3rem;
    list-style: none;
    text-indent: 0;
  }

  .title {
    display: block;
    color: var(--color);
    font-size: 4rem;
    font-weight: bold;
    letter-spacing: 1rem;
    text-shadow: var(--shadow-1);
  }

  .text {
    display: block;
    margin-top: 1rem;
    font-size: 3rem;
    letter-spacing: 0.5rem;
    line-height: 4.5rem;
  }
</style>
