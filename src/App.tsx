import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react";
import { quote } from "./attachments";
import { drops } from "./Composer";
import { createEclipse } from "./eclipse";
import { Header } from "./Header";
import { ProjectHome, Welcome } from "./Home";
import { leaves } from "./layout";
import { Overlays } from "./Overlays";
import { Panes } from "./Panes";
import { Sidebar } from "./Sidebar";
import { activity, currentProject, currentTab, currentTheme, useStore } from "./store";
import { terminals } from "./term";
import { accentOf, corona } from "./theme";

/** Files dropped on a conversation or the start screen are attached; on a terminal, typed as paths. */
function useFileDrop() {
  useEffect(() => {
    const mark = (target?: Element | null) => {
      for (const el of document.querySelectorAll("[data-dropping]")) if (el !== target) el.removeAttribute("data-dropping");
      target?.setAttribute("data-dropping", "");
    };
    const stop = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type === "leave") return mark();
      const { x, y } = payload.position.toLogical(window.devicePixelRatio);
      const pane = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-pane]")?.dataset.pane ?? currentTab()?.active;
      const id = pane ?? `home-${currentProject()?.id}`;
      if (payload.type !== "drop") return mark(document.querySelector(pane ? `[data-pane="${pane}"] .composer` : ".home .composer"));
      mark();
      if (!payload.paths.length) return;
      const attach = drops.get(id);
      if (attach) return attach(payload.paths);
      const target = terminals.get(id);
      target?.term.paste(`${payload.paths.map(quote).join(" ")} `);
      target?.term.focus();
    });
    return () => void stop.then((f) => f());
  }, []);
}

function useWindowSize() {
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const update = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return size;
}

/** macOS hides the window buttons in full screen, so nothing has to make room for them. */
function useFullscreen() {
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    let timer = 0;
    const check = () => void getCurrentWindow().isFullscreen().then(setFullscreen);
    const update = () => {
      check();
      // The state can settle only after the last resize of the transition
      clearTimeout(timer);
      timer = window.setTimeout(check, 400);
    };
    update();
    window.addEventListener("resize", update);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", update);
    };
  }, []);
  return fullscreen;
}

export const SIDEBAR = 264;
const HEADER = 52;

function Eclipse() {
  const state = useStore();
  const canvas = useRef<HTMLCanvasElement>(null);
  const show = useRef<ReturnType<typeof createEclipse>>(null);
  const { w, h } = useWindowSize();
  const project = currentProject(state);
  const home = !currentTab(state);
  const theme = currentTheme(state);
  const doing = activity(state.projects.flatMap((p) => p.tabs.flatMap((t) => leaves(t.root))), state);
  const left = state.sidebar ? SIDEBAR : 0;

  useLayoutEffect(() => void (show.current = createEclipse(canvas.current!)), []);
  useLayoutEffect(() => {
    const stage = { w: w - left, h: h - HEADER };
    show.current?.({
      ...(home
        ? { x: left + stage.w / 2, y: HEADER + stage.h * 0.44, radius: Math.min(stage.h * 0.37, stage.w * 0.36), light: 1 }
        : { x: left + stage.w * 0.86, y: HEADER + stage.h * 0.1, radius: stage.h * 0.34, light: 0.24 }),
      corona: corona(project?.corona ?? 0),
      theme,
      flare: doing === "waiting" ? 1 : 0,
      energy: doing === "working" ? 1 : 0,
      alive: home || doing === "working" || doing === "waiting",
    });
  }, [w, h, left, home, project?.corona, doing, theme]);
  return <canvas className="eclipse" ref={canvas} aria-hidden />;
}

export function App() {
  const state = useStore();
  const project = currentProject(state);
  const tab = currentTab(state);
  const accent = accentOf(corona(project?.corona ?? 0), currentTheme(state));
  const fullscreen = useFullscreen();
  useFileDrop();
  useLayoutEffect(() => document.documentElement.style.setProperty("--accent", accent), [accent]);
  return (
    <div className="app" data-sidebar={state.sidebar || undefined} data-fullscreen={fullscreen || undefined} style={{ "--sidebar": `${SIDEBAR}px` } as CSSProperties}>
      <Eclipse />
      {state.sidebar && <Sidebar />}
      <main>
        <Header />
        <div className="stage">
          {!project ? <Welcome /> : tab ? <Panes key={tab.id} project={project} tab={tab} /> : <ProjectHome key={project.id} project={project} />}
        </div>
      </main>
      <Overlays />
    </div>
  );
}
