// WebGL 2 pipeline for the Neon client:
//   1. seedground background + instanced component scene → HDR target
//   2. dual-filter bloom pyramid (soft-knee bright pass)
//   3. composite: exact colors below the knee, filmic shoulder above, saturation
// Frames are requested only while the scene reports activity.
import { ATLAS_SIZE, buildAtlas, loadFaces } from "./glyphs.js";
import { BOARD, PANELS, VIEW } from "./layout.js";
import { createPainter } from "./painter.js";
import { createScene } from "./scene.js";
import { FLOATS_PER_INSTANCE, FRAGMENT, VERTEX } from "./shaders.js";

const FULLSCREEN = `#version 300 es
out vec2 uv;
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.);
  uv = p * .5 + .5;
  gl_Position = vec4(p, 0., 1.);
}`;

// Seedground generator: rendered once per seed (and size) into a cached texture.
// A seed-built gradient mesh (3–7 anisotropic control points in the classic
// seedground hues) is folded through a spiral domain warp into banded "paint",
// read through slit-scan slits. Unlike every other layer it stays smooth.
const PAINT = `
vec2 spiral(vec2 q, float twist) {
  float r = length(q);
  float a = atan(q.y, q.x) + twist * (1.4 - r);
  return vec2(cos(a), sin(a)) * r;
}
float paintField(vec2 q, float scale, float t) {
  vec2 p = q * scale;
  // Calm folds: enough to swirl the paint, never so many that its edges
  // turn lumpy (the seedground is the one smooth layer).
  for (int i = 0; i < 4; i++) {
    float f = float(i);
    p += .38 * vec2(sin(p.y * 1.31 + t + f * 1.7), cos(p.x * 1.13 - t * .7 + f * 2.3));
    p -= .1 * vec2(cos(p.x + p.y), sin(p.x * .71 - p.y));
  }
  return length(p) / scale;
}`;

const GENERATE = `#version 300 es
precision highp float;
in vec2 uv;
uniform vec2 resolution;
uniform vec4 cabinet;
uniform float grid;
uniform int count;
uniform vec4 points[7]; // x, y (cabinet widths from center), radius, angle
uniform vec4 colors[7]; // rgb, anisotropy
uniform vec4 slit;      // height (px), shear (px), vertical flag, stretch
uniform vec4 paint;     // twist, scale, bands, phase
uniform vec4 flow;      // flow time, flare (match force), hue shift (rad), unused
uniform vec4 mood;      // the world's state: charge (>100 energy), low energy, euphoria (chain), unused
out vec4 color;
${PAINT}
vec3 hueRotate(vec3 c, float a) {
  const vec3 k = vec3(.57735);
  float cosA = cos(a);
  return c * cosA + cross(k, c) * sin(a) + k * dot(k, c) * (1. - cosA);
}
float hash(float n) { return fract(sin(n * 91.345) * 47453.5453); }
vec3 mesh(vec2 q) {
  vec3 acc = vec3(.012, .018, .045) * .8;
  float total = .8;
  for (int i = 0; i < 7; i++) {
    if (i >= count) break;
    // Lava-lamp drift: every control point wanders slowly on its own orbit.
    float fi = float(i);
    vec2 drift = vec2(sin(flow.x * .31 + fi * 1.9), cos(flow.x * .23 + fi * 2.3)) * (.07 + .05 * flow.y);
    vec2 d = q - (points[i].xy + drift);
    float s = sin(points[i].w + flow.x * .05 * (fi - 3.)), c = cos(points[i].w + flow.x * .05 * (fi - 3.));
    d = vec2(c * d.x + s * d.y, -s * d.x + c * d.y);
    d.x /= colors[i].w;
    float w = exp(-dot(d, d) / (points[i].z * points[i].z));
    acc += colors[i].rgb * w;
    total += w;
  }
  return acc / total;
}
void main() {
  vec2 px = vec2(uv.x, 1. - uv.y) * resolution;
  vec2 center = cabinet.xy + cabinet.zw * .5;
  // Slit-scan as a smooth sweep: every line reads the image at its own offset,
  // but the offset is a continuous function of the line, so there are no steps.
  float along = slit.z > .5 ? px.x : px.y;
  // One long, gentle wave: the lines lean sideways without wobbling.
  float wave = 6.2832 / (slit.x * 6.);
  float shift = sin(along * wave) * slit.y * .6;
  if (slit.z > .5) px.y += shift; else px.x += shift;
  vec2 q = (px - center) / cabinet.z;
  if (slit.z > .5) q.y /= slit.w; else q.x /= slit.w;
  // The paint flows continuously; a match speeds it up and bends it harder.
  float field = paintField(spiral(q, paint.x + .3 * sin(flow.x * .17)), paint.y, paint.w + flow.x);
  vec2 bend = vec2(cos(field * 6.2832), sin(field * 6.2832)) * (.09 + .07 * flow.y);
  vec3 c = mesh(q + bend);
  // A continuous wave (no wrap-around jump), so the cached texture has no hard
  // edges for the half-resolution cache to turn into stair steps.
  float band = .5 + .5 * cos(field * paint.z * 6.2832);
  c *= mix(.64, 1.18, smoothstep(.15, .85, band));
  // Match force: colour shift and flares of brightness along the paint ridges.
  if (flow.z != 0.) c = max(hueRotate(c, flow.z), 0.);
  c *= 1. + flow.y * (.22 + .5 * smoothstep(.7, 1., band));
  // Moods: one pattern that evolves, never a second layer laid over it.
  float charge = mood.x, low = mood.y, joy = mood.z;
  // Dying (low energy): the colour drains and cools, and the light sinks.
  float lum = dot(c, vec3(.299, .587, .114));
  c = mix(c, vec3(lum) * vec3(.8, .92, 1.15), low * .7) * (1. - .35 * low);
  // Euphoric (a long chain): warmer and richer, the ridges brighten.
  c = mix(c, c * vec3(1.15, 1., .88), joy * .5);
  c *= 1. + joy * .3 * smoothstep(.6, 1., band);
  // Charged (energy above 100): the paint's own ridges ignite — a rainbow
  // runs along them, beads of light travel the lines, and lamps sit on them.
  vec3 rainbow = .5 + .5 * cos(6.2832 * (vec3(0., .33, .67) + field * .8 - flow.x * .12));
  float ridge = smoothstep(.9, 1., band);
  ridge *= ridge;
  float beads = .55 + .45 * sin(field * 40. - flow.x * 3.);
  vec2 g = px / (cabinet.z * .03);
  float h = fract(sin(dot(floor(g), vec2(12.9898, 78.233))) * 43758.5453);
  float lamp = smoothstep(.965, 1., h) * (1. - smoothstep(.1, .3, length(fract(g) - .5)));
  lamp *= smoothstep(.45, .9, band) * (.5 + .5 * sin(flow.x * (3. + h * 6.) + h * 40.));
  c = mix(c, c * 1.08 + rainbow * (ridge * (.22 + .3 * beads) + lamp * .9), charge);
  color = vec4(c, 1.);
}`;

