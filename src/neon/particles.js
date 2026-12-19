// Allocation-free particle simulation (struct-of-arrays) for the few small
// effects still simulated in JavaScript: ballistic sparks with drag and floor
// bounce (landing dust, combo sparks) and homing streams that steer into a
// target (energy charging a card, running into the meter). Nothing collides:
// matched cards corrode on the GPU (see the card shader).
// Uses Math.random freely: it never touches the deterministic core.

export const BEHAVIOR = Object.freeze({ ballistic: 0, homing: 1 });
export const SHAPE = Object.freeze({ spark: 0, shard: 1, pixel: 2 });

export function createParticles(capacity = 4096) {
  const f = (n = 1) => new Float32Array(capacity * n);
  const x = f();
  const y = f();
  const vx = f();
  const vy = f();
  const age = f();
  const life = f();
  const size = f();
  const color = f(3);
  const glow = f();
  const drag = f();
  const gravity = f();
  const floor = f();
  const bounce = f();
  const tx = f();
  const ty = f();
  const behavior = new Uint8Array(capacity);
  const stretch = f();
  const spin = f();
  const shape = new Uint8Array(capacity);
  // Drawn beneath the cards (feeding them from behind) instead of over them.
  const behind = new Uint8Array(capacity);
  // Pixel orientation (radians) and a per-particle phase (0–1) for colour
  // play and turbulence.
  const rot = f();
  const phase = f();
  let count = 0;
  const arrivals = [];
  // The top and sides of the viewport reflect free particles; the bottom is open.
  let walls = null;

  function emit(p) {
    if (count >= capacity) return -1;
    const i = count++;
    x[i] = p.x;
    y[i] = p.y;
    vx[i] = p.vx ?? 0;
    vy[i] = p.vy ?? 0;
    age[i] = -(p.delay ?? 0);
    life[i] = p.life ?? 0.8;
    size[i] = p.size ?? 8;
    color[i * 3] = p.color[0];
    color[i * 3 + 1] = p.color[1];
    color[i * 3 + 2] = p.color[2];
    glow[i] = p.glow ?? 1.5;
    drag[i] = p.drag ?? 1.5;
    gravity[i] = p.gravity ?? 0;
    floor[i] = p.floor ?? Infinity;
    bounce[i] = p.bounce ?? 0.45;
    behavior[i] = p.behavior ?? BEHAVIOR.ballistic;
    tx[i] = p.tx ?? 0;
    ty[i] = p.ty ?? 0;
    stretch[i] = p.stretch ?? 0;
    shape[i] = p.shape ?? 0;
    phase[i] = Math.random();
    rot[i] = shape[i] === SHAPE.pixel ? Math.random() * Math.PI : 0;
    spin[i] =
      p.spin ?? (shape[i] === SHAPE.pixel ? (Math.random() - 0.5) * 16 : 0);
    behind[i] = p.behind ? 1 : 0;
    return i;
  }

  function remove(i) {
    const last = --count;
    if (i === last) return;
    x[i] = x[last];
    y[i] = y[last];
    vx[i] = vx[last];
    vy[i] = vy[last];
    age[i] = age[last];
    life[i] = life[last];
    size[i] = size[last];
    color[i * 3] = color[last * 3];
    color[i * 3 + 1] = color[last * 3 + 1];
    color[i * 3 + 2] = color[last * 3 + 2];
    glow[i] = glow[last];
    drag[i] = drag[last];
    gravity[i] = gravity[last];
    floor[i] = floor[last];
    bounce[i] = bounce[last];
    behavior[i] = behavior[last];
    tx[i] = tx[last];
    ty[i] = ty[last];
    stretch[i] = stretch[last];
    spin[i] = spin[last];
    shape[i] = shape[last];
    behind[i] = behind[last];
    rot[i] = rot[last];
    phase[i] = phase[last];
  }

  /** Advances the simulation by `dt` seconds (sub-stepped for stability). */
  function step(dt) {
    let remaining = Math.min(dt, 0.1);
    while (remaining > 0) {
      const h = Math.min(remaining, 1 / 120);
      remaining -= h;
      for (let i = count - 1; i >= 0; i--) {
        age[i] += h;
        if (age[i] < 0) continue;
        if (behavior[i] === BEHAVIOR.homing) {
          // Steering: accelerate toward the target, damp the sideways drift.
          const dx = tx[i] - x[i];
          const dy = ty[i] - y[i];
          const distance = Math.hypot(dx, dy);
          const t = Math.min(age[i] / life[i], 1);
          const pull = 2600 + 9000 * t * t;
          vx[i] += ((dx / (distance || 1)) * pull - vx[i] * 2.4) * h;
          vy[i] += ((dy / (distance || 1)) * pull - vy[i] * 2.4) * h;
          if (distance < 14 || age[i] > life[i] * 1.6) {
            arrivals.push({
              x: tx[i],
              y: ty[i],
              r: color[i * 3],
              g: color[i * 3 + 1],
              b: color[i * 3 + 2],
              behind: behind[i] === 1,
            });
            remove(i);
            continue;
          }
        } else {
          vy[i] += gravity[i] * h;
          const k = Math.exp(-drag[i] * h);
          vx[i] *= k;
          vy[i] *= k;
          if (shape[i] === SHAPE.pixel) {
            // Soft turbulent air carries the fragments a little.
            const p = phase[i] * 6.2832;
            vx[i] += Math.sin(y[i] * 0.013 + age[i] * 2.3 + p) * 220 * h;
            vy[i] += Math.cos(x[i] * 0.011 - age[i] * 1.9 + p) * 120 * h;
            rot[i] += spin[i] * h;
            spin[i] *= Math.exp(-drag[i] * 0.8 * h);
          } else rot[i] = age[i] * spin[i];
          if (y[i] > floor[i] && vy[i] > 0) {
            y[i] = floor[i];
            vy[i] *= -bounce[i];
            vx[i] *= 0.8;
          }
          if (age[i] >= life[i]) {
            remove(i);
            continue;
          }
        }
        x[i] += vx[i] * h;
        y[i] += vy[i] * h;
        if (walls && behavior[i] !== BEHAVIOR.homing) {
          // The top and the sides of the viewport reflect every free particle;
          // the bottom is open: what falls past it is simply gone.
          if (x[i] < walls.x0) {
            x[i] = walls.x0;
            vx[i] = Math.abs(vx[i]) * 0.5;
          } else if (x[i] > walls.x1) {
            x[i] = walls.x1;
            vx[i] = -Math.abs(vx[i]) * 0.5;
          }
          if (y[i] < walls.y0) {
            y[i] = walls.y0;
            vy[i] = Math.abs(vy[i]) * 0.5;
          } else if (y[i] > walls.y1 + 48) {
            remove(i);
            continue;
          }
        }
      }
    }
  }

  /**
   * Writes each live particle through
   * `draw(x, y, size, angle, length, r, g, b, alpha, shape, phase)`.
   */
  function render(draw, layerBehind = false, matter = null) {
    for (let i = 0; i < count; i++) {
      if (age[i] < 0 || (behind[i] === 1) !== layerBehind) continue;
      // `matter`: true renders only pixels, false only energy.
      if (matter !== null && (shape[i] === SHAPE.pixel) !== matter) continue;
      const t = Math.min(age[i] / life[i], 1);
      const fade =
        behavior[i] === BEHAVIOR.homing
          ? 1
          : (1 - t) * (1 - t) * (3 - 2 * (1 - t)) + 0.0;
      const alpha =
        Math.min(1, age[i] * 30) *
        (behavior[i] === BEHAVIOR.homing ? 1 : 1 - t * t);
      const speed = Math.hypot(vx[i], vy[i]);
      const square = shape[i];
      const length = square
        ? size[i]
        : size[i] + Math.min(speed * stretch[i], size[i] * 6);
      const angle = square ? rot[i] : speed > 1 ? Math.atan2(vy[i], vx[i]) : 0;
      draw(
        x[i],
        y[i],
        // Pixels keep their exact size for their whole life.
        square === SHAPE.pixel
          ? size[i]
          : size[i] * (behavior[i] === BEHAVIOR.homing ? 1 : 0.6 + 0.4 * fade),
        angle,
        length,
        color[i * 3] * glow[i],
        color[i * 3 + 1] * glow[i],
        color[i * 3 + 2] * glow[i],
        alpha,
        square,
        phase[i],
      );
    }
  }

  return {
    emit,
    step,
    render,
    clear() {
      count = 0;
      arrivals.length = 0;
    },
    /** The viewport (view units): its top and sides reflect free particles. */
    setWalls(x0, y0, x1, y1) {
      walls = { x0, y0, x1, y1 };
    },
    /** Drains homing particles that reached their target since the last call. */
    takeArrivals() {
      return arrivals.splice(0, arrivals.length);
    },
    get count() {
      return count;
    },
  };
}
