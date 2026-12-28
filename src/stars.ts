/** Where things are in the sky of the start screen. All in pixels of the stage. */
export type Point = { x: number; y: number };
export type Disc = Point & { r: number };

/** The moon on the start screen. The scene and what orbits it have to agree. */
export const discOf = (w: number, h: number): Disc => ({ x: w / 2, y: h * 0.44, r: Math.min(h * 0.37, w * 0.36) });

const LANES = 3;
export const laneOf = (index: number) => 1.09 + (index % LANES) * 0.065;
/** Far apart from the ones before, whatever their number. */
export const startOf = (index: number) => -Math.PI / 2 + index * 2.39996;
/** Who waits for the user stops at the top, side by side, where nothing covers it. */
export const parkOf = (index: number, count: number) => -Math.PI / 2 + (index - (count - 1) / 2) * 0.13;

/** The same numbers for the same text, always. */
function dice(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const GAP = 26;
/** Half of the column the title, the field and the lists take. */
const COLUMN = 362;

function free({ x, y }: Point, w: number, h: number, disc: Disc) {
  if (Math.hypot(x - disc.x, y - disc.y) < disc.r * 1.3) return false;
  return y < h * 0.2 || Math.abs(x - w / 2) > Math.min(COLUMN, w / 2);
}

/**
 * A place for each conversation, from its id, so it stays put when others arrive. `ids` has the newest
 * first: when the sky is small, the oldest are left out.
 */
export function placeStars(ids: string[], w: number, h: number): Map<string, Point> {
  const disc = discOf(w, h);
  const places = new Map<string, Point>();
  if (w < 80 || h < 80) return places;
  let room = 0;
  for (let x = GAP; x < w - 14; x += GAP) for (let y = GAP; y < h - 14; y += GAP) if (free({ x, y }, w, h, disc)) room++;
  for (const id of ids.slice(0, Math.ceil(room / 2.6)).sort()) {
    const roll = dice(id);
    for (let i = 0; i < 160; i++) {
      const at = { x: 18 + roll() * (w - 36), y: 16 + roll() * (h - 34) };
      if (!free(at, w, h, disc) || [...places.values()].some((p) => Math.hypot(p.x - at.x, p.y - at.y) < GAP)) continue;
      places.set(id, at);
      break;
    }
  }
  return places;
}

/** How close the line between two points gets to another. */
function clearance(a: Point, b: Point, c: Point) {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const t = Math.min(1, Math.max(0, ((c.x - a.x) * dx + (c.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(a.x + dx * t - c.x, a.y + dy * t - c.y);
}

/** Lines between neighbors, with no loops, none across the moon and none too long. */
export function linkStars(stars: Point[], disc: Disc, reach = 150): [Point, Point][] {
  const pairs: [number, number, number][] = [];
  for (let a = 0; a < stars.length; a++)
    for (let b = a + 1; b < stars.length; b++) {
      const far = Math.hypot(stars[a].x - stars[b].x, stars[a].y - stars[b].y);
      if (far <= reach && clearance(stars[a], stars[b], disc) > disc.r * 1.24) pairs.push([far, a, b]);
    }
  const group = stars.map((_, i) => i);
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i])));
  const links: [Point, Point][] = [];
  for (const [, a, b] of pairs.sort((p, q) => p[0] - q[0])) {
    const [ra, rb] = [root(a), root(b)];
    if (ra === rb) continue;
    group[ra] = rb;
    links.push([stars[a], stars[b]]);
  }
  return links;
}