// Per-frame seedground: samples the cache and morphs it. Matches morph it in
// signature-specific variations; overload makes the paint flow.
const BACKGROUND = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D cache;
uniform vec2 resolution;
uniform vec4 cabinet;
uniform float grid;
uniform float pulse;
uniform float swirl;
uniform float time;
uniform float hue;
uniform float power;  // cabinet power (brownouts): the background darkens hard
uniform vec4 morph;   // x, y (px), progress, amplitude
uniform vec4 variant; // angle, frequency, twist sign, active
out vec4 color;
${PAINT}
vec3 hueRotate(vec3 c, float a) {
  const vec3 k = vec3(.57735);
  float cosA = cos(a);
  return c * cosA + cross(k, c) * sin(a) + k * dot(k, c) * (1. - cosA);
}
void main() {
  vec2 px = vec2(uv.x, 1. - uv.y) * resolution;
  vec2 center = cabinet.xy + cabinet.zw * .5;
  vec2 shift = vec2(0.);
  if (variant.w > .5) {
    // Morph: a wave of paint flow expands from the match.
    vec2 o = (px - morph.xy) / cabinet.z;
    float r = length(o);
    float k = morph.z;
    float envelope = sin(3.14159 * k) * morph.w;
    float front = exp(-pow((r - k * 1.6) * 3., 2.));
    vec2 dir = vec2(cos(variant.x), sin(variant.x));
    float flow = paintField(o * variant.y + dir, 1.5, k * 3. * variant.z);
    shift += (normalize(o + 1e-4) * front * .12 + vec2(cos(flow * 6.28), sin(flow * 6.28)) * .05) * envelope * cabinet.z;
    float a = variant.z * envelope * 1.2 * exp(-r * 1.5);
    float s = sin(a), c = cos(a);
    vec2 d = px - morph.xy;
    shift += vec2(c * d.x - s * d.y, s * d.x + c * d.y) - d;
  }
  if (swirl > 0.) {
    vec2 o = (px - center) / cabinet.z;
    float flow = paintField(spiral(o, 2.), 1.2, time * 1.4);
    shift += vec2(cos(flow * 6.28), sin(flow * 6.28)) * .06 * swirl * cabinet.z;
    float r = length(o);
    float a = swirl * (1.4 * exp(-r * 1.2) + .3 * sin(time * .9 + r * 6.));
    float s = sin(a), c = cos(a);
    vec2 d = px - center;
    shift += vec2(c * d.x - s * d.y, s * d.x + c * d.y) - d;
  }
  // Slit-scan stays strictly horizontal in screen space: reactions only slide
  // each line sideways (never rotate or lift it), so the slits never tilt.
  shift.y = 0.;
  // The background is the one smooth layer: no pixel grid here.
  vec2 q = clamp((px + shift) / resolution, 0., 1.);
  q.y = 1. - q.y;
  vec3 c = texture(cache, q).rgb;
  float rotate = hue * .0174533 * swirl;
  if (variant.w > .5) rotate += sin(3.14159 * morph.z) * .6 * variant.z;
  if (rotate != 0.) c = max(hueRotate(c, rotate), 0.);
  float dx = abs(px.x - center.x) / max(cabinet.z * .5, 1.);
  float side = smoothstep(.85, 1.5, dx);
  vec2 v = (vec2(uv.x, 1. - uv.y) - .5) * vec2(1., 1.2);
  float vignette = 1. - smoothstep(.25, .9, length(v));
  c *= (.45 + .5 * side + swirl * .3) * (.5 + .5 * vignette) * (1. + pulse * .8);
  c *= .12 + .88 * power;
  // Alpha 0: the scene drawn over it accumulates its own coverage in alpha,
  // so the composite can tell matter (stepped, slit) from background (smooth).
  color = vec4(c, 0.);
}`;

const DOWN = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D source;
uniform vec2 texel;
uniform float threshold;
uniform float prefilter;
out vec4 color;
vec3 bright(vec3 c) {
  if (prefilter < .5) return c;
  float b = max(c.r, max(c.g, c.b));
  float knee = threshold * .5;
  float soft = clamp(b - threshold + knee, 0., 2. * knee);
  soft = soft * soft / (4. * knee + 1e-4);
  return c * max(soft, b - threshold) / max(b, 1e-4);
}
void main() {
  vec2 h = texel * .5;
  vec3 s = bright(texture(source, uv).rgb) * 4.;
  s += bright(texture(source, uv - h).rgb);
  s += bright(texture(source, uv + h).rgb);
  s += bright(texture(source, uv + vec2(h.x, -h.y)).rgb);
  s += bright(texture(source, uv - vec2(h.x, -h.y)).rgb);
  color = vec4(s / 8., 1.);
}`;

