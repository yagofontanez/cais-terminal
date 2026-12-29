import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.stubGlobal("window", { matchMedia: () => ({ matches: false, addEventListener() {} }), addEventListener() {}, setTimeout, setInterval: () => 0 });
vi.stubGlobal("clearInterval", () => {});
vi.stubGlobal("document", { documentElement: { dataset: {}, style: { setProperty() {} } }, hasFocus: () => true });
vi.mock("./term", () => ({ terminals: { get() {}, close: async () => {} } }));
class Fake {
  agent = "claude"; since: number | null = null; usage: { cost?: number } = {}; job: any = null; session = "s"; untrusted = false;
  sent: string[] = []; budgets: number[] = []; rested = 0;
  send({ text }: { text: string }) { this.sent.push(text); this.budgets.push(this.job.budget); this.since = 1; }
  rest = async () => void this.rested++;
  halt() { this.end({ how: "stopped" }); }
  end(end: object, cost?: number) {
    if (cost !== undefined) this.usage = { cost };
    this.since = null;
    const { job } = this;
    this.job = null;
    job?.ended(end);
  }
}
const open = new Map<string, Fake>();
vi.mock("./chats", () => ({ chats: { get: (id: string) => open.get(id), close: async (id: string) => void open.delete(id) } }));
vi.mock("./open", () => ({ openChat: ({ id }: { id: string }) => (open.has(id) || open.set(id, new Fake()), open.get(id)) }));
const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class {} }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
const { actions, currentProject, currentTab, getState } = await import("./store");
const { addMissions, again, shareOf, splitMissions, startRun, step, stopRun } = await import("./missions");

let copies = 0;
const settled = () => new Promise((r) => setTimeout(r, 5));
const chatOf = (i: number) => open.get(getState().missions.find((m) => m.text === `t${i}`)!.pane!)!;
const states = () => Object.fromEntries(getState().missions.map((m) => [m.text, m.state]));
const list = (n: number) => Array.from({ length: n }, (_, i) => addMissions(`t${i}`, currentProject()!.id));

beforeEach(() => {
  invoke.mockReset().mockImplementation(async (c: string) => (c === "work_create" ? { path: `/c/${++copies}`, branch: `cais/${copies}` } : c === "branches" ? {} : null));
  open.clear();
  actions.addProject("/loja");
  actions.setMissions(() => []);
  actions.setMissionPlan({ limit: 10, atOnce: 2, mode: "auto" });
});
afterEach(async () => {
  stopRun();
  await settled();
});

test("a pasted list becomes many missions, and a message with a list in it stays one", () => {
  expect(splitMissions("- um\n- dois\n  com detalhe\n- [ ] três")).toEqual(["um", "dois\n  com detalhe", "três"]);
  expect(splitMissions("1. um\n2) dois")).toEqual(["um", "dois"]);
  expect(splitMissions("Faça isto:\n- um\n- dois")).toEqual(["Faça isto:\n- um\n- dois"]);
  expect(splitMissions("- só um")).toEqual(["- só um"]);
  expect(splitMissions("  ")).toEqual([]);
});

test("shares never add up to more than what is free", () => {
  expect(shareOf(10, 2, 10, 2)).toBe(5);
  expect(shareOf(10, 1, 10, 10)).toBe(3);
  expect(shareOf(1, 3, 10, 3) * 3).toBeLessThanOrEqual(1);
  expect(shareOf(10, 1, 10, 2)).toBeLessThan(6);
});

test("agents take one mission after another, out of sight, and the run ends by itself", async () => {
  list(3);
  startRun();
  await settled();
  expect(states()).toEqual({ t0: "working", t1: "working", t2: "queued" });
  expect(currentTab()).toBeNull();
  expect(chatOf(0).sent[0]).toMatch(/^t0\n/);
  chatOf(0).end({ how: "done" }, 0.4);
  await settled();
  expect(states()).toEqual({ t0: "done", t1: "working", t2: "working" });
  expect(getState().run!.spent).toBeCloseTo(0.4);
  chatOf(1).end({ how: "done" }, 0.1);
  chatOf(2).end({ how: "error", text: "quebrou" }, 0.1);
  await settled();
  expect(getState().run).toBeNull();
  expect(getState().outcome).toMatch("2 de 3");
  expect(invoke.mock.calls.filter(([c]) => c === "awake").map(([, a]) => a.on)).toEqual([true, false]);
});

