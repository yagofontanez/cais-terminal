import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { camera, discOf, lamps, laneOf, linkStars, orbitAt, parkLane, parkOf, placeStars, type Point, ringed, startOf, viewOf } from "./stars";
import { ago, type Conversation } from "./Home";
import { actions, activity, bodyOf, currentTheme, paneTitle, panesOf, type Project, useStore } from "./store";
import { accentOf, corona } from "./theme";

const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
const SAYS = { waiting: "esperando você", working: "trabalhando", done: "terminou" };

type Tip = Point & { title: string; about: string; left: boolean };

/** Every open conversation goes around the body of the project, and the past ones of this project are its constellation. */
export function Heavens({ project, history }: { project: Project; history: Conversation[] | null }) {
  const state = useStore();
  const theme = currentTheme(state);
  const body = bodyOf(project);
  const layer = useRef<HTMLDivElement>(null);
  const [{ w, h }, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const read = () => {
      const { left, top } = layer.current!.getBoundingClientRect();
      place.current = { x: left, y: top };
      setSize({ w: layer.current!.clientWidth, h: layer.current!.clientHeight });
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(layer.current!);
    return () => observer.disconnect();
  }, []);

  const places = useMemo(() => placeStars((history ?? []).map((c) => c.id), w, h, body), [history, w, h, body]);
  const links = useMemo(() => linkStars([...places.values()], discOf(w, h, body), body), [places, w, h, body]);
  const [tip, setTip] = useState<Tip | null>(null);

  const bodies = state.projects.flatMap((p) => panesOf(p).filter((pane) => pane.kind === "claude").map((pane) => ({ project: p, pane, doing: activity([pane], state) })));
  const waiting = bodies.filter((b) => b.doing === "waiting").map((b) => b.pane.id);

  // Positions change on every frame, so they live outside of React
  const dots = useRef(new Map<string, HTMLButtonElement>());
  const orbits = useRef(new Map<string, { angle: number; lane: number; power: number; at: Point }>());
  const held = useRef<string | null>(null);
  const latest = useRef({ bodies, waiting, w, h, body });
  latest.current = { bodies, waiting, w, h, body };
  const far = useRef<HTMLDivElement>(null);
  const place = useRef({ x: 0, y: 0 });
  /** Moves everything `dt` seconds ahead; `settled` skips the way there. */
  const step = (dt: number, settled: boolean) => {
    const { bodies, waiting, w, h, body } = latest.current;
    // Along with the scene, which may still be on its way
    const live = camera.r > 0 && !settled;
    const disc = live ? { x: camera.x - place.current.x, y: camera.y - place.current.y, r: camera.r } : discOf(w, h, body);
    const view = live ? camera : viewOf(body);
    if (far.current) far.current.style.transform = `translate(${-camera.look.x * 4}px, ${-camera.look.y * 4}px)`;
    lamps.list = [];
    bodies.forEach(({ project: of, pane, doing }, i) => {
      const el = dots.current.get(pane.id);
      if (!el) return;
      let orbit = orbits.current.get(pane.id);
      if (!orbit) orbits.current.set(pane.id, (orbit = { angle: startOf(i), lane: laneOf(i, body), power: 0, at: disc }));
      const near = settled ? 1 : 1 - Math.exp(-dt * 2.2);
      const spot = waiting.indexOf(pane.id);
      if (spot >= 0) {
        const way = parkOf(spot, waiting.length, body) - orbit.angle;
        orbit.angle += Math.atan2(Math.sin(way), Math.cos(way)) * near;
      } else if (held.current !== pane.id) orbit.angle += dt * (doing === "working" ? 0.3 : 0.035);
      orbit.lane += ((spot >= 0 ? parkLane(body) : laneOf(i, body)) - orbit.lane) * near;
      orbit.power += ((doing === "working" ? 1 : 0) - orbit.power) * near;
      const at = (orbit.at = orbitAt(orbit.angle, orbit.lane, disc, view));
      const next = orbitAt(orbit.angle + 0.02, orbit.lane, disc, view);
      const size = 1 + Math.sin(orbit.angle) * 0.22 * (1 - view.tilt);
      el.style.transform = `translate(${at.x}px, ${at.y}px) rotate(${Math.atan2(next.y - at.y, next.x - at.x)}rad) scale(${size})`;
      el.toggleAttribute("data-behind", at.behind);
      if (orbit.power > 0.02) lamps.list.push({ angle: orbit.angle, lane: orbit.lane, power: orbit.power, color: accentOf(corona(of.corona), currentTheme()) });
    });
  };
  useLayoutEffect(() => step(0, calm.matches));
  useEffect(() => {
    if (calm.matches) return;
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
  }, []);
  useEffect(() => () => void (lamps.list = []), []);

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
  const disc = discOf(w, h, body);
  return (
    <div className="heavens" ref={layer} data-ringed={ringed(body) || undefined}>
      <button
        className="land"
        aria-label={`Pousar na cidade do código de ${project.name}`}
        style={{ left: disc.x, top: disc.y, width: disc.r * 1.9, height: disc.r * 1.9 }}
        onPointerEnter={() => setTip({ x: disc.x, y: disc.y, title: "Pousar", about: "ver a cidade do código", left: false })}
        onPointerLeave={() => setTip(null)}
        onClick={() => actions.town(true)}
      />
      <div className="far" ref={far}>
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
      </div>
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
