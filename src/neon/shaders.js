import { BOARD } from "./layout.js";

// GPU component kit: every primitive is one instanced quad with a signed-distance
// material. Output is premultiplied, so additive light (alpha 0) and opaque paint
// share a single blend state and a single draw call.
export const KIND = Object.freeze({
  rect: 0,
  tile: 1,
  glyph: 2,
  frame: 3,
  segment: 4,
  bolt: 5,
  dot: 6,
  ring: 7,
  band: 8,
});

export const FLOATS_PER_INSTANCE = 32;

// Noise for the corrosion: Perlin-style gradient noise (quintic fade, random
// unit gradients), a rotated fbm, and a domain warp, so the erosion grows in
// organic, boiling shapes rather than blocks.
const NOISE = `
float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec2 grad2(vec2 p) {
  float a = hash2(p) * 6.2831853;
  return vec2(cos(a), sin(a));
}
float gnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6. - 15.) + 10.);
  float a = dot(grad2(i), f);
  float b = dot(grad2(i + vec2(1., 0.)), f - vec2(1., 0.));
  float c = dot(grad2(i + vec2(0., 1.)), f - vec2(0., 1.));
  float d = dot(grad2(i + 1.), f - 1.);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.;
  float a = .5;
  mat2 turn = mat2(.8, -.6, .6, .8);
  for (int i = 0; i < 4; i++) {
    s += a * gnoise(p);
    p = turn * p * 2.03 + 17.1;
    a *= .5;
  }
  return s;
}
`;