test("what is spent and promised stays inside the limit, however missions end", async () => {
  actions.setMissionPlan({ limit: 4, atOnce: 3 });
  list(6);
  startRun();
  await settled();
  for (let i = 0; i < 40 && getState().run; i++) {
    const busy = [...open.values()].filter((c) => c.job);
    const { spent, limit } = getState().run!;
    expect(spent + busy.reduce((n, c) => n + c.job.budget, 0)).toBeLessThanOrEqual(limit + 1e-9);
    busy[0].end({ how: "budget" }, (busy[0].usage.cost ?? 0) + busy[0].job.budget);
    await settled();
  }
  expect(getState().run).toBeNull();
  expect(getState().outcome).toMatch("limite de custo");
  expect(Object.values(states())).toEqual(Array(6).fill("queued"));
});

test("one cut by its share waits behind the others and then continues where it was", async () => {
  actions.setMissionPlan({ atOnce: 1 });
  list(2);
  startRun();
  await settled();
  const first = chatOf(0);
  first.end({ how: "budget" }, 1);
  await settled();
  expect(states()).toEqual({ t1: "working", t0: "queued" });
  chatOf(1).end({ how: "done" }, 0.5);
  await settled();
  expect(first.sent[1]).toMatch(/^Continue de onde parou/);
  expect(first.rested).toBe(1);
  first.end({ how: "done" }, 1.2);
  await settled();
  expect(getState().missions.find((m) => m.text === "t0")!.cost).toBeCloseTo(1.2);
});

test("who waits for the user gives the place to another, and keeps the money", async () => {
  actions.setMissionPlan({ atOnce: 1 });
  list(2);
  startRun();
  await settled();
  const pane = getState().missions[0].pane!;
  getState().info[pane] = { busy: true, status: "waiting" };
  step();
  await settled();
  expect(states()).toEqual({ t0: "working", t1: "working" });
  expect(chatOf(0).job.budget + chatOf(1).job.budget).toBeLessThanOrEqual(10);
});

test("with no network it stops instead of failing them all", async () => {
  list(4);
  startRun();
  await settled();
  chatOf(0).end({ how: "error", text: "Sem conexão" });
  await settled();
  expect(getState().run).toBeNull();
  expect(getState().outcome).toMatch("Sem conexão");
  expect(Object.values(states())).toEqual(Array(4).fill("queued"));
  expect([...open.values()].every((c) => c.since === null)).toBe(true);
});

test("the plan's limit pauses the run, or ends it when it is far away", async () => {
  list(1);
  startRun();
  await settled();
  chatOf(0).end({ how: "limit", until: Date.now() + 3_600_000 }, 0.2);
  await settled();
  expect(getState().run!.until).toBeGreaterThan(Date.now());
  expect(states()).toEqual({ t0: "queued" });
  actions.setRun({ ...getState().run!, until: Date.now() - 1 });
  step();
  await settled();
  expect(states()).toEqual({ t0: "working" });
  chatOf(0).end({ how: "limit", until: Date.now() + 90 * 3_600_000 }, 0.3);
  await settled();
  expect(getState().run).toBeNull();
});

test("stopping while a copy is being made does not start its agent", async () => {
  let made = (_: object) => {};
  invoke.mockImplementation(async (c: string) => (c === "work_create" ? new Promise((r) => (made = r)) : c === "branches" ? {} : null));
  list(1);
  startRun();
  stopRun();
  made({ path: "/c/late", branch: "cais/late" });
  await settled();
  expect(open.size).toBe(0);
  expect(states()).toEqual({ t0: "queued" });
});

test("a closed conversation fails its mission, which can be tried again", async () => {
  list(1);
  startRun();
  await settled();
  const [tab] = currentProject()!.tabs.slice(-1);
  actions.closeTab(tab.id);
  await settled();
  step();
  await settled();
  expect(getState().missions[0]).toMatchObject({ state: "failed", why: "A conversa foi fechada" });
  again(getState().missions[0].id);
  expect(states()).toEqual({ t0: "queued" });
});
