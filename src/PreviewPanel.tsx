import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { fromPaths } from "./attachments";
import { ClientBar } from "./ClientBar";
import { deliverToAgent, sendToAgent } from "./deliver";
import { DrawBar } from "./DrawBar";
import { BackIcon, CameraIcon, CheckIcon, ClientIcon, CloseIcon, DrawIcon, ForwardIcon, OutsideIcon, PointIcon, ReloadIcon, ScreensIcon, ShellIcon } from "./icons";
import { keys } from "./platform";
import { nameOfPointed, type Pointed, pointedMessage } from "./point";
import { address, capture as picture, type Screen, SCREENS, type Trouble, troubleMessage } from "./preview";
import { PreviewAsk } from "./PreviewAsk";
import { actions, getState, type Project, useStore } from "./store";

type Server = { port: number; process: string; page: boolean };
type Page = { url: string; title: string; loading: boolean; back: boolean; forward: boolean; failed: string | null };

/** The page is drawn by macOS over the interface; this is what it is showing. */
let shown: { project: string; url: string; screens: number } | null = null;
/** Shown on three screens at once. `before` is how wide the panel was. */
let three: { before: number } | null = null;

const WIDE = 0.72;
const ONE: Screen[] = [{ view: 0 }];

const portOf = (url: string) => {
  try {
    const { hostname, port } = new URL(url);
    return /^(localhost|127\.0\.0\.1|\[::1\])$/.test(hostname) ? Number(port || 80) : null;
  } catch {
    return null;
  }
};
/** What was already dealt with only comes back after it was gone. */
const settled = new Set<string>();

