// Cluster dissolve. A group of N equal digits vanishes when its size is N,
// so the digit *is* the cluster size. A matched cluster is not blown up: its
// material is eaten away as one body (corrosion, a GPU mode of the card
// shader), leaving the white bone of its digits, which turn into holograms
// and are harvested into the energy value. The digit scales only the
// intensity. These are local,
// in-cluster effects; global responses (shockwave, seedground morph, shake,
// pulse) belong to the match event as a whole, scaled by size and chain depth,
// never by the digit.
import { DIGITS } from "./theme.js";

const WHITE = [1, 1, 1];
const rand = (a, b) => a + Math.random() * (b - a);

/** Groups matched indexes into connected equal-value clusters. */
export function groupMatches(indexes, cards, center) {
  const left = new Set(indexes);
  const groups = [];
  for (const start of indexes) {
    if (!left.has(start)) continue;
    left.delete(start);
    const queue = [start];
    const members = [];
    while (queue.length) {
      const i = queue.pop();
      const card = cards[i];
      members.push({ index: i, ...center(card), value: card.value });
      for (const j of [...left]) {
        const other = cards[j];
        if (
          other.value === card.value &&
          Math.abs(other.x - card.x) + Math.abs(other.y - card.y) === 1
        ) {
          left.delete(j);
          queue.push(j);
        }
      }
    }
    const cx = members.reduce((s, m) => s + m.x, 0) / members.length;
    const cy = members.reduce((s, m) => s + m.y, 0) / members.length;
    members.forEach((m, k) => {
      m.order = k;
      m.angle = Math.atan2(m.y - cy, m.x - cx);
      m.distance = Math.hypot(m.x - cx, m.y - cy);
    });
    groups.push({
      value: members[0].value,
      members,
      cx,
      cy,
      color: DIGITS[members[0].value],
    });
  }
  return groups;
}

/** Plasma intensity of a cluster, 0 (a lone 1) to 1 (nine 9s). */
export const meltPower = (value) => Math.min(Math.max((value - 1) / 8, 0), 1);

/** Draws live arcs as jagged chains of light, re-randomized each frame. */
export function drawArcs(painter, arcs, now) {
  for (let i = arcs.length - 1; i >= 0; i--) {
    const a = arcs[i];
    if (now > a.until) {
      arcs.splice(i, 1);
      continue;
    }
    for (let p = 0; p < a.points.length - 1; p++) {
      const [x0, y0] = a.points[p];
      const [x1, y1] = a.points[p + 1];
      const steps = 7;
      let px = x0;
      let py = y0;
      const nx = -(y1 - y0);
      const ny = x1 - x0;
      const len = Math.hypot(nx, ny) || 1;
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const off = s === steps ? 0 : rand(-0.18, 0.18) * len;
        const x = x0 + (x1 - x0) * t + (nx / len) * off;
        const y = y0 + (y1 - y0) * t + (ny / len) * off;
        const angle = Math.atan2(y - py, x - px);
        const length = Math.hypot(x - px, y - py);
        const cx = (x + px) / 2;
        const cy = (y + py) / 2;
        painter.light(cx, cy, 22 * a.width, a.color, {
          alpha: 0.9,
          angle,
          length: length + 10,
        });
        painter.light(cx, cy, 6 * a.width, WHITE, {
          alpha: 1.6,
          angle,
          length: length + 4,
          hard: 1,
        });
        px = x;
        py = y;
      }
    }
  }
}
