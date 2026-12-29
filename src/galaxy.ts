import type { Disc } from "./stars";

/** Room a planet takes besides its disc: the rings at the sides, and the name below. */
const SIDE = 2.35;
const NAME = 46;
const reachOf = (r: number) => ({ w: Math.max(r * SIDE, 78), up: r * 1.25 + 6, down: r * 1.25 + NAME });

/** From 0.42 to 1 by use. The cube root keeps the small ones in sight next to one used a thousand times more. */
export const sizeOf = (tokens: number, most: number) => 0.42 + 0.58 * Math.cbrt(most > 0 ? Math.min(1, tokens / most) : 0.3);

/**
 * Where each project is when seen from far away, in pixels of the stage. Always the same for the same
 * list: a spiral in the order of the sidebar, pushed apart until nobody touches, and smaller if there is no room.
 */
export function placePlanets(sizes: number[], w: number, h: number): Disc[] {
  const n = sizes.length;
  if (!n || w < 80 || h < 80) return sizes.map(() => ({ x: w / 2, y: h / 2, r: 1 }));
  let places: Disc[] = [];
  for (let unit = Math.min(h * 0.17, w * 0.13, Math.sqrt((w * h) / n) * 0.27); unit > 5; unit *= 0.9) {
    places = sizes.map((size, i) => {
      const [angle, far] = [i * 2.39996 - 2.4, n === 1 ? 0 : Math.sqrt((i + 0.35) / n)];
      return { x: w / 2 + Math.cos(angle) * far * w * 0.4, y: h * 0.47 + Math.sin(angle) * far * h * 0.38, r: unit * size };
    });
    if (settle(places, w, h)) break;
  }
  return places;
}

/** Moves them until none overlaps. False when they do not fit. */
function settle(places: Disc[], w: number, h: number) {
  for (let round = 0; round < 260; round++) {
    let clean = true;
    for (let a = 0; a < places.length; a++)
      for (let b = a + 1; b < places.length; b++) {
        const [p, q] = [places[a], places[b]];
        const [i, j] = [reachOf(p.r), reachOf(q.r)];
        const over = { x: i.w + j.w - Math.abs(p.x - q.x), y: (p.y < q.y ? i.down + j.up : j.down + i.up) - Math.abs(p.y - q.y) };
        if (over.x <= 0.5 || over.y <= 0.5) continue;
        clean = false;
        // The shorter way out
        const axis = over.x < over.y ? "x" : "y";
        const push = (over[axis] / 2 + 0.5) * (p[axis] < q[axis] || (p[axis] === q[axis] && a < b) ? -1 : 1);
        p[axis] += push;
        q[axis] -= push;
      }
    for (const p of places) {
      const { w: side, up, down } = reachOf(p.r);
      p.x = Math.min(w - side - 8, Math.max(side + 8, p.x));
      p.y = Math.min(h - down - 8, Math.max(up + 8, p.y));
    }
    if (clean) return true;
  }
  return false;
}

/** Part of the way between two views. Zoom is even to the eye, and the camera goes straight to where it is headed. */
export function between(from: Disc, to: Disc, t: number): Disc {
  const u = t * t * (3 - 2 * t);
  const r = Math.exp(Math.log(from.r) + (Math.log(to.r) - Math.log(from.r)) * u);
  const left = Math.abs(to.r - from.r) < 1 ? 1 - u : (to.r - r) / (to.r - from.r);
  return { x: to.x + (from.x - to.x) * left, y: to.y + (from.y - to.y) * left, r };
}

/** Where a planet appears while the camera is at `live`, looking at the one whose place is `at`. */
export const seenFrom = (spot: Disc, at: Disc, live: Disc): Disc => {
  const k = live.r / at.r;
  return { x: live.x + (spot.x - at.x) * k, y: live.y + (spot.y - at.y) * k, r: spot.r * k };
};
