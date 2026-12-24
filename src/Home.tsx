import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { useCommands } from "./commands";
import { Composer } from "./Composer";
import { AGENTS } from "./chat";
import { AgentIcon, ClaudeIcon, OpenCodeIcon, ShellIcon } from "./icons";
import { actions, type Project, useStore } from "./store";

export type Conversation = { id: string; title: string; modified: number; agent?: "opencode" };

const relative = new Intl.RelativeTimeFormat("pt-BR", { numeric: "auto" });
export function ago(seconds: number): string {
  const diff = seconds - Date.now() / 1000;
  for (const [unit, size] of [["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]] as const)
    if (-diff >= size) return relative.format(Math.round(diff / size), unit);
  return "agora";
}

/** Null while loading. */
export function useHistory(project: Project | null | undefined) {
  const path = project?.path;
  const trusted = !!project?.trusted;
  const [list, setList] = useState<Conversation[] | null>(null);
  useEffect(() => {
    let current = true;
    const add = (found: Conversation[]) => current && setList((l) => [...(l ?? []), ...found].sort((a, b) => b.modified - a.modified));
    setList(null);
    if (path) {
      void invoke<Conversation[]>("claude_history", { path }).then(add);
      // Slower, since opencode has to start to tell
      void invoke<Conversation[]>("opencode_history", { path, trusted }).then((l) => l.length && add(l.map((c) => ({ ...c, agent: "opencode" }))));
    }
    return () => void (current = false);
  }, [path, trusted]);
  return list;
}

export function Welcome() {
  return (
    <div className="home">
      <h1>Abra um <b>projeto</b></h1>
      <p>Cada um tem suas conversas, seus terminais e sua cor.</p>
      <div className="starts">
        <button className="primary" onClick={() => actions.overlay({ type: "palette" })}>Buscar projeto <kbd>⌘P</kbd></button>
        <button onClick={() => void actions.pickFolder()}>Escolher pasta <kbd>⌘O</kbd></button>
      </div>
    </div>
  );
}

function Start({ project }: { project: Project }) {
  const { overlay, agent } = useStore();
  const opencode = agent === "opencode";
  const [shell, setShell] = useState(false);
  return (
    <Composer
      id={`home-${project.id}`}
      active={!overlay}
      shell={shell}
      label={shell ? "Comando" : `Mensagem para o ${AGENTS[agent]}`}
      sendLabel={shell ? "Abrir terminal" : "Começar conversa"}
      placeholder={shell ? "Comando para rodar neste projeto" : `Peça algo ao ${AGENTS[agent]}, / para atalhos ou ! para o terminal`}
      commands={(open) => useCommands(project.path, open, opencode)}
      onShell={setShell}
      onSend={(draft) => actions.newTab(shell ? "shell" : "claude", opencode && !shell ? { agent } : undefined, draft.text || draft.attachments.length ? draft : undefined)}
    >
      <div className="modes" role="radiogroup" aria-label="Abrir em">
        <button type="button" role="radio" aria-checked={!shell && !opencode} onClick={() => (setShell(false), actions.setAgent("claude"))}><ClaudeIcon /> Claude</button>
        <button type="button" role="radio" aria-checked={!shell && opencode} onClick={() => (setShell(false), actions.setAgent("opencode"))}><OpenCodeIcon /> opencode</button>
        <button type="button" role="radio" aria-checked={shell} onClick={() => setShell(true)}><ShellIcon /> Terminal</button>
      </div>
      <span className="where">{project.path.replace(/^\/Users\/[^/]+/, "~")}</span>
    </Composer>
  );
}

export function ProjectHome({ project }: { project: Project }) {
  const history = useHistory(project);
  return (
    <div className="home">
      <h1>O que vamos fazer em <b>{project.name}</b>?</h1>
      <Start project={project} />
      {!!history?.length && (
        <section className="recent" aria-label="Continuar uma conversa">
          {history.slice(0, 3).map((c) => (
            <button key={c.id} onClick={() => actions.resume(c.id, c.title, c.agent)}>
              <AgentIcon of={c.agent} />
              <span>{c.title}</span>
              <time>{ago(c.modified)}</time>
            </button>
          ))}
        </section>
      )}
    </div>
  );
}
