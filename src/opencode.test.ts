import { beforeEach, expect, test, vi } from "vitest";

type Line = { id?: unknown; method?: string; params?: any; result?: any; error?: any };
const sent: Line[] = [];
let output: { onmessage: (line: string) => void };
vi.stubGlobal("requestAnimationFrame", (f: () => void) => setTimeout(f));
vi.stubGlobal("cancelAnimationFrame", clearTimeout);
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {},
  invoke: vi.fn(async (command: string, args: any) => {
    if (command === "claude_trusts") return true;
    if (command === "chat_open") output = args.output;
    if (command === "chat_send") sent.push(JSON.parse(args.line));
  }),
}));
const { OpenCodeChat, follow, parsePatch, replay, toPrompt } = await import("./opencode");
const { describe, hunks } = await import("./tools");

const settled = () => new Promise((r) => setTimeout(r, 5));
const say = (message: object) => output.onmessage(JSON.stringify(message));
const last = (method: string) => sent.findLast((m) => m.method === method)!;
const reply = async (method: string, result: object) => {
  await settled();
  say({ id: last(method).id, result });
  await settled();
};
const draft = (text: string) => ({ text, attachments: [] });
const configOptions = [
  { id: "model", currentValue: "a/um", options: [{ value: "a/um", name: "A/Um" }, { value: "a/dois", name: "A/Dois" }] },
  { id: "mode", currentValue: "build", options: [{ value: "build", name: "build" }, { value: "revisor", name: "revisor", description: "Revisa" }] },
];
const events = { title: vi.fn(), terminal: vi.fn(), history: vi.fn(), model: vi.fn() };
async function open(context: object = {}) {
  const chat = new OpenCodeChat("p", { root: "/r", home: "/r", project: "r", titled: false, trusted: true, ...context }, events);
  chat.begin();
  await reply("initialize", {});
  return chat;
}
beforeEach(() => {
  sent.length = 0;
  vi.clearAllMocks();
});

test("a new conversation waits for opencode, sends what was written and takes its name", async () => {
  const chat = await open({ first: draft("Oi"), model: "a/dois" });
  expect(last("session/prompt")).toBeUndefined();
  await reply("session/new", { sessionId: "s", configOptions });
  expect(last("session/set_config_option").params).toMatchObject({ configId: "model", value: "a/dois" });
  await reply("session/set_config_option", { configOptions });
  expect(last("session/prompt").params).toEqual({ sessionId: "s", prompt: [{ type: "text", text: "Oi" }] });
  expect(chat.modes).toEqual([["build", "Executar", expect.any(String)], ["revisor", "revisor", "Revisa"]]);
  await reply("session/prompt", { stopReason: "end_turn" });
  expect(chat.since).toBeNull();
  await reply("session/list", { sessions: [{ sessionId: "s", title: "Saudação" }] });
  expect(events.title).toHaveBeenLastCalledWith("Saudação");
});

test("permissions answer with the option opencode offered, whatever its number", async () => {
  const chat = await open();
  await reply("session/new", { sessionId: "s", configOptions });
  const options = [{ optionId: "once", kind: "allow_once" }, { optionId: "sempre", kind: "allow_always" }, { optionId: "reject", kind: "reject_once" }];
  const ask = (id: number) => say({ id, method: "session/request_permission", params: { toolCall: { toolCallId: "t", kind: "execute", title: "ls", rawInput: { command: "ls" } }, options } });
  ask(0);
  expect(chat.asks[0]).toMatchObject({ tool: "Bash", input: { command: "ls" } });
  chat.allow(chat.asks[0]);
  expect(sent.at(-1)).toMatchObject({ id: 0, result: { outcome: { outcome: "selected", optionId: "once" } } });
  ask(1);
  chat.allow(chat.asks[0], undefined, chat.asks[0].suggestions);
  expect(sent.at(-1)).toMatchObject({ id: 1, result: { outcome: { optionId: "sempre" } } });
  ask(2);
  chat.deny(chat.asks[0]);
  expect(sent.at(-1)).toMatchObject({ id: 2, result: { outcome: { optionId: "reject" } } });
  expect(chat.asks).toEqual([]);
});

test("stopping cancels the question and the answer", async () => {
  const chat = await open({ first: draft("Oi") });
  await reply("session/new", { sessionId: "s", configOptions });
  say({ id: 7, method: "session/request_permission", params: { toolCall: { toolCallId: "t", kind: "execute", rawInput: {} }, options: [] } });
  chat.interrupt();
  expect(sent.at(-2)).toMatchObject({ id: 7, result: { outcome: { outcome: "cancelled" } } });
  expect(sent.at(-1)).toMatchObject({ method: "session/cancel", params: { sessionId: "s" } });
  await reply("session/prompt", { stopReason: "cancelled" });
  expect(chat.items.at(-1)).toMatchObject({ kind: "notice", text: "Você parou aqui" });
});

