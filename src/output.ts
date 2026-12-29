/** What Claude prints for commands like /usage and /context, read back into numbers. Null when it is something else. */

export type Limit = { name: string; about: string; used: number; day: string; back: string };
export type Period = { name: string; about: string; causes: { share: number; text: string; about: string }[]; tops: { name: string; items: { name: string; share: number }[] }[] };
export type PlanUsage = { limits: Limit[]; periods: Period[]; /** Lines this does not know, as they came. */ rest: string[] };

const SAID: Record<string, string> = {
  "Start fresh when you switch tasks": "Comece outra conversa ao mudar de tarefa",
  "Review sessions active over many hours": "Reveja conversas ativas por muitas horas",
  "whole sessions with requests in 8 or more separate hours": "conversas com pedidos em 8 ou mais horas diferentes",
  "Check which models your subagents use": "Veja quais modelos os seus subagentes usam",
  "share covers whole sessions, not only subagents": "conta a conversa inteira, não só os subagentes",
  "Run fewer sessions at once": "Rode menos conversas ao mesmo tempo",
  "Save workflows for big tasks": "Deixe os workflows para tarefas grandes",
  "Save max effort for hard tasks": "Deixe o esforço máximo para tarefas difíceis",
  "Turn off ultracode": "Desligue o ultracode",
  "Compact before you step away": "Compacte antes de sair",
  "See what fills your context": "Veja o que ocupa o contexto",
  "Turn off skills you don't use": "Desligue as skills que você não usa",
  "Turn off MCP servers you don't use": "Desligue os servidores MCP que você não usa",
  "Remove agents you don't use": "Remova os agentes que você não usa",
};
const PATTERNS: [RegExp, string][] = [
  [/^Review the "(.+)" plugin$/, "Reveja o plugin $1"],
  [/^Make (\/.+) use less$/, "Faça $1 gastar menos"],
  [/^Check which model "(.+)" subagents use$/, "Veja qual modelo os subagentes $1 usam"],
  [/^run (\/\S+)$/, "use $1"],
  [/^(\S+) tokens per request$/, "$1 tokens por pedido"],
  [/^(\S+) requests?$/, "$1 pedidos"],
  [/^(\S+) sessions?$/, "$1 conversas"],
  [/^day (\d+) of (\d+)$/, "dia $1 de $2"],
];
const once = (name: string) => name.replace(/([\w-]+):\1(?![\w-])/g, "$1");
/** In Portuguese when it is known, and as it came when Claude says something new. */
function say(text: string): string {
  if (SAID[text]) return SAID[text];
  const found = PATTERNS.find(([pattern]) => pattern.test(text));
  return once(found ? text.replace(...found) : text).replace(/^1 pedidos$/, "1 pedido").replace(/^1 conversas$/, "1 conversa");
}
const parts = (text: string) => text.split(" · ");

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "resets Dec 30 at 12pm (America/Sao_Paulo)" → "volta em 30/12 às 12h" */
function reset(text: string, zone: string): string {
  const m = /^resets (?:([A-Z][a-z]{2}) (\d+)(?: at |, ?))?(?:at )?(\d+)(?::(\d+))?(am|pm)(?: \((.+)\))?$/.exec(text);
  const month = m?.[1] ? MONTHS.indexOf(m[1]) + 1 : 0;
  if (!m || (m[1] && !month)) return text.replace(/^resets/, "volta em");
  const hour = (Number(m[3]) % 12) + (m[5] === "pm" ? 12 : 0);
  return `volta ${month ? `em ${m[2]}/${String(month).padStart(2, "0")} ` : ""}às ${hour}h${m[4] && m[4] !== "00" ? m[4] : ""}${m[6] && m[6] !== zone ? ` (${m[6]})` : ""}`;
}

