// Component library for the Neon canvas. Scene code composes these components;
// the painter turns them into GPU instances (see shaders.js). Same element, same
// component, same look — panels, tiles, text, meters, badges, and light.
import { FONTS, GLYPH_BOX } from "./glyphs.js";
import { SPACE, U } from "./layout.js";
import { FLOATS_PER_INSTANCE, KIND } from "./shaders.js";
import { ACCENT } from "./theme.js";

const NONE = [0, 0, 0, 0];

export const TYPE = Object.freeze({
  // Cap heights on the U grid.
  micro: 2 * U,
  label: 3 * U,
  body: 4 * U,
  row: 5 * U,
  value: 7 * U,
  display: 8 * U,
  // Card digits: half a unit over 12 (≈14% above the former 11 U).
  tile: 12.5 * U,
  title: 10 * U,
  tracking: 0.04,
});

export function createPainter(metrics) {
  let data = new Float32Array(FLOATS_PER_INSTANCE * 2048);
  let count = 0;
  const segments = [];
  let segmentStart = 0;
  let clip = null;
  let layer = "world";
  // Cabinet power: brownouts scale the machine's own light and paint.
  let power = 1;
  // Opacity multiplier for subsequent components (e.g. projections fading out
  // under an opening menu).
  let fade = 1;
  // Shared rotation for subsequent components (e.g. a spinning tile and its digit).
  let turn = 0;
  let pivotX = 0;
  let pivotY = 0;

  function push(
    rect,
    color,
    d,
    extra = NONE,
    more = NONE,
    angle = turn,
    cluster = NONE,
    effect = NONE,
  ) {
    if ((count + 1) * FLOATS_PER_INSTANCE > data.length) {
      const grown = new Float32Array(data.length * 2);
      grown.set(data);
      data = grown;
    }
    let o = count * FLOATS_PER_INSTANCE;
    const k = power;
    const colorKind = d[0] !== KIND.tile && Math.floor(d[0]) !== KIND.tile;
    data[o++] = rect[0];
    data[o++] = rect[1];
    data[o++] = rect[2];
    data[o++] = rect[3];
    data[o++] = color[0] * k;
    data[o++] = color[1] * k;
    data[o++] = color[2] * k;
    data[o++] = (color[3] ?? 1) * fade;
    data[o++] = d[0];
    data[o++] = d[1];
    data[o++] = d[2];
    data[o++] = d[3];
    data[o++] = colorKind ? extra[0] * k : extra[0];
    data[o++] = colorKind ? extra[1] * k : extra[1];
    data[o++] = colorKind ? extra[2] * k : extra[2];
    data[o++] = extra[3] ?? 1;
    data[o++] = more[0];
    data[o++] = more[1];
    data[o++] = more[2];
    data[o++] = more[3];
    data[o++] = angle;
    data[o++] = pivotX;
    data[o++] = pivotY;
    data[o++] = angle === turn && turn !== 0 ? 1 : 0;
    data[o++] = cluster[0];
    data[o++] = cluster[1];
    data[o++] = cluster[2];
    data[o++] = cluster[3];
    data[o++] = effect[0];
    data[o++] = effect[1];
    data[o++] = effect[2];
    data[o++] = effect[3];
    count++;
  }

  const rgba = (c, a = 1) => [c[0], c[1], c[2], a];

  function closeSegment() {
    if (count > segmentStart)
      segments.push({
        start: segmentStart,
        count: count - segmentStart,
        clip,
        layer,
      });
    segmentStart = count;
  }

  // TEXT ////////////////////////////////////////////////////////////////////

  function layout(
    value,
    cap,
    { font = FONTS.regular, tracking = TYPE.tracking } = {},
  ) {
    const s = String(value ?? "").toUpperCase();
    const m = metrics[font];
    const em = cap / m.cap;
    const advances = [];
    let width = 0;
    for (let i = 0; i < s.length; i++) {
      const code = s.charCodeAt(i);
      const a = (m.advance[code < 127 ? code : 63] || 0.6) * em;
      advances.push(a);
      width += a + (i < s.length - 1 ? tracking * em : 0);
    }
    return { s, em, advances, width, font, tracking };
  }

  /**
   * Draws text whose cap top sits at `y`. Returns the drawn width.
   * Options: color, alpha, font, tracking, align, glow, glowColor, maxWidth, scaleX, core.
   */
  function text(value, x, y, cap, options = {}) {
    const {
      color = ACCENT.ink,
      alpha = 1,
      align = "left",
      glow = 0.6,
      glowColor = color,
      maxWidth = Infinity,
      scaleX = 1,
      core = 1,
      holo = 0,
    } = options;
    const l = layout(value, cap, options);
    const squeeze =
      options.squeeze ?? (l.width > maxWidth ? maxWidth / l.width : 1);
    const width = l.width * squeeze;
    let left =
      align === "right" ? x - width : align === "center" ? x - width / 2 : x;
    const center = left + width / 2;
    const size = GLYPH_BOX.size * l.em;
    const top = y + cap - GLYPH_BOX.baseline * l.em;
    let pen = left;
    for (let i = 0; i < l.s.length; i++) {
      const code = l.s.charCodeAt(i);
      if (code !== 32) {
        const gx = pen - GLYPH_BOX.originX * l.em * squeeze;
        const sx = center + (gx - center) * scaleX;
        push(
          [sx, top, size * squeeze * scaleX, size],
          rgba(color, alpha),
          [KIND.glyph, l.font * 128 + (code < 127 ? code : 63), glow, core],
          [glowColor[0], glowColor[1], glowColor[2], holo],
        );
      }
      pen += (l.advances[i] + l.tracking * l.em) * squeeze;
    }
    return width;
  }

  /** Inline runs of differently colored text, laid out left to right. */
  function runs(items, x, y, cap, options = {}) {
    const gap = options.gap ?? 0.45;
    const unit = cap / metrics[options.font ?? FONTS.regular].cap;
    let natural = 0;
    for (const item of items)
      natural += layout(item.text, cap, options).width + gap * unit;
    const squeeze = Math.min(
      1,
      (options.maxWidth ?? Infinity) / Math.max(natural, 1),
    );
    let pen = x;
    for (const item of items) {
      pen += text(item.text, pen, y, cap, {
        ...options,
        ...item,
        align: "left",
        squeeze,
      });
      pen += gap * unit * squeeze;
    }
    return pen - x;
  }

  function measure(value, cap, options) {
    return layout(value, cap, options).width;
  }

  // SURFACES ////////////////////////////////////////////////////////////////

  function rect(x, y, w, h, color, options = {}) {
    const {
      alpha = 1,
      bottom = color,
      bottomAlpha = alpha,
      radius = 0,
      feather = 0,
      additive = false,
    } = options;
    push(
      [x, y, w, h],
      rgba(color, alpha),
      [KIND.rect, radius, feather, additive ? 1 : 0],
      rgba(bottom, bottomAlpha),
    );
  }

  /** Neon frame: crisp tube stroke plus inner/outer light. */
  function frame(
    r,
    {
      from = ACCENT.cyan,
      to = ACCENT.violet,
      alpha = 1,
      glow = 1,
      width = SPACE.stroke,
      radius = SPACE.radius,
      spread = 3 * U,
    } = {},
  ) {
    push(
      [r.x - spread, r.y - spread, r.w + 2 * spread, r.h + 2 * spread],
      rgba(from, alpha),
      [KIND.frame, radius, width, glow],
      rgba(to, alpha),
      [spread, 0, 0, 0],
    );
  }

  /**
   * The cabinet panel: translucent deep fill (the seedground tints it through,
   * like energized glass), top sheen, neon frame.
   */
  function panel(r, { fill = 0.74, ...options } = {}) {
    rect(r.x, r.y, r.w, r.h, ACCENT.panel, {
      bottom: ACCENT.panelDeep,
      radius: SPACE.radius,
      alpha: fill,
    });
    rect(
      r.x + SPACE.radius,
      r.y + U,
      r.w - 2 * SPACE.radius,
      U / 2,
      [1, 1, 1],
      {
        alpha: 0.07,
        radius: U / 4,
        additive: true,
      },
    );
    frame(r, options);
  }

  /** A digit tile. Geometry is the visual box; `margin` reserves light/shadow. */
  function tile(x, y, w, h, color, options = {}) {
    const {
      alpha = 1,
      flash = 0,
      hold = 0,
      diag = 0,
      shade = 0,
      sheen = -2,
      dim = 0,
      radii = [2.5 * U, 2.5 * U, 3 * U, 2.5 * U],
      margin = 2 * U,
      joins = 0,
      cluster = NONE,
      // Plasma dissolve of a matched card: progress (0–1), the cluster's seed,
      // and its intensity (0–1, grows with the digit).
      melt = 0,
      meltSeed = 0,
      meltPower = 0,
    } = options;
    // Per-side fusion amounts (0–1, top, right, bottom, left) as bytes: two ride
    // on the kind and two on the concave-corner flags, each under half a unit.
    const [t, r, b, l] = Array.isArray(joins)
      ? joins.map((j) => Math.round(Math.min(Math.max(j, 0), 1) * 255))
      : [1, 2, 4, 8].map((bit) => (joins & bit ? 255 : 0));
    push(
      [x - margin, y - margin, w + 2 * margin, h + 2 * margin],
      rgba(color, alpha),
      [
        KIND.tile + (t * 256 + r) / 131072,
        flash,
        hold,
        diag + (b * 256 + l) / 131072,
      ],
      radii,
      [shade, margin, sheen, dim],
      turn,
      cluster,
      melt > 0 ? [melt, meltSeed, meltPower, 0] : NONE,
    );
  }

  function segment(
    x,
    y,
    w,
    h,
    color,
    {
      fill = 1,
      skew = U,
      glow = 1,
      empty = [0.1, 0.22, 0.34],
      emptyAlpha = 0.9,
      alpha = 1,
      iridescent = false,
    } = {},
  ) {
    push(
      [x, y, w, h],
      rgba(color, alpha),
      [KIND.segment, skew, fill, iridescent ? -Math.max(glow, 1e-3) : glow],
      rgba(empty, emptyAlpha * alpha * fade),
    );
  }

  /** A bolt. `ink`: a flat cut-out in `color` (no light), for marks on lit cells. */
  function bolt(x, y, w, h, color, { glow = 1, alpha = 1, ink = false } = {}) {
    push([x, y, w, h], rgba(color, alpha), [KIND.bolt, ink ? 1 : 0, 0, glow]);
  }

  /** Additive light: a soft dot, or a spark stretched along `angle`. */
  function light(
    x,
    y,
    size,
    color,
    {
      alpha = 1,
      angle = 0,
      length = size,
      hard = 0,
      square = false,
      phase = 0,
    } = {},
  ) {
    push(
      [x - length / 2, y - size / 2, length, size],
      rgba(color, alpha),
      [KIND.dot, hard, Number(square) || 0, phase],
      NONE,
      NONE,
      angle,
    );
  }

  function ring(x, y, radius, color, { alpha = 1, thickness = 0.12 } = {}) {
    push([x - radius, y - radius, 2 * radius, 2 * radius], rgba(color, alpha), [
      KIND.ring,
      thickness,
      0,
      0,
    ]);
  }

  function band(x, y, w, h, color, { alpha = 1, vertical = false } = {}) {
    push([x, y, w, h], rgba(color, alpha), [KIND.band, vertical ? 1 : 0, 0, 0]);
  }

  return {
    text,
    runs,
    measure,
    rect,
    frame,
    panel,
    tile,
    segment,
    bolt,
    light,
    ring,
    band,
    /**
     * "world": material layer (bloom, refraction). "holo": ephemeral projections
     * composited afterwards, untouched by post effects.
     */
    layer(name) {
      closeSegment();
      layer = name;
    },
    /** Scales the light of subsequent components (1 = full power). */
    power(value = 1) {
      power = value;
    },
    /** Scales the opacity of subsequent components (1 = opaque as drawn). */
    fade(value = 1) {
      fade = value;
    },
    /** Rotates subsequent components by `angle` about (x, y); `rotate(0)` resets. */
    rotate(angle = 0, x = 0, y = 0) {
      turn = angle;
      pivotX = x;
      pivotY = y;
    },
    /** Subsequent components are clipped to `r` (view coordinates), or unclipped. */
    clip(r) {
      closeSegment();
      clip = r || null;
    },
    begin() {
      turn = 0;
      power = 1;
      fade = 1;
      layer = "world";
      count = 0;
      segmentStart = 0;
      segments.length = 0;
      clip = null;
    },
    end() {
      closeSegment();
      return { data, count, segments };
    },
  };
}
