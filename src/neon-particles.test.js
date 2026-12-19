import assert from "node:assert/strict";
import { test } from "node:test";

import { BEHAVIOR, createParticles } from "./neon/particles.js";

const run = (particles, seconds, dt = 1 / 60) => {
  for (let t = 0; t < seconds; t += dt) particles.step(dt);
};

const first = (particles) => {
  let found;
  particles.render((x, y) => {
    found ??= { x, y };
  });
  return found;
};

function pixel(extra = {}) {
  return {
    x: 100,
    y: 0,
    vx: 0,
    vy: 0,
    gravity: 1500,
    drag: 0.7,
    life: 30,
    size: 10,
    color: [1, 1, 1],
    ...extra,
  };
}

test("a ballistic spark bounces on its floor and is gone when its life ends", () => {
  const particles = createParticles(8);
  particles.emit(pixel({ floor: 200, bounce: 0.5, life: 1.5 }));
  let lowest = 0;
  let bounced = false;
  let last = 0;
  for (let t = 0; t < 1.4; t += 1 / 60) {
    particles.step(1 / 60);
    const p = first(particles);
    lowest = Math.max(lowest, p.y);
    if (p.y < last - 0.5) bounced = true;
    last = p.y;
  }
  // (The floor is enforced once per substep: at most one step of overshoot.)
  assert.ok(lowest <= 205, `never below its floor (${lowest})`);
  assert.ok(bounced, "it bounces");
  run(particles, 0.2);
  assert.equal(particles.count, 0);
});

test("the top and sides reflect; the bottom is open", () => {
  const particles = createParticles(8);
  particles.setWalls(0, 0, 400, 300);
  particles.emit(pixel({ x: 200, y: 150, vx: 3000, vy: -3000, drag: 0 }));
  let fellOut = false;
  for (let t = 0; t < 6; t += 1 / 60) {
    particles.step(1 / 60);
    const p = first(particles);
    if (!p) {
      fellOut = true;
      break;
    }
    assert.ok(p.x >= -0.5 && p.x <= 400.5 && p.y >= -0.5, "never out above");
  }
  assert.ok(fellOut, "what falls past the bottom is gone, not bounced");
});

test("a homing streak arrives at its target and reports it", () => {
  const particles = createParticles(8);
  particles.emit({
    x: 0,
    y: 0,
    behavior: BEHAVIOR.homing,
    tx: 300,
    ty: 200,
    life: 0.4,
    color: [0.2, 0.4, 1],
    behind: true,
  });
  run(particles, 1);
  assert.equal(particles.count, 0);
  const [hit] = particles.takeArrivals();
  assert.deepEqual([hit.x, hit.y, hit.behind], [300, 200, true]);
});