export const VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec2 corner;
layout(location=1) in vec4 rect;
layout(location=2) in vec4 color;
layout(location=3) in vec4 data;
layout(location=4) in vec4 extra;
layout(location=5) in vec4 more;
layout(location=6) in vec4 xform; // angle, pivot x, pivot y, pivot flag
layout(location=7) in vec4 cluster; // fused slab box (x, y, w, h) in view units, or 0
layout(location=8) in vec4 effect; // tile: plasma melt (progress, seed, power)
uniform vec2 canvas;
uniform vec3 frame;
out vec2 vUv;
out vec2 vLocal;
out vec2 vSize;
out vec4 vColor;
flat out vec4 vData;
out vec4 vExtra;
out vec4 vMore;
out vec4 vCluster;
flat out vec4 vEffect;
out vec2 vWorld;
void main() {
  vUv = corner;
  vSize = rect.zw;
  vLocal = corner * rect.zw;
  vColor = color;
  vData = data;
  vExtra = extra;
  vMore = more;
  vCluster = cluster;
  vEffect = effect;
  vWorld = rect.xy + vLocal;
  vec2 p = rect.xy + vLocal;
  if (xform.x != 0.) {
    // Rotation about the quad center, or about a shared pivot (a tile and its digit).
    vec2 c = xform.w > .5 ? xform.yz : rect.xy + rect.zw * .5;
    vec2 o = p - c;
    float s = sin(xform.x), k = cos(xform.x);
    p = c + vec2(o.x * k - o.y * s, o.x * s + o.y * k);
  }
  vec2 px = frame.xy + p * frame.z;
  gl_Position = vec4(px.x / canvas.x * 2. - 1., 1. - px.y / canvas.y * 2., 0., 1.);
}`;

export const FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv;
in vec2 vLocal;
in vec2 vSize;
in vec4 vColor;
flat in vec4 vData;
in vec4 vExtra;
in vec4 vMore;
in vec4 vCluster;
flat in vec4 vEffect;
in vec2 vWorld;
uniform sampler2D atlas;
uniform vec2 holoSlit; // hologram slit-scan: period (px), slide (view units)
uniform float holoPass; // 1 while drawing the hologram layer
uniform float time;     // seconds, for effects that move on the GPU
uniform sampler2D ground; // the seedground cache: the world the plastic reflects
uniform vec2 canvas;
uniform vec4 lamp; // key light: position (view units, z above the board), power
out vec4 outColor;

// p relative to the center, y down; r = (top-left, top-right, bottom-right, bottom-left)
float sdBox(vec2 p, vec2 b, vec4 r) {
  float rr = p.x > 0. ? (p.y > 0. ? r.z : r.y) : (p.y > 0. ? r.w : r.x);
  rr = min(rr, max(min(b.x, b.y), 0.));
  vec2 q = abs(p) - b + rr;
  return min(max(q.x, q.y), 0.) + length(max(q, 0.)) - rr;
}

float cover(float d) {
  float w = max(fwidth(d), 1e-3);
  return clamp(.5 - d / w, 0., 1.);
}

vec4 rectKind() {
  float radius = vData.y;
  float feather = vData.z;
  vec2 c = vSize * .5;
  float d = sdBox(vLocal - c, c - feather, vec4(radius));
  float a = feather > 0. ? 1. - smoothstep(-feather, feather, d) : cover(d);
  vec4 col = mix(vColor, vExtra, vUv.y);
  a *= col.a;
  return vec4(col.rgb * a, vData.w > .5 ? 0. : a);
}

// Tile silhouette: a symmetric rounded square seen from the side (the back of
// the card). The bottom-right chamfer is a facet of the FRONT face only: r.z is
// its leg, and the silhouette corner there rounds like the others (squared when
// fused, eased in between).
float smax(float a, float b, float k) {
  float h = clamp(.5 + .5 * (a - b) / k, 0., 1.);
  return mix(b, a, h) + k * h * (1. - h);
}

float cornerRadius(float leg) {
  // Leg 3 (fused, square) .. 18 (free chamfer) maps to radius 3 .. 15.
  return mix(3., 15., clamp((leg - 3.) / 15., 0., 1.));
}

float sdTile(vec2 p, vec2 b, vec4 r) {
  return sdBox(p, b, vec4(r.x, r.y, cornerRadius(r.z), r.w));
}

// Concave corners of a fused slab: the empty diagonal cell is carved out of the
// shape (smoothly), so rim light, bevel and shadow follow the true outline.
// own = position relative to this tile's own centre; flags 1 TL, 2 TR, 4 BR, 8 BL.
float carve(float d, vec2 own, vec2 half0, float diag) {
  float k = 3.;
  if (mod(diag, 2.) > .5)
    d = smax(d, min(-own.x - half0.x, -own.y - half0.y), k);
  if (mod(floor(diag / 2.), 2.) > .5)
    d = smax(d, min(own.x - half0.x, -own.y - half0.y), k);
  if (mod(floor(diag / 4.), 2.) > .5)
    d = smax(d, min(own.x - half0.x, own.y - half0.y), k);
  if (mod(floor(diag / 8.), 2.) > .5)
    d = smax(d, min(-own.x - half0.x, own.y - half0.y), k);
  return d;
}

${NOISE}
vec4 tileKind() {
  float margin = vMore.y;
  // Sides fused with an equal neighbour (eased 0–1 per side) reach across the
  // gap: neighbours meet in the middle, so a cluster flows into one slab.
  float diag = floor(vData.w + 1e-3);
  float packA = floor((vData.x - 1.) * 131072. + .5);
  float packB = floor((vData.w - diag) * 131072. + .5);
  float joinT = floor(packA / 256.) / 255.;
  float joinR = mod(packA, 256.) / 255.;
  float joinB = floor(packB / 256.) / 255.;
  float joinL = mod(packB, 256.) / 255.;
  // Reach grows slowly at first (neighbours meet in the middle of the gap at
  // half fusion), then becomes unbounded at full fusion, so a settled slab has
  // no edge (and no shading seam) anywhere inside its joints.
  vec4 j = vec4(joinL, joinT, joinR, joinB);
  // (Capped at 20 gaps: far beyond the quad, yet small enough to keep the SDF
  // precise; an uncapped reach loses float precision and shows a seam.)
  vec4 reach = ${BOARD.gap.toFixed(1)} * j * j / max(1. - j, .05);
  vec2 lo = vec2(margin) - reach.xy;
  vec2 hi = vSize - margin + reach.zw;
  vec2 c = (lo + hi) * .5;
  vec2 half_ = (hi - lo) * .5;
  vec2 p = vLocal - c;
  vec4 shape = vExtra;
  vec2 own = vLocal - vSize * .5;
  vec2 half0 = (vSize - 2. * margin) * .5;
  float d = carve(sdTile(p, half_, shape), own, half0, diag);
  // Each member paints only up to the middle of a fused gap (plus half a unit
  // of overlap), so every slab pixel has exactly one owner and no seam.
  float mid = ${(BOARD.gap / 2 + 0.5).toFixed(2)};
  float owned = max(
    max(step(.001, joinR) * (own.x - half0.x - mid), step(.001, joinL) * (-own.x - half0.x - mid)),
    max(step(.001, joinB) * (own.y - half0.y - mid), step(.001, joinT) * (-own.y - half0.y - mid)));
  // (Masked at the end, not returned early: derivatives need uniform flow.)
  float keep = step(owned, 0.);
  float body = cover(d);
  // Surface slope from hardware derivatives: one SDF evaluation per fragment
  // instead of five (window y points up, local y points down).
  vec2 n2 = vec2(dFdx(d), -dFdy(d));
  n2 = length(n2) > 1e-4 ? normalize(n2) : vec2(0.);
  vec2 local = vLocal - margin;
  vec2 tile = vSize - 2. * margin;
  vec2 uv = clamp(local / tile, 0., 1.);
  // A fused slab is shaded as ONE body: coordinates run across the whole cluster,
  // so every member computes identical colors wherever quads overlap.
  vec2 uvc = vCluster.z > 0. ? clamp((vWorld - vCluster.xy) / vCluster.zw, 0., 1.) : uv;
  vec3 base = vColor.rgb;
  float flash = vData.y;
  float hold = vData.z;
  float shade = vMore.x;
  float sheen = vMore.z;
  float dim = vMore.w;

  // Cushion: a flat top whose rim rolls away; plus a slight dome.
  float inner = max(-d, 0.);
  float roll = 1. - smoothstep(0., 11., inner);
  roll *= roll;
  // The front face's bottom-right chamfer: a sloped facet between the chamfer
  // line and the rounded corner, with a crisp edge where it leaves the face.
  float slice = -(p.x + p.y - (half_.x + half_.y - shape.z)) * .70710678;
  float corner = step(0., p.x) * step(0., p.y);
  float bevel = (1. - smoothstep(-.6, .6, slice)) * corner * step(3.5, shape.z);
  vec2 tilt = n2 * roll * 1.7 + vec2(.70710678) * bevel * 1.1;
  vec3 n = normalize(vec3(tilt + (uvc - .5) * .28, 1.));
  // Glossy plastic under one key lamp: a point light above the board, so every
  // card catches it at its own angle and the highlights travel as the lamp moves.
  vec3 light = normalize(vec3(lamp.xy - vWorld, lamp.z));
  float diffuse = max(dot(n, light), 0.);
  vec3 h = normalize(light + vec3(0., 0., 1.));
  float ndh = max(dot(n, h), 0.);
  // Two lobes: the soft body of the plastic and its tight clear-coat glint.
  float spec = pow(ndh, 14.);
  float glint = pow(ndh, 120.);
  float facing = 1. - n.z;
  vec3 c3 = base * (.44 + .7 * diffuse);
  // One soft gradient across the whole slab, like a single card at cluster scale.
  c3 *= mix(1.1, .82, uvc.y);
  // Light travels inside the plastic: where the rim rolls away the colour
  // deepens and saturates instead of greying out.
  c3 += base * base * roll * (.12 + .3 * diffuse);
  c3 += mix(base, vec3(1.), .75) * (spec * .3 + glint * .7) * lamp.w;
  // The clear coat mirrors the world: the seedground slides over the rolled rim
  // (strong at grazing angles) and faintly over the face.
  vec2 mirror = gl_FragCoord.xy / canvas + n.xy * vec2(.3, -.3);
  vec3 env = texture(ground, mirror).rgb;
  c3 += env * (.05 + 1.1 * facing * facing) * (1. - dim);
  c3 += mix(base, vec3(1.), .4) * bevel * .22;
  // A crisp line of light where the top face meets the rim on the lamp's side,
  // and the card's own thickness in shade on the far side.
  float toward = dot(n2, normalize(light.xy + 1e-4));
  float edge = exp(-abs(d + 1.6) * 1.1);
  c3 += mix(base, vec3(1.), .7) * edge * max(toward, 0.) * .5 * lamp.w;
  c3 *= 1. - .5 * smoothstep(0., 4.5, 4.5 - inner) * max(-toward, 0.);
  // The facet edge catches the light as one crisp line.
  c3 += mix(base, vec3(1.), .6) * exp(-abs(slice) * 1.4) * corner * step(3.5, shape.z) * (1. - roll) * .36;
  if (sheen > -1.) {
    // Cluster sheen: a bright band crossing the slab, tinted by the card itself.
    float band = exp(-pow((uvc.x * .6 + uvc.y * .4 - sheen) * 5., 2.));
    c3 += mix(base, vec3(1.), .55) * band * .55 * (1. - roll * .4);
  }
  if (hold > 0.) {
    // The charge rings out from the held card's own centre, even when the
    // card is fused into a slab (whose shape centre lies elsewhere).
    float r = length(own) / length(half0);
    c3 += vec3(1.) * (1. - smoothstep(hold - .02, hold, r)) * .2;
    c3 += vec3(1.) * exp(-abs(r - hold) * 38.) * .6 * hold;
  }
  // A flash is hot light, not blank paper: the card's own hue pushed toward
  // white, keeping its gradient and rim, so the form stays readable.
  vec3 hot = mix(base, vec3(1.), .3) * (1.02 + .22 * (1. - uvc.y) + spec * .3);
  c3 = mix(c3, hot, flash);
  c3 *= 1. - shade;
  float l = dot(c3, vec3(.3, .55, .15));
  c3 = mix(c3, vec3(l) * .55, dim);

  // Corrosion: a matched cluster is not blown up, it is eaten — and nothing
  // leaves its outline. Only the card's material goes; the white bone of its
  // digit stays (the scene draws it, then turns it into a hologram). One
  // domain-warped gradient-noise field runs across the whole slab, slowly
  // boiling, so the cluster erodes as one body: the outline is gnawed inward
  // while pits open and spread inside. Ahead of the front the material
  // scorches and its colour turns; the front itself is a thin white-hot seam;
  // behind it a brief afterglow fades inside the former outline.
  float melt = vEffect.x;
  float burnt = 0.;
  vec3 plasma = vec3(0.);
  if (melt > 0.) {
    float seed = vEffect.y;
    float power = vEffect.z;
    vec2 q = vWorld / 95. + seed * 13.7;
    float boil = time * (.12 + .1 * power);
    vec2 warp = vec2(fbm(q + vec2(0., boil)), fbm(q + vec2(5.2, 1.3) - boil));
    float n = clamp(fbm(q * 1.3 + warp * 1.8) * .9 + .5, 0., 1.);
    // The outline goes first: depth inside the shape, in view units.
    float depth = clamp(max(-d, 0.) / 46., 0., 1.);
    float order = mix(n, depth, .38);
    float front = melt * 1.3 - .16;
    float ahead = order - front;
    // A crisp, antialiased front.
    float aa = .012;
    burnt = 1. - smoothstep(-aa, aa, ahead);
    // Scorch: the material darkens and its hue turns as the front nears.
    float scorch = (1. - smoothstep(.02, .2 + .1 * power, ahead)) * (1. - burnt);
    c3 = mix(c3, c3.gbr * .45, scorch * .8);
    // The seam: white-hot just at the front.
    float seam = exp(-max(ahead, 0.) / (.012 + .012 * power)) * (1. - burnt);
    c3 = mix(c3, mix(base, vec3(1.), .7) * (1.7 + .7 * power), seam);
    // Afterglow behind the front, textured by the same field, inside only.
    float age = max(-ahead, 0.);
    plasma = mix(base, vec3(1.), .5) * burnt * exp(-age * 9.) * (.35 + .65 * n) * (.5 + .7 * power);
  }
  float solid = body * (1. - burnt);
  float matter = 1. - smoothstep(0., .7, melt);

  float alpha = vColor.a;
  float shared = max(max(joinR * step(half0.x, own.x), joinL * step(own.x, -half0.x)), max(joinB * step(half0.y, own.y), joinT * step(own.y, -half0.y)));
  vec2 sp = p - vec2(margin * .15, margin * .45) * (1. - joinB);
  vec2 shadowShift = vec2(margin * .15, margin * .45) * (1. - joinB);
  float shadowD = carve(sdTile(sp, half_, shape), own - shadowShift, half0, diag);
  float shadow = (1. - smoothstep(-margin * .4, margin * .9, shadowD)) * .6 * mix(1., .55, shared) * matter;
  vec4 outv = vec4(0., 0., 0., shadow * alpha * (1. - solid));
  outv = vec4(c3 * solid * alpha, solid * alpha) + outv * (1. - solid * alpha);
  float outside = max(d, 0.);
  // Outer glow is additive: in the strip shared with a fused neighbour both quads
  // contribute, so each contributes half and the seam stays invisible.
  outv.rgb += base * exp(-outside / (margin * .35)) * step(0., d) * .22 * alpha * (1. - dim) * mix(1., .5, shared) * matter;
  // Plasma is light (alpha 0): it glows within the card's own outline.
  outv.rgb += plasma * body * alpha;
  return outv * keep;
}

vec4 glyphKind() {
  float index = vData.y;
  vec2 cell = vec2(mod(index, 16.), floor(index / 16.));
  bool holo = vExtra.a > .5;
  // A strong hologram (2): a harvested digit, plainly a projection.
  float strong = clamp(vExtra.a - 1., 0., 1.);
  vec2 uvg = vUv;
  float boost = 1.;
  if (holo) {
    // Hologram, the layer nearest the player: read through the widest slits,
    // each slid sideways, with scanlines at the same wide spacing.
    float band = floor(gl_FragCoord.y / holoSlit.x);
    float slide = holoSlit.y * (1. + 2. * strong * step(.7, hash2(vec2(band, floor(time * 12.)))));
    uvg.x += (fract(sin(band * 78.233) * 43758.5453) - .5) * slide / vSize.x;
  }
  vec4 t = texture(atlas, (cell + clamp(uvg, 0., 1.)) / 16.);
  float core = t.r * vData.w;
  float a = vColor.a;
  if (holo) a *= .9 + .1 * sin(gl_FragCoord.y * .07 + gl_FragCoord.x * .02);
  if (strong > 0.) {
    // Hard scanlines, three to a slit, a bright line rolling down through
    // them, and a faint flicker.
    float roll = exp(-pow(fract(gl_FragCoord.y / (holoSlit.x * 9.) - time * 1.7) - .5, 2.) * 400.);
    // (The scanlines themselves are the hologram pass's, shared by all.)
    a *= mix(1., .9 + .1 * sin(time * 53.), strong);
    boost += 1.2 * roll * strong;
  }
  vec3 rgb = (vColor.rgb * core * a + vExtra.rgb * t.g * vData.z * a) * boost;
  return vec4(rgb, core * a);
}

vec4 frameKind() {
  float radius = vData.y;
  float width = vData.z;
  float glow = vData.w;
  float margin = vMore.x;
  vec2 c = vSize * .5;
  float d = sdBox(vLocal - c, c - margin, vec4(radius));
  float t = clamp(vUv.x * .7 + vUv.y * .3, 0., 1.);
  vec4 col = mix(vColor, vExtra, t);
  float stroke = cover(abs(d + width * .5) - width * .5);
  float outer = exp(-max(d, 0.) / (margin * .26)) * step(0., d) * .8;
  float inner = exp(-max(-d, 0.) / (margin * .22)) * step(d, 0.);
  // Energy glass: the tube's light also spreads softly across the panel it
  // frames, falling off toward the middle (no lighting model, one term).
  float glass = exp(-max(-d, 0.) / (min(c.x, c.y) * .3)) * step(d, 0.);
  // The tube's white-hot core scales with its own light, so a power cut
  // darkens the whole tube instead of leaving a grey ghost.
  vec3 tube = mix(col.rgb, vec3(max(col.r, max(col.g, col.b))), .4);
  // Emissive: the tube exceeds 1.0 so the bloom pass picks it up.
  vec3 rgb = tube * stroke * 1.55 + col.rgb * (outer + inner * .4 + glass * .3) * glow;
  return vec4(rgb * col.a, stroke * col.a);
}

vec4 segmentKind() {
  float skew = vData.y;
  float fill = vData.z;
  // A negative glow marks an iridescent cell (energy above 100).
  bool iridescent = vData.w < 0.;
  float glow = abs(vData.w);
  // An exact parallelogram: slanted sides measured perpendicular to the slant,
  // so every edge and corner is equally crisp. All light stays inside it (bloom
  // adds the halo), so nothing is ever clipped by the quad.
  float x = vLocal.x - skew * (1. - vUv.y);
  float w = vSize.x - skew;
  float slant = vSize.y / length(vec2(vSize.y, skew));
  float dx = max(-x, x - w) * slant;
  float dy = max(-vLocal.y, vLocal.y - vSize.y);
  float d = length(max(vec2(dx, dy), 0.)) + min(max(dx, dy), 0.) + .75;
  float body = cover(d);
  bool on = x < fill * w;
  vec4 col = on ? vColor : vExtra;
  if (on && iridescent) {
    // Overflow screams: a saturated rainbow racing across and through each
    // cell, overdriven past white so it blooms, with filaments of white
    // energy crackling along it, a fast sheen, and a pulse on the beat
    // (120 BPM, the sound map's grid). The base meter dims under it.
    float phase = vWorld.x * .009 + vUv.y * .35 - time * 1.1;
    vec3 hue = .5 + .5 * cos(6.2832 * (vec3(0., .33, .67) + phase));
    hue = pow(hue, vec3(1.6));
    col.rgb = hue * 1.7 + .1;
    col.rgb += vec3(1.) * exp(-pow(fract(vWorld.x * .004 - time * .9) - .5, 2.) * 90.) * .9;
    float wave = sin(vWorld.x * .05 - time * 5.) * 2.;
    float filament = abs(sin(vWorld.x * .11 + vLocal.y * .5 + time * 9. + wave));
    col.rgb += vec3(1.) * pow(1. - filament, 12.) * .7;
    float beat = pow(.5 + .5 * cos(time * 12.566), 6.);
    col.rgb *= 1. + .35 * beat;
  }
  vec3 rgb = col.rgb * (on ? mix(1.25, .8, vUv.y) : 1.);
  if (on) {
    rgb += vec3(1.) * exp(-vUv.y * 9.) * .25;
    // Emissive core and a thin bright inner rim along the true outline.
    rgb += mix(vColor.rgb, vec3(1.), .4) * exp(-abs(d + 1.6) * .9) * .35 * glow;
  }
  float a = body * col.a;
  return vec4(rgb * a, a);
}

float boltDistance(vec2 p) {
  const vec2 points[6] = vec2[6](
    vec2(.62, .03), vec2(.08, .57), vec2(.44, .57),
    vec2(.27, .98), vec2(.94, .36), vec2(.57, .36));
  float dist = 1.;
  bool inside = false;
  for (int i = 0; i < 6; i++) {
    vec2 a = points[i];
    vec2 b = points[(i + 1) % 6];
    vec2 e = b - a;
    vec2 w = p - a;
    float h = clamp(dot(w, e) / dot(e, e), 0., 1.);
    dist = min(dist, length(w - h * e));
    if ((a.y > p.y) != (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x)
      inside = !inside;
  }
  return inside ? -dist : dist;
}

vec4 boltKind() {
  // The bolt glows within its own outline: a hot white core fading to its
  // colour at the edge, and a bright inner rim; bloom supplies the halo.
  float d = boltDistance(vUv) * vSize.y;
  float body = cover(d);
  if (vData.y > .5) {
    // Ink: a flat, crisp cut-out with no light of its own, so it reads at
    // full contrast on a lit cell.
    return vec4(vColor.rgb * body * vColor.a, body * vColor.a);
  }
  float a = vColor.a;
  float depth = clamp(-d / (vSize.y * .09), 0., 1.);
  vec3 rgb = mix(vColor.rgb, vec3(1.), .25 * (1. - vUv.y) + .45 * depth * vData.w / (1. + vData.w));
  rgb += mix(vColor.rgb, vec3(1.), .5) * exp(-abs(d + 1.) * .8) * .4;
  rgb *= body;
  return vec4(rgb * a, body * a);
}

vec4 dotKind() {
  if (vData.z > 2.5) {
    // Card fragment: a chip of the card's own plastic — its colour, opaque,
    // with the same light edge up-left and shade down-right as the card it
    // came from. Turning into energy (heat) it whitens into light.
    vec2 q = (vUv - .5) * 2.;
    vec2 e = abs(q);
    float d = max(e.x, e.y);
    float aa = fwidth(d) * 1.2;
    float edge = .94;
    float body = 1. - smoothstep(edge - aa, edge + aa, d);
    float heat = vData.y;
    vec3 base = vColor.rgb;
    float rim = smoothstep(edge * .5, edge, d);
    float side = (-q.x - q.y) / (e.x + e.y + 1e-3);
    vec3 c = base * (.9 + .45 * rim * side);
    c += mix(base, vec3(1.), .6) * rim * max(side, 0.) * .3;
    c = mix(c, vec3(max(base.r, max(base.g, base.b)) * 1.6), heat * .85);
    float a = vColor.a;
    return vec4(c * body * a, body * a);
  }
  if (vData.z > 1.5) {
    // Pixel: a crisp square of one card pixel, faintly bevelled, emissive.
    vec2 q = abs(vLocal - vSize * .5) - vSize * .5;
    float body = cover(max(q.x, q.y));
    float lit = 1.12 - .3 * (vUv.x + vUv.y) * .5;
    return vec4(vColor.rgb * lit * body * vColor.a, body * vColor.a);
  }
  if (vData.z > .5) {
    // Shard: a lit solid square chip with a hot rim.
    vec2 q = abs(vUv - .5) * 2.;
    float d = max(q.x, q.y);
    float body = 1. - smoothstep(.62, .72, d);
    float rim = exp(-abs(d - .62) * 14.) * .8;
    vec3 c = vColor.rgb * (body * mix(1.1, .55, vUv.y) + rim);
    return vec4(c * vColor.a, body * vColor.a * .9);
  }
  float r = length(vUv - .5) * 2.;
  float soft = pow(max(1. - r, 0.), 2.);
  float hard = 1. - smoothstep(.25, .45, r);
  float f = mix(soft, max(soft * .6, hard), vData.y);
  return vec4(vColor.rgb * f * vColor.a, 0.);
}

vec4 ringKind() {
  float r = length(vUv - .5) * 2.;
  float th = max(vData.y, .01);
  float f = exp(-pow((r - (1. - th)) / th, 2.) * 3.) * step(r, 1.);
  return vec4(vColor.rgb * f * vColor.a, 0.);
}

vec4 bandKind() {
  float across = vData.y > .5 ? vUv.x : vUv.y;
  float edge = min(across, 1. - across) * (vData.y > .5 ? vSize.x : vSize.y);
  float f = .35 + exp(-edge * .45);
  return vec4(vColor.rgb * f * vColor.a, 0.);
}

void main() {
  int kind = int(vData.x + .5);
  if (kind == 0) outColor = rectKind();
  else if (kind == 1) outColor = tileKind();
  else if (kind == 2) outColor = glyphKind();
  else if (kind == 3) outColor = frameKind();
  else if (kind == 4) outColor = segmentKind();
  else if (kind == 5) outColor = boltKind();
  else if (kind == 6) outColor = dotKind();
  else if (kind == 7) outColor = ringKind();
  else outColor = bandKind();
  if (holoPass > .5) {
    // Every projection shares one look: bright, read through the widest
    // slits (the layer nearest the player), and one scanline everywhere —
    // the same size, contrast, and sharpness for every hologram (two crisp
    // lines to a slit, half dark: present, not insistent).
    float line = fract(gl_FragCoord.y / (holoSlit.x / 2.));
    float scan = .5 + .5 * step(.5, line);
    outColor.rgb *= 1.3 * scan;
    outColor.a *= mix(1., scan, .5);
  }
}`;
