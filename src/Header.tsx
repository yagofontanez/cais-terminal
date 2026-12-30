import { getCurrentWindow } from "@tauri-apps/api/window";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useMeeting } from "./agenda";
import { AGENTS } from "./chat";
import { moving, useDeploys } from "./deploys";
import { BranchIcon, CallIcon, ChatIcon, ClaudeIcon, CloseIcon, CopiesIcon, DeployIcon, DatabaseIcon, GlobeIcon, HistoryIcon, MissionsIcon, MaximizeIcon, MinimizeIcon, ShellIcon, SidebarIcon, SplitIcon, TownIcon } from "./icons";
import { isChat } from "./layout";
import { dollars } from "./money";
import { actions, agentOf, currentPane, currentProject, paneTitle, type Project, rootOf, useStore } from "./store";
import { keys, mac } from "./platform";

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

/** How the missions are going, while agents take them. */
function Run() {
  const { run, missions, info } = useStore();
  if (!run) return null;
  const left = missions.filter((m) => m.state === "queued" || m.state === "working");
  const waiting = left.some((m) => m.state === "working" && m.pane && info[m.pane]?.status === "waiting");
  const over = run.done + run.failed;
  const total = over + left.length;
  return (
    <button className="run" title={keys("Missões (⌘I)")} aria-label={`Missões: ${over} de ${total}, ${dollars(run.spent)} de ${dollars(run.limit)}`} onClick={() => actions.overlay({ type: "missions" })}>
      {waiting ? <span className="signal" data-is="waiting" /> : run.until ? <MissionsIcon /> : <span className="signal" data-is="working" />}
      <span>{over}/{total}</span> <small>{dollars(run.spent)}</small>
    </button>
  );
}

/** Drawn here, because the header takes the place of the title bar of Windows. */
function WindowButtons() {
  const window = getCurrentWindow();
  return (
    <div className="window-buttons">
      <button aria-label="Minimizar" title="Minimizar" onClick={() => void window.minimize()}><MinimizeIcon /></button>
      <button aria-label="Maximizar ou restaurar" title="Maximizar ou restaurar" onClick={() => void window.toggleMaximize()}><MaximizeIcon /></button>
      <button className="close" aria-label="Fechar o Cais" title="Fechar o Cais" onClick={() => void window.close()}><CloseIcon /></button>
    </div>
  );
}

export function Header() {
  const state = useStore();
  const project = currentProject(state);
  const pane = currentPane(state);
  const branch = project && state.branches[rootOf(pane, project)];
  const away = state.galaxy || !!state.town;
  const toggle = pane && isChat(pane) ? `Abrir no terminal do ${AGENTS[agentOf(pane)]}` : "Voltar para a conversa";
  return (
    <header data-tauri-drag-region>
      {!state.sidebar && <button className="tool" aria-label="Mostrar lateral" title={keys("Mostrar lateral (⌘B)")} onClick={actions.toggleSidebar}><SidebarIcon /></button>}
      {project && (
        <>
          <div className="crumbs" data-tauri-drag-region>
            <button onClick={() => actions.home()}>{project.name}</button>
            <span aria-hidden>/</span>
            <strong>{state.galaxy ? "Galáxia" : state.town ? "Cidade do código" : pane ? paneTitle(pane, project, state) : "Nova conversa"}</strong>
          </div>
          <Agenda />
          <Run />
          {!away && <Deploy project={project} />}
          {branch && !away && (
            <button className="branch" data-copy={!!pane?.work || undefined} aria-pressed={state.side === "review"} title={pane?.work ? keys("Revisar e juntar esta cópia (⌘G)") : keys("Revisar mudanças (⌘G)")} onClick={() => actions.side("review")}>
              {pane?.work ? <CopiesIcon /> : <BranchIcon />} <span>{pane?.work ? branch.replace(/^cais\//, "") : branch}</span>
              {state.changes > 0 && <b aria-label={state.changes === 1 ? "1 arquivo alterado" : `${state.changes} arquivos alterados`}>{state.changes}</b>}
            </button>
          )}
          {!state.galaxy && <div className="tools">
            <button className="tool" aria-label="Cidade do código" title={keys("Cidade do código (⌘.)")} aria-pressed={!!state.town} onClick={() => actions.town()}><TownIcon /></button>
            {!away && <>
            {pane?.kind === "claude" && (
              <button className="tool" aria-label={toggle} title={toggle} onClick={() => actions.toggleView()}><ChatIcon /></button>
            )}
            <button className="tool" aria-label="Prévia do site" title={keys("Prévia do site (⌘E)")} aria-pressed={state.side === "preview"} onClick={() => actions.side("preview")}><GlobeIcon /></button>
            <button className="tool" aria-label="Banco de dados" title="Banco de dados do projeto" aria-pressed={state.side === "data"} onClick={() => actions.side("data")}><DatabaseIcon /></button>
            <button className="tool" aria-label="Nova conversa" title={keys("Nova conversa (⌘N)")} onClick={() => actions.home()}><ClaudeIcon /></button>
            <button className="tool" aria-label="Novo terminal" title={keys("Novo terminal (⌘T)")} onClick={() => actions.newTab("shell")}><ShellIcon /></button>
            <button className="tool" aria-label="Dividir" title={keys("Dividir (⌘D)")} onClick={() => actions.split("row")}><SplitIcon /></button>
            <button className="tool" aria-label="Conversas anteriores" title={keys("Conversas anteriores (⌘Y)")} onClick={() => actions.overlay({ type: "history" })}><HistoryIcon /></button>
            </>}
          </div>}
        </>
      )}
      {!project && <><span className="grow" data-tauri-drag-region /><Agenda /></>}
      {state.update !== "none" && (
        <button className="update" disabled={state.update === "installing"} title="Instalar a versão nova e reabrir o Cais" onClick={actions.update}>
          {state.update === "installing" ? "Atualizando" : "Atualizar"}
        </button>
      )}
      {!mac && <WindowButtons />}
    </header>
  );
}
