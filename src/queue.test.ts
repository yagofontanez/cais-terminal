import { beforeEach, expect, test, vi } from "vitest";

const sent: any[] = [];
let output: { onmessage: (line: string) => void };
const saved = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v), removeItem: (k: string) => saved.delete(k) });
vi.stubGlobal("requestAnimationFrame", (f: () => void) => setTimeout(f));
vi.stubGlobal("cancelAnimationFrame", clearTimeout);
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {},
  invoke: vi.fn(async (command: string, args: any) => {
    if (command === "chat_transcript") return [];
    if (command === "chat_open") output = args.output;
    if (command === "chat_send") sent.push(JSON.parse(args.line));
    if (command === "claude_trusts") return true;
  }),
}));
const { ClaudeChat } = await import("./chat");

const settled = () => new Promise((r) => setTimeout(r, 5));
const say = (message: object) => output.onmessage(JSON.stringify(message));
const said = () => sent.filter((m) => m.type === "user").map((m) => (typeof m.message.content === "string" ? m.message.content : m.message.content.map((c: any) => c.text).join("")));
const draft = (text: string) => ({ text, attachments: [] });
const open = async (id = "p") => {
  const chat = new ClaudeChat(id, { root: "/x", home: "/x", project: "x", titled: true, trusted: true }, { title() {}, terminal() {}, history() {}, model() {} });
  chat.begin();
  await settled();
  say({ type: "control_response", response: { subtype: "success", request_id: "initialize:1", response: { models: [], commands: [] } } });
  return chat;
};
const result = (extra = {}) => say({ type: "result", is_error: false, total_cost_usd: 0.5, ...extra });

beforeEach(() => {
  sent.length = 0;
  saved.clear();
});

test("queued messages go one at a time, each after an answer", async () => {
  const chat = await open();
  chat.enqueue(draft("um"));
  chat.enqueue(draft("dois"));
  chat.enqueue(draft("três"));
  expect(said()).toEqual(["um"]);
  expect(chat.queue).toHaveLength(2);
  result();
  expect(said()).toEqual(["um", "dois"]);
  result();
  expect(said()).toEqual(["um", "dois", "três"]);
  result();
  expect(chat.since).toBeNull();
  expect(chat.usage.cost).toBe(0.5);
  expect(saved.size).toBe(0);
});

test("a stopped answer pauses the queue until the user continues", async () => {
  const chat = await open();
  chat.enqueue(draft("um"));
  chat.enqueue(draft("dois"));
  result({ is_error: true, terminal_reason: "aborted_streaming" });
  expect(said()).toEqual(["um"]);
  expect(chat.paused).toBe(true);
  chat.resumeQueue();
  expect(said()).toEqual(["um", "dois"]);
  expect(chat.paused).toBe(false);
});

test("a queue left behind comes back, and waits", async () => {
  const chat = await open("q");
  chat.enqueue(draft("um"));
  chat.enqueue(draft("depois"));
  const again = await open("q");
  await settled();
  expect(again.queue.map((q) => q.draft.text)).toEqual(["depois"]);
  expect(again.paused).toBe(true);
  expect(said()).toEqual(["um"]);
  expect(again.unqueue(again.queue[0].id)?.text).toBe("depois");
  expect(again.paused).toBe(false);
  expect(saved.size).toBe(0);
});

const calls = async (command: string) => vi.mocked((await import("@tauri-apps/api/core")).invoke).mock.calls.filter(([c]) => c === command).map(([, a]) => a as any);

test("a job says how it ended, and only that process has its budget", async () => {
  const chat = await open("job");
  const ends: any[] = [];
  const work = () => {
    chat.job = { budget: 2, mode: "auto", ended: (e) => ends.push(e) };
    chat.send(draft("vai"));
  };
  work();
  result({ is_error: true, terminal_reason: "budget_exhausted", errors: ["Reached maximum budget ($2)"] });
  work();
  say({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: 1798642800 } });
  result({ is_error: true, result: "You've hit your limit" });
  expect(ends).toMatchObject([{ how: "budget" }, { how: "limit", until: 1798642800000 }]);

  await chat.rest();
  const old = output;
  work();
  await settled();
  expect((await calls("chat_open")).at(-1).req).toMatchObject({ id: "job", budget: 2 });
  old.onmessage(JSON.stringify({ type: "exit", error: "" }));
  expect(chat.ended).toBeNull();
  say({ type: "control_response", response: { subtype: "success", request_id: "initialize:2", response: { models: [], commands: [] } } });
  expect(sent.at(-2)).toMatchObject({ request: { subtype: "set_permission_mode", mode: "auto" } });
  expect(said().at(-1)).toBe("vai");
  result();
  expect(ends.at(-1)).toEqual({ how: "done" });
});

test("a job stopped before its process is ready never starts", async () => {
  const chat = await open("halt");
  await chat.rest();
  const ends: any[] = [];
  chat.job = { budget: 1, mode: "auto", ended: (e) => ends.push(e) };
  chat.send(draft("não vá"));
  chat.halt();
  await settled();
  expect(ends).toEqual([{ how: "stopped" }]);
  expect(said()).toEqual([]);
  expect(chat.since).toBeNull();
});
