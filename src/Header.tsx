import { AGENTS } from "./chat";
import { BranchIcon, ChatIcon, ClaudeIcon, GlobeIcon, HistoryIcon, ShellIcon, SidebarIcon, SplitIcon } from "./icons";
import { isChat, leaves } from "./layout";
import { actions, agentOf, currentProject, currentTab, paneTitle, useStore } from "./store";

export function Header() {
  const state = useStore();
  const project = currentProject(state);
  const tab = currentTab(state);
  const pane = tab && leaves(tab.root).find((p) => p.id === tab.active);
  const branch = project && state.branches[project.path];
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
          {branch && (
            <button className="branch" aria-pressed={state.side === "review"} title="Revisar mudanças (⌘G)" onClick={() => actions.side("review")}>
              <BranchIcon /> <span>{branch}</span>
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
      {state.update !== "none" && (
        <button className="update" disabled={state.update === "installing"} title="Instalar a versão nova e reabrir o Cais" onClick={actions.update}>
          {state.update === "installing" ? "Atualizando" : "Atualizar"}
        </button>
      )}
    </header>
  );
}
