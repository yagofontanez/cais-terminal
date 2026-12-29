import { expect, test } from "vitest";
import type { Item } from "./chat";
import { rangeOf, sayRange } from "./period";
import { CENTER, groundAt, heightOf, overlook, pick, planTown, projected, rayAt, touched } from "./town";

const files = (...paths: string[]) => paths.map((path, i) => ({ path, size: 300 * (i + 1) }));
const many = Array.from({ length: 700 }, (_, i) => ({ path: `src/${"abcdefg"[i % 7]}/${i % 5 ? "in/" : ""}f${i}.ts`, size: (i * 7919) % 60000 }));
const apart = (a: any, b: any) => a.x + a.w <= b.x + 1e-6 || b.x + b.w <= a.x + 1e-6 || a.z + a.d <= b.z + 1e-6 || b.z + b.d <= a.z + 1e-6;
const within = (a: any, b: any) => a.x >= b.x - 1e-6 && a.z >= b.z - 1e-6 && a.x + a.w <= b.x + b.w + 1e-6 && a.z + a.d <= b.z + b.d + 1e-6;

test("every file has a building of its own, inside the district of its folder", () => {
  const { buildings, districts } = planTown(many);
  expect(buildings).toHaveLength(700);
  buildings.forEach((b, i) => {
    for (const other of buildings.slice(i + 1)) expect(apart(b, other)).toBe(true);
    const home = districts.find((d) => d.path === b.path.slice(0, b.path.lastIndexOf("/")))!;
    expect(within(b, home)).toBe(true);
  });
  for (const d of districts) for (const e of districts) if (d !== e && d.depth === e.depth) expect(apart(d, e)).toBe(true);
});

test("the same files make the same city, and larger files are taller", () => {
  expect(planTown(many)).toEqual(planTown(many));
  const sizes = [0, 200, 1000, 9000, 80000, 5e6].map((s) => heightOf(s, 6));
  expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
  expect(planTown([]).buildings).toEqual([]);
});

test("a folder with only another one inside is the same district", () => {
  const { districts } = planTown(files("a.ts", "app/web/b.ts", "app/web/c/d.ts"));
  expect(districts.map((d) => d.name).sort()).toEqual(["", "app/web", "c"]);
});

test("a click finds the building drawn there", () => {
  const plan = planTown(many);
  const size = { w: 900, h: 600 };
  const near = overlook({ x: 0, z: 0, w: plan.w, d: plan.d }, size, 0.7, 1.56);
  const view = { ...near, far: near.far * 1.4 };
  for (const b of plan.buildings.filter((_, i) => i % 90 === 0)) {
    const at = projected(view, size, [b.x + b.w / 2, b.y + b.h, b.z + b.d / 2]);
    expect(at.x > 0 && at.x < size.w && at.y > 0 && at.y < size.h).toBe(true);
    expect(pick(plan.buildings, rayAt(view, size, at.x, at.y))?.path).toBe(b.path);
  }
  const middle = groundAt(rayAt(view, size, 450, 600 * CENTER))!;
  expect(middle.x).toBeCloseTo(view.x);
  expect(middle.z).toBeCloseTo(view.z);
  expect(groundAt(rayAt({ ...view, rise: 0.05 }, size, 450, 10))).toBeNull();
});

test("knows where an agent went since the last message", () => {
  const tool = (name: string, file_path: string, more = {}): Item => ({ kind: "tool", id: file_path + name, name, input: { file_path }, ...more });
  const items: Item[] = [
    tool("Edit", "/p/old.ts"),
    { kind: "user", id: "u", text: "oi" } as unknown as Item,
    tool("Read", "/p/src/a.ts"),
    tool("Edit", "/outra/b.ts"),
    tool("Agent", "", { steps: { count: 1, last: { name: "Read", input: { file_path: "/p/src/c.ts" } } } }),
    tool("Edit", "/p/src/a.ts"),
  ];
  expect(touched(items, "/p").map((t) => [t.path, t.tool.name])).toEqual([["src/c.ts", "Read"], ["src/a.ts", "Edit"]]);
});

test("periods go from midnight to midnight, and weeks begin on Monday", () => {
  const now = new Date(2027, 0, 3, 15); // a Sunday
  const say = (p: Parameters<typeof rangeOf>[0]) => sayRange(rangeOf(p, now));
  expect(say("today")).toBe("3 de janeiro de 2027");
  expect(say("yesterday")).toBe("2 de janeiro de 2027");
  expect(say("week")).toBe("de 28 de dezembro de 2026 a 3 de janeiro de 2027");
  expect(say("last-week")).toBe("de 21 a 27 de dezembro de 2026");
  expect(say("month")).toBe("de 1 a 3 de janeiro de 2027");
  expect(say("last-month")).toBe("de 1 a 31 de dezembro de 2026");
});
