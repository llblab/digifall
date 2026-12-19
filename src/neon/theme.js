// Design tokens shared by the WebGL component kit and the HTML dialogs.
// The HTML side receives them as CSS custom properties via applyThemeTokens().

// The classic palette, magnetized to the nearest clean, low-conflict tones while
// keeping its octaves: 4, 6, and 9 sit an octave lower (darker) than their
// neighbors so the nine digits never read as one uniform rainbow; 0 stays a
// neutral olive. Hues: 0 olive, 1 fresh green, 2 amber, 3 orange, 4 crimson,
// 5 orchid, 6 plum, 7 royal blue, 8 cyan-teal, 9 deep teal.
export const DIGIT_HEX = Object.freeze([
  "#888653",
  "#78ce3b",
  "#e2ad28",
  "#e77427",
  "#bf1d18",
  "#cf4ac4",
  "#882062",
  "#3760e6",
  "#2ab1c0",
  "#21695f",
]);

export const ACCENT_HEX = Object.freeze({
  cyan: "#22e6ff",
  violet: "#b25cff",
  ink: "#eef8ff",
  muted: "#8fa6c4",
  red: "#ff4458",
  panel: "#0b1531",
  panelDeep: "#060c1f",
  well: "#040916",
  body: "#050a19",
});

export function rgb(hex) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
}

export const DIGITS = Object.freeze(DIGIT_HEX.map(rgb));
export const ACCENT = Object.freeze(
  Object.fromEntries(
    Object.entries(ACCENT_HEX).map(([key, hex]) => [key, rgb(hex)]),
  ),
);

/** Digit color lifted toward white for legible text on dark panels. */
export const DIGIT_TEXT = Object.freeze(
  DIGITS.map((color) => mix(color, [1, 1, 1], 0.28)),
);

export function mix(a, b, t) {
  return [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t);
}

export function scale(color, k) {
  return color.map((channel) => channel * k);
}

export function hsl(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) =>
    l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}

// The classic `random-360` keyframes: 100 hue jumps over 7 seconds.
// prettier-ignore
const RANDOM_HUES = [
  134, 203, 305, 42, 231, 104, 37, 357, 317, 156, 241, 299, 337, 239, 34, 73,
  158, 131, 144, 348, 107, 201, 331, 230, 25, 145, 133, 169, 11, 273, 122, 213,
  168, 101, 263, 267, 82, 264, 120, 68, 84, 345, 193, 358, 267, 130, 98, 160,
  266, 117, 122, 236, 65, 113, 53, 5, 127, 132, 270, 74, 184, 245, 229, 352,
  260, 247, 15, 314, 27, 341, 290, 95, 80, 194, 308, 200, 272, 187, 220, 16,
  125, 87, 146, 109, 32, 327, 182, 202, 69, 197, 321, 302, 23, 283, 235, 307,
  29, 1, 188, 223,
];
export const RANDOM_STEP_MS = 70;

export function randomHue(now) {
  return RANDOM_HUES[Math.floor(now / RANDOM_STEP_MS) % RANDOM_HUES.length];
}

/** The classic "random color" (hsl(r 67% 67%)), stepping like its keyframes. */
export function randomColor(now) {
  const hue =
    RANDOM_HUES[Math.floor(now / RANDOM_STEP_MS) % RANDOM_HUES.length];
  return hsl(hue, 0.67, 0.67);
}

export function applyThemeTokens(root = document.documentElement) {
  DIGIT_HEX.forEach((hex, digit) =>
    root.style.setProperty(`--digit-${digit}`, hex),
  );
  for (const [key, hex] of Object.entries(ACCENT_HEX))
    root.style.setProperty(
      `--${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`,
      hex,
    );
  // The classic random-color jumps, as keyframes for HTML text.
  const style = document.createElement("style");
  style.dataset.neonTokens = "";
  style.textContent = `@keyframes neon-random {${RANDOM_HUES.map(
    (hue, i) => `${i}%{color:hsl(${hue} 67% 67%)}`,
  ).join("")}}`;
  document.head.append(style);
}

export { RANDOM_HUES };

const hueOf = ([r, g, b]) => {
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b) || 1e-3;
  const sector =
    max === r
      ? (g - b) / delta
      : max === g
        ? (b - r) / delta + 2
        : (r - g) / delta + 4;
  return (sector * 60 + 360) % 360;
};
const toward = (house, seed, k) =>
  (house + (((seed - house + 540) % 360) - 180) * k + 360) % 360;
const vividness = (c) => Math.max(...c) - Math.min(...c);

/**
 * The world's own accents: the hues of the seedground's two most vivid
 * colours, blended along the hue circle toward the house cyan and violet (an
 * RGB blend of opposite hues would turn grey), at the house neon saturation and
 * lightness. Every interface element but the cards carries them.
 * @returns {{ from: number[], to: number[] }}
 */
export function neonAccent(seedground) {
  if (!seedground?.colors?.length)
    return { from: ACCENT.cyan, to: ACCENT.violet };
  const vivid = seedground.colors
    .map((c) => c.slice(0, 3))
    .sort((a, b) => vividness(b) - vividness(a));
  return {
    from: hsl(toward(186, hueOf(vivid[0]), 0.45), 0.9, 0.6),
    to: hsl(toward(272, hueOf(vivid[1] ?? vivid[0]), 0.45), 0.85, 0.64),
  };
}

/** Sets the seed's accents as the shell's `--cyan` / `--violet` tokens. */
export function applySeedAccent(seedground, root = document.documentElement) {
  const { from, to } = neonAccent(seedground);
  const css = (c) => `rgb(${c.map((v) => Math.round(v * 255)).join(" ")})`;
  root.style.setProperty("--cyan", css(from));
  root.style.setProperty("--violet", css(to));
}

/**
 * Neon reading of the classic seedground. The same seed (and its classic hues
 * and prime periods) builds a gradient mesh of 3–7 anisotropic control points,
 * slit-scan slits, and a paint-warp setting. Ranges are deliberately narrow:
 * every world differs, none looks broken.
 */
export function neonSeedground(seed, classic) {
  if (!seed || !classic) return null;
  let state = (Number(seed) % 2147483647) >>> 0 || 1;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const range = (a, b) => a + random() * (b - a);
  const count = 3 + (classic.sizes[0] % 5);
  const points = [];
  const colors = [];
  for (let i = 0; i < count; i++) {
    const side = i % 2 ? 1 : -1;
    points.push([
      side * range(0.35, 0.95),
      range(-0.85, 0.85),
      range(0.35, 0.75),
      range(0, Math.PI),
    ]);
    const hue = (classic.hues[i % 4] + (i >= 4 ? 40 * (i - 3) : 0)) % 360;
    colors.push([
      ...hsl(hue, range(0.72, 0.9), range(0.3, 0.42)),
      range(1.2, 2.6),
    ]);
  }
  return {
    key: String(seed),
    points,
    colors,
    // Horizontal slits: the reference's neon bands beside the cabinet.
    slit: [range(5, 10), range(3, 7), 0, range(1.6, 2.4)],
    paint: [
      range(0.9, 2),
      range(1.6, 2.6),
      2 + (classic.sizes[2] % 2),
      range(0, 6.28),
    ],
  };
}
