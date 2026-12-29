/** The city of a project: folders are districts, files are buildings. Everything in lots, one per file. */
import type { Item, Tool } from "./chat";
import { inside } from "./platform";

export type TownFile = { path: string; size: number };
/** `x` and `z` are the corner closest to the origin; `y` is the ground under it. */
export type Box = { x: number; y: number; z: number; w: number; h: number; d: number };
export type Building = Box & TownFile & { name: string };
export type District = Box & { path: string; name: string; depth: number; files: number };
export type Plan = { buildings: Building[]; districts: District[]; w: number; d: number };

const STREET = 0.34;
const PLATE = 0.07;

type Folder = { path: string; name: string; folders: Map<string, Folder>; files: TownFile[] };
const folder = (path: string, name: string): Folder => ({ path, name, folders: new Map(), files: [] });

function tree(files: TownFile[]) {
  const root = folder("", "");
  for (const file of files) {
    let at = root;
    for (const part of file.path.split("/").slice(0, -1)) {
      let next = at.folders.get(part);
      if (!next) at.folders.set(part, (next = folder(at.path ? `${at.path}/${part}` : part, part)));
      at = next;
    }
    at.files.push(file);
  }
  return root;
}

/** A folder with nothing but another one inside is the same district. */
function joined(at: Folder): Folder {
  let name = at.name;
  while (!at.files.length && at.folders.size === 1) {
    [at] = at.folders.values();
    name = name ? `${name}/${at.name}` : at.name;
  }
  return { ...at, name };
}

/** From 0 to 1. Files go from bytes to megabytes, so each doubling adds the same. */
const tall = (size: number) => Math.min(1, Math.max(0, Math.log2(Math.max(size, 1) / 180) / 10.5));
export const heightOf = (size: number, most: number) => 0.16 + most * tall(size) ** 1.9;

type Block = { w: number; d: number; put: (x: number, z: number) => void; key: string };

type Placed = { block: Block; x: number; z: number };
/** More blocks than this go in rows, which is quicker; with so many, no hole is left either way. */
const MANY = 90;

/** Largest first, each in the corner between others that keeps the whole the most compact and square. */
function pack(blocks: Block[], gap: number) {
  const sorted = [...blocks].sort((a, b) => Math.max(b.w, b.d) - Math.max(a.w, a.d) || b.w * b.d - a.w * a.d || (a.key < b.key ? -1 : 1));
  const places: Placed[] = [];
  let [w, d] = [0, 0];
  if (sorted.length > MANY) {
    const width = Math.max(sorted[0].w, Math.sqrt(blocks.reduce((sum, b) => sum + (b.w + gap) * (b.d + gap), 0)) * 1.06);
    let [x, z, row] = [0, 0, 0];
    for (const block of sorted.sort((a, b) => b.d - a.d || b.w - a.w || (a.key < b.key ? -1 : 1))) {
      if (x > 0 && x + block.w > width) [x, z, row] = [0, z + row + gap, 0];
      places.push({ block, x, z });
      w = Math.max(w, x + block.w);
      x += block.w + gap;
      row = Math.max(row, block.d);
    }
    return { places, w, d: z + row };
  }
  for (const block of sorted) {
    let best: (Placed & { cost: number }) | null = null;
    const xs = [0, ...places.map((p) => p.x + p.block.w + gap)];
    const zs = [0, ...places.map((p) => p.z + p.block.d + gap)];
    for (const x of xs)
      for (const z of zs) {
        const [W, D] = [Math.max(w, x + block.w), Math.max(d, z + block.d)];
        const cost = Math.max(W, D) * 1000 + W * D + (x + z) * 0.01;
        if (best && cost >= best.cost) continue;
        if (places.some((p) => x < p.x + p.block.w + gap - 1e-6 && p.x < x + block.w + gap - 1e-6 && z < p.z + p.block.d + gap - 1e-6 && p.z < z + block.d + gap - 1e-6)) continue;
        best = { block, x, z, cost };
      }
    places.push(best!);
    [w, d] = [Math.max(w, best!.x + block.w), Math.max(d, best!.z + block.d)];
  }
  return { places, w, d };
}

/** The same files always make the same city. */
export function planTown(files: TownFile[]): Plan {
  const plan: Plan = { buildings: [], districts: [], w: 0, d: 0 };
  if (!files.length) return plan;
  const most = Math.min(9, Math.max(2.4, Math.sqrt(files.length) * 0.5));

  const build = (at: Folder, depth: number): Block & { files: number } => {
    const children = [...at.folders.values()].map((f) => build(joined(f), depth + 1));
    const count = at.files.length + children.reduce((sum, c) => sum + c.files, 0);
    const y = PLATE * (depth + 1);
    const lots: Block[] = [];
    if (at.files.length) {
      const columns = Math.ceil(Math.sqrt(at.files.length * 1.25));
      lots.push({
        key: "",
        w: columns,
        d: Math.ceil(at.files.length / columns),
        put: (x, z) =>
          at.files.forEach((file, i) => {
            const side = 0.62 + 0.2 * tall(file.size);
            const edge = (1 - side) / 2;
            plan.buildings.push({ ...file, name: file.path.split("/").pop()!, x: x + (i % columns) + edge, y, z: z + Math.floor(i / columns) + edge, w: side, d: side, h: heightOf(file.size, most) });
          }),
      });
    }
    const { places, w, d } = pack([...lots, ...children], depth ? STREET : STREET * 2.6);
    const size = { w: w + STREET * 2, d: d + STREET * 2 };
    return {
      ...size,
      key: at.path,
      files: count,
      put: (x, z) => {
        plan.districts.push({ x, y: y - PLATE, z, ...size, h: PLATE, path: at.path, name: at.name, depth, files: count });
        for (const p of places) p.block.put(x + STREET + p.x, z + STREET + p.z);
      },
    };
  };
  const root = build(tree(files), 0);
  root.put(0, 0);
  return Object.assign(plan, { w: root.w, d: root.d });
}

