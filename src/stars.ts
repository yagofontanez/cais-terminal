/** Where things are in the sky of the start screen. All in pixels of the stage. */
export type Point = { x: number; y: number };
export type Disc = Point & { r: number };

/** What a project has in its sky. */
export const BODIES = ["saturn", "moon", "jupiter", "hole"] as const;
export type Body = (typeof BODIES)[number];
export const BODY_NAMES: Record<Body, string> = { saturn: "Saturno", moon: "Lua", jupiter: "Júpiter", hole: "Buraco negro" };
export const ringed = (body: Body) => body === "saturn" || body === "hole";

/** How orbits are seen: `tilt` is how open they look, 1 being a circle, and `lean` turns them, in radians. */
export type View = { tilt: number; lean: number };
export const viewOf = (body: Body, home = true): View =>
  body === "saturn" ? (home ? { tilt: 0.2, lean: 0.2 } : { tilt: 0.3, lean: 0.42 })
  : body === "hole" ? (home ? { tilt: 0.12, lean: 0.14 } : { tilt: 0.16, lean: 0.3 })
  : { tilt: 1, lean: 0 };

/** The body on the start screen. The scene and what orbits it have to agree. With rings, it leaves room for them. */
export const discOf = (w: number, h: number, body: Body): Disc =>
  ringed(body) ? { x: w / 2, y: h * 0.33, r: Math.min(h * 0.25, w * 0.19) } : { x: w / 2, y: h * 0.44, r: Math.min(h * 0.37, w * 0.36) };

const LANES = 3;
/** Along the rings, or close to the edge of a body without them. */
export const laneOf = (index: number, body: Body) => (ringed(body) ? [1.74, 2.14, 1.94][index % LANES] : 1.09 + (index % LANES) * 0.065);
/** Far apart from the ones before, whatever their number. */
export const startOf = (index: number) => -Math.PI / 2 + index * 2.39996;
/** Who waits for the user stops side by side where nothing covers it: at the top, or at the far end of the rings. */
export const parkOf = (index: number, count: number, body: Body) => (ringed(body) ? -0.12 : -Math.PI / 2) + (index - (count - 1) / 2) * (ringed(body) ? 0.3 : 0.13);
export const parkLane = (body: Body) => (ringed(body) ? 2.42 : laneOf(0, body));

/** Where an orbit is at an angle, which grows towards the viewer first and then to the left. */
export function orbitAt(angle: number, lane: number, disc: Disc, { tilt, lean }: View): Point & { behind: boolean } {
  const [x, y] = [Math.cos(angle) * lane, Math.sin(angle) * lane * tilt];
  const at = { x: x * Math.cos(lean) + y * Math.sin(lean), y: y * Math.cos(lean) - x * Math.sin(lean) };
  return { x: disc.x + at.x * disc.r, y: disc.y + at.y * disc.r, behind: tilt < 0.9 && y < 0 && Math.hypot(at.x, at.y) < 0.97 };
}

/** What the scene shows right now, on the way to where it goes. In pixels of the window; `r` is 0 until it draws. */
export const camera = { x: 0, y: 0, r: 0, tilt: 1, lean: 0, look: { x: 0, y: 0 } };
/** The same for every project while the galaxy is in sight, by id. */
export const planets = new Map<string, Disc>();
/** Who works, for the scene to light the rings around them. */
export const lamps: { list: { angle: number; lane: number; color: string; power: number }[] } = { list: [] };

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

/** On the body or on its rings, with some room around them. */
function covered({ x, y }: Point, disc: Disc, body: Body, room = 1.3) {
  const [dx, dy] = [(x - disc.x) / disc.r, (y - disc.y) / disc.r];
  if (Math.hypot(dx, dy) < room) return true;
  if (!ringed(body)) return false;
  const { tilt, lean } = viewOf(body);
  return Math.hypot(dx * Math.cos(lean) - dy * Math.sin(lean), (dx * Math.sin(lean) + dy * Math.cos(lean)) / (tilt + 0.06)) < 2.6;
}

function free({ x, y }: Point, w: number, h: number, disc: Disc, body: Body) {
  if (covered({ x, y }, disc, body)) return false;
  return y < h * 0.2 || Math.abs(x - w / 2) > Math.min(COLUMN, w / 2);
}

/**
 * A place for each conversation, from its id, so it stays put when others arrive. `ids` has the newest
 * first: when the sky is small, the oldest are left out.
 */
export function placeStars(ids: string[], w: number, h: number, body: Body): Map<string, Point> {
  const disc = discOf(w, h, body);
  const places = new Map<string, Point>();
  if (w < 80 || h < 80) return places;
  let room = 0;
  for (let x = GAP; x < w - 14; x += GAP) for (let y = GAP; y < h - 14; y += GAP) if (free({ x, y }, w, h, disc, body)) room++;
  for (const id of ids.slice(0, Math.ceil(room / 2.6)).sort()) {
    const roll = dice(id);
    for (let i = 0; i < 160; i++) {
      const at = { x: 18 + roll() * (w - 36), y: 16 + roll() * (h - 34) };
      if (!free(at, w, h, disc, body) || [...places.values()].some((p) => Math.hypot(p.x - at.x, p.y - at.y) < GAP)) continue;
      places.set(id, at);
      break;
    }
  }
  return places;
}

/** Whether the line between two points passes over the body or its rings. */
function crosses(a: Point, b: Point, disc: Disc, body: Body) {
  for (let i = 0; i <= 12; i++) if (covered({ x: a.x + ((b.x - a.x) * i) / 12, y: a.y + ((b.y - a.y) * i) / 12 }, disc, body, 1.24)) return true;
  return false;
}

/** Lines between neighbors, with no loops, none across the body and none too long. */
export function linkStars(stars: Point[], disc: Disc, body: Body, reach = 150): [Point, Point][] {
  const pairs: [number, number, number][] = [];
  for (let a = 0; a < stars.length; a++)
    for (let b = a + 1; b < stars.length; b++) {
      const far = Math.hypot(stars[a].x - stars[b].x, stars[a].y - stars[b].y);
      if (far <= reach && !crosses(stars[a], stars[b], disc, body)) pairs.push([far, a, b]);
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
