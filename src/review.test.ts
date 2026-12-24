import { expect, test, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class {} }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
const { pieces, tally } = await import("./review");
const { dollars, withOpen } = await import("./money");

const header = "diff --git a/x b/x\n--- a/x\n+++ b/x\n";
const at = (line: number, body: string) => `@@ -${line},1 +${line},1 @@\n${body}`;

test("pieces keep the order of the file and carry a patch of their own", () => {
  const list = pieces({
    path: "x",
    kind: "changed",
    accepted: { header, hunks: [at(20, "-c\n+d\n")], hidden: null },
    pending: { header, hunks: [at(1, "-a\n+b\n"), at(40, "+e\n")], hidden: null },
  });
  expect(list.map((p) => [p.accepted, p.hunk?.newStart])).toEqual([[false, 1], [true, 20], [false, 40]]);
  expect(list[0].patch).toBe(header + at(1, "-a\n+b\n"));
  expect(tally(list)).toEqual({ added: 3, removed: 2 });
});

test("new, binary and empty files are handled as a whole", () => {
  const one = (pending: any) => pieces({ path: "x", kind: "untracked", accepted: null, pending });
  expect(one({ header: "", hunks: ["@@ -0,0 +1,1 @@\n+a\n"], hidden: null })).toMatchObject([{ patch: undefined, accepted: false }]);
  expect(one({ header, hunks: [], hidden: "binary" })).toMatchObject([{ hidden: "binary" }]);
  expect(one({ header, hunks: [], hidden: null })).toHaveLength(1);
});

test("small costs are never shown as zero", () => {
  expect(dollars(0.002)).toMatch(/^< /);
  expect(dollars(0).startsWith("<")).toBe(false);
  expect(dollars(1.5)).toContain("1,50");
});

test("an open conversation counts what it cost so far, once", () => {
  const closed = { id: "a", title: "Antiga", opencode: false, modified: 1, cost: 1, tokens: 1, cached: 1, models: ["x"] };
  const usage = { cost: 2, models: { small: { costUSD: 0.1, inputTokens: 1 }, big: { costUSD: 1.9, outputTokens: 2, cacheReadInputTokens: 7 } } };
  const list = withOpen([closed], [{ id: "a", title: "x", usage }, { id: "b", title: "Nova", usage }, { id: "c", title: "Vazia", usage: {} }]);
  expect(list.map((s) => [s.id, s.title, s.cost, s.tokens, s.cached, s.models[0]])).toEqual([["a", "Antiga", 2, 3, 7, "big"], ["b", "Nova", 2, 3, 7, "big"]]);
  expect(withOpen([closed], [{ id: "a", title: "x", usage: { cost: 1, models: {} } }])).toEqual([closed]);
});