const UP = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D source;
uniform vec2 texel;
out vec4 color;
void main() {
  vec2 h = texel * .5;
  vec3 s = texture(source, uv + vec2(-h.x * 2., 0.)).rgb;
  s += texture(source, uv + vec2(-h.x, h.y)).rgb * 2.;
  s += texture(source, uv + vec2(0., h.y * 2.)).rgb;
  s += texture(source, uv + vec2(h.x, h.y)).rgb * 2.;
  s += texture(source, uv + vec2(h.x * 2., 0.)).rgb;
  s += texture(source, uv + vec2(h.x, -h.y)).rgb * 2.;
  s += texture(source, uv + vec2(0., -h.y * 2.)).rgb;
  s += texture(source, uv + vec2(-h.x, -h.y)).rgb * 2.;
  color = vec4(s / 12., 1.);
}`;

const COMPOSITE = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D scene;
uniform sampler2D bloom;
uniform float intensity;
uniform float aberration;
uniform float grid;
uniform vec2 center;
uniform vec2 resolution;
uniform int waveCount;
uniform vec4 slits;        // slit-scan: global period, slide; console period, slide (px)
uniform vec4 console;      // the console display (px, y up): x0, y0, x1, y1
uniform vec4 waves[8];     // center (px), radius (px), amplitude (px)
uniform float widths[8];   // ring width (px)
out vec4 color;
vec3 shoulder(vec3 c) {
  const float knee = .86;
  vec3 over = max(c - knee, 0.);
  return min(c, vec3(knee)) + (1. - knee) * (1. - exp(-over / (1. - knee)));
}
void main() {
  // Shockwaves refract the whole frame: a derivative-of-Gaussian ring lens.
  vec2 px = uv * resolution;
  vec2 shift = vec2(0.);
  float crest = 0.;
  for (int i = 0; i < 8; i++) {
    if (i >= waveCount) break;
    vec2 d = px - waves[i].xy;
    float r = max(length(d), 1e-3);
    float x = (r - waves[i].z) / widths[i];
    float g = exp(-x * x);
    shift += d / r * (-x * g * 2.33) * waves[i].w;
    crest += g * waves[i].w;
  }
  // The background is the one smooth layer: it bends with the lens but is
  // never snapped to the pixel grid and never slit. Matter (the scene's own
  // coverage, kept in alpha) is both.
  vec2 smoothShift = shift;
  shift = floor(shift / grid + .5) * grid;
  // Slit-scan in depth layers: the machine is read through fine horizontal
  // slits, each slid sideways a little. The console sits deeper (finer
  // slits); the holograms, nearest, get the widest slits in their own pass.
  bool inConsole = px.x > console.x && px.x < console.z && px.y > console.y && px.y < console.w;
  float period = inConsole ? slits.z : slits.x;
  float band = floor(px.y / period);
  shift.x += (fract(sin(band * 12.9898 + (inConsole ? 7.13 : 0.)) * 43758.5453) - .5) * (inConsole ? slits.w : slits.y);
  float matter = clamp(texture(scene, uv).a * 1.5, 0., 1.);
  shift = mix(smoothShift, shift, matter);
  vec2 q = (px - shift) / resolution;
  vec2 prism = shift / resolution * .35;
  vec3 base = vec3(
    texture(scene, q + prism).r,
    texture(scene, q).g,
    texture(scene, q - prism).b);
  if (aberration > 0.) {
    vec2 dir = (q - center) * aberration;
    base.r = texture(scene, q + prism + dir).r;
    base.b = texture(scene, q - prism - dir).b;
  }
  base *= 1. + crest * .012;
  vec3 glow = texture(bloom, q).rgb;
  vec3 c = base + glow * intensity;
  float l = dot(c, vec3(.2126, .7152, .0722));
  c = max(mix(vec3(l), c, 1.06), 0.);
  // The machine is lit from within but kept a step darker than the holograms
  // drawn over it, so projected numbers always read clearly.
  c *= .84;
  // Ordered noise below one 8-bit step: dark gradients never band.
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
  color = vec4(shoulder(c) + (noise - .5) / 255., 1.);
}`;

