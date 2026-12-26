import { openUrl } from "@tauri-apps/plugin-opener";
import { useMeeting } from "./agenda";
import { AGENTS } from "./chat";
import { moving, useDeploys } from "./deploys";
import { BranchIcon, CallIcon, ChatIcon, ClaudeIcon, CopiesIcon, DeployIcon, GlobeIcon, HistoryIcon, ShellIcon, SidebarIcon, SplitIcon } from "./icons";
import { isChat } from "./layout";
import { actions, agentOf, currentPane, currentProject, paneTitle, type Project, rootOf, useStore } from "./store";

const DEPLOY = { building: "Publicando", queued: "Na fila", ready: "No ar", error: "Deploy falhou", canceled: "Deploy cancelado" };

function Deploy({ project }: { project: Project }) {
  const deploys = useDeploys(project);
  const last = deploys?.list?.[0];
  if (!last) return null;
  const label = DEPLOY[last.state];
  return (
    <button className="deploy" data-state={last.state} aria-label={`Vercel: ${label}`} title={`Vercel: ${label.toLowerCase()}${last.message ? `, ${last.message}` : ""}`} onClick={() => actions.overlay({ type: "deploys" })}>
      {moving(last) ? <span className="signal" data-is="working" /> : <DeployIcon />}
      {last.state !== "ready" && last.state !== "canceled" && <span>{label}</span>}
    </button>
  );
}

function Agenda() {
  const next = useMeeting();
  if (!next) return null;
  const { meeting, when, near } = next;
  return (
    <div className="meeting" data-near={near || undefined} title={`${meeting.title} ${when}`}>
      <strong>{meeting.title}</strong>
      <time>{when}</time>
      {meeting.link && <button onClick={() => void openUrl(meeting.link!)}><CallIcon /> Entrar</button>}
    </div>
  );
}

export function Header() {
  const state = useStore();
  const project = currentProject(state);
  const pane = currentPane(state);
  const branch = project && state.branches[rootOf(pane, project)];
  const toggle = pane && isChat(pane) ? `Abrir no terminal do ${AGENTS[agentOf(pane)]}` : "Voltar para a conversa";
  return (
    <header data-tauri-drag-region>
      {!state.sidebar && <button className="tool" aria-label="Mostrar lateral" title="Mostrar lateral (⌘B)" onClick={actions.toggleSidebar}><SidebarIcon /></button>}
      {project && (
        <>
          <div className="crumbs" data-tauri-drag-region>
            <button onClick={() => actions.home()}>{project.name}</button>
            <span aria-hidden>/</span>
            <strong>{pane ? paneTitle(pane, project, state) : "Nova conversa"}</strong>
          </div>
          <Agenda />
          <Deploy project={project} />
          {branch && (
            <button className="branch" data-copy={!!pane?.work || undefined} aria-pressed={state.side === "review"} title={pane?.work ? "Revisar e juntar esta cópia (⌘G)" : "Revisar mudanças (⌘G)"} onClick={() => actions.side("review")}>
              {pane?.work ? <CopiesIcon /> : <BranchIcon />} <span>{pane?.work ? branch.replace(/^cais\//, "") : branch}</span>
              {state.changes > 0 && <b aria-label={state.changes === 1 ? "1 arquivo alterado" : `${state.changes} arquivos alterados`}>{state.changes}</b>}
            </button>
          )}
          <div className="tools">
            {pane?.kind === "claude" && (
              <button className="tool" aria-label={toggle} title={toggle} onClick={() => actions.toggleView()}><ChatIcon /></button>
            )}
            <button className="tool" aria-label="Prévia do site" title="Prévia do site (⌘E)" aria-pressed={state.side === "preview"} onClick={() => actions.side("preview")}><GlobeIcon /></button>
            <button className="tool" aria-label="Nova conversa" title="Nova conversa (⌘N)" onClick={() => actions.home()}><ClaudeIcon /></button>
            <button className="tool" aria-label="Novo terminal" title="Novo terminal (⌘T)" onClick={() => actions.newTab("shell")}><ShellIcon /></button>
            <button className="tool" aria-label="Dividir" title="Dividir (⌘D)" onClick={() => actions.split("row")}><SplitIcon /></button>
            <button className="tool" aria-label="Conversas anteriores" title="Conversas anteriores (⌘Y)" onClick={() => actions.overlay({ type: "history" })}><HistoryIcon /></button>
          </div>
        </>
      )}
      {!project && <><span className="grow" data-tauri-drag-region /><Agenda /></>}
      {state.update !== "none" && (
        <button className="update" disabled={state.update === "installing"} title="Instalar a versão nova e reabrir o Cais" onClick={actions.update}>
          {state.update === "installing" ? "Atualizando" : "Atualizar"}
        </button>
      )}
    </header>
  );
}
