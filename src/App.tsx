import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { type CSSProperties, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { deliver, homeId } from "./deliver";
import { createEclipse } from "./eclipse";
import { Galaxy, usePinch, useTotals } from "./GalaxyView";
import { placePlanets, sizeOf } from "./galaxy";
import { Header } from "./Header";
import { discOf, ringed } from "./stars";
import { ProjectHome, Welcome } from "./Home";
import { leaves } from "./layout";
import { Overlays } from "./Overlays";
import { Panes } from "./Panes";
import { usePulse } from "./pulse";
import { RadioBar } from "./RadioBar";
import { Side } from "./Side";
import { Sidebar } from "./Sidebar";
import { SkyContext, useSky } from "./sky";
import { activity, bodyOf, currentProject, panesOf, currentTab, currentTheme, useStore } from "./store";
import { accentOf, corona } from "./theme";
import { useSpotify } from "./useSpotify";
import { mac } from "./platform";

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
      const id = pane ?? homeId();
      if (payload.type !== "drop") return mark(document.querySelector(pane ? `[data-pane="${pane}"] .composer` : ".home .composer"));
      mark();
      if (payload.paths.length) deliver(id, payload.paths);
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

/** macOS hides the window buttons in full screen, and on Windows they are on the other side, so nothing has to make room for them. */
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

function useVisible() {
  const [visible, setVisible] = useState(!document.hidden);
  useEffect(() => {
    const update = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  return visible;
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
  const body = bodyOf(project);
  const { galaxy, projects, totals } = state;
  // Up there each planet shows its own; anywhere else the sky tells about all of them
  const doing = activity(galaxy && project ? panesOf(project) : state.projects.flatMap((p) => p.tabs.flatMap((t) => leaves(t.root))), state);
  const left = state.sidebar ? SIDEBAR : 0;
  const share = state.side && project ? 1 - state.sideWidth : 1;
  const busy = doing === "working" || doing === "waiting";
  const { moon, rain, clouds, dusk } = useContext(SkyContext);

  const playing = useSpotify().state?.status === "playing";
  const visible = useVisible();
  usePulse(!!state.ambient.pulse && home && visible && playing);

  useLayoutEffect(() => void (show.current = createEclipse(canvas.current!)), []);
  useLayoutEffect(() => {
    const stage = { w: (w - left) * share, h: h - HEADER };
    const disc = discOf(stage.w, stage.h, body);
    const most = Math.max(0, ...projects.map((p) => totals[p.id]?.tokens ?? 0));
    const places = galaxy ? placePlanets(projects.map((p) => sizeOf(totals[p.id]?.tokens ?? 0, most)), stage.w, stage.h) : [];
    const here = places[projects.findIndex((p) => p.id === project?.id)];
    show.current?.({
      id: project?.id ?? "",
      galaxy: galaxy
        ? projects.map((p, i) => {
            const is = activity(panesOf(p), state);
            return { id: p.id, at: { ...places[i], x: left + places[i].x, y: HEADER + places[i].y }, body: bodyOf(p), corona: corona(p.corona), flare: Number(is === "waiting"), energy: Number(is === "working"), rest: Number(is === "done") };
          })
        : null,
      ...(here
        ? { x: left + here.x, y: HEADER + here.y, radius: here.r, light: 1 }
        : home
        ? { x: left + disc.x, y: HEADER + disc.y, radius: disc.r, light: 1 }
        : ringed(body)
          ? { x: left + stage.w * 0.82, y: HEADER + stage.h * 0.13, radius: Math.min(stage.h * 0.2, stage.w * 0.2), light: busy ? 0.42 : 0.3 }
        : { x: left + stage.w * 0.86, y: HEADER + stage.h * 0.1, radius: stage.h * 0.34, light: busy ? 0.36 : 0.24 }),
      corona: corona(project?.corona ?? 0),
      theme,
      body,
      home,
      flare: doing === "waiting" ? 1 : 0,
      energy: doing === "working" ? 1 : 0,
      rest: doing === "done" ? 1 : 0,
      finished: state.finished,
      moon: body === "moon" ? moon : null,
      // Next to text it would only be in the way, and frozen while nothing moves
      ...(home && !galaxy ? { rain, clouds, dusk } : { rain: 0, clouds: 0, dusk: 0 }),
      alive: home || busy,
    });
  }, [w, h, left, home, project?.corona, body, doing, theme, share, state.finished, moon?.angle, moon?.south, rain, clouds, dusk, galaxy, galaxy && projects, galaxy && state.info, galaxy && state.unseen, totals]);
  return <canvas className="eclipse" ref={canvas} aria-hidden />;
}

/** True while the camera flies from the galaxy to a project, whose screen appears as it arrives. */
function useLanding(galaxy: boolean) {
  const [away, setAway] = useState(galaxy);
  useEffect(() => {
    const timer = setTimeout(() => setAway(galaxy), galaxy ? 0 : 1300);
    return () => clearTimeout(timer);
  }, [galaxy]);
  return away && !galaxy;
}

export function App() {
  const state = useStore();
  const project = currentProject(state);
  const tab = currentTab(state);
  const accent = accentOf(corona(project?.corona ?? 0), currentTheme(state));
  const fullscreen = useFullscreen();
  const landing = useLanding(state.galaxy);
  useFileDrop();
  usePinch();
  useTotals();
  const sky = useSky();
  useLayoutEffect(() => document.documentElement.style.setProperty("--accent", accent), [accent]);
  return (
    <SkyContext value={sky}>
    <div className="app" data-sidebar={state.sidebar || undefined} data-fullscreen={fullscreen || !mac || undefined} data-windows={!mac || undefined} style={{ "--sidebar": `${SIDEBAR}px` } as CSSProperties}>
      <Eclipse />
      {state.sidebar && <Sidebar />}
      <main>
        <Header />
        <RadioBar />
        <div className="work" data-landing={landing || undefined}>
          <div className="stage">
            {state.galaxy ? <Galaxy /> : !project ? <Welcome /> : tab ? <Panes key={tab.id} project={project} tab={tab} /> : <ProjectHome key={project.id} project={project} />}
          </div>
          {project && !state.galaxy && <Side project={project} />}
        </div>
      </main>
      <Overlays />
    </div>
    </SkyContext>
  );
}