const BLOOM_LEVELS = 5;
const FALLBACK_GROUND = {
  key: "",
  points: [
    [-0.6, -0.4, 0.5, 0.3],
    [0.6, 0.3, 0.6, 1.2],
    [0, 0.8, 0.5, 2],
  ],
  colors: [
    [0.05, 0.25, 0.4, 1.6],
    [0.3, 0.08, 0.4, 1.3],
    [0.04, 0.3, 0.3, 1.8],
  ],
  slit: [6, 4, 0, 1.6],
  paint: [1.4, 2.2, 2, 0],
};
const MAX_PIXELS = 3.2e6;
const REST_LAMP = Object.freeze({
  x: BOARD.x - BOARD.size * 0.2,
  y: BOARD.y - BOARD.size * 0.9,
  z: BOARD.size,
  power: 1,
});

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const error = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Neon shader compilation failed: ${error}`);
  }
  return shader;
}

function link(gl, vertex, fragment) {
  const vs = compile(gl, gl.VERTEX_SHADER, vertex);
  let fs;
  try {
    fs = compile(gl, gl.FRAGMENT_SHADER, fragment);
  } catch (error) {
    gl.deleteShader(vs);
    throw error;
  }
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const error = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(`Neon shader linking failed: ${error}`);
  }
  const uniforms = {};
  const total = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < total; i++) {
    const { name } = gl.getActiveUniform(program, i);
    uniforms[name] = gl.getUniformLocation(program, name);
  }
  return { program, uniforms };
}

/** All visuals are drawn by WebGL 2; canvas 2D only rasterizes the glyph atlas. */
export async function createNeonRenderer(
  canvas,
  { onStatus, onSound, anchor } = {},
) {
  // No GPU context exists across the asynchronous font-loading boundary.
  const releaseFaces = await loadFaces();
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: true,
    powerPreference: "high-performance",
  });
  if (!gl) {
    releaseFaces();
    throw new Error(
      "Digifall Neon requires WebGL 2. Enable hardware acceleration or use the classic client.",
    );
  }
  let atlasImage;
  let painter;
  try {
    const atlas = buildAtlas();
    atlasImage = atlas.image;
    painter = createPainter(atlas.metrics);
  } catch (error) {
    releaseFaces();
    throw error;
  }
  const scene = createScene(painter, { onSound });
  const target = anchor || canvas.parentElement;
  const info = {
    version: gl.getParameter(gl.VERSION),
    renderer: gl.getParameter(gl.RENDERER),
    hdr: false,
  };

  let res = null;
  let destroyed = false;
  let lost = false;
  let raf = 0;
  let wakeTimer = 0;
  let width = 1;
  let height = 1;
  let ratio = 1;
  let frame = { x: 0, y: 0, scale: 1 };
  let seedground = null;
  let cacheKey = "";
  let packedFor = null;
  const packedPoints = new Float32Array(28);
  const packedColors = new Float32Array(28);
  const packedWaves = new Float32Array(32);
  const packedWidths = new Float32Array(8);
  // The seedground flows continuously (a shader lava lamp): flowTime integrates
  // a base speed plus the force of recent matches.
  let flowTime = 0;
  let flowAt = 0;
  // Adaptive quality: render scale follows sustained frame time so mid-range
  // phones stay fluid while capable GPUs get full resolution.
  let quality = 1;
  let lastDraw = 0;
  let continuous = false;
  let frameEma = 16;
  let slowMs = 0;
  let fastMs = 0;
  let pendingQuality = 1;
  let qualityChangedAt = 0;

  function release() {
    if (!res) return;
    for (const p of res.programs) gl.deleteProgram(p.program);
    gl.deleteVertexArray(res.vao);
    gl.deleteVertexArray(res.empty);
    gl.deleteBuffer(res.quad);
    gl.deleteBuffer(res.instances);
    gl.deleteTexture(res.atlas);
    releaseTargets();
    res = null;
  }

  function releaseTargets() {
    if (!res?.targets) return;
    for (const t of res.targets) {
      gl.deleteFramebuffer(t.fbo);
      gl.deleteTexture(t.texture);
    }
    res.targets = null;
  }

  function initialize() {
    const created = { programs: [] };
    try {
      created.scene = link(gl, VERTEX, FRAGMENT);
      created.background = link(gl, FULLSCREEN, BACKGROUND);
      created.generate = link(gl, FULLSCREEN, GENERATE);
      created.down = link(gl, FULLSCREEN, DOWN);
      created.up = link(gl, FULLSCREEN, UP);
      created.composite = link(gl, FULLSCREEN, COMPOSITE);
      created.programs = [
        created.scene,
        created.background,
        created.generate,
        created.down,
        created.up,
        created.composite,
      ];
      created.empty = gl.createVertexArray();
      created.vao = gl.createVertexArray();
      gl.bindVertexArray(created.vao);
      created.quad = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, created.quad);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]),
        gl.STATIC_DRAW,
      );
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
      created.instances = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, created.instances);
      const stride = FLOATS_PER_INSTANCE * 4;
      for (let i = 1; i <= 8; i++) {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, 4, gl.FLOAT, false, stride, (i - 1) * 16);
        gl.vertexAttribDivisor(i, 1);
      }
      gl.bindVertexArray(null);
      created.atlas = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, created.atlas);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        ATLAS_SIZE,
        ATLAS_SIZE,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        atlasImage,
      );
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(
        gl.TEXTURE_2D,
        gl.TEXTURE_MIN_FILTER,
        gl.LINEAR_MIPMAP_LINEAR,
      );
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      created.hdr = Boolean(gl.getExtension("EXT_color_buffer_float"));
      info.hdr = created.hdr;
      res = created;
    } catch (error) {
      res = created;
      release();
      throw error;
    }
  }

  function makeTarget(w, h) {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    if (res.hdr)
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA16F,
        w,
        h,
        0,
        gl.RGBA,
        gl.HALF_FLOAT,
        null,
      );
    else
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA8,
        w,
        h,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        null,
      );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      texture,
      0,
    );
    if (
      gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE &&
      res.hdr
    ) {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(texture);
      res.hdr = info.hdr = false;
      return makeTarget(w, h);
    }
    return { texture, fbo, w, h };
  }

  function buildTargets() {
    releaseTargets();
    const targets = [makeTarget(width, height)];
    let w = width;
    let h = height;
    for (let i = 0; i < BLOOM_LEVELS; i++) {
      w = Math.max(1, Math.floor(w / 2));
      h = Math.max(1, Math.floor(h / 2));
      targets.push(makeTarget(w, h));
    }
    res.targets = targets;
    res.cache = makeTarget(
      Math.max(1, Math.floor(width / 4)),
      Math.max(1, Math.floor(height / 4)),
    );
    res.targets.push(res.cache);
    cacheKey = "";
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  function fullscreen(program, targetFbo, w, h) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo);
    gl.viewport(0, 0, w, h);
    gl.useProgram(program.program);
    gl.bindVertexArray(res.empty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function adapt(now) {
    const dt = now - lastDraw;
    lastDraw = now;
    // Only back-to-back frames measure rendering cost: after an idle gap (the
    // renderer sleeps when nothing moves) or a hidden tab the interval is not.
    if (!continuous || dt <= 0 || dt > 1000) return;
    frameEma = frameEma * 0.85 + Math.min(dt, 250) * 0.15;
    // Time-based, not frame-counted: on a slow device frames are scarce and
    // effects short, so waiting for N frames would never decide anything.
    slowMs = frameEma > 24 ? slowMs + Math.min(dt, 250) : 0;
    fastMs = frameEma < 15 ? fastMs + Math.min(dt, 250) : 0;
    // Decide here; rebuild targets only once the scene is calm (see draw).
    if (slowMs > 900 && pendingQuality > 0.55) {
      pendingQuality = Math.max(0.55, pendingQuality * 0.85);
      slowMs = 0;
    } else if (fastMs > 6000 && pendingQuality < 1) {
      pendingQuality = Math.min(1, pendingQuality / 0.9);
      fastMs = 0;
    }
  }

  function draw(now) {
    raf = 0;
    adapt(now);
    if (destroyed || lost || !res) return;
    const result = scene.frame(now, {
      x0: -frame.x / frame.scale,
      y0: -frame.y / frame.scale,
      x1: (width - frame.x) / frame.scale,
      y1: (height - frame.y) / frame.scale,
    });
    const { data, count, segments } = painter.end();
    const [sceneTarget, ...rest] = res.targets;
    const mips = rest.slice(0, BLOOM_LEVELS);
    const shake = result.shake;

    // Camera: zoom about the cabinet centre, lean, and shake. The background
    // keeps the unzoomed frame, so it reads as a deeper parallax layer.
    const camera = result.camera || { x: 0, y: 0, zoom: 1 };
    const view = frame.scale * camera.zoom;
    const ox =
      frame.x +
      (VIEW.width * (frame.scale - view)) / 2 +
      (shake.x + camera.x) * frame.scale;
    const oy =
      frame.y +
      (VIEW.height * (frame.scale - view)) / 2 +
      (shake.y + camera.y) * frame.scale;
    // 0. Generate the seedground once per seed and size; it stays frozen in a cache.
    const cabinet = [
      frame.x,
      frame.y,
      VIEW.width * frame.scale,
      VIEW.height * frame.scale,
    ];
    const rem = (VIEW.width * frame.scale) / 128;
    const key = `${seedground?.key}:${width}x${height}:${Math.round(frame.x)},${Math.round(frame.y)}`;
    // The hidden grid in device pixels: one card pixel (1/8 of a tile).
    const grid = Math.max(1, (BOARD.tile / 8) * frame.scale);
    gl.disable(gl.BLEND);
    const still = Boolean(scene.state?.reducedMotion);
    const flare = Math.min(
      (result.pulse ?? 0) * 0.8 +
        (result.heat ?? 0) * 0.6 +
        (result.mood?.charge ?? 0) * 0.7 +
        (result.reaction
          ? (result.reaction.amplitude ?? 0) *
            Math.sin(Math.PI * result.reaction.k) *
            0.7
          : 0),
      2.5,
    );
    const flowDt = flowAt ? Math.min((now - flowAt) / 1000, 0.1) : 0;
    flowAt = now;
    if (!still) flowTime += flowDt * (0.14 + 0.9 * flare);
    if (key !== cacheKey || !still) {
      cacheKey = key;
      const gen = res.generate;
      const c = res.cache;
      const sg = seedground || FALLBACK_GROUND;
      gl.useProgram(gen.program);
      gl.uniform2f(gen.uniforms.resolution, width, height);
      gl.uniform4f(gen.uniforms.cabinet, ...cabinet);
      gl.uniform1f(gen.uniforms.grid, grid * 2);
      gl.uniform1i(gen.uniforms.count, sg.points.length);
      // The seedground is regenerated every frame while it flows: pack its
      // control points once per world, not once per frame.
      if (packedFor !== sg) {
        packedFor = sg;
        packedPoints.fill(0).set(sg.points.flat().slice(0, 28));
        packedColors.fill(1).set(sg.colors.flat().slice(0, 28));
      }
      gl.uniform4fv(gen.uniforms["points[0]"], packedPoints);
      gl.uniform4fv(gen.uniforms["colors[0]"], packedColors);
      gl.uniform4f(
        gen.uniforms.slit,
        sg.slit[0] * rem,
        sg.slit[1] * rem,
        sg.slit[2],
        sg.slit[3],
      );
      gl.uniform4f(gen.uniforms.paint, ...sg.paint);
      // A series heats the colours; a match twists them for a moment.
      const hueShift =
        (result.heat ?? 0) * 0.7 +
        (result.reaction
          ? (result.reaction.twist ?? 1) *
            Math.sin(Math.PI * result.reaction.k) *
            0.5
          : 0);
      gl.uniform4f(gen.uniforms.flow, flowTime, flare, hueShift, 0);
      const mood = result.mood || { charge: 0, low: 0, joy: 0 };
      gl.uniform4f(gen.uniforms.mood, mood.charge, mood.low, mood.joy, 0);
      fullscreen(gen, c.fbo, c.w, c.h);
    }

    // 1. Background (from the cache, with reactions) and scene into the HDR target.
    const bg = res.background;
    gl.useProgram(bg.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, res.cache.texture);
    gl.uniform1i(bg.uniforms.cache, 0);
    gl.uniform2f(bg.uniforms.resolution, width, height);
    gl.uniform4f(bg.uniforms.cabinet, ...cabinet);
    gl.uniform1f(bg.uniforms.grid, grid);
    gl.uniform1f(bg.uniforms.pulse, result.pulse);
    gl.uniform1f(bg.uniforms.swirl, result.overload);
    gl.uniform1f(bg.uniforms.time, result.time);
    gl.uniform1f(bg.uniforms.hue, result.hue);
    gl.uniform1f(bg.uniforms.power, result.power ?? 1);
    const m = finite(result.reaction) ? result.reaction : null;
    gl.uniform4f(
      bg.uniforms.morph,
      m ? ox + m.x * view : 0,
      m ? oy + m.y * view : 0,
      m?.k ?? 0,
      m?.amplitude ?? 0,
    );
    gl.uniform4f(
      bg.uniforms.variant,
      m?.angle ?? 0,
      m?.frequency ?? 1,
      m?.twist ?? 1,
      m ? 1 : 0,
    );
    fullscreen(bg, sceneTarget.fbo, width, height);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const sc = res.scene;
    gl.useProgram(sc.program);
    gl.bindVertexArray(res.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, res.atlas);
    gl.uniform1i(sc.uniforms.atlas, 0);
    gl.uniform2f(sc.uniforms.canvas, width, height);
    gl.uniform3f(sc.uniforms.frame, ox, oy, view);
    // Holograms, nearest to the player: the widest slits (period px, slide view units).
    gl.uniform2f(sc.uniforms.holoSlit, 11 * view, 2);
    gl.uniform1f(sc.uniforms.holoPass, 0);
    gl.uniform1f(sc.uniforms.time, result.time ?? 0);
    // The plastic mirrors the world: cards sample the seedground cache.
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, res.cache.texture);
    gl.uniform1i(sc.uniforms.ground, 1);
    gl.activeTexture(gl.TEXTURE0);
    const lamp = finite(result.lamp) ? result.lamp : REST_LAMP;
    gl.uniform4f(sc.uniforms.lamp, lamp.x, lamp.y, lamp.z, lamp.power);
    gl.bindBuffer(gl.ARRAY_BUFFER, res.instances);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      data.subarray(0, count * FLOATS_PER_INSTANCE),
      gl.STREAM_DRAW,
    );
    drawSegments(segments, "world", ox, oy, view);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.BLEND);

    // 2. Bloom pyramid: bright-pass down, additive up.
    gl.activeTexture(gl.TEXTURE0);
    const down = res.down;
    gl.useProgram(down.program);
    gl.uniform1i(down.uniforms.source, 0);
    // A high bright-pass keeps bloom to true highlights: crisp, contrasty frame.
    gl.uniform1f(down.uniforms.threshold, res.hdr ? 1.2 : 0.9);
    let source = sceneTarget;
    mips.forEach((mip, i) => {
      gl.useProgram(down.program);
      gl.uniform1f(down.uniforms.prefilter, i === 0 ? 1 : 0);
      gl.uniform2f(down.uniforms.texel, 1 / source.w, 1 / source.h);
      gl.bindTexture(gl.TEXTURE_2D, source.texture);
      fullscreen(down, mip.fbo, mip.w, mip.h);
      source = mip;
    });
    const up = res.up;
    gl.useProgram(up.program);
    gl.uniform1i(up.uniforms.source, 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = mips.length - 1; i > 0; i--) {
      const from = mips[i];
      const to = mips[i - 1];
      gl.uniform2f(up.uniforms.texel, 1 / from.w, 1 / from.h);
      gl.bindTexture(gl.TEXTURE_2D, from.texture);
      fullscreen(up, to.fbo, to.w, to.h);
    }
    gl.disable(gl.BLEND);

    // 3. Composite to the screen.
    const comp = res.composite;
    gl.useProgram(comp.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sceneTarget.texture);
    gl.uniform1i(comp.uniforms.scene, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, mips[0].texture);
    gl.uniform1i(comp.uniforms.bloom, 1);
    gl.uniform1f(
      comp.uniforms.intensity,
      0.62 + result.pulse * 0.55 + result.overload * 0.3,
    );
    gl.uniform1f(
      comp.uniforms.aberration,
      0.003 * result.pulse + 0.004 * Math.max((result.heat ?? 0) - 0.75, 0),
    );
    gl.uniform1f(comp.uniforms.grid, grid);
    // Slit periods and slides in view units (scaled with the machine).
    gl.uniform4f(
      comp.uniforms.slits,
      6.5 * view,
      0.8 * view,
      4.5 * view,
      1.2 * view,
    );
    const log = PANELS.log;
    gl.uniform4f(
      comp.uniforms.console,
      ox + log.x * view,
      height - (oy + (log.y + log.h) * view),
      ox + (log.x + log.w) * view,
      height - (oy + log.y * view),
    );
    const waves = (result.waves || []).filter(finite);
    gl.uniform2f(comp.uniforms.resolution, width, height);
    gl.uniform1i(comp.uniforms.waveCount, waves.length);
    if (waves.length) {
      const packed = packedWaves;
      const widths = packedWidths;
      waves.forEach((w, i) => {
        packed[i * 4] = ox + w.x * view;
        packed[i * 4 + 1] = height - (oy + w.y * view);
        packed[i * 4 + 2] = w.radius * view;
        packed[i * 4 + 3] = w.amplitude * view;
        widths[i] = Math.max(w.width * view, 1);
      });
      gl.uniform4fv(comp.uniforms["waves[0]"], packed);
      gl.uniform1fv(comp.uniforms["widths[0]"], widths);
    }
    gl.uniform2f(
      comp.uniforms.center,
      (frame.x + (VIEW.width * frame.scale) / 2) / width,
      1 - (frame.y + (VIEW.height * frame.scale) / 2) / height,
    );
    fullscreen(comp, null, width, height);
    gl.activeTexture(gl.TEXTURE0);

    // 4. Holographic projections: straight onto the final frame, no post effects.
    if (segments.some((segment) => segment.layer === "holo")) {
      gl.viewport(0, 0, width, height);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(sc.program);
      gl.bindVertexArray(res.vao);
      gl.bindTexture(gl.TEXTURE_2D, res.atlas);
      gl.uniform1f(sc.uniforms.holoPass, 1);
      drawSegments(segments, "holo", ox, oy, view);
      gl.uniform1f(sc.uniforms.holoPass, 0);
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.BLEND);
    }

    clearTimeout(wakeTimer);
    wakeTimer = 0;
    if (
      pendingQuality !== quality &&
      now - qualityChangedAt > 2500 &&
      // Resizing GPU targets stalls a frame, so normally wait for calm; a device
      // that is already crawling (>60 ms/frame) cannot afford to wait.
      (!result.active || (pendingQuality < quality && frameEma > 60))
    ) {
      quality = pendingQuality;
      qualityChangedAt = now;
      layout();
      // Resizing clears the canvas: redraw at once, so the change never shows
      // as a black frame.
      cancelAnimationFrame(raf);
      draw(now);
      return;
    }
    continuous = Boolean(result.active);
    if (result.active) schedule();
    else {
      // At rest the seedground still flows, at a calmer 30 fps (never when the
      // tab is hidden or motion is reduced); other timed events wake sooner.
      let delay =
        result.wakeAt != null
          ? Math.max(0, result.wakeAt - performance.now())
          : Infinity;
      if (!still && !document.hidden)
        delay = Math.min(delay, Math.max(0, 33 - (performance.now() - now)));
      if (delay !== Infinity) wakeTimer = setTimeout(schedule, delay);
    }
  }

  function drawSegments(segments, layer, ox, oy, view) {
    const stride = FLOATS_PER_INSTANCE * 4;
    gl.bindBuffer(gl.ARRAY_BUFFER, res.instances);
    for (const segment of segments) {
      if (segment.layer !== layer) continue;
      if (segment.clip) {
        const r = segment.clip;
        const x = Math.floor(ox + r.x * view);
        const y = Math.floor(oy + r.y * view);
        const w = Math.ceil(r.w * view);
        const h = Math.ceil(r.h * view);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(x, height - y - h, w, h);
      } else gl.disable(gl.SCISSOR_TEST);
      // WebGL 2 has no base-instance draw: offset the per-instance attributes.
      for (let i = 1; i <= 8; i++)
        gl.vertexAttribPointer(
          i,
          4,
          gl.FLOAT,
          false,
          stride,
          segment.start * stride + (i - 1) * 16,
        );
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, segment.count);
    }
  }

  /** Non-finite effect values would poison the whole frame through bloom. */
  function finite(value) {
    return (
      value != null &&
      Object.values(value).every(
        (v) => typeof v !== "number" || Number.isFinite(v),
      )
    );
  }

  function schedule() {
    if (!raf && !destroyed && !lost) raf = requestAnimationFrame(draw);
  }

  function layout() {
    if (destroyed || lost || !res) return;
    const box = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    ratio = Math.min(dpr, 2) * quality;
    const pixels = box.width * box.height * ratio * ratio;
    if (pixels > MAX_PIXELS)
      ratio = Math.sqrt(MAX_PIXELS / (box.width * box.height));
    const w = Math.max(1, Math.round(box.width * ratio));
    const h = Math.max(1, Math.round(box.height * ratio));
    if (w !== width || h !== height || !res.targets) {
      width = canvas.width = w;
      height = canvas.height = h;
      buildTargets();
    }
    const rect = target.getBoundingClientRect();
    const scale =
      Math.min(rect.width / VIEW.width, rect.height / VIEW.height) * ratio;
    frame = {
      x:
        (rect.left - box.left) * ratio +
        (rect.width * ratio - VIEW.width * scale) / 2,
      y:
        (rect.top - box.top) * ratio +
        (rect.height * ratio - VIEW.height * scale) / 2,
      scale,
    };
    schedule();
  }

  function setState(next) {
    if (destroyed) return;
    seedground = next.seedground || null;
    scene.setState(next, performance.now());
    schedule();
  }

  function contextLost(event) {
    event.preventDefault();
    lost = true;
    cancelAnimationFrame(raf);
    clearTimeout(wakeTimer);
    raf = 0;
    res = null;
    onStatus?.("lost");
  }

  function contextRestored() {
    if (destroyed) return;
    try {
      initialize();
      lost = false;
      width = height = 0;
      layout();
      onStatus?.(null);
    } catch {
      lost = true;
      onStatus?.("lost");
    }
  }

  try {
    initialize();
  } catch (error) {
    releaseFaces();
    throw error;
  }
  canvas.addEventListener("webglcontextlost", contextLost);
  canvas.addEventListener("webglcontextrestored", contextRestored);
  window.addEventListener("resize", layout);
  window.addEventListener("scroll", layout, { passive: true, capture: true });
  const observer =
    typeof ResizeObserver === "undefined" ? null : new ResizeObserver(layout);
  observer?.observe(canvas);
  observer?.observe(target);
  width = height = 0;
  layout();
  return {
    setState,
    /** Lab hook: preview a cluster dissolve (1–9), "brownout", or "overload". */
    preview(digit) {
      scene.preview(digit, performance.now());
      schedule();
    },
    resize: layout,
    info,
    get quality() {
      return quality;
    },
    /** Adaptive-quality internals, for the dev lab and tests. */
    get adaptive() {
      return { quality, pendingQuality, frameEma, slowMs, fastMs, continuous };
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      cancelAnimationFrame(raf);
      clearTimeout(wakeTimer);
      observer?.disconnect();
      window.removeEventListener("resize", layout);
      window.removeEventListener("scroll", layout, { capture: true });
      canvas.removeEventListener("webglcontextlost", contextLost);
      canvas.removeEventListener("webglcontextrestored", contextRestored);
      if (!lost) release();
      releaseFaces();
    },
  };
}
