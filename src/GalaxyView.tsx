import { invoke } from "@tauri-apps/api/core";
import { type CSSProperties, useEffect, useLayoutEffect, useRef } from "react";
import { ago } from "./Home";
import { amount } from "./money";
import { mac } from "./platform";
import { planets } from "./stars";
import { townZoom } from "./TownView";
import { actions, activity, currentProject, currentTab, currentTheme, getState, panesOf, type Project, type Total, useStore } from "./store";
import { accentOf, corona } from "./theme";

/** How much each project was used, copies included. Read in the background, one at a time, before anyone asks to see it. */
export function useTotals() {
  const { ready, finished, projects } = useStore();
  const ids = projects.map((p) => p.id).join();
  useEffect(() => {
    if (!ready) return;
    let gone = false;
    const timer = setTimeout(async () => {
      const fresh: Record<string, Total> = {};
      for (const { id, path, tasks = [] } of getState().projects) {
        for (const each of [path, ...tasks.map((t) => t.path)]) {
          const total = await invoke<Total | null>("usage_total", { path: each }).catch(() => null);
          if (gone) return;
          const sum = fresh[id];
          if (total) fresh[id] = sum ? { cost: sum.cost + total.cost, tokens: sum.tokens + total.tokens, conversations: sum.conversations + total.conversations, modified: Math.max(sum.modified, total.modified) } : total;
        }
      }
      // Together, so the planets find their places once
      actions.setTotals(fresh);
    }, Object.keys(getState().totals).length ? 2500 : 900);
    return () => ((gone = true), clearTimeout(timer));
  }, [ready, finished, ids]);
}

type Gesture = UIEvent & { scale: number };
/** Two fingers apart or together go in and out: the galaxy, the project under the pointer, and its city. */
export function usePinch() {
  useEffect(() => {
    let done = false;
    let grown = 0;
    let last = 0;
    let over: Element | null = null;
    let before = 1;
    const zoom = (scale: number) => {
      const { galaxy, town, overlay } = getState();
      if (done || overlay) return;
      if (town) {
        const farther = townZoom.by?.(before / scale) ?? true;
        before = scale;
        if (!farther && scale < 0.72) (done = true), actions.town(false);
        return;
      }
      if (!galaxy && scale > 1.35 && currentProject() && !currentTab()) return (done = true), actions.town(true);
      if (!galaxy && scale < 0.72) (done = true), actions.galaxy(true);
      if (!galaxy || scale < 1.35) return;
      done = true;
      const id = over?.closest<HTMLElement>("[data-project]")?.dataset.project;
      if (id) actions.selectProject(id);
      else actions.galaxy(false);
    };
    const point = (e: PointerEvent) => void (over = e.target as Element);
    const begin = (e: Event) => (e.preventDefault(), (done = false), (before = 1));
    const change = (e: Event) => (e.preventDefault(), zoom((e as Gesture).scale));
    // Elsewhere a pinch arrives as the wheel with Ctrl
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey || (e.target as Element).closest?.("dialog, .terminal")) return;
      e.preventDefault();
      if (e.timeStamp - last > 350) (grown = 0), (done = false), (before = 1);
      last = e.timeStamp;
      grown -= e.deltaY;
      zoom(Math.exp(grown / 150));
    };
    window.addEventListener("pointermove", point, { passive: true });
    if (mac) {
      window.addEventListener("gesturestart", begin);
      window.addEventListener("gesturechange", change);
    } else window.addEventListener("wheel", wheel, { passive: false });
    return () => {
      window.removeEventListener("pointermove", point);
      window.removeEventListener("gesturestart", begin);
      window.removeEventListener("gesturechange", change);
      window.removeEventListener("wheel", wheel);
    };
  }, []);
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What it is doing now or, with nothing going on, how much it was used. */
function says(project: Project, total?: Total) {
  const { info } = getState();
  const doing = panesOf(project).map((p) => activity([p]));
  const count = (is: string) => doing.filter((d) => d === is).length;
  const [waiting, working, done] = [count("waiting"), count("working"), count("done")];
  if (waiting) return `${plural(waiting, "conversa espera", "conversas esperam")} você`;
  if (working) return `${working} trabalhando`;
  if (done) return plural(done, "terminou", "terminaram");
  if (!total?.conversations) return panesOf(project).some((p) => info[p.id]?.busy) ? "terminal rodando" : "nenhuma conversa ainda";
  return `${amount(total.tokens)} tokens, ${ago(total.modified)}`;
}

/** Every project as a planet, larger the more it was used. The scene draws them; here are their names and where to click. */
export function Galaxy() {
  const state = useStore();
  const { totals } = state;
  const theme = currentTheme(state);
  const layer = useRef<HTMLDivElement>(null);
  const spots = useRef(new Map<string, HTMLButtonElement>());
  useLayoutEffect(() => {
    let frame = 0;
    const place = { x: 0, y: 0 };
    const read = () => {
      const { left, top } = layer.current!.getBoundingClientRect();
      Object.assign(place, { x: left, y: top });
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(layer.current!);
    const move = () => {
      frame = requestAnimationFrame(move);
      for (const [id, el] of spots.current) {
        const at = planets.get(id);
        if (!at) continue;
        el.style.transform = `translate(${at.x - place.x}px, ${at.y - place.y}px)`;
        el.style.setProperty("--r", `${at.r}px`);
      }
    };
    move();
    spots.current.get(getState().activeProject ?? "")?.focus({ preventScroll: true });
    return () => (cancelAnimationFrame(frame), observer.disconnect());
  }, []);
  return (
    <div className="galaxy" ref={layer} role="group" aria-label="Todos os projetos">
      {state.projects.map((p) => (
        <button
          key={p.id}
          ref={(el) => {
            if (el) spots.current.set(p.id, el);
            else spots.current.delete(p.id);
          }}
          data-project={p.id}
          data-is={activity(panesOf(p), state) ?? undefined}
          aria-current={p.id === state.activeProject || undefined}
          style={{ "--c": accentOf(corona(p.corona), theme) } as CSSProperties}
          onClick={() => actions.selectProject(p.id)}
        >
          <span><strong>{p.name}</strong><small>{says(p, totals[p.id])}</small></span>
        </button>
      ))}
    </div>
  );
}
