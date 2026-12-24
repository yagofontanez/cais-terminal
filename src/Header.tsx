import { BranchIcon, ClaudeIcon, HistoryIcon, ShellIcon, SidebarIcon, SplitIcon } from "./icons";
import { leaves } from "./layout";
import { actions, currentProject, currentTab, paneTitle, useStore } from "./store";

export function Header() {
  const state = useStore();
  const project = currentProject(state);
  const tab = currentTab(state);
  const pane = tab && leaves(tab.root).find((p) => p.id === tab.active);
  const branch = project && state.branches[project.path];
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
          {branch && <span className="branch"><BranchIcon /> {branch}</span>}
          <div className="tools">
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
