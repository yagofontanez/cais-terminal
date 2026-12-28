import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { discOf, laneOf, linkStars, parkOf, placeStars, type Point, startOf } from "./stars";
import { ago, type Conversation } from "./Home";
import { actions, activity, currentTheme, paneTitle, panesOf, type Project, useStore } from "./store";
import { accentOf, corona } from "./theme";

const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
const SAYS = { waiting: "esperando você", working: "trabalhando", done: "terminou" };

type Tip = Point & { title: string; about: string; left: boolean };

/** Every open conversation goes around the moon, and the past ones of this project are its constellation. */
export function Heavens({ project, history }: { project: Project; history: Conversation[] | null }) {
  const state = useStore();
  const theme = currentTheme(state);
  const layer = useRef<HTMLDivElement>(null);
  const [{ w, h }, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const read = () => setSize({ w: layer.current!.clientWidth, h: layer.current!.clientHeight });
    read();
    const observer = new ResizeObserver(read);
    observer.observe(layer.current!);
    return () => observer.disconnect();
  }, []);

  const places = useMemo(() => placeStars((history ?? []).map((c) => c.id), w, h), [history, w, h]);
  const links = useMemo(() => linkStars([...places.values()], discOf(w, h)), [places, w, h]);
  const [tip, setTip] = useState<Tip | null>(null);

  const bodies = state.projects.flatMap((p) => panesOf(p).filter((pane) => pane.kind === "claude").map((pane) => ({ project: p, pane, doing: activity([pane], state) })));
  const waiting = bodies.filter((b) => b.doing === "waiting").map((b) => b.pane.id);

  // Positions change on every frame, so they live outside of React
  const dots = useRef(new Map<string, HTMLButtonElement>());
  const orbits = useRef(new Map<string, { angle: number; lane: number; at: Point }>());
  const held = useRef<string | null>(null);
  const latest = useRef({ bodies, waiting, w, h });
  latest.current = { bodies, waiting, w, h };
  const some = bodies.length > 0;
  /** Moves everything `dt` seconds ahead; `settled` skips the way there. */
  const step = (dt: number, settled: boolean) => {
    const { bodies, waiting, w, h } = latest.current;
    const disc = discOf(w, h);
    bodies.forEach(({ pane, doing }, i) => {
      const el = dots.current.get(pane.id);
      if (!el) return;
      let orbit = orbits.current.get(pane.id);
      if (!orbit) orbits.current.set(pane.id, (orbit = { angle: startOf(i), lane: laneOf(i), at: disc }));
      const near = settled ? 1 : 1 - Math.exp(-dt * 2.2);
      const spot = waiting.indexOf(pane.id);
      if (spot >= 0) {
        const way = parkOf(spot, waiting.length) - orbit.angle;
        orbit.angle += Math.atan2(Math.sin(way), Math.cos(way)) * near;
      } else if (held.current !== pane.id) orbit.angle += dt * (doing === "working" ? 0.3 : 0.035);
      orbit.lane += ((spot >= 0 ? laneOf(0) : laneOf(i)) - orbit.lane) * near;
      orbit.at = { x: disc.x + Math.cos(orbit.angle) * disc.r * orbit.lane, y: disc.y + Math.sin(orbit.angle) * disc.r * orbit.lane };
      el.style.transform = `translate(${orbit.at.x}px, ${orbit.at.y}px) rotate(${orbit.angle + Math.PI / 2}rad)`;
    });
  };
  useLayoutEffect(() => step(0, calm.matches));
  useEffect(() => {
    if (!some || calm.matches) return;
    let frame = 0;
    let last = performance.now();
    const move = (t: number) => {
      frame = requestAnimationFrame(move);
      if (t - last < 30) return; // as often as the scene behind it
      step(Math.min(t - last, 100) / 1000, false);
      last = t;
    };
    frame = requestAnimationFrame(move);
    return () => cancelAnimationFrame(frame);
  }, [some]);

  // Who finished falls into its place, which may only exist once the history was read again
  const [lit, setLit] = useState<Record<string, true>>({});
  const falls = useRef<HTMLDivElement>(null);
  useEffect(() => {
    for (const pane of panesOf(project)) {
      const to = state.fallen[pane.id] && pane.session ? places.get(pane.session) : undefined;
      if (!to) continue;
      const { session, id } = pane;
      const arrive = () => setLit((l) => ({ ...l, [session!]: true }));
      const from = orbits.current.get(id)?.at;
      actions.landed(id);
      if (!from || calm.matches) {
        arrive();
        continue;
      }
      const streak = document.createElement("i");
      falls.current!.append(streak);
      const turn = `rotate(${Math.atan2(to.y - from.y, to.x - from.x)}rad)`;
      streak.animate(
        [
          { transform: `translate(${from.x}px, ${from.y}px) ${turn} scaleX(0.1)`, opacity: 0 },
          { opacity: 1, offset: 0.2 },
          { transform: `translate(${to.x}px, ${to.y}px) ${turn} scaleX(1)`, opacity: 1 },
        ],
        { duration: 1100, easing: "cubic-bezier(.5, 0, .8, .6)" },
      ).onfinish = () => (streak.remove(), arrive());
    }
  }, [state.fallen, places, project]);

  const show = (at: Point, title: string, about: string) => setTip({ ...at, title, about, left: at.x > w / 2 });
  const now = Date.now() / 1000;
  return (
    <div className="heavens" ref={layer}>
      <svg aria-hidden>{links.map(([a, b], i) => <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />)}</svg>
      {(history ?? []).map((c) => {
        const at = places.get(c.id);
        if (!at) return null;
        const age = Math.min(1, Math.log2(1 + Math.max(0, now - c.modified) / 86400) / 6);
        return (
          <button
            key={c.id}
            className="star"
            tabIndex={-1} // the same list is in ⌘Y
            aria-label={`${c.title}, ${ago(c.modified)}`}
            data-lit={lit[c.id]}
            style={{ left: at.x, top: at.y, "--young": 1 - age } as CSSProperties}
            onPointerEnter={() => show(at, c.title, ago(c.modified))}
            onPointerLeave={() => setTip(null)}
            onClick={() => actions.resume(c.id, c.title, c.agent)}
          />
        );
      })}
      <div className="falls" ref={falls} aria-hidden />
      {bodies.map(({ project: of, pane, doing }) => {
        const title = paneTitle(pane, of, state);
        const about = [of.name, doing && SAYS[doing]].filter(Boolean).join(", ");
        const enter = () => {
          held.current = pane.id;
          const at = orbits.current.get(pane.id)?.at;
          if (at) show(at, title, about);
        };
        const leave = () => {
          held.current = null;
          setTip(null);
        };
        return (
          <button
            key={pane.id}
            ref={(el) => {
              if (el) dots.current.set(pane.id, el);
              else dots.current.delete(pane.id);
            }}
            className="body"
            data-is={doing ?? undefined}
            aria-label={`${title}, ${about}`}
            style={{ "--c": accentOf(corona(of.corona), theme) } as CSSProperties}
            onPointerEnter={enter}
            onPointerLeave={leave}
            onFocus={enter}
            onBlur={leave}
            onClick={() => actions.reveal(pane.id)}
          />
        );
      })}
      {tip && <p className="tip" aria-hidden data-left={tip.left || undefined} style={{ left: tip.x, top: Math.max(24, tip.y) }}><b>{tip.title}</b><small>{tip.about}</small></p>}
    </div>
  );
}
