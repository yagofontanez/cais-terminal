import { describe, expect, it } from "vitest";
import { leaves, neighbor, type Node, type Pane, place, removePane, setRatio, splitPane } from "./layout";
import { score } from "./search";

const p = (id: string): Pane => ({ type: "pane", id, kind: "shell" });
// a | (b over c)
const tree: Node = splitPane(splitPane(p("a"), "a", "row", p("b"), "s1"), "b", "col", p("c"), "s2");

describe("layout", () => {
  it("splits the targeted pane", () => {
    expect(leaves(tree).map((l) => l.id)).toEqual(["a", "b", "c"]);
    expect(place(tree).panes[2].rect).toEqual({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
  });
  it("collapses the split when a pane closes", () => {
    expect(leaves(removePane(tree, "b")!).map((l) => l.id)).toEqual(["a", "c"]);
    expect(place(removePane(tree, "a")!).panes[0].rect).toEqual({ x: 0, y: 0, w: 1, h: 0.5 });
    expect(removePane(p("a"), "a")).toBeNull();
  });
  it("finds neighbors", () => {
    expect(neighbor(tree, "c", "up")).toBe("b");
    expect(neighbor(tree, "c", "left")).toBe("a");
    expect(neighbor(tree, "a", "left")).toBeNull();
    expect(["b", "c"]).toContain(neighbor(tree, "a", "right"));
  });
  it("clamps ratios", () => {
    expect((setRatio(tree, "s1", 2) as { ratio: number }).ratio).toBe(0.9);
  });
});

describe("search", () => {
  it("ignores accents and ranks word starts first", () => {
    expect(score("acao", "Ação")).toBeGreaterThan(0);
    expect(score("blog", "blog-x")).toBeGreaterThan(score("blog", "meu-superblog"));
    expect(score("mcp trello", "mcp-trello")).toBeGreaterThan(0);
    expect(score("xyz", "mcp-trello")).toBe(0);
  });
});
