// Glyph atlas for the WebGL text component. Canvas 2D only rasterizes; WebGL draws.
// 16 × 16 cells: regular face in codes 0–127, bold face in 128–255.
// Channel R holds the sharp glyph, channel G a blurred halo for neon glow.
export const ATLAS_SIZE = 2048;
export const CELL = 128;
const FONT_PX = 88;
const ORIGIN_X = 12; // pen position inside a cell
const BASELINE = 106;
const HALO_BLUR = 10;

export const FONTS = Object.freeze({ regular: 0, bold: 1 });

const FACES = [
  { family: "NeonStealth", url: "/fonts/m8stealth1212.ttf" },
  { family: "NeonStealthBold", url: "/fonts/m8stealth1010.ttf" },
];

/** Loads both faces; failures fall back to monospace. Returns a release function. */
export async function loadFaces() {
  const faces = FACES.map(
    ({ family, url }) => new FontFace(family, `url(${url})`),
  );
  await Promise.all(
    faces.map(async (face) => {
      try {
        await face.load();
        document.fonts.add(face);
      } catch {
        // A failed font request still leaves a legible monospace atlas.
      }
    }),
  );
  return () => faces.forEach((face) => document.fonts.delete(face));
}

/**
 * @returns {{ image: ImageData, metrics: { cap: number, advance: Float32Array }[] }}
 * `cap` is the cap height and `advance` the per-code advance, both in em.
 */
export function buildAtlas() {
  const sharp = document.createElement("canvas");
  const halo = document.createElement("canvas");
  sharp.width = sharp.height = halo.width = halo.height = ATLAS_SIZE;
  const a = sharp.getContext("2d", { willReadFrequently: true });
  const b = halo.getContext("2d", { willReadFrequently: true });
  if (!a || !b) throw new Error("Unable to create the Digifall font atlas.");
  const metrics = FACES.map(({ family }, face) => {
    const font = `${FONT_PX}px ${family}, monospace`;
    a.font = b.font = font;
    a.fillStyle = b.fillStyle = "#fff";
    a.textBaseline = b.textBaseline = "alphabetic";
    // Blur-only halo: draw far outside and pull the shadow back into the cell.
    b.shadowColor = "#fff";
    b.shadowBlur = HALO_BLUR;
    b.shadowOffsetX = ATLAS_SIZE * 2;
    const advance = new Float32Array(128);
    for (let code = 32; code < 127; code++) {
      const char = String.fromCharCode(code);
      const index = face * 128 + code;
      const x = (index % 16) * CELL + ORIGIN_X;
      const y = Math.floor(index / 16) * CELL + BASELINE;
      a.fillText(char, x, y);
      b.fillText(char, x - ATLAS_SIZE * 2, y);
      advance[code] = a.measureText(char).width / FONT_PX;
    }
    const probe = a.measureText("8");
    const cap = (probe.actualBoundingBoxAscent || FONT_PX * 0.7) / FONT_PX;
    return { cap, advance };
  });
  const sharpData = a.getImageData(0, 0, ATLAS_SIZE, ATLAS_SIZE).data;
  const haloData = b.getImageData(0, 0, ATLAS_SIZE, ATLAS_SIZE).data;
  const image = new ImageData(ATLAS_SIZE, ATLAS_SIZE);
  const out = image.data;
  for (let i = 0; i < out.length; i += 4) {
    out[i] = sharpData[i + 3];
    out[i + 1] = Math.min(255, haloData[i + 3] * 1.6);
    out[i + 3] = 255;
  }
  return { image, metrics };
}

/** Atlas-space placement of a glyph quad relative to its pen position, in em. */
export const GLYPH_BOX = Object.freeze({
  originX: ORIGIN_X / FONT_PX,
  baseline: BASELINE / FONT_PX,
  size: CELL / FONT_PX,
});