export function PreviewPanel({ project, root }: { project: Project; root: string }) {
  const { overlay, sidebar, sideWidth } = useStore();
  const [servers, setServers] = useState<Server[] | null>(null);
  const [open, setOpen] = useState(shown?.project === project.id);
  const [page, setPage] = useState<Page | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [taking, setTaking] = useState(false);
  const [taken, setTaken] = useState(false);
  const [several, setSeveral] = useState(!!three);
  /** Drawing over the site and the difficult client take the place of the tools. */
  const [mode, setMode] = useState<"draw" | "client" | null>(null);
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const fail = (e: unknown) => setError(String(e));
  const frame = useRef<HTMLDivElement>(null);

  /** Where each web view goes, in their order. */
  const areas = () => {
    const slots = [...frame.current!.querySelectorAll<HTMLElement>("[data-view]")].sort((a, b) => Number(a.dataset.view) - Number(b.dataset.view));
    return (slots.length ? slots : [frame.current!]).map((el) => {
      const { x, y, width: w, height: h } = el.getBoundingClientRect();
      return { x, y, w, h, zoom: el.dataset.width ? w / Number(el.dataset.width) : 1 };
    });
  };
  const show = async (url: string, fresh: boolean) => {
    setError(null);
    try {
      const slots = areas();
      await invoke("preview_open", { url, areas: slots, fresh });
      shown = { project: project.id, url, screens: slots.length };
      // Opened over a dialog or after the panel left the screen; and the panel can have changed size meanwhile
      void invoke("preview_place", { areas: getState().overlay || !frame.current ? [] : areas() });
      setOpen(true);
    } catch (e) {
      setError(String(e));
    }
  };
  const sizeOf = (view: number) => Math.min(3, Math.max(1, 1 / (areas()[view]?.zoom || 1)));
  const go = (url: string) => {
    setTyped(null);
    setMode(null);
    return show(url, true);
  };
  const toggle = () => {
    unpoint();
    setMode(null);
    if (three) {
      // Whoever changed the width in the meantime keeps it
      if (getState().sideWidth === WIDE) actions.resizeSide(three.before);
      three = null;
    } else {
      three = { before: getState().sideWidth };
      if (three.before < WIDE) actions.resizeSide(WIDE);
    }
    setSeveral(!!three);
  };
  // A screen opens once its place is there, on the page the others are showing
  useLayoutEffect(() => {
    if (open && shown && shown.screens !== areas().length) void show(page?.url || shown.url, false);
  }, [open, several]);

  /** A page that never opened has nothing to reload. */
  const opened = useRef(false);
  opened.current = !!page?.url && !page.failed;
  const again = () => (opened.current || !shown ? void invoke("preview_go", { to: "reload" }) : void show(shown.url, true));

  // Finds the site, and notices when its server stops or comes back
  const alive = useRef<boolean | null>(null);
  const [stopped, setStopped] = useState(false);
  const current = page?.url || (page?.failed && shown?.url) || project.preview || "";
  /** A copy can have a server of its own running. */
  const folder = useRef(root);
  folder.current = root;
  const latest = useRef(current);
  latest.current = current;
  useEffect(() => {
    alive.current = null;
    setStopped(false);
  }, [root]);
  useEffect(() => {
    let timer = 0;
    let gone = false;
    const look = async () => {
      const found = await invoke<Server[]>("preview_servers", { path: folder.current });
      if (gone) return;
      setServers(found);
      if (shown?.project !== project.id) {
        const last = project.preview && found.some((s) => s.port === portOf(project.preview!)) ? project.preview : null;
        const first = found.find((s) => s.page) ?? found[0];
        if (last || first) await go(last ?? `http://localhost:${first.port}/`);
      } else {
        const port = portOf(latest.current);
        const up = port === null || found.some((s) => s.port === port);
        // A server outside the project's folder is never listed, so it is not known to be down
        if (up && alive.current === false) again();
        if (alive.current !== null || up) {
          setStopped(!up);
          alive.current = up;
        }
      }
      if (!gone) timer = window.setTimeout(look, 2000);
    };
    void look();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [project.id]);

  useEffect(() => {
    if (!open) return;
    const read = async () => {
      const now = await invoke<Page>("preview_page");
      if (shown?.project !== project.id) return;
      setPage((old) => (JSON.stringify(old) === JSON.stringify(now) ? old : now));
      if (now.url && now.url !== "about:blank") actions.updateProject(project.id, { preview: now.url });
    };
    void read();
    const timer = setInterval(read, 700);
    return () => clearInterval(timer);
  }, [open, project.id]);

  // Asked again only after the page answered: one that is stuck would get a pile of questions
  useEffect(() => {
    if (!open) return;
    let timer = 0;
    let gone = false;
    const look = async () => {
      const said = await invoke<string | null>("preview_errors").catch(() => null);
      if (gone) return;
      const found: Trouble[] = said ? JSON.parse(said) : [];
      const there = new Set(found.map((t) => `${t.url} ${t.text}`));
      for (const key of settled) if (!there.has(key)) settled.delete(key);
      const next = found.findLast((t) => !settled.has(`${t.url} ${t.text}`)) ?? null;
      setTrouble((old) => (old?.text === next?.text && old?.url === next?.url ? old : next));
      timer = window.setTimeout(look, 2000);
    };
    void look();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [open, project.id]);
  const settle = (t: Trouble) => {
    settled.add(`${t.url} ${t.text}`);
    setTrouble(null);
  };

  // Nothing of ours can be drawn over the page, so it leaves while a dialog is open
  const visible = open && !overlay;
  useLayoutEffect(() => {
    if (!visible) return;
    const place = () => void invoke("preview_place", { areas: areas() });
    place();
    const observer = new ResizeObserver(place);
    observer.observe(frame.current!);
    for (const slot of frame.current!.querySelectorAll("[data-view]")) observer.observe(slot);
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      void invoke("preview_place", { areas: [] });
    };
  }, [visible, sidebar, sideWidth, several]);

  const screens: Screen[] = several ? SCREENS : ONE;
  const capture = async () => {
    setTaking(true);
    setError(null);
    try {
      for (const screen of screens) deliverToAgent(await picture(page!.url, screen));
      setTaken(true);
      setTimeout(() => setTaken(false), 3000);
    } catch (e) {
      setError(String(e));
    } finally {
      setTaking(false);
    }
  };
  const [pointing, setPointing] = useState(false);
  const [pointed, setPointed] = useState<Pointed | null>(null);
  const [at, setAt] = useState<Screen>(ONE[0]);
  const unpoint = () => {
    setPointing(false);
    setPointed(null);
    void invoke("preview_clean");
  };
  const point = async () => {
    if (pointing || pointed) return unpoint();
    setError(null);
    setPointing(true);
    try {
      const color = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
      // The first screen to answer is the one that was clicked, or where Esc was pressed
      const [found, screen] = await Promise.race(screens.map(async (s) => [await invoke<string | null>("preview_point", { color, screen: s.view }), s] as const));
      if (several) void invoke("preview_clean", { except: found ? screen.view : null });
      setAt(screen);
      if (found) setPointed(JSON.parse(found));
    } catch (e) {
      void invoke("preview_clean");
      setError(String(e));
    } finally {
      setPointing(false);
    }
  };
  // The mark belongs to the page it was made in, and what the client said is about it
  useEffect(() => {
    setPointed(null);
    setMode(null);
  }, [page?.url]);
  const enter = (next: "draw" | "client") => {
    unpoint();
    setError(null);
    setMode(next);
  };
  useEffect(() => () => void invoke("preview_clean"), []);
  useEffect(() => {
    if (!pointing) return;
    const keys = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      unpoint();
    };
    window.addEventListener("keydown", keys, true);
    return () => window.removeEventListener("keydown", keys, true);
  }, [pointing]);
  const ask = async (said: string) => {
    setTaking(true);
    setError(null);
    try {
      const attachments = await fromPaths([await picture(pointed!.url, at)]);
      sendToAgent({ text: pointedMessage(said, pointed!, root, at.is), attachments });
      unpoint();
    } catch (e) {
      setError(String(e));
    } finally {
      setTaking(false);
    }
  };
  const close = () => {
    if (three) toggle();
    shown = null;
    void invoke("preview_close");
    actions.side(null);
  };
  const ready = !taking && !!page?.url;
  const others = servers?.filter((s) => s.port !== portOf(current)) ?? [];

  return (
    <section className="side-panel preview" aria-label="Prévia do site">
      <header className="side-top">
        <button className="tool" aria-label="Voltar" disabled={!page?.back} onClick={() => void invoke("preview_go", { to: "back" })}><BackIcon /></button>
        <button className="tool" aria-label="Avançar" disabled={!page?.forward} onClick={() => void invoke("preview_go", { to: "forward" })}><ForwardIcon /></button>
        <button className="tool" aria-label="Recarregar" title="Recarregar" disabled={!open} onClick={again}><ReloadIcon /></button>
        <form className="address" data-loading={page?.loading || undefined} onSubmit={(e) => (e.preventDefault(), typed?.trim() && (void go(address(typed)), (document.activeElement as HTMLElement | null)?.blur()))}>
          <input
            aria-label="Endereço"
            placeholder="localhost:3000"
            spellCheck={false}
            value={typed ?? current.replace(/^http:\/\//, "").replace(/^([^/]+)\/$/, "$1")}
            onChange={(e) => setTyped(e.target.value)}
            onFocus={(e) => e.target.select()}
            onBlur={() => typed?.trim() || setTyped(null)}
            onKeyDown={(e) => e.key === "Escape" && (setTyped(null), e.currentTarget.blur())}
          />
        </form>
        <button className="tool" aria-label="Abrir no navegador" title="Abrir no navegador" disabled={!current} onClick={() => void openUrl(current)}><OutsideIcon /></button>
        <button className="tool" aria-label="Três telas" title={several ? "Voltar a uma tela só" : "Ver no celular, no tablet e no computador"} aria-pressed={several} onClick={toggle}><ScreensIcon /></button>
        <button className="tool" aria-label="Fechar" title={keys("Fechar (⌘E)")} onClick={close}><CloseIcon /></button>
      </header>
      {open && !mode && (
        <div className="tools" role="toolbar" aria-label="Ferramentas da prévia">
          <button aria-label="Apontar" title="Apontar um elemento e pedir uma mudança" aria-pressed={pointing || !!pointed} disabled={!ready} onClick={() => void point()}><PointIcon /> <span>Apontar</span></button>
          <button aria-label="Desenhar" title="Desenhar por cima do site e mandar para o agente" disabled={!ready} onClick={() => enter("draw")}><DrawIcon /> <span>Desenhar</span></button>
          <button aria-label="Cliente difícil" title="Chamar um cliente para olhar o site e reclamar em voz alta" disabled={!ready} onClick={() => enter("client")}><ClientIcon /> <span>Cliente</span></button>
          <i />
          <button aria-label="Capturar" title={several ? "Anexa à conversa uma imagem de cada tela" : "Anexa uma imagem da página à conversa"} disabled={!ready} onClick={() => void capture()}><CameraIcon /> <span>Capturar</span></button>
        </div>
      )}
      {open && mode === "draw" && <DrawBar screens={screens} root={root} sizeOf={sizeOf} fail={fail} close={() => setMode(null)} />}
      {/* Most people come by phone */}
      {open && mode === "client" && <ClientBar screen={screens[0]} project={project} root={root} sizeOf={sizeOf} fail={fail} close={() => setMode(null)} />}
      {error && <p className="strip" role="alert"><span title={error}>{error}</span><button className="tool" aria-label="Dispensar" onClick={() => setError(null)}><CloseIcon /></button></p>}
      {pointing && <p className="strip" role="status"><PointIcon /><span>Clique no que você quer mudar. Esc desiste.</span></p>}
      {pointed && (
        <PreviewAsk eager label={`O que mudar em ${nameOfPointed(pointed).what}`} hint="O que mudar aqui?" busy={taking} send={(said) => void ask(said)} close={unpoint}>
          <p title={pointed.file ?? pointed.selector}><PointIcon /><b>{nameOfPointed(pointed).what}</b><span>{nameOfPointed(pointed).text}</span>{at.name && <small>{at.name}</small>}</p>
        </PreviewAsk>
      )}
      {open && !stopped && page?.failed && !page.loading && <p className="strip" role="alert"><span className="signal" data-is="failed" /><span title={page.failed}>Não abriu: {page.failed}</span><button onClick={again}>Tentar de novo</button></p>}
      {open && !mode && trouble && (
        <p className="strip" role="status">
          <span className="signal" data-is="failed" /><span title={trouble.text}>A página deu erro: {trouble.text}</span>
          <button onClick={() => (sendToAgent({ text: troubleMessage(trouble), attachments: [] }), settle(trouble))}>Pedir para arrumar</button>
          <button className="tool" aria-label="Dispensar" title="Dispensar" onClick={() => settle(trouble)}><CloseIcon /></button>
        </p>
      )}
      {taken && <p className="strip" role="status"><CheckIcon /><span>{several ? "Imagens anexadas" : "Imagem anexada"} à conversa.</span></p>}
      {open && stopped && <p className="strip" role="status"><span className="signal" data-is="working" /><span>O servidor parou. A página recarrega quando ele voltar.</span></p>}
      {open && !mode && !!others.length && (
        <div className="ports">
          {others.map((s) => <button key={s.port} onClick={() => void go(`http://localhost:${s.port}/`)}>{s.port}<small>{s.process}</small></button>)}
        </div>
      )}
      <div className="page" ref={frame} data-open={open || undefined} data-screens={(open && several) || undefined}>
        {open && several && SCREENS.map(({ is, name, view, w, h, share }) => (
          <figure key={is} style={{ flexGrow: share }}>
            <figcaption>{name}<small>{w}</small></figcaption>
            <div data-view={view} data-width={w} style={{ aspectRatio: `${w} / ${h}` }} />
          </figure>
        ))}
        {!open && (
          <div className="nothing">
            {servers === null ? <p>Procurando o site deste projeto</p> : (
              <>
                <h2>Nenhum site rodando aqui</h2>
                <p>Inicie o servidor do projeto, por exemplo com <code>npm run dev</code>. Assim que ele responder, a página abre neste espaço.</p>
                <div className="ask-actions"><button onClick={() => actions.newTab("shell")}><ShellIcon /> Abrir terminal</button></div>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
