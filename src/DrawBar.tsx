import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { fromPaths } from "./attachments";
import { sendToAgent } from "./deliver";
import { type Drawing, drawnMessage, type Tool } from "./draw";
import { ArrowIcon, BoxIcon, DrawIcon, TextIcon, TrashIcon, UndoIcon } from "./icons";
import { keys } from "./platform";
import { capture, type Screen } from "./preview";
import { PreviewAsk } from "./PreviewAsk";

/** It has to be seen on a page of any color, so it is not the theme's. */
const INK = "#f0285a";
const TOOLS: { id: Tool; name: string; icon: () => React.ReactNode }[] = [
  { id: "arrow", name: "Seta", icon: ArrowIcon },
  { id: "pen", name: "Caneta", icon: DrawIcon },
  { id: "box", name: "Caixa", icon: BoxIcon },
  { id: "text", name: "Texto", icon: TextIcon },
];
let used: Tool = "arrow";

type State = { marks: number; last: number; gone?: boolean };
type Props = { screens: Screen[]; root: string; sizeOf: (view: number) => number; fail: (error: unknown) => void; close: () => void };

/** Drawing over the site. The drawing itself is in the page, made by draw.js. */
export function DrawBar({ screens, root, sizeOf, fail, close }: Props) {
  const [tool, setTool] = useState(used);
  const [marks, setMarks] = useState(0);
  const [busy, setBusy] = useState(false);
  const states = useRef(new Map<number, State>());
  const tell = async (view: number, act: string, more?: object) => {
    const said = await invoke<string | null>("preview_draw", { input: JSON.stringify({ act, tool: used, ...more }), screen: view });
    return said ? (JSON.parse(said) as State) : null;
  };
  const know = (view: number, state: State) => {
    states.current.set(view, state);
    setMarks([...states.current.values()].reduce((sum, s) => sum + s.marks, 0));
  };

  useEffect(() => {
    let over = false;
    let timer = 0;
    const begin = async (view: number) => {
      const state = await tell(view, "start", { color: INK, size: sizeOf(view) });
      if (state && !over) know(view, state);
    };
    const look = async () => {
      try {
        for (const { view } of screens) {
          const state = await tell(view, "look");
          if (over) return;
          if (state?.gone) return close();
          if (state) know(view, state);
          else {
            // The page was loaded again, and took the drawing with it
            if (states.current.get(view)?.marks) fail("A página recarregou e o desenho se perdeu.");
            await begin(view);
          }
          if (over) return;
        }
      } catch (e) {
        if (!over) return fail(e), close();
      }
      timer = window.setTimeout(look, 350);
    };
    void look();
    return () => {
      over = true;
      clearTimeout(timer);
      void invoke("preview_clean");
    };
  }, []);

  const all = (act: string) => Promise.all(screens.map(async ({ view }) => {
    const state = await tell(view, act);
    if (state) know(view, state);
  })).catch(fail);
  const pick = (next: Tool) => {
    used = next;
    setTool(next);
    void all("tool");
  };
  const undo = async () => {
    const [view] = [...states.current].filter(([, s]) => s.marks).sort(([, a], [, b]) => b.last - a.last)[0] ?? [];
    if (view === undefined) return;
    const state = await tell(view, "undo").catch(fail);
    if (state) know(view, state);
  };
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if ((e.target as Element).closest?.("textarea, input")) return;
      const back = (e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "z";
      // With something drawn, Esc by accident would lose it
      if (!back && (e.key !== "Escape" || marks)) return;
      e.preventDefault();
      e.stopPropagation();
      if (back) void undo();
      else close();
    };
    window.addEventListener("keydown", press, true);
    return () => window.removeEventListener("keydown", press, true);
  }, [marks]);

  const send = async (said: string) => {
    setBusy(true);
    try {
      const drawings: { screen?: string; drawing: Drawing }[] = [];
      const pictures: string[] = [];
      for (const screen of screens) {
        const drawing = (await tell(screen.view, "read")) as unknown as Drawing | null;
        if (!drawing?.marks?.length) continue;
        drawings.push({ screen: screen.is, drawing });
        pictures.push(await capture(drawing.url, screen));
      }
      if (!drawings.length) return fail("Não achei nada desenhado. Desenhe por cima do site e envie de novo.");
      sendToAgent({ text: drawnMessage(said, drawings, root), attachments: await fromPaths(pictures) });
      close();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="tools" role="toolbar" aria-label="Desenhar na tela">
        {TOOLS.map(({ id, name, icon: Icon }) => <button key={id} aria-label={name} title={name} aria-pressed={tool === id} onClick={() => pick(id)}><Icon /> <span>{name}</span></button>)}
        <i />
        <button className="tool" aria-label="Desfazer" title={keys("Desfazer (⌘Z)")} disabled={!marks || busy} onClick={() => void undo()}><UndoIcon /></button>
        <button className="tool" aria-label="Apagar tudo" title="Apagar tudo" disabled={!marks || busy} onClick={() => void all("clear")}><TrashIcon /></button>
      </div>
      <PreviewAsk label="Explicação do desenho" hint={marks ? "Quer explicar? Se não, é só enviar." : "Quer explicar algo?"} busy={busy} ready={marks > 0} send={(said) => void send(said)} close={close}>
        <p><DrawIcon /><b>{marks ? (marks === 1 ? "1 marca no desenho" : `${marks} marcas no desenho`) : "Desenhe por cima do site"}</b><span>{marks ? "A página fica parada até você enviar." : tool === "text" ? "Clique onde quer escrever." : "Role antes até a parte que quer mudar."}</span></p>
      </PreviewAsk>
    </>
  );
}
