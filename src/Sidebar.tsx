import type { CSSProperties } from "react";
import { AgentIcon, AmbientIcon, CloseIcon, CopiesIcon, PlusIcon, SearchIcon, ShellIcon, SidebarIcon, ThemeIcon } from "./icons";
import { leaves } from "./layout";
import { Player } from "./Player";
import { useSound } from "./sounds";
import { actions, activity, type Activity, type Project, currentTheme, paneTitle, useStore } from "./store";
import { accentOf, corona } from "./theme";
import { keys, mac } from "./platform";

const LABEL = { waiting: "Precisa de você", working: "Trabalhando", done: "Terminou" };

const Signal = ({ of }: { of: Activity }) =>
  of && <span className="signal" data-is={of} role="img" aria-label={LABEL[of]} title={LABEL[of]} />;

/** A tiny eclipse in the project's color. */
export const Moon = ({ of }: { of: number }) => (
  <span className="moon" style={{ "--c": accentOf(corona(of), currentTheme(useStore())) } as CSSProperties} />
);

function Group({ project, index }: { project: Project; index: number }) {
  const state = useStore();
  const current = project.id === state.activeProject;
  return (
    <section
      className="group"
      data-current={current || undefined}
      style={{ "--c": accentOf(corona(project.corona), currentTheme(state)) } as CSSProperties}
      onContextMenu={(e) => {
        e.preventDefault();
        actions.overlay({ type: "menu", project: project.id, x: e.clientX, y: e.clientY });
      }}
    >
      <div className="row project">
        <button className="row-main" title={project.path} aria-current={(current && !project.activeTab) || undefined} onClick={() => actions.selectProject(project.id)}>
          <Moon of={project.corona} />
          <span className="label">{project.name}</span>
          {index < 9 && <kbd>{keys(`⌘${index + 1}`)}</kbd>}
        </button>
        <button className="row-side" aria-label={`Nova conversa em ${project.name}`} title="Nova conversa" onClick={() => actions.home(project.id)}><PlusIcon /></button>
      </div>
      {project.tabs.map((tab) => {
        const panes = leaves(tab.root);
        const pane = panes.find((p) => p.id === tab.active) ?? panes[0];
        const title = paneTitle(pane, project, state);
        const doing = activity(panes, state);
        return (
          <div className="row tab" key={tab.id} data-is={doing || undefined} onAuxClick={(e) => e.button === 1 && actions.closeTab(tab.id)}>
            <button className="row-main" title={title} aria-current={(current && tab.id === project.activeTab) || undefined} onClick={() => actions.selectTab(tab.id)}>
              {pane.kind === "claude" ? <AgentIcon of={pane.agent} /> : <ShellIcon />}
              <span className="label">{title}</span>
              {pane.work && <span className="copy-mark" role="img" aria-label="Numa cópia separada" title="Numa cópia separada"><CopiesIcon /></span>}
              {panes.length > 1 && <small>{panes.length}</small>}
              <Signal of={doing} />
            </button>
            <button className="row-side" aria-label={`Fechar ${title}`} onClick={() => actions.closeTab(tab.id)}><CloseIcon /></button>
          </div>
        );
      })}
    </section>
  );
}

export function Sidebar() {
  const { projects } = useStore();
  const sound = useSound();
  return (
    <aside>
      <div className="top" data-tauri-drag-region>
        <button className="tool" aria-label="Esconder lateral" title={keys("Esconder lateral (⌘B)")} onClick={actions.toggleSidebar}><SidebarIcon /></button>
        <button className="tool" aria-label="Aparência" title={keys("Aparência (⌘,)")} onClick={() => actions.overlay({ type: "appearance" })}><ThemeIcon /></button>
        <button className="tool" aria-label="Ambiente" aria-pressed={!!sound} title={mac ? "Ambiente: sons, letra, céu e agenda" : "Ambiente: sons e céu"} onClick={() => actions.overlay({ type: "ambient" })}><AmbientIcon /></button>
      </div>
      <button className="search" onClick={() => actions.overlay({ type: "palette" })}><SearchIcon /> {mac ? "Buscar projeto ou ação" : "Buscar projeto"} <kbd>{keys("⌘P")}</kbd></button>
      <nav aria-label="Projetos">
        {projects.map((project, i) => <Group key={project.id} project={project} index={i} />)}
        {!projects.length && <p>Seus projetos aparecem aqui.</p>}
      </nav>
      {mac && <Player />}
    </aside>
  );
}
