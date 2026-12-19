// Easing and spring primitives for the Neon scene. Presentation only: nothing
// here may feed back into the deterministic core.

export const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;

/** CSS-compatible cubic-bezier(x1, y1, x2, y2), solved by Newton + bisection. */
export function cubicBezier(x1, y1, x2, y2) {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sampleX = (t) => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t) => ((ay * t + by) * t + cy) * t;
  const slopeX = (t) => (3 * ax * t + 2 * bx) * t + cx;
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 6; i++) {
      const error = sampleX(t) - x;
      const slope = slopeX(t);
      if (Math.abs(error) < 1e-5) return sampleY(t);
      if (Math.abs(slope) < 1e-6) break;
      t -= error / slope;
    }
    let lo = 0;
    let hi = 1;
    t = x;
    for (let i = 0; i < 20; i++) {
      const value = sampleX(t);
      if (Math.abs(value - x) < 1e-5) break;
      if (value < x) lo = t;
      else hi = t;
      t = (lo + hi) / 2;
    }
    return sampleY(t);
  };
}

export const ease = Object.freeze({
  linear: (t) => t,
  // Classic card fall: cubic-bezier(0.56, 0, 1, 1) — accelerating like gravity.
  gravity: cubicBezier(0.56, 0, 1, 1),
  // Classic focus sliders: cubic-bezier(0.445, 0.05, 0.55, 0.95).
  slider: cubicBezier(0.445, 0.05, 0.55, 0.95),
  standard: cubicBezier(0.25, 0.1, 0.25, 1),
  inCubic: (t) => t * t * t,
  outCubic: (t) => 1 - (1 - t) ** 3,
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
  outQuint: (t) => 1 - (1 - t) ** 5,
  inBack: (t) => 2.70158 * t * t * t - 1.70158 * t * t,
  outBack: (t) => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2,
  outElastic: (t) =>
    t <= 0
      ? 0
      : t >= 1
        ? 1
        : 2 ** (-10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1,
  inOutSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
});

/** Normalized progress of an animation that started at `start`. */
export function progress(now, start, duration) {
  if (start == null) return 1;
  if (duration <= 0) return 1;
  return clamp((now - start) / duration);
}

/**
 * Critically-damped-ish spring integrated with a fixed substep; frame-rate
 * independent. `settled` reports when it can stop requesting frames.
 */
export function createSpring(
  value = 0,
  { stiffness = 260, damping = 22 } = {},
) {
  const spring = {
    value,
    target: value,
    velocity: 0,
    set(target) {
      spring.target = target;
    },
    snap(target) {
      spring.value = spring.target = target;
      spring.velocity = 0;
    },
    kick(velocity) {
      spring.velocity += velocity;
    },
    step(dt) {
      let remaining = Math.min(dt, 0.1);
      while (remaining > 0) {
        const h = Math.min(remaining, 1 / 240);
        const force =
          stiffness * (spring.target - spring.value) -
          damping * spring.velocity;
        spring.velocity += force * h;
        spring.value += spring.velocity * h;
        remaining -= h;
      }
      return spring.value;
    },
    get settled() {
      return (
        Math.abs(spring.target - spring.value) < 1e-3 &&
        Math.abs(spring.velocity) < 1e-3
      );
    },
  };
  return spring;
}
