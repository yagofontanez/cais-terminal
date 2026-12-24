import { expect, test, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class {} }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
const { read, settle } = await import("./chat");
const { fromContent, toContent } = await import("./attachments");
const { always, hunks } = await import("./tools");
type Items = Parameters<typeof read>[0];

const event = (event: object) => ({ type: "stream_event", event });
const assistant = (...content: object[]) => ({ type: "assistant", message: { content } });
const user = (content: unknown, extra = {}) => ({ type: "user", message: { content }, ...extra });
const run = (...messages: object[]) => messages.reduce<Items>(read, []);

test("streamed text becomes one entry, not two", () => {
  const items = run(
    event({ type: "content_block_start", index: 0, content_block: { type: "thinking" } }),
    assistant({ type: "thinking", thinking: "" }),
    event({ type: "content_block_start", index: 1, content_block: { type: "text" } }),
    event({ type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Oi " } }),
    event({ type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "mundo" } }),
  );
  expect(items).toMatchObject([{ kind: "text", text: "Oi mundo" }]);
  const done = read(items, assistant({ type: "text", text: "Oi mundo!" }));
  expect(done).toHaveLength(1);
  expect(done[0]).toMatchObject({ kind: "text", text: "Oi mundo!", id: items[0].id });
});

test("a tool gets its input, result and patch", () => {
  const patch = [{ oldStart: 1, newStart: 1, lines: ["-a", "+b"] }];
  const items = run(
    event({ type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t", name: "Edit" } }),
    assistant({ type: "tool_use", id: "t", name: "Edit", input: { file_path: "/x.ts" } }),
    user([{ type: "tool_result", tool_use_id: "t", content: "ok" }], { tool_use_result: { structuredPatch: patch } }),
  );
  expect(items).toMatchObject([{ kind: "tool", input: { file_path: "/x.ts" }, result: { text: "ok", error: false }, patch }]);
});

test("a subagent shows as progress, not as part of the conversation", () => {
  const items = run(
    assistant({ type: "tool_use", id: "a", name: "Agent", input: {} }),
    { ...assistant({ type: "text", text: "interno" }, { type: "tool_use", id: "b", name: "Read", input: {} }), parent_tool_use_id: "a" },
  );
  expect(items).toMatchObject([{ id: "a", steps: { count: 1, last: { name: "Read" } } }]);
});

test("what the CLI injects stays hidden and commands read as typed", () => {
  const items = run(
    user("<command-name>/model</command-name><command-args>opus</command-args>"),
    user("<local-command-stdout>\x1b[1mfeito\x1b[22m</local-command-stdout>"),
    user("<system-reminder>x</system-reminder>"),
    user("<div> não centraliza"),
  );
  expect(items.map((i) => "text" in i && i.text)).toEqual(["/model opus", "feito", "<div> não centraliza"]);
});

test("interrupting keeps what was written and marks the tool", () => {
  const items = run(
    event({ type: "content_block_start", index: 0, content_block: { type: "thinking" } }),
    assistant({ type: "tool_use", id: "t", name: "Bash", input: {} }),
  );
  expect(settle(items)).toMatchObject([{ id: "t", stopped: true }]);
});

test("attachments come back from what was sent", () => {
  const base = { id: "1" };
  const content = toContent({
    text: "veja",
    attachments: [
      { ...base, name: "a.png", path: "/f/a.png", kind: "image", media: "image/png", data: "QQ==" },
      { ...base, name: "b.pdf", path: "/f/b.pdf", kind: "pdf", media: "application/pdf", data: "QQ==" },
      { ...base, name: "minhas notas.txt", path: "/f/minhas notas.txt", kind: "file" },
      { ...base, name: "ruim.png", path: "/f/ruim.png", kind: "image", error: "x" },
    ],
  });
  expect(content.map((c) => c.type)).toEqual(["image", "document", "text", "text", "text"]);
  expect(fromContent(content)).toEqual({ text: "veja", images: ["data:image/png;base64,QQ=="], files: ["b.pdf", "minhas notas.txt"] });
});

test("an edit can be shown before it runs", () => {
  expect(hunks({ name: "Edit", input: { old_string: "a\nb", new_string: "c" } })[0].lines).toEqual(["-a", "-b", "+c"]);
});

test("only offers to always allow what it can name", () => {
  expect(always([])).toBeNull();
  expect(always([{ type: "setMode", mode: "acceptEdits" }])).toBe("Permitir todas as edições");
  expect(always([{ type: "addRules", behavior: "allow", rules: [{ toolName: "Bash", ruleContent: "npm test:*" }] }])).toBe("Sempre permitir npm test:*");
});