/** Looks at `x`, `z` on the ground from `far` away; `turn` goes around it and `rise` is how high, in radians. */
export type View = { x: number; z: number; far: number; turn: number; rise: number };
export type Size = { w: number; h: number };
export const LENS = Math.tan((46 * Math.PI) / 360);
/** How far down the stage the camera points, which leaves the horizon in sight. */
export const CENTER = 0.58;
export type Vector = [number, number, number];

/** Where the camera is and the directions of its picture. */
export function eyeOf(v: View) {
  const [ct, st, cr, sr] = [Math.cos(v.turn), Math.sin(v.turn), Math.cos(v.rise), Math.sin(v.rise)];
  return {
    eye: [v.x + st * cr * v.far, sr * v.far, v.z + ct * cr * v.far] as Vector,
    right: [ct, 0, -st] as Vector,
    up: [-st * sr, cr, -ct * sr] as Vector,
    ahead: [-st * cr, -sr, -ct * cr] as Vector,
  };
}
const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Where a point appears, in pixels. `far` is negative behind the camera. */
export function projected(v: View, { w, h }: Size, p: Vector) {
  const { eye, right, up, ahead } = eyeOf(v);
  const to: Vector = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]];
  const far = dot(to, ahead);
  const k = h / 2 / LENS / Math.max(far, 1e-4);
  return { x: w / 2 + dot(to, right) * k, y: h * CENTER - dot(to, up) * k, far, scale: k };
}

export function rayAt(v: View, { w, h }: Size, x: number, y: number): { from: Vector; way: Vector } {
  const { eye, right, up, ahead } = eyeOf(v);
  const [a, b] = [((x - w / 2) / (h / 2)) * LENS, ((h * CENTER - y) / (h / 2)) * LENS];
  return { from: eye, way: [0, 1, 2].map((i) => ahead[i] + right[i] * a + up[i] * b) as Vector };
}

/** Where a ray meets the ground, or null when it goes to the sky. */
export function groundAt({ from, way }: { from: Vector; way: Vector }) {
  if (way[1] > -0.02) return null;
  const t = -from[1] / way[1];
  return { x: from[0] + way[0] * t, z: from[2] + way[2] * t };
}

/** The closest building a ray goes through. */
export function pick(buildings: Building[], { from, way }: { from: Vector; way: Vector }): Building | null {
  let found: Building | null = null;
  let nearest = Infinity;
  for (const b of buildings) {
    const low = [b.x, b.y, b.z];
    const high = [b.x + b.w, b.y + b.h, b.z + b.d];
    let [enter, leave] = [0, nearest];
    for (let i = 0; i < 3 && enter < leave; i++) {
      const [s, e] = [(low[i] - from[i]) / way[i], (high[i] - from[i]) / way[i]];
      enter = Math.max(enter, Math.min(s, e));
      leave = Math.min(leave, Math.max(s, e));
    }
    if (enter < leave) [found, nearest] = [b, enter];
  }
  return found;
}

/** The view that has a piece of the city in sight, from the side the camera already is. */
export function overlook(area: Pick<Box, "x" | "z" | "w" | "d">, { w, h }: Size, turn = 0.62, rise = 0.37): View {
  const reach = Math.hypot(area.w, area.d) / 2 + 0.8;
  return { x: area.x + area.w / 2, z: area.z + area.d / 2, far: Math.max(5, (reach / LENS / Math.min(1, w / h)) * 0.88), turn, rise };
}

const FILES = new Set(["Read", "Edit", "Write", "NotebookEdit"]);
export type Touched = { path: string; tool: Pick<Tool, "name" | "input"> };

/** The files an agent went through since the last message, the one it is at last. From the project's folder. */
export function touched(items: Item[], root: string): Touched[] {
  const found = new Map<string, Touched>();
  for (const item of items.slice(items.findLastIndex((i) => i.kind === "user") + 1)) {
    if (item.kind !== "tool") continue;
    for (const tool of [item, item.steps?.last]) {
      if (!tool || !FILES.has(tool.name)) continue;
      const full = tool.input?.file_path ?? tool.input?.notebook_path;
      const path = typeof full === "string" ? inside(full, root) : null;
      if (!path) continue;
      found.delete(path);
      found.set(path, { path, tool });
    }
  }
  return [...found.values()];
}

export const bytes = (size: number) =>
  size < 1000 ? `${size} B` : size < 1e6 ? `${(size / 1000).toLocaleString("pt-BR", { maximumFractionDigits: size < 1e4 ? 1 : 0 })} KB` : `${(size / 1e6).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`;
