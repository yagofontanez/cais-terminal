import { type CSSProperties, useEffect, useState, useSyncExternalStore } from "react";
import type { Chat } from "./chat";
import { chats } from "./chats";
import { AgentIcon, AmbientIcon, CloseIcon, CopiesIcon, GalaxyIcon, MissionsIcon, PlusIcon, SearchIcon, ShellIcon, SidebarIcon, ThemeIcon } from "./icons";
import { leaves, type Pane } from "./layout";
import { Planet } from "./Planet";
import { Player } from "./Player";
import { useSound } from "./sounds";
import { actions, activity, type Activity, bodyOf, panesOf, type Project, currentTheme, paneTitle, useStore } from "./store";
import { accentOf, corona } from "./theme";
import { going } from "./tools";
import { keys, mac } from "./platform";

const LABEL = { waiting: "Precisa de você", working: "Trabalhando", done: "Terminou" };

const Signal = ({ of }: { of: Activity }) =>
  of && <span className="signal" data-is={of} role="img" aria-label={LABEL[of]} title={LABEL[of]} />;

/** A tiny eclipse in a color, to choose it. */
export const Moon = ({ of }: { of: number }) => (
  <span className="moon" style={{ "--c": accentOf(corona(of), currentTheme(useStore())) } as CSSProperties} />
);

const NEVER = () => () => {};
function saying(chat: Chat | undefined): string {
  const last = chat?.items.at(-1);
  if (last?.kind === "tool" && !last.result && !last.stopped) return going(last);
  if (last?.kind === "text" && last.live) return "escrevendo a resposta";
  return chat ? "pensando" : "trabalhando";
}
const since = (at: number | undefined) => {
  const minutes = at ? Math.floor((Date.now() - at) / 60000) : 0;
  return minutes < 1 ? "" : minutes < 60 ? ` há ${minutes} min` : ` há ${Math.floor(minutes / 60)} h`;
};

/** One quiet line about what a conversation is doing. */
function Doing({ pane, is }: { pane: Pane; is: NonNullable<Activity> }) {
  const { changed } = useStore();
  const chat = chats.get(pane.id);
  const now = useSyncExternalStore(chat?.subscribe ?? NEVER, () => saying(chat));
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => document.hidden || tick((n) => n + 1), 20000);
    return () => clearInterval(timer);
  }, []);
  const ago = since(changed[pane.id]);
  return <small className="doing">{is === "working" ? now : is === "waiting" ? `esperando você${ago}` : `terminou${ago}`}</small>;
}

// Heights of the rows, which the thread between them has to know
const ROW = 32;
const TALL = 46;

function Group({ project, index }: { project: Project; index: number }) {
  const state = useStore();
  const current = project.id === state.activeProject;
  const tabs = project.tabs.map((tab) => ({ tab, doing: activity(leaves(tab.root), state) }));
  // Only what asks for attention stays in sight in the other projects
  const shown = current ? tabs : tabs.filter((t) => t.doing);
  let bottom = 0;
  const rows = shown.map((t) => {
    const height = t.doing ? TALL : ROW;
    const middle = bottom + height / 2;
    bottom += height;
    return { ...t, height, path: `M21 -6V${middle - 8}Q21 ${middle} 29 ${middle}` };
  });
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
          <Planet of={project.corona} body={bodyOf(project)} is={activity(panesOf(project), state)} />
          <span className="label">{project.name}</span>
          {shown.length < tabs.length && <small aria-label={tabs.length === 1 ? "1 conversa ou terminal" : `${tabs.length} conversas e terminais`}>{tabs.length}</small>}
          {index < 9 && <kbd>{keys(`⌘${index + 1}`)}</kbd>}
        </button>
        <button className="row-side" aria-label={`Nova conversa em ${project.name}`} title="Nova conversa" onClick={() => actions.home(project.id)}><PlusIcon /></button>
      </div>
      {!!rows.length && (
        <div className="tabs">
          <svg className="thread" aria-hidden><path d={rows.map((r) => r.path).join("")} /></svg>
          {rows.map(({ tab, doing, height }) => {
            const panes = leaves(tab.root);
            const pane = panes.find((p) => p.id === tab.active) ?? panes[0];
            const title = paneTitle(pane, project, state);
            // In a split tab, the line is about who gave the tab its state
            const actor = panes.find((p) => activity([p], state) === doing) ?? pane;
            return (
              <div className="row tab" key={tab.id} data-is={doing || undefined} style={{ height }} onAuxClick={(e) => e.button === 1 && actions.closeTab(tab.id)}>
                <button className="row-main" title={title} aria-current={(current && tab.id === project.activeTab) || undefined} onClick={() => actions.selectTab(tab.id)}>
                  {pane.kind === "claude" ? <AgentIcon of={pane.agent} /> : <ShellIcon />}
                  <span className="label">{title}{doing && <Doing key={actor.id} pane={actor} is={doing} />}</span>
                  {pane.work && <span className="copy-mark" role="img" aria-label="Numa cópia separada" title="Numa cópia separada"><CopiesIcon /></span>}
                  {panes.length > 1 && <small>{panes.length}</small>}
                  <Signal of={doing} />
                </button>
                <button className="row-side" aria-label={`Fechar ${title}`} onClick={() => actions.closeTab(tab.id)}><CloseIcon /></button>
              </div>
            );
          })}
          {rows.map(({ tab, doing, path }) => doing === "working" && <i key={tab.id} className="spark" aria-hidden style={{ offsetPath: `path("${path}")` }} />)}
        </div>
      )}
    </section>
  );
}

export function Sidebar() {
  const { projects, galaxy, run } = useStore();
  const sound = useSound();
  return (
    <aside>
      <div className="top" data-tauri-drag-region>
        <button className="tool" aria-label="Esconder lateral" title={keys("Esconder lateral (⌘B)")} onClick={actions.toggleSidebar}><SidebarIcon /></button>
        <button className="tool" aria-label="Aparência" title={keys("Aparência (⌘,)")} onClick={() => actions.overlay({ type: "appearance" })}><ThemeIcon /></button>
        <button className="tool" aria-label="Ambiente" aria-pressed={!!sound} title={mac ? "Ambiente: sons, letra, céu e agenda" : "Ambiente: sons e céu"} onClick={() => actions.overlay({ type: "ambient" })}><AmbientIcon /></button>
        <button className="tool" aria-label="Missões" aria-pressed={!!run} title={keys("Missões (⌘I)")} onClick={() => actions.overlay({ type: "missions" })}><MissionsIcon /></button>
        {!!projects.length && <button className="tool" aria-label="Galáxia" aria-pressed={galaxy} title={keys("Galáxia: todos os projetos (⌘R)")} onClick={() => actions.galaxy()}><GalaxyIcon /></button>}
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
