// One spatial system shared by the WebGL scene and its accessible HTML input surface.
// Every distance is an integer multiple of U; the view is scaled uniformly.
export const U = 6;

const MARGIN = 4 * U; // cabinet edge → panel
const GAP = 2 * U; // panel → panel
const WIDTH = 150 * U; // 900
const PANEL_WIDTH = WIDTH - 2 * MARGIN; // 852

export const SPACE = Object.freeze({
  margin: MARGIN,
  gap: GAP,
  inset: 5 * U, // panel edge → text column (shared left/right alignment lines)
  radius: 3 * U,
  stroke: U / 2,
});

// The display and the body are two separate objects with open air between
// them (no shared backdrop); the extra gap is taken from the display so the
// machine keeps its proportions.
const LOG_HEIGHT = 35 * U;
const LOG_BODY_GAP = GAP + 3 * U;
const SCORE_HEIGHT = 14 * U;
const ENERGY_HEIGHT = 16 * U;

function stack(heights) {
  let y = MARGIN;
  return heights.map((h, i) => {
    // The display is as wide as the body column (its frame reaches U beyond
    // the panels on each side), so the two blocks line up edge to edge.
    const wide = i === 0 ? U : 0;
    const rect = Object.freeze({
      x: MARGIN - wide,
      y,
      w: PANEL_WIDTH + 2 * wide,
      h,
    });
    y += h + (i === 0 ? LOG_BODY_GAP : GAP);
    return rect;
  });
}

const [log, score, board, energy] = stack([
  LOG_HEIGHT,
  SCORE_HEIGHT,
  PANEL_WIDTH,
  ENERGY_HEIGHT,
]);

export const PANELS = Object.freeze({ log, score, board, energy });

export const VIEW = Object.freeze({
  width: WIDTH,
  height: energy.y + energy.h + MARGIN, // 1344
});

// Large tiles with a narrow 1U gap: neighbours sit close, so fusing into a
// cluster slab is a short, organic reach rather than a jump across a gulf.
const TILE = 22 * U;
const TILE_GAP = U;
const STEP = TILE + TILE_GAP;
const BOARD_PADDING = (PANEL_WIDTH - (6 * TILE + 5 * TILE_GAP)) / 2; // 2.5U

export const BOARD = Object.freeze({
  x: board.x + BOARD_PADDING,
  y: board.y + BOARD_PADDING,
  tile: TILE,
  gap: TILE_GAP,
  step: STEP,
  size: 6 * TILE + 5 * TILE_GAP,
  radius: 3 * U,
});

// Recessed well between the panel frame and the tiles.
export const WELL = Object.freeze({
  x: board.x + U,
  y: board.y + U,
  w: board.w - 2 * U,
  h: board.h - 2 * U,
  radius: 2 * U,
});

/** Core `y = 0` is the bottom row. Returns the tile's top-left corner. */
export function cellPosition(x, y) {
  return { x: BOARD.x + x * STEP, y: BOARD.y + (5 - y) * STEP };
}

/** Converts a logical rectangle into percentages of the view for HTML overlays. */
export function toPercent({ x, y, w, h }) {
  return {
    left: `${(x / VIEW.width) * 100}%`,
    top: `${(y / VIEW.height) * 100}%`,
    width: `${(w / VIEW.width) * 100}%`,
    height: `${(h / VIEW.height) * 100}%`,
  };
}
