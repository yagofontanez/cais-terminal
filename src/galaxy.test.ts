import { expect, test } from "vitest";
import { between, placePlanets, seenFrom, sizeOf } from "./galaxy";

const use = (n: number) => Array.from({ length: n }, (_, i) => sizeOf(1e6 / (i + 1) ** 2, 1e6));

test("planets never touch and never leave the stage", () => {
  for (const [w, h] of [[1176, 748], [936, 700], [1656, 1000], [720, 428], [456, 428]])
    for (const n of [1, 2, 5, 9, 14]) {
      const places = placePlanets(use(n), w, h);
      for (const [i, p] of places.entries()) {
        expect(p.x - p.r).toBeGreaterThan(0);
        expect(p.x + p.r).toBeLessThan(w);
        expect(p.y - p.r).toBeGreaterThan(0);
        expect(p.y + p.r).toBeLessThan(h);
        for (const q of places.slice(i + 1)) expect(Math.hypot(p.x - q.x, p.y - q.y), `${n} in ${w}x${h}`).toBeGreaterThan(p.r + q.r);
      }
    }
});

test("more use is a bigger planet, and the smallest is still easy to see", () => {
  const [a, b, c] = placePlanets([sizeOf(9e6, 9e6), sizeOf(1e6, 9e6), sizeOf(0, 9e6)], 1200, 760);
  expect(a.r).toBeGreaterThan(b.r);
  expect(b.r).toBeGreaterThan(c.r);
  expect(c.r).toBeGreaterThan(24);
  expect(placePlanets(use(6), 1200, 760)).toEqual(placePlanets(use(6), 1200, 760));
});

test("a flight starts and ends where it should, and everything moves with it", () => {
  const [from, to] = [{ x: 200, y: 300, r: 40 }, { x: 600, y: 250, r: 190 }];
  expect(between(from, to, 0)).toMatchObject({ x: 200, y: 300 });
  expect(between(from, to, 1).x).toBeCloseTo(600);
  expect(between(from, to, 1).r).toBeCloseTo(190);
  const other = { x: 500, y: 100, r: 20 };
  expect(seenFrom(other, from, from)).toEqual(other);
  expect(seenFrom(other, from, { x: 0, y: 0, r: 80 })).toEqual({ x: 600, y: -400, r: 40 });
});
