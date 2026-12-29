import { invoke } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { type PointerEvent as Press, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { chats } from "./chats";
import { deliverToAgent } from "./deliver";
import { AgentIcon, ChatIcon, CloseIcon, EditIcon, FolderIcon, SearchIcon } from "./icons";
import { Code, languageOf } from "./Markdown";
import { mac, nameOf } from "./platform";
import { score } from "./search";
import { createSkyline, type Skyline } from "./skyline";
import { actions, activity, agentOf, currentTheme, getState, panesOf, type Project, rootOf, useStore } from "./store";
import { accentOf, corona } from "./theme";
import { going } from "./tools";
import { type Building, bytes, type District, groundAt, overlook, pick, planTown, projected, rayAt, type Touched, touched, type TownFile, type View } from "./town";

/** An agent, and the building it is in. */
type Worker = { pane: string; agent?: string; path: string; says: string };
type Lights = { powers: Map<string, number>; roots: Map<string, string>; workers: Worker[] };

/** Where the agents of a project are, and where they went since the last message. */
function lightsOf(project: Project): Lights {
  const lights: Lights = { powers: new Map(), roots: new Map(), workers: [] };
  for (const pane of panesOf(project)) {
    const chat = chats.get(pane.id);
    if (!chat) continue;
    const root = rootOf(pane, project);
    const went = touched(chat.items, root);
    const working = activity([pane]) === "working";
    went.forEach(({ path, tool }: Touched, i) => {
      const here = working && i === went.length - 1;
      lights.powers.set(path, Math.max(lights.powers.get(path) ?? 0, here ? 1 : 0.42));
      if (pane.work) lights.roots.set(path, root);
      if (here) lights.workers.push({ pane: pane.id, agent: agentOf(pane), path, says: going(tool) });
    });
  }
  return lights;
}

/** The conversations change many times a second; looking once in a while is enough. */
function useLights(project: Project) {
  const [lights, setLights] = useState(() => lightsOf(project));
  useEffect(() => {
    let before = "";
    const look = () => {
      const at = getState().projects.find((p) => p.id === project.id);
      if (!at || document.hidden) return;
      const next = lightsOf(at);
      const now = JSON.stringify([[...next.powers], next.workers]);
      if (now !== before) setLights(next);
      before = now;
    };
    look();
    const timer = setInterval(look, 500);
    return () => clearInterval(timer);
  }, [project.id]);
  return lights;
}

const IMAGE = /\.(png|jpe?g|gif|webp|avif|svg|ico|bmp)$/i;
type Content = { text?: string; image?: string; lines?: number; why?: string };
/** Longer than this nobody reads in a panel. */
const MOST = 200_000;

function FilePanel({ root, path }: { root: string; path: string }) {
  const [content, setContent] = useState<Content | null>(null);
  const [failed, setFailed] = useState("");
  const full = `${root}/${path}`;
  useEffect(() => {
    let gone = false;
    let url = "";
    setContent(null);
    setFailed("");
    invoke<ArrayBuffer>("attachment_read", { path: full }).then(
      (data) => {
        if (gone) return;
        if (IMAGE.test(path)) {
          url = URL.createObjectURL(new Blob([data], { type: /svg$/i.test(path) ? "image/svg+xml" : "" }));
          return setContent({ image: url });
        }
        const head = new Uint8Array(data, 0, Math.min(8000, data.byteLength));
        if (head.includes(0)) return setContent({ why: "Este arquivo não é de texto." });
        const text = new TextDecoder().decode(data);
        setContent({ text: text.slice(0, MOST), lines: text ? text.replace(/\n$/, "").split("\n").length : 0, why: text.length > MOST ? "Só o começo aparece aqui. Abra no editor para ver o resto." : undefined });
      },
      () => !gone && setContent({ why: "Não deu para ler este arquivo. Ele pode ter sido apagado, ou passar de 30 MB." }),
    );
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [full]);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => close.current?.focus({ preventScroll: true }), [full]);
  const folders = path.split("/").slice(0, -1).join("/");
  return (
    <section className="town-file" aria-label={path}>
      <div className="town-file-top">
        <div><strong>{nameOf(path)}</strong><small>{[folders, content?.lines !== undefined && `${content.lines.toLocaleString("pt-BR")} ${content.lines === 1 ? "linha" : "linhas"}`].filter(Boolean).join(" · ")}</small></div>
        <button className="tool" aria-label="Pedir algo sobre este arquivo" title="Pedir algo sobre este arquivo" onClick={() => (actions.home(), deliverToAgent(full))}><ChatIcon /></button>
        <button className="tool" aria-label="Abrir no editor" title="Abrir no editor" onClick={() => void invoke("file_edit", { path: full }).catch((e) => setFailed(String(e)))}><EditIcon /></button>
        <button className="tool" aria-label={mac ? "Mostrar no Finder" : "Mostrar no Explorador"} title={mac ? "Mostrar no Finder" : "Mostrar no Explorador"} onClick={() => void revealItemInDir(full).catch(() => setFailed("Este arquivo não existe mais."))}><FolderIcon /></button>
        <button ref={close} className="tool" aria-label="Fechar arquivo" title="Fechar (Esc)" onClick={() => actions.townFile(null)}><CloseIcon /></button>
      </div>
      {(failed || content?.why) && <p role="status">{failed || content?.why}</p>}
      {content?.image && <img src={content.image} alt={nameOf(path)} />}
      {content?.text !== undefined && <pre tabIndex={0}><Code code={content.text} language={languageOf(path)} /></pre>}
    </section>
  );
}

function Search({ buildings, found, setFound, open }: { buildings: Building[]; found: Building[] | null; setFound: (found: Building[] | null) => void; open: (b: Building) => void }) {
  const [query, setQuery] = useState("");
  useEffect(() => {
    const wanted = query.trim();
    setFound(
      wanted
        ? buildings
            .map((b) => ({ b, s: Math.max(score(wanted, b.name) * 1.5, score(wanted, b.path)) }))
            .filter((r) => r.s > 0)
            .sort((a, b) => b.s - a.s || a.b.path.length - b.b.path.length)
            .slice(0, 60)
            .map((r) => r.b)
        : null,
    );
  }, [query, buildings]);
  const choose = (b?: Building) => {
    if (!b) return;
    setQuery("");
    open(b);
  };
  return (
    <div className="town-search">
      <label>
        <SearchIcon />
        <input
          value={query}
          placeholder="Buscar arquivo"
          aria-label="Buscar arquivo na cidade"
          spellCheck={false}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") choose(found?.[0]);
            else if (e.key === "Escape") query ? setQuery("") : e.currentTarget.blur();
          }}
        />
      </label>
      {found && (
        <ul>
          {found.slice(0, 7).map((b) => <li key={b.path}><button onClick={() => choose(b)}><span>{b.name}</span><small>{b.path.split("/").slice(0, -1).join("/")}</small></button></li>)}
          {!found.length && <li><p>Nenhum arquivo com esse nome.</p></li>}
        </ul>
      )}
    </div>
  );
}

