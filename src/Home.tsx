import { invoke } from "@tauri-apps/api/core";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { matching, useCommands } from "./commands";
import { ClaudeIcon, HistoryIcon, SendIcon, ShellIcon } from "./icons";
import { actions, type Project, useStore } from "./store";

export type Conversation = { id: string; title: string; modified: number };

const relative = new Intl.RelativeTimeFormat("pt-BR", { numeric: "auto" });
export function ago(seconds: number): string {
  const diff = seconds - Date.now() / 1000;
  for (const [unit, size] of [["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]] as const)
    if (-diff >= size) return relative.format(Math.round(diff / size), unit);
  return "agora";
}

/** Null while loading. */
export function useHistory(path: string | undefined) {
  const [list, setList] = useState<Conversation[] | null>(null);
  useEffect(() => {
    let current = true;
    if (path) void invoke<Conversation[]>("claude_history", { path }).then((l) => current && setList(l));
    return () => void (current = false);
  }, [path]);
  return list;
}

export function Welcome() {
  return (
    <div className="home">
      <h1>Abra um <b>projeto</b></h1>
      <p>Cada um tem suas conversas, seus terminais e sua cor.</p>
      <div className="starts">
        <button className="primary" onClick={() => actions.overlay({ type: "palette" })}>Buscar projeto <kbd>⌘P</kbd></button>
        <button onClick={() => void actions.pickFolder()}>Escolher pasta <kbd>⌘O</kbd></button>
      </div>
    </div>
  );
}

function Composer({ project }: { project: Project }) {
  const { overlay } = useStore();
  const [text, setText] = useState("");
  const [mode, setMode] = useState<"claude" | "shell">("claude");
  const field = useRef<HTMLTextAreaElement>(null);
  const claude = mode === "claude";
  useEffect(() => {
    if (!overlay) field.current?.focus();
  }, [overlay, mode]);
  useLayoutEffect(() => {
    const el = field.current!;
    el.style.height = "0";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);
  const send = (message = text) => actions.newTab(mode, undefined, message.trim() || undefined);

  // Open while the command name is being written; after a space it is arguments
  const [at, setAt] = useState(0);
  const [closed, setClosed] = useState(false);
  const menu = claude && !closed && /^\/\S*$/.test(text);
  const { list, state } = useCommands(project.path, menu);
  const shown = useMemo(() => (menu ? matching(list, text.slice(1)) : []), [menu, list, text]);
  const picked = shown[Math.min(at, shown.length - 1)];
  const options = useRef<HTMLDivElement>(null);
  useEffect(() => {
    options.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [picked]);
  const write = (value: string) => {
    setText(value);
    setAt(0);
    if (!value.startsWith("/")) setClosed(false);
  };

  return (
    <>
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
      onPointerDown={(e) => {
        if (e.target instanceof HTMLButtonElement || e.target === field.current) return;
        e.preventDefault();
        field.current?.focus();
      }}
    >
      <textarea
        ref={field}
        rows={1}
        value={text}
        spellCheck={false}
        data-mode={mode}
        aria-label={claude ? "Mensagem para o Claude" : "Comando"}
        role="combobox"
        aria-expanded={menu}
        aria-controls="commands"
        aria-activedescendant={picked ? `command-${picked.name}` : undefined}
        placeholder={claude ? "Peça algo ao Claude, / para atalhos ou ! para o terminal" : "Comando para rodar neste projeto"}
        onChange={(e) => {
          if (claude && !text && e.target.value === "!") return setMode("shell");
          write(e.target.value);
        }}
        onKeyDown={(e) => {
          if (picked && !e.nativeEvent.isComposing) {
            const move = { ArrowDown: 1, ArrowUp: -1 }[e.key];
            if (move) {
              e.preventDefault();
              return setAt((shown.indexOf(picked) + move + shown.length) % shown.length);
            }
            if (e.key === "Tab" && !e.shiftKey) {
              e.preventDefault();
              return write(`/${picked.name} `);
            }
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              return send(`/${picked.name}`);
            }
          }
          if (menu && e.key === "Escape") {
            e.preventDefault();
            return setClosed(true);
          }
          if (e.key === "Backspace" && !text && !claude) setMode("claude");
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          send();
        }}
      />
      <div className="composer-bar">
        <div className="modes" role="radiogroup" aria-label="Abrir em">
          <button type="button" role="radio" aria-checked={claude} onClick={() => setMode("claude")}><ClaudeIcon /> Claude</button>
          <button type="button" role="radio" aria-checked={!claude} onClick={() => setMode("shell")}><ShellIcon /> Terminal</button>
        </div>
        <span className="where">{project.path.replace(/^\/Users\/[^/]+/, "~")}</span>
        <button className="send" aria-label={claude ? "Começar conversa" : "Abrir terminal"}><SendIcon /></button>
      </div>
    </form>
    {menu && (
      <div className="commands" id="commands" role="listbox" aria-label="Atalhos do Claude" ref={options}>
        {shown.map((c) => (
          <div
            key={c.name}
            id={`command-${c.name}`}
            role="option"
            aria-selected={c === picked}
            onPointerMove={() => c !== picked && setAt(shown.indexOf(c))}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => send(`/${c.name}`)}
          >
            <strong>/{c.name}</strong>
            {c.hint && <small>{c.hint}</small>}
            <span>{c.description}</span>
          </div>
        ))}
        {state === "loading" && <p>Buscando suas skills e plugins</p>}
        {state === "failed" && <p>O Claude não enviou a lista completa. Qualquer atalho digitado ainda funciona.</p>}
        {state === "ready" && !shown.length && <p>Nenhum atalho com esse nome</p>}
      </div>
    )}
    </>
  );
}

export function ProjectHome({ project }: { project: Project }) {
  const history = useHistory(project.path);
  return (
    <div className="home">
      <h1>O que vamos fazer em <b>{project.name}</b>?</h1>
      <Composer project={project} />
      {!!history?.length && (
        <section className="recent" aria-label="Continuar uma conversa">
          {history.slice(0, 3).map((c) => (
            <button key={c.id} onClick={() => actions.resume(c.id, c.title)}>
              <HistoryIcon />
              <span>{c.title}</span>
              <time>{ago(c.modified)}</time>
            </button>
          ))}
        </section>
      )}
    </div>
  );
}
