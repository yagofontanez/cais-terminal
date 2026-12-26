import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { deliverToAgent } from "./deliver";
import { BackIcon, CameraIcon, CheckIcon, CloseIcon, ForwardIcon, OutsideIcon, ReloadIcon, ShellIcon } from "./icons";
import { actions, getState, type Project, useStore } from "./store";

type Server = { port: number; process: string; page: boolean };
type Page = { url: string; title: string; loading: boolean; back: boolean; forward: boolean };

/** The page is drawn by macOS over the interface; this is what it is showing. */
let shown: { project: string } | null = null;

const portOf = (url: string) => {
  try {
    const { hostname, port } = new URL(url);
    return /^(localhost|127\.0\.0\.1|\[::1\])$/.test(hostname) ? Number(port || 80) : null;
  } catch {
    return null;
  }
};
/** "3000" and "localhost:3000" are addresses too. */
export function address(typed: string) {
  const text = typed.trim();
  if (/^\d+$/.test(text)) return `http://localhost:${text}/`;
  if (/^https?:\/\//.test(text)) return text;
  return /^(localhost|127\.|\[|[\w-]+\.local\b)/.test(text) ? `http://${text}` : `https://${text}`;
}

export function PreviewPanel({ project, root }: { project: Project; root: string }) {
  const { overlay, sidebar, sideWidth } = useStore();
  const [servers, setServers] = useState<Server[] | null>(null);
  const [open, setOpen] = useState(shown?.project === project.id);
  const [page, setPage] = useState<Page | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [taking, setTaking] = useState(false);
  const [taken, setTaken] = useState(false);
  const frame = useRef<HTMLDivElement>(null);

  const area = () => {
    const { x, y, width: w, height: h } = frame.current!.getBoundingClientRect();
    return { x, y, w, h };
  };
  const go = async (url: string) => {
    setTyped(null);
    setError(null);
    try {
      await invoke("preview_open", { url, area: area() });
      shown = { project: project.id };
      // Opened over a dialog, or after the panel left the screen
      if (getState().overlay || !frame.current) void invoke("preview_place", { area: null });
      setOpen(true);
    } catch (e) {
      setError(String(e));
    }
  };

  // Finds the site, and notices when its server stops or comes back
  const alive = useRef<boolean | null>(null);
  const [stopped, setStopped] = useState(false);
  const current = page?.url || project.preview || "";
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
        if (up && alive.current === false) void invoke("preview_go", { to: "reload" });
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

  // Nothing of ours can be drawn over the page, so it leaves while a dialog is open
  const visible = open && !overlay;
  useLayoutEffect(() => {
    if (!visible) return;
    const place = () => void invoke("preview_place", { area: area() });
    place();
    const observer = new ResizeObserver(place);
    observer.observe(frame.current!);
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      void invoke("preview_place", { area: null });
    };
  }, [visible, sidebar, sideWidth]);

  const capture = async () => {
    setTaking(true);
    setError(null);
    try {
      const { host, pathname } = new URL(page!.url);
      const name = `${`${host}${pathname}`.replace(/[^\w.-]+/g, "-").replace(/-+$/, "")}.png`;
      deliverToAgent(await invoke<string>("preview_capture", { name }));
      setTaken(true);
      setTimeout(() => setTaken(false), 3000);
    } catch (e) {
      setError(String(e));
    } finally {
      setTaking(false);
    }
  };
  const close = () => {
    shown = null;
    void invoke("preview_close");
    actions.side(null);
  };
  const others = servers?.filter((s) => s.port !== portOf(current)) ?? [];

  return (
    <section className="side-panel preview" aria-label="Prévia do site">
      <header className="side-top">
        <button className="tool" aria-label="Voltar" disabled={!page?.back} onClick={() => void invoke("preview_go", { to: "back" })}><BackIcon /></button>
        <button className="tool" aria-label="Avançar" disabled={!page?.forward} onClick={() => void invoke("preview_go", { to: "forward" })}><ForwardIcon /></button>
        <button className="tool" aria-label="Recarregar" title="Recarregar" disabled={!open} onClick={() => void invoke("preview_go", { to: "reload" })}><ReloadIcon /></button>
        <form className="address" data-loading={page?.loading || undefined} onSubmit={(e) => (e.preventDefault(), typed?.trim() && void go(address(typed)))}>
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
        <button className="shoot" disabled={!open || taking || !page?.url} title="Anexa uma imagem da página à conversa" onClick={() => void capture()}><CameraIcon /> Capturar</button>
        <button className="tool" aria-label="Fechar" title="Fechar (⌘E)" onClick={close}><CloseIcon /></button>
      </header>
      {error && <p className="strip" role="alert"><span>{error}</span></p>}
      {taken && <p className="strip" role="status"><CheckIcon /><span>Imagem anexada à conversa.</span></p>}
      {open && stopped && <p className="strip" role="status"><span className="signal" data-is="working" /><span>O servidor parou. A página recarrega quando ele voltar.</span></p>}
      {open && !!others.length && (
        <div className="ports">
          {others.map((s) => <button key={s.port} onClick={() => void go(`http://localhost:${s.port}/`)}>{s.port}<small>{s.process}</small></button>)}
        </div>
      )}
      <div className="page" ref={frame} data-open={open || undefined}>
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