/** Pinching, which the window hears; see usePinch. False when the camera cannot go farther. */
export const townZoom: { by: ((factor: number) => boolean) | null } = { by: null };

/** The project as a city. The canvas goes behind the whole window; what is written over it stays in the stage. */
export function Town({ project, leaving }: { project: Project; leaving: boolean }) {
  const state = useStore();
  const theme = currentTheme(state);
  const color = corona(project.corona);
  const accent = accentOf(color, theme);
  const lights = useLights(project);
  const [listed, setListed] = useState<{ files: TownFile[]; total: number } | null>(null);
  const [extra, setExtra] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const [found, setFound] = useState<Building[] | null>(null);
  const [over, setOver] = useState<Building | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const skyline = useRef<Skyline>(null);
  const signs = useRef(new Map<string, HTMLElement>());
  const tags = useRef(new Map<string, HTMLElement>());
  const tip = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    let gone = false;
    void invoke<{ files: TownFile[]; total: number }>("town", { path: project.path }).then((t) => !gone && setListed(t));
    return () => void (gone = true);
  }, [project.path, state.finished]);

  // Files that only exist in a copy, or were just made, have a place too
  useEffect(() => {
    if (!listed) return;
    const there = new Set([...listed.files.map((f) => f.path), ...extra]);
    const fresh = [...lights.powers.keys()].filter((p) => !there.has(p));
    if (fresh.length) setExtra((e) => [...e, ...fresh]);
  }, [lights, listed]);
  const plan = useMemo(() => {
    if (!listed) return null;
    const there = new Set(listed.files.map((f) => f.path));
    return planTown([...listed.files, ...extra.filter((p) => !there.has(p)).map((path) => ({ path, size: 2000 }))].sort((a, b) => (a.path < b.path ? -1 : 1)));
  }, [listed, extra]);

  const latest = useRef({ plan, workers: lights.workers, over });
  latest.current = { plan, workers: lights.workers, over };
  /** Moves what is written along with the city. */
  const follow = (view: View) => {
    const { plan, workers, over } = latest.current;
    const size = skyline.current?.size;
    if (!plan || !size) return;
    const taken: { x: number; y: number; w: number }[] = [];
    // The largest districts get their names first, and no name goes over another
    for (const d of plan.districts) {
      const el = signs.current.get(d.path);
      if (!el) continue;
      const at = projected(view, size, [d.x + d.w / 2, d.y + d.h, d.z + d.d]);
      const w = d.name.length * 7 + 26;
      const fits = at.far > 0 && at.scale * d.w > Math.min(w, 90) && at.x > w / 2 && at.x < size.w - w / 2 && at.y > 60 && at.y < size.h - 30 && !taken.some((t) => Math.abs(t.x - at.x) < (t.w + w) / 2 && Math.abs(t.y - at.y) < 25);
      el.toggleAttribute("data-hidden", !fits);
      if (!fits) continue;
      taken.push({ x: at.x, y: at.y, w });
      el.style.transform = `translate(${at.x}px, ${at.y}px)`;
    }
    const stacked = new Map<string, number>();
    const above = (b: Building) => projected(view, size, [b.x + b.w / 2, b.y + b.h, b.z + b.d / 2]);
    for (const { pane, path } of workers) {
      const el = tags.current.get(pane);
      const b = plan.buildings.find((b) => b.path === path);
      if (!el || !b) continue;
      const at = above(b);
      const level = stacked.get(path) ?? 0;
      stacked.set(path, level + 1);
      // Always in sight, even when the building is not
      const [x, y] = [Math.min(size.w - 90, Math.max(90, at.far > 0 ? at.x : 0)), Math.min(size.h - 40, Math.max(70, at.y - 34 - level * 34))];
      el.style.transform = `translate(${x}px, ${y}px)`;
    }
    if (over && tip.current) {
      const at = above(over);
      tip.current.style.transform = `translate(${Math.min(size.w - 130, Math.max(130, at.x))}px, ${Math.max(64, at.y - 12)}px)`;
    }
  };

  useLayoutEffect(() => {
    const made = createSkyline(canvas.current!, follow);
    skyline.current = made;
    if (!made) return void setFailed(true);
    const read = () => {
      if (!layer.current) return;
      const { left, top, width, height } = layer.current.getBoundingClientRect();
      made.place({ x: left, y: top, w: Math.max(1, width), h: Math.max(1, height) });
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(layer.current!);
    return () => {
      observer.disconnect();
      made.dispose();
      skyline.current = null;
    };
  }, []);
  useLayoutEffect(() => skyline.current?.paint(theme, color, accent), [theme, color, accent]);
  useLayoutEffect(() => {
    const s = skyline.current;
    if (!s || !plan?.buildings.length) return;
    s.build(plan);
    if (!s.goal) s.look(overlook({ x: 0, z: 0, w: plan.w, d: plan.d }, s.size));
  }, [plan]);
  useLayoutEffect(() => skyline.current?.light(lights.powers), [lights, plan]);
  useLayoutEffect(() => skyline.current?.mark(found && new Set(found.map((b) => b.path))), [found, plan]);
  // What was just written has to find its place even if the city is still
  useLayoutEffect(() => {
    const view = skyline.current?.view;
    if (view) follow(view);
  });

  const limits = () => {
    const { plan, size } = skyline.current!;
    return { plan, whole: overlook({ x: 0, z: 0, w: plan.w, d: plan.d }, size).far };
  };
  const move = (patch: Partial<View>) => {
    const s = skyline.current;
    if (!s?.goal) return;
    const { plan, whole } = limits();
    const next = { ...s.goal, ...patch };
    s.look({
      x: Math.min(plan.w + 2, Math.max(-2, next.x)),
      z: Math.min(plan.d + 2, Math.max(-2, next.z)),
      far: Math.min(whole * 1.7, Math.max(3.2, next.far)),
      turn: next.turn,
      rise: Math.min(1.45, Math.max(0.12, next.rise)),
    });
  };
  /** Towards what is under the pointer. */
  const zoom = (factor: number, x?: number, y?: number) => {
    const s = skyline.current;
    if (!s?.goal || !s.view) return true;
    const { whole } = limits();
    if (factor > 1 && s.goal.far >= whole * 1.69) return false;
    const far = Math.min(whole * 1.7, Math.max(3.2, s.goal.far * factor));
    const at = x === undefined || y === undefined ? null : groundAt(rayAt(s.view, s.size, x, y));
    const k = 1 - far / s.goal.far;
    const near = at && Math.hypot(at.x - s.goal.x, at.z - s.goal.z) < whole * 1.5;
    move({ far, ...(near ? { x: s.goal.x + (at.x - s.goal.x) * k, z: s.goal.z + (at.z - s.goal.z) * k } : {}) });
    return true;
  };
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const here = (e: { clientX: number; clientY: number }) => {
    const { left, top } = layer.current!.getBoundingClientRect();
    return { x: e.clientX - left, y: e.clientY - top };
  };
  useEffect(() => {
    if (leaving) return;
    townZoom.by = (factor) => zoom(factor, pointer.current?.x, pointer.current?.y);
    const el = layer.current!;
    const wheel = (e: WheelEvent) => {
      if ((e.target as Element).closest(".town-file, .town-search") || e.ctrlKey) return;
      e.preventDefault();
      const { x, y } = here(e);
      zoom(Math.exp(Math.max(-60, Math.min(60, e.deltaMode ? e.deltaY * 18 : e.deltaY)) * 0.0045), x, y);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      townZoom.by = null;
      el.removeEventListener("wheel", wheel);
    };
  }, [leaving]);

  const goTo = (area: Pick<District, "x" | "z" | "w" | "d">) => {
    const s = skyline.current;
    if (s?.goal) s.look(overlook(area, s.size, s.goal.turn, Math.max(0.42, s.goal.rise)));
  };
  const enter = (b: Building) => {
    goTo({ x: b.x - 2.5, z: b.z - 2.5, w: b.w + 5, d: b.d + 5 });
    actions.townFile({ path: b.path, root: lights.roots.get(b.path) ?? project.path });
  };

  const drag = useRef<{ x: number; y: number; far: number; view: View } | null>(null);
  const press = (e: Press) => {
    const s = skyline.current;
    if (e.button !== 0 || !s?.goal || e.target !== e.currentTarget) return;
    (document.activeElement as HTMLElement | null)?.blur?.();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { ...here(e), far: 0, view: { ...s.goal } };
  };
  const steer = (e: Press) => {
    const s = skyline.current;
    if (!s?.view) return;
    const at = (pointer.current = here(e));
    const d = drag.current;
    if (!d) return look(e.target === e.currentTarget ? pick(s.plan.buildings, rayAt(s.view, s.size, at.x, at.y)) : null);
    const [dx, dy] = [at.x - d.x, at.y - d.y];
    d.far = Math.max(d.far, Math.hypot(dx, dy));
    if (d.far < 4) return;
    look(null);
    if (e.shiftKey) move({ turn: d.view.turn - dx * 0.006, rise: d.view.rise + dy * 0.005 });
    else {
      // The ground goes along with the hand
      const k = d.view.far / s.size.h;
      const [c, n] = [Math.cos(d.view.turn), Math.sin(d.view.turn)];
      const deep = (dy * k) / Math.max(0.35, Math.sin(d.view.rise));
      move({ x: d.view.x - dx * k * c - deep * n, z: d.view.z + dx * k * n - deep * c });
    }
  };
  const look = (b: Building | null) => {
    if (b?.path === latest.current.over?.path) return;
    skyline.current?.hover(b);
    setOver(b);
  };
  const release = (e: Press) => {
    const d = drag.current;
    const s = skyline.current;
    drag.current = null;
    if (!d || d.far >= 4 || !s?.view) return;
    const at = here(e);
    const b = pick(s.plan.buildings, rayAt(s.view, s.size, at.x, at.y));
    if (b) enter(b);
    else actions.townFile(null);
  };

  const shown = useMemo(() => (plan?.districts ?? []).filter((d) => d.name && d.depth > 0).sort((a, b) => a.depth - b.depth || b.w * b.d - a.w * a.d).slice(0, 70), [plan]);
  const behind = document.getElementById("behind");
  const file = !leaving && state.town?.file;
  const more = listed && listed.total > listed.files.length;
  return (
    <>
      {behind && createPortal(<canvas className="skyline" ref={canvas} data-leaving={leaving || undefined} data-empty={!plan?.buildings.length || undefined} aria-hidden />, behind)}
      <div
        className="town"
        ref={layer}
        hidden={leaving}
        role="group"
        aria-label={`Cidade do código de ${project.name}`}
        data-over={!!over || undefined}
        onPointerDown={press}
        onPointerMove={steer}
        onPointerUp={release}
        onPointerCancel={() => (drag.current = null)}
        onPointerLeave={() => !drag.current && look(null)}
        onDoubleClick={(e) => e.target === e.currentTarget && !over && plan && goTo({ x: 0, z: 0, w: plan.w, d: plan.d })}
      >
        {shown.map((d) => (
          <button key={d.path} className="town-sign" data-hidden data-depth={d.depth} tabIndex={-1} title={`${d.path}, ${d.files} ${d.files === 1 ? "arquivo" : "arquivos"}`} ref={(el) => void (el ? signs.current.set(d.path, el) : signs.current.delete(d.path))} onClick={() => goTo(d)}>
            <span>{d.name}</span>
          </button>
        ))}
        {over && <p className="town-tip" ref={tip} aria-hidden><b>{over.name}</b><small>{[over.path.split("/").slice(0, -1).join("/"), bytes(over.size)].filter(Boolean).join(" · ")}</small></p>}
        {lights.workers.map((w) => (
          <button key={w.pane} className="town-agent" ref={(el) => void (el ? tags.current.set(w.pane, el) : tags.current.delete(w.pane))} title="Ir para a conversa" onClick={() => actions.reveal(w.pane)}>
            <span><AgentIcon of={w.agent} /> {w.says}</span>
          </button>
        ))}
        {!!plan?.buildings.length && <Search buildings={plan.buildings} found={found} setFound={setFound} open={enter} />}
        {file && <FilePanel root={file.root} path={file.path} />}
        {listed && !plan?.buildings.length && <p className="town-empty">Este projeto ainda não tem arquivos.</p>}
        {failed && <p className="town-empty">Este computador não conseguiu desenhar a cidade.</p>}
        {!!plan?.buildings.length && !file && (
          <p className="town-help">
            {more ? `Os ${listed.files.length.toLocaleString("pt-BR")} maiores de ${listed.total.toLocaleString("pt-BR")} arquivos. ` : ""}
            Arraste para andar, role para chegar perto, Shift e arraste para girar. Esc volta.
          </p>
        )}
      </div>
    </>
  );
}
