import { beforeEach, expect, test, vi } from "vitest";

let channel: any;
const answers: Record<string, any> = {};
const invoke = vi.fn(async (command: string, args?: any) => {
  if (command === "voice_start") channel = args.on;
  const answer = answers[command];
  return typeof answer === "function" ? answer(args) : answer;
});
vi.stubGlobal("window", { setTimeout, clearTimeout });
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class { onmessage = () => {}; } }));
vi.mock("./sounds", () => ({ hush: vi.fn() }));
const { cancel, dictate, finish, join, Said } = await import("./voice");

beforeEach(() => {
  cancel("a");
  invoke.mockClear();
  answers.voice_access = "granted";
});
const stops = () => invoke.mock.calls.filter(([c]) => c === "voice_stop").map(([, a]) => a.cancel);
const text = (text: string, last = false, end = false) => channel.onmessage({ kind: "text", text, end, last });

test("a sentence is rewritten as more of it is heard", () => {
  const said = new Said();
  expect(["Arruma", "Arruma o", "Arruma o frete", "Arrume o frete"].map((t) => said.hear(t)).at(-1)).toBe("Arrume o frete");
  expect(said.hear("")).toBe("Arrume o frete");
});

test("what came before a pause is not lost", () => {
  const said = new Said();
  said.hear("Arruma o frete da loja");
  expect(said.hear("Depois")).toBe("Arruma o frete da loja Depois");
  said.hear("Depois roda os testes", true);
  expect(said.hear("E me avisa")).toBe("Arruma o frete da loja Depois roda os testes E me avisa");
  // Some versions keep everything instead
  const whole = new Said();
  whole.hear("Arruma o frete", true);
  expect(whole.hear("Arruma o frete. Depois roda")).toBe("Arruma o frete. Depois roda");
});

test("words are joined to what was written", () => {
  expect(join("Oi", "tudo bem")).toBe("Oi tudo bem");
  expect(join("Oi ", "tudo")).toBe("Oi tudo");
  expect(join("Oi", ", tudo")).toBe("Oi, tudo");
  expect(join("", "Oi", "")).toBe("Oi");
});

test("letting go keeps listening until the last words are understood", async () => {
  const heard = vi.fn();
  await dictate("a", true, heard);
  text("Roda os");
  finish("a");
  expect(stops()).toEqual([false]);
  text("Roda os testes", true);
  expect(heard).toHaveBeenLastCalledWith("Roda os testes");
  text("fantasma");
  expect(heard).toHaveBeenCalledTimes(2);
});

test("letting go before the microphone opens does not leave it on", async () => {
  let open = () => {};
  answers.voice_start = () => new Promise<void>((done) => (open = done));
  const started = dictate("a", true, vi.fn());
  await vi.waitFor(() => expect(channel && invoke.mock.calls.some(([c]) => c === "voice_start")).toBe(true));
  finish("a");
  expect(stops()).toEqual([]);
  open();
  await started;
  expect(stops()).toEqual([false]);
  answers.voice_start = undefined;
});

test("cancelling gives the text back, also while it opens", async () => {
  const heard = vi.fn();
  await dictate("a", false, heard);
  text("Errado");
  cancel("a");
  expect(heard).toHaveBeenLastCalledWith("");
  expect(stops()).toEqual([true]);
  invoke.mockClear();
  const started = dictate("a", false, heard);
  cancel("a");
  await started;
  expect(invoke.mock.calls.some(([c]) => c === "voice_start")).toBe(false);
});

test("the first time only asks, when the key was held", async () => {
  answers.voice_access = ({ ask }: any) => (ask ? "granted" : "unasked");
  await dictate("a", true, vi.fn());
  expect(invoke.mock.calls.some(([c]) => c === "voice_start")).toBe(false);
  await dictate("a", false, vi.fn());
  expect(invoke.mock.calls.some(([c]) => c === "voice_start")).toBe(true);
});
