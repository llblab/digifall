import { mount } from "svelte";

import { initCore } from "../core.js";
import * as sounds from "./sounds.js";
import game from "../stores.js";
import "../leaderboard.js";
import NeonApp from "./NeonApp.svelte";
import { applyThemeTokens } from "./theme.js";
import "./neon.css";

applyThemeTokens();
initCore(game, sounds);
mount(NeonApp, { target: document.body });
