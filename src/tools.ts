import type { Hunk, Tool } from "./chat";
import { nameOf, shortPath } from "./platform";

type Call = Pick<Tool, "name" | "input">;
const str = (v: unknown) => (typeof v === "string" ? v : "");
const host = (url: string) => /^https?:\/\/([^/]+)/.exec(url)?.[1] ?? url;

/** What a tool does, in words: a verb and its target. */
export function describe({ name, input }: Call, root: string): { verb: string; target: string } {
  const path = (p: unknown) => shortPath(str(p), root);
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  if (mcp) return { verb: mcp[1].replace(/^(claude_ai|plugin)_/, "").replace(/_+/g, " "), target: mcp[2].replace(/_+/g, " ") };
  switch (name) {
    case "Bash": return { verb: str(input.description) || "Rodar", target: str(input.description) ? "" : str(input.command).split("\n")[0] };
    case "Read": return { verb: "Ler", target: path(input.file_path) };
    case "Edit": return { verb: "Editar", target: path(input.file_path) + (input.files > 1 ? ` e mais ${input.files - 1}` : "") };
    case "Write": return { verb: "Escrever", target: path(input.file_path) };
    case "NotebookEdit": return { verb: "Editar", target: path(input.notebook_path) };
    case "Grep": return { verb: "Buscar", target: str(input.pattern) };
    case "Glob": return { verb: "Procurar arquivos", target: str(input.pattern) };
    case "WebFetch": return { verb: "Abrir", target: host(str(input.url)) };
    case "WebSearch": return { verb: "Pesquisar na web", target: str(input.query) };
    case "Task":
    case "Agent": return { verb: "Agente", target: str(input.description) };
    case "Skill": return { verb: "Skill", target: str(input.skill) };
    case "ToolSearch": return { verb: "Carregar ferramentas", target: "" };
    case "AskUserQuestion": return { verb: "Pergunta", target: str(input.questions?.[0]?.question) };
    case "ExitPlanMode": return { verb: "Plano", target: "" };
    case "EnterPlanMode": return { verb: "Começar a planejar", target: "" };
    case "TodoWrite": return { verb: "Atualizar tarefas", target: "" };
    case "TaskCreate": return { verb: "Nova tarefa", target: str(input.subject) };
    case "TaskUpdate": return { verb: "Atualizar tarefa", target: str(input.subject) };
    default: return { verb: name, target: nameOf(str(input.file_path ?? input.path)) };
  }
}

/** What is going on, for a line under the title: "editando store.ts". */
export function going({ name, input }: Call): string {
  const file = nameOf(str(input.file_path ?? input.notebook_path));
  const words = (verb: string, target: string) => [verb, target].filter(Boolean).join(" ");
  if (name.startsWith("mcp__")) return words("usando", describe({ name, input }, "").verb);
  switch (name) {
    case "Bash": return words("rodando", str(input.command).trim().split("\n")[0].replace(/^cd \S+ *(&&|;) */, "") || "um comando");
    case "Read": return words("lendo", file || "um arquivo");
    case "Edit":
    case "NotebookEdit": return words("editando", file || "um arquivo");
    case "Write": return words("escrevendo", file || "um arquivo");
    case "Grep": return words("buscando", str(input.pattern));
    case "Glob": return "procurando arquivos";
    case "WebFetch": return words("abrindo", host(str(input.url)));
    case "WebSearch": return words("pesquisando", str(input.query));
    case "Task":
    case "Agent": return words("com um ajudante:", str(input.description)).replace(/:$/, "");
    case "TodoWrite":
    case "TaskCreate":
    case "TaskUpdate": return "organizando as tarefas";
    case "ExitPlanMode":
    case "EnterPlanMode": return "planejando";
    default: return words("usando", name);
  }
}

/** The change a tool makes. Before it runs there is no patch, only what will be swapped. */
export function hunks(tool: Call & Pick<Tool, "patch">): Hunk[] {
  if (tool.patch?.length) return tool.patch;
  const lines = (sign: string, text: unknown) => (str(text) ? str(text).replace(/\n$/, "").split("\n").map((l) => sign + l) : []);
  const { input } = tool;
  if (tool.name === "Write") return [{ oldStart: 1, newStart: 1, lines: lines("+", input.content) }];
  if (tool.name === "Edit") return [{ oldStart: 0, newStart: 0, lines: [...lines("-", input.old_string), ...lines("+", input.new_string)] }];
  return [];
}

export const count = (list: Hunk[]) => {
  const of = (sign: string) => list.reduce((n, h) => n + h.lines.filter((l) => l[0] === sign).length, 0);
  return { added: of("+"), removed: of("-") };
};

/** Names what "always allow" would allow. */
export function always(suggestions: any[]): string | null {
  const [first] = suggestions;
  if (!first) return null;
  if (first.kind === "allow_always") return "Sempre permitir";
  if (first.type === "setMode") return first.mode === "acceptEdits" ? "Permitir todas as edições" : null;
  if (first.type === "addDirectories") return `Sempre permitir em ${first.directories?.map(nameOf).join(", ")}`;
  if (first.type !== "addRules" || first.behavior !== "allow") return null;
  return `Sempre permitir ${first.rules.map((r: any) => r.ruleContent || r.toolName).join(", ")}`;
}

const PROMPT = /^(\S+@\S+[:~ ].*[#$%] |PS [A-Z]:\\.*> )/i;
const TABLE = /^ *\|?( *:?-+:? *\|)+/;
const COLUMNS = /\S( {3,}|\t+)\S|[-=]{4,}\+[-=]/;

/** Tells what was pasted from a terminal, which only makes sense in columns, from what was written. */
export function pasted(text: string): { text: string; output: boolean }[] {
  const parts: { text: string; output: boolean }[] = [];
  for (const piece of text.split(/(^ *```[^]*?^ *```[^\n]*$|\n\s*\n)/m)) {
    const lines = piece.split("\n");
    const markdown = piece.trimStart().startsWith("```") || lines.some((l) => TABLE.test(l));
    const output = !markdown && (lines.some((l) => PROMPT.test(l)) || lines.filter((l) => COLUMNS.test(l)).length > 1);
    const last = parts.at(-1);
    if (last && (last.output === output || !piece.trim())) last.text += piece;
    else if (piece.trim()) parts.push({ text: piece, output });
  }
  return parts.map((p) => ({ ...p, text: p.output ? p.text.replace(/^\n+|\s+$/g, "") : p.text.replace(/^(\s*\n)+|\s+$/g, "") }));
}
