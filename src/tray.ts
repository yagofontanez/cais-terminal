import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Ask } from "./chat";
import { chats } from "./chats";
import { leaves, type Pane } from "./layout";
import { actions, activity, getState, paneTitle, type Project, type State, rootOf } from "./store";
import { count, describe, hunks } from "./tools";

type Entry = { type: "item"; label: string; id?: string } | { type: "menu"; label: string; items: Entry[] } | { type: "line" };

const WIDTH = 84;
const LINES = 14;

/** Shown exactly: macOS takes a single & as a shortcut mark, and invisible characters could hide something. */
const plain = (text: string) => text.replace(/\t/g, "    ").replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, "\uFFFD").replace(/&/g, "&&");
const short = (text: string, max = 58) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

function wrap(text: string): string[] {
  return text.split("\n").flatMap((line) => {
    const letters = [...line];
    return Array.from({ length: Math.max(1, Math.ceil(letters.length / WIDTH)) }, (_, i) => letters.slice(i * WIDTH, (i + 1) * WIDTH).join(""));
  });
}

/** All there is to read before answering. Null when it only fits in the app. */
export function details(ask: Ask, root: string): string[] | null {
  if (ask.tool === "AskUserQuestion" || ask.tool === "ExitPlanMode") return null;
  const { verb, target } = describe({ name: ask.tool, input: ask.input }, root);
  if (ask.tool === "Edit" || ask.tool === "Write") {
    const { added, removed } = count(hunks({ name: ask.tool, input: ask.input, patch: ask.patch }));
    return [...wrap(target), `+${added} −${removed} linhas`];
  }
  const lines = ask.tool === "Bash" ? wrap(String(ask.input.command ?? "")) : [...wrap(`${verb} ${target}`.trim()), ...wrap(JSON.stringify(ask.input, null, 2))];
  return lines.length > LINES ? null : lines;
}

function question(ask: Ask, root: string): string {
  if (ask.tool === "AskUserQuestion") return "tem uma pergunta";
  if (ask.tool === "ExitPlanMode") return "tem um plano pronto";
  if (ask.tool === "Bash") return `rodar ${String(ask.input.command ?? "").split("\n")[0]}`;
  const { verb, target } = describe({ name: ask.tool, input: ask.input }, root);
  return `${verb.toLowerCase()} ${target}`.trim();
}

export function trayMenu(state: State, asksOf: (pane: string) => Ask[]) {
  const all = state.projects.flatMap((project) => project.tabs.flatMap((t) => leaves(t.root)).map((pane) => ({ project, pane, doing: activity([pane], state) })));
  const name = (project: Project, pane: Pane) => `${project.name}: ${paneTitle(pane, project, state)}`;
  const open = (project: Project, pane: Pane): Entry => ({ type: "item", label: plain(short(name(project, pane))), id: `open:${pane.id}` });
  const groups: [string, Entry[]][] = [
    ["Precisam de você", all.filter((a) => a.doing === "waiting").flatMap(({ project, pane }) => {
      const asks = asksOf(pane.id);
      if (!asks.length) return [open(project, pane)];
      return asks.map((ask): Entry => {
        const read = details(ask, rootOf(pane, project));
        return {
          type: "menu",
          label: plain(short(`${project.name}: ${question(ask, rootOf(pane, project))}`)),
          items: [
            { type: "item", label: plain(short(paneTitle(pane, project, state))) },
            ...(read ?? []).map((line): Entry => ({ type: "item", label: plain(line) || " " })),
            { type: "line" },
            ...(read ? [{ type: "item", label: "Permitir", id: `allow:${pane.id}:${ask.id}` } as Entry] : []),
            ...(ask.tool === "AskUserQuestion" ? [] : [{ type: "item", label: "Recusar", id: `deny:${pane.id}:${ask.id}` } as Entry]),
            { type: "item", label: read ? "Abrir a conversa" : "Abrir para ver tudo", id: `open:${pane.id}` },
          ],
        };
      });
    })],
    ["Trabalhando", all.filter((a) => a.doing === "working").map((a) => open(a.project, a.pane))],
    ["Terminaram", all.filter((a) => a.doing === "done").map((a) => open(a.project, a.pane))],
  ];
  const entries = groups.filter(([, list]) => list.length).flatMap(([label, list], i): Entry[] => [...(i ? [{ type: "line" } as Entry] : []), { type: "item", label }, ...list]);
  const waiting = all.filter((a) => a.doing === "waiting").length;
  return {
    mood: waiting ? "waiting" : all.some((a) => a.doing === "working") ? "working" : "idle",
    count: waiting,
    entries: entries.length ? entries : [{ type: "item", label: "Ninguém trabalhando agora" } as Entry],
  };
}

export async function startTray() {
  await listen<string>("tray", ({ payload }) => {
    const [, what, pane, id] = /^(open|allow|deny):([^:]+)(?::([^]+))?$/.exec(payload) ?? [];
    if (what === "open") return actions.reveal(pane);
    const chat = chats.get(pane);
    // It may have been answered in the app while the menu was open
    const ask = chat?.asks.find((a) => a.id === id);
    if (!chat || !ask) return;
    if (what === "allow") chat.allow(ask);
    else if (what === "deny") chat.deny(ask);
  });
  let shown = "";
  const update = () => {
    const menu = trayMenu(getState(), (pane) => chats.get(pane)?.asks ?? []);
    const text = JSON.stringify(menu);
    if (text === shown) return;
    shown = text;
    void invoke("tray_update", menu);
  };
  update();
  window.setInterval(update, 600);
}