test("an old conversation comes back, and a lost one starts over", async () => {
  const chat = await open({ session: "s", titled: true });
  say({ method: "session/update", params: { sessionId: "s", update: { sessionUpdate: "user_message_chunk", messageId: "1", content: { type: "text", text: "Antes" } } } });
  await reply("session/load", { configOptions });
  expect(chat.items).toMatchObject([{ kind: "user", text: "Antes" }]);

  const lost = await open({ session: "x", titled: true });
  await settled();
  say({ id: last("session/load").id, error: { message: "Internal error" } });
  await reply("session/new", { sessionId: "novo", configOptions });
  expect(lost.items).toMatchObject([{ kind: "notice", error: true }]);
  expect(lost.loading).toBe(false);
});

test("a command that does not exist is said, not sent", async () => {
  const chat = await open();
  await reply("session/new", { sessionId: "s", configOptions });
  say({ method: "session/update", params: { sessionId: "s", update: { sessionUpdate: "available_commands_update", availableCommands: [{ name: "init" }] } } });
  chat.send(draft("/nada"));
  expect(last("session/prompt")).toBeUndefined();
  expect(chat.since).toBeNull();
  chat.send(draft("/init agora"));
  expect(last("session/prompt").params.prompt).toEqual([{ type: "text", text: "/init agora" }]);
});

test("an edit reads like Claude's", () => {
  const call = { sessionUpdate: "tool_call", toolCallId: "t", title: "edit", kind: "edit", status: "pending", rawInput: {} };
  const diff = "Index: /r/a.py\n===\n--- /r/a.py\n+++ /r/a.py\n@@ -1,2 +1,2 @@\n def a():\n-    return 1\n+    return 2\n";
  const items = [
    call,
    { ...call, sessionUpdate: "tool_call_update", status: "in_progress", rawInput: { filePath: "/r/a.py", oldString: "1", newString: "2" } },
    { sessionUpdate: "tool_call_update", toolCallId: "t", status: "completed", title: "r/a.py", content: [{ type: "content", content: { type: "text", text: "ok" } }], rawOutput: { metadata: { diff } } },
  ].reduce(follow, []);
  expect(items).toHaveLength(1);
  const tool = items[0] as any;
  expect(tool).toMatchObject({ name: "Edit", result: { text: "ok", error: false } });
  expect(describe(tool, "/r")).toEqual({ verb: "Editar", target: "a.py" });
  expect(hunks(tool)).toMatchObject([{ oldStart: 1, newStart: 1, lines: [" def a():", "-    return 1", "+    return 2"] }]);
});

test("a patch can cover many files and lines that look like headers", () => {
  const list = parsePatch("--- a/x\n+++ b/x\n@@ -1 +1 @@\n--- velho\n+++ novo\n\\ No newline at end of file\n--- a/y\n+++ b/y\n@@ -3,0 +4 @@\n+z\n");
  expect(list).toEqual([
    { file: "x", oldStart: 1, newStart: 1, lines: ["--- velho", "+++ novo"] },
    { file: "y", oldStart: 3, newStart: 4, lines: ["+z"] },
  ]);
});

test("attachments go out in place and come back without what opencode adds", () => {
  const prompt = toPrompt({
    text: "Veja",
    attachments: [
      { id: "1", name: "a.png", path: "/r/a.png", kind: "image", media: "image/png", data: "AAAA" },
      { id: "2", name: "um #1.pdf", path: "/r/um #1.pdf", kind: "document" },
    ] as any,
  }) as any[];
  expect(prompt[1]).toEqual({ type: "resource_link", name: "um #1.pdf", uri: "file:///r/um%20%231.pdf", mimeType: "application/pdf" });
  const blocks = [prompt[0], { type: "text", text: "Called the Read tool with the following input: {}" }, { type: "text", text: "<path>/r/um</path>" }, ...prompt.slice(1)];
  const items = replay(blocks.map((content) => ({ sessionUpdate: "user_message_chunk", messageId: "m", content })));
  expect(items).toMatchObject([{ kind: "user", text: "Veja", images: [expect.stringContaining("AAAA")] }]);
  expect(JSON.stringify(items)).toContain("um #1.pdf");
});
