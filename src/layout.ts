/** A copy of the project on a branch of its own; see work.rs. */
export type Work = { path: string; branch: string };
export type Pane = {
  type: "pane";
  id: string;
  kind: "shell" | "claude";
  /** Conversations are with Claude unless this says otherwise. */
  agent?: "opencode";
  /** Conversation id, so the pane can be resumed after a restart. */
  session?: string;
  title?: string;
  cwd?: string;
  /** Conversations are drawn by Cais, unless the agent's own interface was asked for. */
  view?: "terminal";
  /** Set when it runs in a copy instead of in the project's folder. */
  work?: Work;
  /** Who Claude is signed in as, when it is not the login of the user's terminal. */
  account?: string;
  /** The user moved it from one account to another, which Claude wants to be told. */
  moved?: boolean;
};
export const isChat = (pane: Pane) => pane.kind === "claude" && pane.view !== "terminal";
export type Split = { type: "split"; id: string; dir: "row" | "col"; ratio: number; a: Node; b: Node };
export type Node = Pane | Split;
export type Rect = { x: number; y: number; w: number; h: number };
export type Side = "left" | "right" | "up" | "down";

export const leaves = (node: Node): Pane[] =>
  node.type === "pane" ? [node] : [...leaves(node.a), ...leaves(node.b)];

export function updatePane(node: Node, id: string, patch: Partial<Pane>): Node {
  if (node.type === "pane") return node.id === id ? { ...node, ...patch } : node;
  return { ...node, a: updatePane(node.a, id, patch), b: updatePane(node.b, id, patch) };
}

export function splitPane(node: Node, id: string, dir: Split["dir"], added: Pane, splitId: string): Node {
  if (node.type === "pane")
    return node.id === id ? { type: "split", id: splitId, dir, ratio: 0.5, a: node, b: added } : node;
  return { ...node, a: splitPane(node.a, id, dir, added, splitId), b: splitPane(node.b, id, dir, added, splitId) };
}

/** Removes a pane; its sibling takes the freed space. Null when nothing is left. */
export function removePane(node: Node, id: string): Node | null {
  if (node.type === "pane") return node.id === id ? null : node;
  const a = removePane(node.a, id);
  const b = removePane(node.b, id);
  return a && b ? { ...node, a, b } : (a ?? b);
}

export function setRatio(node: Node, splitId: string, ratio: number): Node {
  if (node.type === "pane") return node;
  if (node.id === splitId) return { ...node, ratio: Math.min(0.9, Math.max(0.1, ratio)) };
  return { ...node, a: setRatio(node.a, splitId, ratio), b: setRatio(node.b, splitId, ratio) };
}

export type Placed = {
  panes: { pane: Pane; rect: Rect }[];
  dividers: { split: Split; rect: Rect }[];
};

/** Positions as fractions of the tab area. Flat, so splitting never remounts a terminal. */
export function place(node: Node, rect: Rect = { x: 0, y: 0, w: 1, h: 1 }): Placed {
  if (node.type === "pane") return { panes: [{ pane: node, rect }], dividers: [] };
  const { x, y, w, h } = rect;
  const r = node.ratio;
  const [ra, rb]: [Rect, Rect] =
    node.dir === "row"
      ? [{ x, y, w: w * r, h }, { x: x + w * r, y, w: w * (1 - r), h }]
      : [{ x, y, w, h: h * r }, { x, y: y + h * r, w, h: h * (1 - r) }];
  const a = place(node.a, ra);
  const b = place(node.b, rb);
  return {
    panes: [...a.panes, ...b.panes],
    dividers: [{ split: node, rect }, ...a.dividers, ...b.dividers],
  };
}

export function neighbor(root: Node, id: string, side: Side): string | null {
  const { panes } = place(root);
  const from = panes.find((p) => p.pane.id === id)?.rect;
  if (!from) return null;
  const e = 1e-6;
  const horizontal = side === "left" || side === "right";
  let best: { id: string; overlap: number } | null = null;
  for (const { pane, rect: r } of panes) {
    const touches =
      side === "right" ? Math.abs(r.x - (from.x + from.w)) < e
      : side === "left" ? Math.abs(r.x + r.w - from.x) < e
      : side === "down" ? Math.abs(r.y - (from.y + from.h)) < e
      : Math.abs(r.y + r.h - from.y) < e;
    if (!touches) continue;
    const overlap = horizontal
      ? Math.min(r.y + r.h, from.y + from.h) - Math.max(r.y, from.y)
      : Math.min(r.x + r.w, from.x + from.w) - Math.max(r.x, from.x);
    if (overlap > e && (!best || overlap > best.overlap)) best = { id: pane.id, overlap };
  }
  return best?.id ?? null;
}