const TOPS: Record<string, string> = { skills: "Skills", subagents: "Subagentes", plugins: "Plugins", "MCP servers": "Servidores MCP" };
const KNOWN = /^(You are currently using your subscription|What's contributing to your usage|Approximate · )/;

export function readUsage(text: string, zone = Intl.DateTimeFormat().resolvedOptions().timeZone): PlanUsage | null {
  const usage: PlanUsage = { limits: [], periods: [], rest: [] };
  for (const line of text.split("\n")) {
    const limit = /^(\S.*?): (\d+(?:\.\d+)?)% used(?: · (.+))?$/.exec(line);
    const period = /^Last (\d+)(h|d) · (.+)$/.exec(line);
    const cause = /^\s+(\d+(?:\.\d+)?)%\s+(.+)$/.exec(line);
    const top = /^\s+Top (.+?): (.+)$/.exec(line);
    const now = usage.periods.at(-1);
    if (limit) {
      const [, name, about = ""] = /^(.+?)(?: \((.+)\))?$/.exec(limit[1])!;
      const more = parts(limit[3] ?? "").filter(Boolean);
      usage.limits.push({
        name: name === "Current week" ? "Esta semana" : name === "Current session" ? "Sessão atual" : name,
        about: about === "all models" ? "todos os modelos" : about.replace(/^(\w+) only$/, "só $1"),
        used: Number(limit[2]),
        day: more.filter((p) => !p.startsWith("resets")).map(say).join(" · "),
        back: more.filter((p) => p.startsWith("resets")).map((p) => reset(p, zone)).join(" · "),
      });
    } else if (period) usage.periods.push({ name: period[2] === "h" ? `Últimas ${period[1]} horas` : `Últimos ${period[1]} dias`, about: parts(period[3]).map(say).join(" · "), causes: [], tops: [] });
    else if (cause && now) {
      const [first, ...more] = parts(cause[2]);
      now.causes.push({ share: Number(cause[1]), text: say(first), about: more.map(say).join(" · ") });
    } else if (top && now)
      now.tops.push({ name: TOPS[top[1]] ?? top[1], items: [...top[2].matchAll(/(.+?) (\d+(?:\.\d+)?)%(?:, |$)/g)].map(([, name, share]) => ({ name: once(name), share: Number(share) })) });
    else if (line.trim() && !KNOWN.test(line)) usage.rest.push(line.trim());
  }
  return usage.limits.length || usage.periods.length ? usage : null;
}

export type Part = { name: string; from: string; tokens: number };
export type ContextUse = { model: string; used: number; size: number; /** What takes room, the largest first. */ parts: Part[]; free: number; /** Kept empty, to summarize the conversation in time. */ kept: number; /** Loaded only when needed, so it takes no room. */ later: number; lists: { name: string; items: Part[] }[] };

const UNIT: Record<string, number> = { k: 1e3, m: 1e6 };
function tokens(text = ""): number {
  const m = /^[~<]?\s*([\d.,]+)\s*([km])?/i.exec(text.trim());
  return m ? Number(m[1].replace(/,/g, "")) * (UNIT[m[2]?.toLowerCase()] ?? 1) : 0;
}
const PARTS: Record<string, string> = {
  "System prompt": "Instruções do Claude",
  "System tools": "Ferramentas do Claude",
  "MCP tools": "Ferramentas MCP",
  "MCP server instructions": "Instruções dos servidores MCP",
  "Custom agents": "Agentes",
  "Memory files": "Memória e CLAUDE.md",
  Skills: "Skills",
  Messages: "Conversa",
};
const LISTS: Record<string, string> = { "MCP Tools": "Ferramentas MCP", "Custom Agents": "Agentes", "Memory Files": "Memória e CLAUDE.md", Skills: "Skills" };

const cells = (line: string) => line.split(/(?<!\\)\|/).slice(1, -1).map((c) => c.trim());

export function readContext(text: string): ContextUse | null {
  const total = /\*\*Tokens:\*\* (\S+) \/ (\S+)/.exec(text);
  if (!/^## Context Usage/.test(text) || !total) return null;
  const use: ContextUse = { model: /\*\*Model:\*\* (\S+)/.exec(text)?.[1] ?? "", used: tokens(total[1]), size: tokens(total[2]), parts: [], free: 0, kept: 0, later: 0, lists: [] };
  for (const section of text.split(/\n(?=### )/).slice(1)) {
    const name = section.slice(4, section.indexOf("\n")).trim();
    const [head, , ...rows] = section.split("\n").filter((l) => l.startsWith("|")).map(cells);
    const at = head?.indexOf("Tokens") ?? -1;
    if (at < 1) continue;
    if (/by category$/.test(name))
      for (const row of rows) {
        const count = tokens(row[at]);
        if (row[0] === "Free space") use.free = count;
        else if (/buffer$/i.test(row[0])) use.kept += count;
        else if (/\(deferred\)$/.test(row[0])) use.later += count;
        else use.parts.push({ name: PARTS[row[0]] ?? row[0], from: "", tokens: count });
      }
    else if (rows.length)
      use.lists.push({
        name: LISTS[name] ?? name,
        items: rows
          .map((row) => ({ name: once(row[0].replace(/^mcp__.+?__/, "")), from: (at > 1 ? row[1] : "").replace(/^claude_ai_/, "").replace(/_+/g, " "), tokens: tokens(row[at]) }))
          .sort((a, b) => b.tokens - a.tokens),
      });
  }
  use.parts.sort((a, b) => b.tokens - a.tokens);
  return use.size && use.parts.length ? use : null;
}

/** The command a message starts with. A path like /Users/x is not one. */
export function commandOf(text: string): { name: string; args: string } | null {
  const m = /^\/([a-zA-Z][\w:.-]*)(?:\s+([^]*))?$/.exec(text);
  return m && { name: m[1], args: (m[2] ?? "").trim() };
}
