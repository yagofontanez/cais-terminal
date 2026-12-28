import { expect, test } from "vitest";
import { BODIES, discOf, laneOf, linkStars, orbitAt, parkLane, parkOf, placeStars, ringed, startOf, viewOf } from "./stars";

const ids = Array.from({ length: 60 }, (_, i) => `conversa-${i * 7919}`);
const [W, H] = [1200, 800];

test("stars stay out of the moon, of the text and of each other", () => {
  const disc = discOf(W, H, "moon");
  const places = [...placeStars(ids, W, H, "moon").values()];
  expect(places.length).toBeGreaterThan(30);
  places.forEach((p, i) => {
    expect(Math.hypot(p.x - disc.x, p.y - disc.y)).toBeGreaterThan(disc.r * 1.29);
    expect(p.y < H * 0.2 || Math.abs(p.x - W / 2) > 361).toBe(true);
    for (const q of places.slice(i + 1)) expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThanOrEqual(26);
  });
});

test("a star has the same place each time, and nearly all keep it when one more arrives", () => {
  const some = ids.slice(0, 20);
  const before = placeStars(some, W, H, "moon");
  expect(placeStars([...some].reverse(), W, H, "moon")).toEqual(before);
  const after = placeStars(["nova", ...some], W, H, "moon");
  expect(some.filter((id) => after.get(id)?.x === before.get(id)?.x).length).toBeGreaterThanOrEqual(18);
});

test("a small sky keeps the newest", () => {
  const places = placeStars(ids, 560, 500, "moon");
  expect(places.size).toBeLessThan(ids.length);
  for (const id of places.keys()) expect(ids.indexOf(id)).toBeLessThan(40);
});

test("lines have no loops and never cross the moon", () => {
  const disc = { x: 100, y: 100, r: 50 };
  const across = linkStars([{ x: 30, y: 100 }, { x: 170, y: 100 }], disc, "moon", 500);
  expect(across).toEqual([]);
  const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  expect(linkStars(square, { x: 900, y: 900, r: 1 }, "moon")).toHaveLength(3);
});

test("stars and their lines stay off the rings", () => {
  const disc = discOf(W, H, "saturn");
  const places = [...placeStars(ids, W, H, "saturn").values()];
  expect(places.length).toBeGreaterThan(30);
  const ring = Array.from({ length: 180 }, (_, i) => orbitAt((i * Math.PI) / 90, 2.27, disc, viewOf("saturn")));
  for (const p of places) expect(Math.min(...ring.map((q) => Math.hypot(p.x - q.x, p.y - q.y)))).toBeGreaterThan(10);
  for (const [a, b] of linkStars(places, disc, "saturn"))
    for (const t of [0.25, 0.5, 0.75]) expect(Math.min(...ring.map((q) => Math.hypot(a.x + (b.x - a.x) * t - q.x, a.y + (b.y - a.y) * t - q.y)))).toBeGreaterThan(5);
});

test("rings fit in the stage, and who waits is never behind the planet or off screen", () => {
  for (const body of BODIES)
    for (const [w, h] of [[1200, 800], [1016, 588], [560, 700], [1700, 1000]]) {
      const disc = discOf(w, h, body);
      for (let i = 0; i < 90 && ringed(body); i++) {
        const { x, y } = orbitAt(startOf(i), laneOf(i, body), disc, viewOf(body));
        expect(x > 0 && x < w && y > 0 && y < h).toBe(true);
      }
      for (let i = 0; i < 3; i++) {
        const at = orbitAt(parkOf(i, 3, body), parkLane(body), disc, viewOf(body));
        expect(at.behind || at.x < 0 || at.x > w || at.y < 0).toBe(false);
      }
    }
});

test("an orbit passes behind the planet on the far side only", () => {
  const disc = discOf(W, H, "saturn");
  expect(orbitAt(-Math.PI / 2, 1.74, disc, viewOf("saturn")).behind).toBe(true);
  expect(orbitAt(Math.PI / 2, 1.74, disc, viewOf("saturn")).behind).toBe(false);
  expect(orbitAt(0, 1.74, disc, viewOf("saturn")).behind).toBe(false);
});
