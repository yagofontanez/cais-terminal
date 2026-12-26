import { invoke } from "@tauri-apps/api/core";
import { type CSSProperties, useEffect, useState } from "react";
import { chats } from "./chats";
import { ago } from "./Home";
import { AgentIcon } from "./icons";
import { leaves } from "./layout";
import { amount, dollars, type Spent, withOpen } from "./money";
import { actions, currentTheme, paneTitle, type Project, useStore } from "./store";
import { accentOf, corona } from "./theme";

const total = (list: Spent[]) => list.reduce((sum, u) => sum + u.cost, 0);
/** "claude-opus-5-5-20260101" says too much. */
const modelName = (id: string) => id.replace(/^claude-/, "").replace(/-\d{8}$/, "").replace(/-(\d+)-(\d+)$/, " $1.$2").replace(/-(\d+)$/, " $1").replace(/^[a-z]/, (l) => l.toUpperCase());

export function UsageContent() {
  const state = useStore();
  const { projects } = state;
  const [all, setAll] = useState<Record<string, Spent[]>>({});
  const [chosen, setChosen] = useState(state.activeProject ?? projects[0]?.id);
  useEffect(() => {
    let gone = false;
    // One at a time: each can read many long files. The one on screen goes first
    const order = [...projects].sort((a, b) => Number(b.id === chosen) - Number(a.id === chosen));
    void (async () => {
      for (const p of order) {
        const { id, path } = p;
        const open = p.tabs.flatMap((t) => leaves(t.root)).flatMap((pane) => {
          const chat = chats.get(pane.id);
          return chat?.agent === "claude" && chat.session ? [{ id: chat.session, title: paneTitle(pane, p, state), usage: chat.usage }] : [];
        });
        const list = withOpen((await Promise.all([path, ...(p.tasks ?? []).map((t) => t.path)].map((path) => invoke<Spent[]>("usage", { path })))).flat(), open);
        if (gone) return;
        setAll((a) => ({ ...a, [id]: list }));
      }
    })();
    return () => void (gone = true);
  }, []);
  const project = projects.find((p) => p.id === chosen);
  if (!project) return <p className="nothing">Abra um projeto para ver quanto ele gastou.</p>;
  const list = all[project.id];
  const most = Math.max(...projects.map((p) => total(all[p.id] ?? [])), 0.01);
  const color = (p: Project) => ({ "--c": accentOf(corona(p.corona), currentTheme(state)), "--share": total(all[p.id] ?? []) / most }) as CSSProperties;
  const resume = (u: Spent) => {
    actions.overlay(null);
    actions.selectProject(project.id);
    actions.resume(u.id, u.title, u.opencode ? "opencode" : undefined);
  };
  return (
    <>
      <div className="spent-projects" role="radiogroup" aria-label="Projeto">
        {projects.map((p) => (
          <button key={p.id} role="radio" aria-checked={p.id === chosen} style={color(p)} onClick={() => setChosen(p.id)}>
            <span>{p.name}</span>
            <b>{all[p.id] ? dollars(total(all[p.id])) : "…"}</b>
          </button>
        ))}
      </div>
      <div className="spent-list" style={color(project)}>
        <h2>{project.name}</h2>
        <p className="sum">{list ? dollars(total(list)) : "Somando"}</p>
        {list && (
          <p>{list.length === 1 ? "1 conversa" : `${list.length} conversas`}, {amount(list.reduce((n, u) => n + u.tokens, 0))} tokens novos e {amount(list.reduce((n, u) => n + u.cached, 0))} do cache</p>
        )}
        <ul>
          {list?.map((u) => (
            <li key={u.id}>
              <button title={u.title} onClick={() => resume(u)}>
                <AgentIcon of={u.opencode ? "opencode" : undefined} />
                <span><strong>{u.title}</strong><small>{[ago(u.modified), u.models.map(modelName).slice(0, 2).join(", "), `${amount(u.tokens)} tokens`].filter(Boolean).join(" · ")}</small></span>
                <b>{dollars(u.cost)}</b>
              </button>
            </li>
          ))}
        </ul>
        {list && !list.length && <p>Nenhuma conversa com custo registrado neste projeto.</p>}
      </div>
    </>
  );
}
