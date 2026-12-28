import type { Ask } from "./chat";
import { count, describe, hunks } from "./tools";

/** What the radio says, and what it takes from the answer. */
const list = (names: string[]) => names.join(", ").replace(/, ([^,]*)$/, " e $1");
const short = (text: string, max: number) => (text.length > max ? `${text.slice(0, max).replace(/\s+\S*$/, "")}, e continua` : text);

export type News = { project: string; title: string; is: "waiting" | "done" };

/** "Cais terminou. Loja está esperando você." */
export function headline(news: News[]): string {
  const say = (is: News["is"], one: string, many: string) => {
    const those = news.filter((n) => n.is === is);
    const names = [...new Set(those.map((n) => n.project))];
    if (!names.length) return "";
    // Alone, there is time to say what it was about
    const about = news.length === 1 && is === "done" && those[0].title ? `: ${short(those[0].title, 70)}` : "";
    return `${list(names)} ${names.length > 1 ? many : one}${about}.`;
  };
  return [say("done", "terminou", "terminaram"), say("waiting", "está esperando você", "estão esperando você")].filter(Boolean).join(" ");
}

const SIGNS: Record<string, string> = { "-": "traço", "/": "barra", ".": "ponto", ":": "dois pontos", "=": "igual", "@": "arroba", _: "sublinhado" };
const aloud = (text: string) => text.replace(/[-/.:=@_]/g, (c) => ` ${SIGNS[c]} `).replace(/\s+/g, " ").trim();
/** Hearing is not enough to approve these. */
const SERIOUS = /(^|\s|\/)(rm|rmdir|sudo|dd|mv|chmod|chown|kill|killall|curl|wget|sh|bash|zsh|eval|deploy|publish|push|reset|clean|drop|delete|destroy|prune)(\s|$)|force|--prod/i;

export type Spoken =
  /** Can be answered with yes or no, because all of it is said. */
  | { is: "permission"; text: string }
  | { is: "question"; text: string; question: string; options: string[] }
  /** Has to be read on the screen. */
  | { is: "look"; text: string };

export function spokenAsk(ask: Ask, root: string): Spoken {
  if (ask.tool === "Bash") {
    const command = String(ask.input.command ?? "");
    if (command.length <= 60 && /^[\w ./:=@-]+$/.test(command) && !SERIOUS.test(command)) return { is: "permission", text: `Quer rodar: ${aloud(command)}. Pode?` };
    return { is: "look", text: "Quer rodar um comando que é melhor você ler antes." };
  }
  if (ask.tool === "Edit" || ask.tool === "Write") {
    const { target } = describe({ name: ask.tool, input: ask.input }, root);
    const { added, removed } = count(hunks({ name: ask.tool, input: ask.input, patch: ask.patch }));
    // Files outside of the project, or with names that cannot be heard, are for the eyes
    if (/^[\w][\w ./@()[\]-]*$/.test(target) && !target.includes("..") && target.length <= 80 && !(ask.input.files > 1))
      return { is: "permission", text: `Quer mudar o arquivo ${aloud(target)}: ${added} ${added === 1 ? "linha entra" : "linhas entram"} e ${removed} ${removed === 1 ? "sai" : "saem"}. Pode?` };
    return { is: "look", text: "Quer mudar arquivos, e é melhor você ver quais." };
  }
  if (ask.tool === "AskUserQuestion") {
    const [q, ...more] = ask.input.questions ?? [];
    if (!q || more.length || q.multiSelect) return { is: "look", text: "Tem mais de uma pergunta para você." };
    const options: string[] = (q.options ?? []).map((o: { label: string }) => o.label);
    return { is: "question", question: q.question, options, text: `Pergunta: ${short(q.question, 220)} ${options.map((o, i) => `${i + 1}: ${short(o, 60)}.`).join(" ")}` };
  }
  if (ask.tool === "ExitPlanMode") return { is: "look", text: "O plano está pronto para você ler." };
  return { is: "look", text: "Precisa de uma permissão que é melhor você ler." };
}

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export const cancels = (said: string) => /^(cancela|cancelar|cancele|deixa|deixa pra la|deixa para la|esquece|nada)$/.test(plain(said));

/** Only a clear answer counts. Anything else is null, never a yes. */
export function yesOrNo(said: string): boolean | null {
  const text = plain(said);
  if (/^(nao|nao pode|recusa|recusar|recuse|negativo|nao nao)$/.test(text)) return false;
  if (/^(sim|pode|sim pode|pode sim|permite|permitir|permita|autorizo|sim sim|pode rodar|pode mudar)$/.test(text)) return true;
  return null;
}

const NUMBERS = [["1", "um", "uma", "primeira", "primeiro"], ["2", "dois", "duas", "segunda", "segundo"], ["3", "tres", "terceira", "terceiro"], ["4", "quatro", "quarta", "quarto"]];

/** One of the options, by number or by name; otherwise the answer in the user's own words. */
export function chosen(said: string, options: string[]): string {
  const text = plain(said).replace(/^(a |o )?(opcao|numero) /, "").replace(/^(a|o) /, "");
  const at = NUMBERS.findIndex((names) => names.includes(text));
  if (options[at]) return options[at];
  const named = options.filter((o) => plain(o) === text || (text.length > 3 && plain(o).startsWith(text)));
  return named.length === 1 ? named[0] : said.trim();
}
