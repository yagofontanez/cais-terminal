import { beforeEach, expect, test, vi } from "vitest";

vi.stubGlobal("window", { matchMedia: () => ({ matches: false, addEventListener() {} }), addEventListener() {}, setTimeout, setInterval() {} });
vi.stubGlobal("document", { documentElement: { dataset: {}, style: { setProperty() {} } }, hasFocus: () => true });
vi.mock("./term", () => ({ terminals: { get() {}, close: async () => {} } }));
vi.mock("./chats", () => ({ chats: { get() {}, close: async () => {} } }));
const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class {} }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
const { actions, currentPane, currentProject, currentRoot, getState, idleTasks } = await import("./store");

const work = { path: "/copies/x", branch: "cais/x" };
let ready = true;
beforeEach(async () => {
  ready = true;
  invoke.mockReset().mockImplementation(async (command: string) => {
    if (command === "work_create") return work;
    if (command === "branches") return {};
    if (command === "work_remove" && !ready) throw "A cópia tem trabalho";
    return null;
  });
  for (const p of getState().projects) {
    actions.removeProject(p.id);
    confirm();
  }
  actions.addProject("/loja");
  await actions.newWork(currentProject()!, "Arruma o x", {}, { text: "Arruma o x", attachments: [] });
});
// The dialog closes itself before doing what was confirmed
function confirm() {
  const { overlay } = getState();
  actions.overlay(null);
  if (overlay?.type === "confirm") overlay.run();
}
const settled = () => new Promise((done) => setTimeout(done, 5));
const removals = () => invoke.mock.calls.filter(([c]) => c === "work_remove").map(([, args]) => args);

test("everything opened from a copy stays in it", () => {
  expect(currentRoot()).toBe("/copies/x");
  actions.split("row");
  expect(currentPane()).toMatchObject({ kind: "shell", work });
  actions.home();
  expect(currentRoot()).toBe("/loja");
});

test("a copy goes away with its last pane, if it has nothing to join", async () => {
  actions.split("row");
  actions.closePane();
  await settled();
  expect(removals()).toEqual([]);
  const { session } = currentPane()!;
  actions.closePane();
  await settled();
  expect(removals()).toEqual([{ path: "/loja", work, force: false, session }]);
  expect(currentProject()!.tasks).toEqual([]);
});

test("one with work in it waits on the start screen, with its conversation", async () => {
  ready = false;
  const { session, id } = currentPane()!;
  actions.setTitle(id, "Arrumar x");
  actions.closePane();
  await settled();
  const [task] = idleTasks(currentProject()!);
  expect(task).toMatchObject({ ...work, title: "Arrumar x", session });
  expect(getState().overlay).toBeNull();
  actions.resume(session!, "Arrumar x");
  expect(currentPane()).toMatchObject({ session, work, title: "Arrumar x" });
  expect(idleTasks(currentProject()!)).toEqual([]);
});

test("discarding asks first", async () => {
  actions.closeWork(currentProject()!, work, true);
  await settled();
  expect(removals()).toEqual([]);
  confirm();
  await settled();
  expect(removals()).toMatchObject([{ force: true }]);
  expect(currentPane()).toBeNull();
});
