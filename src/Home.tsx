import { invoke } from "@tauri-apps/api/core";
import { type ReactNode, useContext, useEffect, useState } from "react";
import { useCommands } from "./commands";
import { Composer, giveBack } from "./Composer";
import { AGENTS } from "./chat";
import { AgentIcon, ClaudeIcon, CloseIcon, CopiesIcon, OpenCodeIcon, ShellIcon } from "./icons";
import type { Work } from "./layout";
import { SkyContext } from "./sky";
import { actions, idleTasks, type Project, useStore } from "./store";
import { Verse } from "./Verse";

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
      <Verse />
      <h1>Abra um <b>projeto</b></h1>
      <p>Cada um tem suas conversas, seus terminais e sua cor.</p>
      <div className="starts">
        <button className="primary" onClick={() => actions.overlay({ type: "palette" })}>Buscar projeto <kbd>⌘P</kbd></button>
        <button onClick={() => void actions.pickFolder()}>Escolher pasta <kbd>⌘O</kbd></button>
      </div>
      <Caption />
    </div>
  );
}

function Start({ project }: { project: Project }) {
  const { overlay, agent, branches } = useStore();
  const opencode = agent === "opencode";
  const [shell, setShell] = useState(false);
  const [apart, setApart] = useState(false);
  const [copying, setCopying] = useState(false);
  const id = `home-${project.id}`;
  const branch = branches[project.path];
  const separate = apart && !shell && !!branch;
  return (
    <Composer
      id={id}
      busy={copying}
      active={!overlay}
      shell={shell}
      label={shell ? "Comando" : `Mensagem para o ${AGENTS[agent]}`}
      sendLabel={shell ? "Abrir terminal" : "Começar conversa"}
      placeholder={shell ? "Comando para rodar neste projeto" : `Peça algo ao ${AGENTS[agent]}, / para atalhos ou ! para o terminal`}
      commands={(open) => useCommands(project.path, open, opencode)}
      onShell={setShell}
      onSend={(draft) => {
        const extra = opencode && !shell ? { agent } : {};
        const said = draft.text || draft.attachments.length ? draft : undefined;
        if (!separate) return actions.newTab(shell ? "shell" : "claude", extra, said);
        // The copy is named after the request
        if (!said) return;
        setCopying(true);
        const name = draft.text.split("\n")[0].slice(0, 80) || draft.attachments[0].name;
        actions.newWork(project, name, extra, draft).catch((error) => {
          giveBack(id, draft);
          actions.overlay({ type: "confirm", title: "A cópia não foi criada", body: String(error), action: "Entendi", notice: true, run: () => {} });
        }).finally(() => setCopying(false));
      }}
    >
      <div className="modes" role="radiogroup" aria-label="Abrir em">
        <button type="button" role="radio" aria-checked={!shell && !opencode} onClick={() => (setShell(false), actions.setAgent("claude"))}><ClaudeIcon /> Claude</button>
        <button type="button" role="radio" aria-checked={!shell && opencode} onClick={() => (setShell(false), actions.setAgent("opencode"))}><OpenCodeIcon /> opencode</button>
        <button type="button" role="radio" aria-checked={shell} onClick={() => setShell(true)}><ShellIcon /> Terminal</button>
      </div>
      {branch && !shell && (
        <button type="button" className="apart" role="switch" aria-checked={separate} title={`O agente trabalha numa cópia do projeto, a partir do último commit de ${branch}. No fim você revisa e junta.`} onClick={() => setApart(!apart)}>
          <CopiesIcon /> <span>Cópia separada</span>
        </button>
      )}
      <span className="where" role={copying ? "status" : undefined}>{copying ? "Criando a cópia" : separate ? `a partir de ${branch}` : project.path.replace(/^\/Users\/[^/]+/, "~")}</span>
    </Composer>
  );
}

type Left = Work & { changes: number; commits: number };
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What is still in the copies nobody has open. */
function useLeft(project: Project) {
  const [left, setLeft] = useState<Record<string, Left>>({});
  const count = project.tasks?.length ?? 0;
  useEffect(() => {
    let gone = false;
    void invoke<Left[]>("work_list", { path: project.path }).then((found) => {
      if (gone) return;
      setLeft(Object.fromEntries(found.map((l) => [l.path, l])));
      actions.foundWork(project.id, found);
    });
    return () => void (gone = true);
  }, [project.id, project.path, count]);
  return left;
}

function Copies({ project }: { project: Project }) {
  const left = useLeft(project);
  // One that is being removed, or was deleted by hand, is not in the list git gives
  const tasks = idleTasks(project).filter((t) => left[t.path]);
  if (!tasks.length) return null;
  return (
    <section className="recent copies" aria-label="Cópias para juntar">
      {tasks.map((t) => {
        const { changes, commits } = left[t.path];
        const what: ReactNode = changes ? plural(changes, "arquivo mudado", "arquivos mudados") : commits ? plural(commits, "commit para juntar", "commits para juntar") : "nada para juntar";
        return (
          <div key={t.path}>
            <button title={t.branch} onClick={() => actions.openWork(t)}>
              <CopiesIcon />
              <span>{t.title ?? t.branch.replace(/^cais\//, "")}</span>
              <time>{what}</time>
            </button>
            <button className="tool" aria-label={`Descartar ${t.title ?? t.branch}`} title="Descartar cópia" onClick={() => actions.closeWork(project, t, true)}><CloseIcon /></button>
          </div>
        );
      })}
    </section>
  );
}

export function Caption() {
  const { says } = useContext(SkyContext);
  return says ? <button className="says" title="Céu, sons e letra" onClick={() => actions.overlay({ type: "ambient" })}>{says}</button> : null;
}

export function ProjectHome({ project }: { project: Project }) {
  const history = useHistory(project);
  return (
    <div className="home">
      <Verse />
      <h1>O que vamos fazer em <b>{project.name}</b>?</h1>
      <Start project={project} />
      <Copies project={project} />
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
      <Caption />
    </div>
  );
}
