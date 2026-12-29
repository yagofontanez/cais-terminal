import { beforeEach, expect, test, vi } from "vitest";
import { type Account, accountName, room, troubleOf } from "./accounts";

const sent: any[] = [];
const opened: any[] = [];
const killed: string[] = [];
let output: { onmessage: (line: string) => void };
vi.stubGlobal("requestAnimationFrame", (f: () => void) => setTimeout(f));
vi.stubGlobal("cancelAnimationFrame", clearTimeout);
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {},
  invoke: vi.fn(async (command: string, args: any) => {
    if (command === "chat_transcript") return [];
    if (command === "chat_open") opened.push(args.req), (output = args.output);
    if (command === "chat_kill") killed.push(args.id);
    if (command === "chat_send") sent.push(JSON.parse(args.line));
  }),
}));
const { ClaudeChat } = await import("./chat");

const settled = () => new Promise((r) => setTimeout(r, 5));
const say = (message: object) => output.onmessage(JSON.stringify(message));
const MODELS = [{ value: "default", resolvedModel: "opus" }, { value: "opus", resolvedModel: "opus" }, { value: "sonnet", resolvedModel: "sonnet" }];
const greet = (models = MODELS) => say({ type: "control_response", response: { subtype: "success", request_id: "initialize:1", response: { models, commands: [], current_permission_mode: "default" } } });
const draft = (text: string) => ({ text, attachments: [] });
const open = async () => {
  const chat = new ClaudeChat("p", { root: "/x", home: "/x", project: "x", session: "s", titled: true, trusted: true }, { title() {}, terminal() {}, history() {}, model() {} });
  chat.begin();
  await settled();
  greet();
  return chat;
};
const asked = (subtype: string) => sent.filter((m) => m.request?.subtype === subtype).map((m) => m.request);

beforeEach(() => void (sent.length = opened.length = killed.length = 0));

const account = (id: string, email: string | null, extra: Partial<Account> = {}): Account => ({ id, email, plan: null, organization: null, session: null, week: null, ...extra });

test("accounts are told apart by the shortest name", () => {
  const all = [account("", "yago@casa.com"), account("a", "yago@loja.com"), account("b", "ana@loja.com"), account("c", null)];
  expect(all.map((a) => accountName(a.id, all, { a: "Loja" }))).toEqual(["yago@casa.com", "Loja", "ana", "Conta sem login"]);
  expect(accountName("", [], {})).toBe("Conta padrão");
});

test("says what is left, and forgets what already came back", () => {
  const now = Date.parse("2026-12-29T12:00:00Z");
  const week = { used: 95.6, resets: "2026-12-30T15:00:00Z" };
  expect(room(account("a", "a@a", { week }), now)).toBe("96% da semana");
  expect(room(account("a", "a@a", { week, session: { used: 100, resets: "2026-12-29T14:00:00Z" } }), now)).toBe("100% da sessão");
  expect(room(account("a", "a@a", { week, session: { used: 100, resets: "2026-12-29T11:00:00Z" } }), now)).toBe("96% da semana");
  expect(room(account("a", "a@a"), now)).toBe("");
});

test("the same conversation goes on in another account, with the model and mode it had", async () => {
  const chat = await open();
  chat.model = "sonnet";
  chat.mode = "plan";
  chat.signIn("b");
  await settled();
  expect(killed).toEqual(["p"]);
  expect(opened).toHaveLength(1); // nothing runs until there is something to say
  chat.send(draft("continue"));
  await settled();
  expect(opened[1]).toMatchObject({ session: "s", account: "b", moved: true });
  greet();
  expect(asked("set_model")).toEqual([{ subtype: "set_model", model: "sonnet" }]);
  expect(asked("set_permission_mode")).toEqual([{ subtype: "set_permission_mode", mode: "plan" }]);
  expect(sent.at(-1)).toMatchObject({ type: "user" });
});

test("a model nobody chose does not go along, since plans start with different ones", async () => {
  const chat = await open();
  chat.signIn("b");
  chat.send(draft("continue"));
  await settled();
  greet([{ value: "default", resolvedModel: "sonnet" }]);
  expect(chat.model).toBe("sonnet");
  expect(asked("set_model")).toEqual([]);
});

test("a message sent just before the change is not lost", async () => {
  const chat = new ClaudeChat("p", { root: "/x", home: "/x", project: "x", session: "s", titled: true, trusted: true, first: draft("oi") }, { title() {}, terminal() {}, history() {}, model() {} });
  chat.begin();
  await settled();
  chat.signIn("b");
  await settled();
  greet();
  expect(opened.map((o) => o.account)).toEqual([null, "b"]);
  expect(sent.filter((m) => m.type === "user")).toHaveLength(1);
});

test("the end of a limit is said until the next message", async () => {
  const chat = await open();
  chat.send(draft("oi"));
  say({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: 1000 } });
  say({ type: "result", is_error: true, result: "You've hit your weekly limit" });
  expect(chat.trouble).toEqual({ is: "limit", until: 1_000_000 });
  chat.signIn("b");
  expect(chat.trouble).toBeNull();
});

test("knows when it is about the login", () => {
  expect(troubleOf("Not logged in · Please run /login")).toEqual({ is: "login" });
  expect(troubleOf("This session belongs to another account.")).toEqual({ is: "owner" });
  expect(troubleOf("API Error: 500")).toBeNull();
});
