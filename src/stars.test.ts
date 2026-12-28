import { expect, test } from "vitest";
import { discOf, linkStars, placeStars } from "./stars";

const ids = Array.from({ length: 60 }, (_, i) => `conversa-${i * 7919}`);
const [W, H] = [1200, 800];

test("stars stay out of the moon, of the text and of each other", () => {
  const disc = discOf(W, H);
  const places = [...placeStars(ids, W, H).values()];
  expect(places.length).toBeGreaterThan(30);
  places.forEach((p, i) => {
    expect(Math.hypot(p.x - disc.x, p.y - disc.y)).toBeGreaterThan(disc.r * 1.29);
    expect(p.y < H * 0.2 || Math.abs(p.x - W / 2) > 361).toBe(true);
    for (const q of places.slice(i + 1)) expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThanOrEqual(26);
  });
});

test("a star has the same place each time, and nearly all keep it when one more arrives", () => {
  const some = ids.slice(0, 20);
  const before = placeStars(some, W, H);
  expect(placeStars([...some].reverse(), W, H)).toEqual(before);
  const after = placeStars(["nova", ...some], W, H);
  expect(some.filter((id) => after.get(id)?.x === before.get(id)?.x).length).toBeGreaterThanOrEqual(18);
});

test("a small sky keeps the newest", () => {
  const places = placeStars(ids, 560, 500);
  expect(places.size).toBeLessThan(ids.length);
  for (const id of places.keys()) expect(ids.indexOf(id)).toBeLessThan(40);
});

test("lines have no loops and never cross the moon", () => {
  const disc = { x: 100, y: 100, r: 50 };
  const across = linkStars([{ x: 30, y: 100 }, { x: 170, y: 100 }], disc, 500);
  expect(across).toEqual([]);
  const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  expect(linkStars(square, { x: 900, y: 900, r: 1 })).toHaveLength(3);
});
