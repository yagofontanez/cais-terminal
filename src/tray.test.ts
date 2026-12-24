import { expect, test, vi } from "vitest";

vi.stubGlobal("window", { matchMedia: () => ({ matches: false, addEventListener() {} }), addEventListener() {} });
vi.stubGlobal("document", { documentElement: { dataset: {}, style: { setProperty() {} } }, hasFocus: () => true });
vi.mock("./term", () => ({ terminals: new Map() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null), Channel: class {} }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
const { details, trayMenu } = await import("./tray");
const { getState } = await import("./store");

const ask = (tool: string, input: object) => ({ id: "1", tool, input, suggestions: [] });

test("a command is shown whole, or cannot be approved from the menu", () => {
  expect(details(ask("Bash", { command: "npm test" }), "/x")).toEqual(["npm test"]);
  expect(details(ask("Bash", { command: "a\n".repeat(30) }), "/x")).toBeNull();
  expect(details(ask("Bash", { command: "a".repeat(200) }), "/x")?.join("")).toBe("a".repeat(200));
  expect(details(ask("AskUserQuestion", { questions: [] }), "/x")).toBeNull();
});

test("the menu lists who needs an answer, with nothing hidden in the text", () => {
  const pane = { type: "pane", id: "a", kind: "claude", title: "Testes" } as any;
  const state = { ...getState(), projects: [{ id: "p", name: "loja", path: "/x", corona: 0, tabs: [{ id: "t", root: pane, active: "a" }], activeTab: "t" }], info: { a: { status: "waiting" } } } as any;
  const menu = trayMenu(state, () => [ask("Bash", { command: "a && b\u202e" })]);
  expect(menu).toMatchObject({ mood: "waiting", count: 1 });
  const text = JSON.stringify(menu.entries);
  expect(text).toContain("a &&&& b\uFFFD");
  expect(text).toContain('"allow:a:1"');
  expect(trayMenu({ ...state, info: {} }, () => []).entries).toHaveLength(1);
});
