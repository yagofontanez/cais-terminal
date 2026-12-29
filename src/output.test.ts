import { expect, test, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class {} }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
const { commandOf, readContext, readUsage } = await import("./output");
const { read } = await import("./chat");
type Items = Parameters<typeof read>[0];

const USAGE = `You are currently using your subscription to power your Claude Code usage

Current session: 7% used · resets 3:30pm (America/Sao_Paulo)
Current week (all models): 92% used · day 6 of 7 · resets Dec 30 at 12pm (America/Sao_Paulo)
Current week (Sonnet only): 100% used · resets Dec 30 at 12am (Europe/Lisbon)
Something new from Claude

What's contributing to your usage?
Approximate · sessions on this machine only · shares overlap

Last 24h · 955 requests · 1 session
  96%  Start fresh when you switch tasks · run /clear
  44%  Review the "deploys" plugin
  3%  A tip nobody translated
  Top skills: /deploys:deploys 26%, /chrome-browser 2%
  Top MCP servers: claude.ai My App 4%, claude-in-chrome 2%

Last 7d · 2007 requests · 32 sessions
  50%  Check which models your subagents use · share covers whole sessions, not only subagents`;

test("the plan's limits and what spends them are read back into numbers", () => {
  const usage = readUsage(USAGE, "America/Sao_Paulo")!;
  expect(usage.limits).toEqual([
    { name: "Sessão atual", about: "", used: 7, day: "", back: "volta às 15h30" },
    { name: "Esta semana", about: "todos os modelos", used: 92, day: "dia 6 de 7", back: "volta em 30/12 às 12h" },
    { name: "Esta semana", about: "só Sonnet", used: 100, day: "", back: "volta em 30/12 às 0h (Europe/Lisbon)" },
  ]);
  expect(usage.rest).toEqual(["Something new from Claude"]);
  expect(usage.periods.map((p) => [p.name, p.about, p.causes.length])).toEqual([["Últimas 24 horas", "955 pedidos · 1 conversa", 3], ["Últimos 7 dias", "2007 pedidos · 32 conversas", 1]]);
  expect(usage.periods[0].causes).toEqual([
    { share: 96, text: "Comece outra conversa ao mudar de tarefa", about: "use /clear" },
    { share: 44, text: "Reveja o plugin deploys", about: "" },
    { share: 3, text: "A tip nobody translated", about: "" },
  ]);
  expect(usage.periods[0].tops).toEqual([
    { name: "Skills", items: [{ name: "/deploys", share: 26 }, { name: "/chrome-browser", share: 2 }] },
    { name: "Servidores MCP", items: [{ name: "claude.ai My App", share: 4 }, { name: "claude-in-chrome", share: 2 }] },
  ]);
  expect(readUsage("Total cost: $0.12\nTotal duration: 3s")).toBeNull();
});

test("the context is split into what takes room and what does not", () => {
  const use = readContext(`## Context Usage

**Model:** claude-opus-5-6
**Tokens:** 54.8k / 400k (14%)

### Estimated usage by category

| Category | Tokens | Percentage |
|----------|--------|------------|
| System prompt | 3k | 0.8% |
| MCP tools (deferred) | 459.9k | 115.0% |
| Messages | 13.7k | 3.4% |
| Free space | 312.2k | 78.1% |
| Autocompact buffer | 33k | 8.3% |

### MCP Tools

| Tool | Server | Tokens |
|------|--------|--------|
| mcp__claude_ai_Docs__batch | claude_ai_Docs | 156 |
| mcp__claude_ai_Docs__export | claude_ai_Docs | 1k |
`)!;
  expect(use).toMatchObject({ used: 54800, size: 400000, free: 312200, kept: 33000, later: 459900 });
  expect(use.parts.map((p) => p.name)).toEqual(["Conversa", "Instruções do Claude"]);
  expect(use.lists).toEqual([{ name: "Ferramentas MCP", items: [{ name: "export", from: "Docs", tokens: 1000 }, { name: "batch", from: "Docs", tokens: 156 }] }]);
  expect(readContext("## Outra coisa")).toBeNull();
});

test("a command's answer is told apart from the model's, live and from the history", () => {
  const user = (content: string) => ({ type: "user", message: { content } });
  const printed = (text: string, extra = {}) => ({ type: "assistant", local_command_source: "<local-command-stdout>", message: { content: [{ type: "text", text }] }, ...extra });
  const run = (...messages: object[]) => messages.reduce<Items>(read, []);
  expect(run(user("/usage"), printed("a\n  b"))).toMatchObject([{ kind: "user" }, { kind: "output", text: "a\n  b", command: "/usage" }]);
  expect(run(user("<command-name>/usage</command-name>"), user("<local-command-stdout>a\n  b</local-command-stdout>"))).toMatchObject([{ kind: "user", text: "/usage" }, { kind: "output", text: "a\n  b", command: "/usage" }]);
  expect(run(user("/x"), printed("no", { local_command_outcome: { kind: "unavailable_headless" } })).at(-1)).toMatchObject({ missing: true, command: "/x" });
  expect(run(user("oi"), { type: "assistant", message: { content: [{ type: "text", text: "olá" }] } }).at(-1)).toMatchObject({ kind: "text" });
});

test("a path is not a command", () => {
  expect(commandOf("/code-review high --fix")).toEqual({ name: "code-review", args: "high --fix" });
  expect(commandOf("/vercel:deploy")).toEqual({ name: "vercel:deploy", args: "" });
  expect(commandOf("/Users/eu/a.txt mudou")).toBeNull();
  expect(commandOf("oi /usage")).toBeNull();
});
