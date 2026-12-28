import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type Attachment, type Draft, fromFiles, fromPaths, pastedFiles, pickFiles, quote } from "./attachments";
import { matching, type SlashCommand } from "./commands";
import { MicButton, useDictation, VoiceProblem } from "./Dictation";
import { AttachIcon, CloseIcon, FileIcon, SendIcon, StopIcon } from "./icons";
import { Thumb } from "./PictureViewer";
import { cancel, finish } from "./voice";
import { command, mac } from "./platform";

/** Who receives files dropped on the window: a pane id or "home". */
export const drops = new Map<string, (paths: string[]) => void>();
/** Puts a message back in the field, before what is already there. */
export const refill = new Map<string, (draft: Draft) => void>();
/** What was being written, kept while another tab is on screen. */
const drafts = new Map<string, Draft>();
const EMPTY: Draft = { text: "", attachments: [] };

/** For a message that could not be sent, whether its field is on screen or not. */
export function giveBack(id: string, draft: Draft) {
  const put = refill.get(id);
  if (put) put(draft);
  else drafts.set(id, draft);
}

export function Files({ list, remove }: { list: Attachment[]; remove?: (id: string) => void }) {
  const pictures = list.filter((a) => a.data && a.kind === "image");
  const images = pictures.map((a) => `data:${a.media};base64,${a.data}`);
  return (
    <ul className="files">
      {list.map((a) => (
        <li key={a.id} data-kind={a.data && a.kind === "image" ? "image" : undefined} data-error={!!a.error || undefined} title={a.error ?? a.path}>
          {a.data && a.kind === "image" ? <Thumb images={images} at={pictures.indexOf(a)} alt={a.name} /> : <><FileIcon /><span>{a.error ?? a.name}</span></>}
          {remove && <button type="button" aria-label={`Remover ${a.name}`} onClick={() => remove(a.id)}><CloseIcon /></button>}
        </li>
      ))}
    </ul>
  );
}

type Props = {
  /** Identifies the draft and the drop target. */
  id: string;
  active: boolean;
  shell?: boolean;
  placeholder: string;
  label: string;
  sendLabel: string;
  commands: (open: boolean) => { list: SlashCommand[]; state: string };
  /** `now` when sent with ⌘, for who can also wait. */
  onSend: (draft: Draft, now: boolean) => void;
  /** "!" typed first, and Backspace on an empty shell line. */
  onShell?: (shell: boolean) => void;
  /** Shows a stop button in place of send while there is nothing written. */
  onStop?: () => void;
  /** Nothing can be sent for a moment. */
  busy?: boolean;
  children?: ReactNode;
};

export function Composer({ id, active, shell = false, placeholder, label, sendLabel, commands, onSend, onShell, onStop, busy = false, children }: Props) {
  const [draft, setDraft] = useState<Draft>(() => drafts.get(id) ?? EMPTY);
  const { text, attachments } = draft;
  const [reading, setReading] = useState(0);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (draft === EMPTY) drafts.delete(id);
    else drafts.set(id, draft);
  }, [id, draft]);
  useEffect(() => {
    if (active) field.current?.focus();
  }, [active, shell]);
  useLayoutEffect(() => {
    const el = field.current!;
    el.style.height = "0";
    const { paddingTop, paddingBottom } = getComputedStyle(el);
    el.style.height = `${Math.min(el.scrollHeight - parseFloat(paddingTop) - parseFloat(paddingBottom), 220)}px`;
  }, [text]);

  const attach = async (files: Promise<Attachment[]>) => {
    setReading((n) => n + 1);
    try {
      const added = await files;
      setDraft((d) => ({ ...d, attachments: [...d.attachments, ...added] }));
    } finally {
      setReading((n) => n - 1);
      field.current?.focus();
    }
  };
  useEffect(() => {
    drops.set(id, (paths) => {
      if (shell) setDraft((d) => ({ ...d, text: `${d.text}${paths.map(quote).join(" ")} ` }));
      else void attach(fromPaths(paths));
    });
    refill.set(id, (back) => {
      setDraft((d) => ({ text: [back.text, d.text].filter(Boolean).join("\n\n"), attachments: [...back.attachments, ...d.attachments] }));
      field.current?.focus();
    });
    return () => {
      drops.delete(id);
      refill.delete(id);
    };
  }, [id, shell]);

  const send = (message = text, now = false) => {
    if (reading || busy || speaking) return;
    // Sending can take this field off the screen before the state below is kept
    drafts.delete(id);
    onSend({ text: message.trim(), attachments: shell ? [] : attachments }, now);
    setDraft(EMPTY);
  };
  const empty = !text.trim() && !attachments.length;

  // Open while the command name is being written; after a space it is arguments
  const [at, setAt] = useState(0);
  const [closed, setClosed] = useState(false);
  const menu = !shell && !closed && /^\/\S*$/.test(text);
  const { list, state } = commands(menu);
  const shown = useMemo(() => (menu ? matching(list, text.slice(1)) : []), [menu, list, text]);
  const picked = shown[Math.min(at, shown.length - 1)];
  const options = useRef<HTMLDivElement>(null);
  useEffect(() => {
    options.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [picked]);
  const write = (value: string) => {
    setDraft((d) => ({ ...d, text: value }));
    setAt(0);
    if (!value.startsWith("/")) setClosed(false);
  };
  const listId = `commands-${id}`;
  const { voice, start } = useDictation(id, active && !shell && !busy, field, (said) => setDraft((d) => ({ ...d, text: said })));
  const speaking = !!voice && voice.is !== "failed";

  return (
    <>
      <form
        className="composer"
        data-speaking={speaking || undefined}
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
        onPointerDown={(e) => {
          if ((e.target as Element).closest("button, select, textarea")) return;
          e.preventDefault();
          field.current?.focus();
        }}
      >
        {!shell && (!!attachments.length || !!reading) && (
          <div className="attached">
            <Files list={attachments} remove={(gone) => setDraft((d) => ({ ...d, attachments: d.attachments.filter((a) => a.id !== gone) }))} />
            {!!reading && <span className="signal" data-is="working" role="status" aria-label="Lendo anexos" />}
          </div>
        )}
        <textarea
          ref={field}
          rows={1}
          value={text}
          spellCheck={false}
          data-mode={shell ? "shell" : "claude"}
          aria-label={label}
          role="combobox"
          aria-expanded={menu}
          aria-controls={listId}
          aria-activedescendant={picked ? `${listId}-${picked.name}` : undefined}
          placeholder={speaking ? (voice.is === "listening" ? "Pode falar" : voice.is === "opening" ? "Abrindo o microfone" : "Entendendo") : placeholder}
          readOnly={speaking}
          onChange={(e) => {
            if (onShell && !shell && !text && e.target.value === "!") return onShell(true);
            write(e.target.value);
          }}
          onPaste={(e) => {
            const files = shell ? [] : pastedFiles(e.clipboardData);
            if (!files.length) return;
            e.preventDefault();
            void attach(fromFiles(files));
          }}
          onKeyDown={(e) => {
            if (speaking && (e.key === "Escape" || e.key === "Enter")) {
              e.preventDefault();
              e.stopPropagation();
              return e.key === "Enter" ? finish(id) : cancel(id);
            }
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
              e.stopPropagation();
              return setClosed(true);
            }
            if (e.key === "Backspace" && !text) {
              if (shell) onShell?.(false);
              else if (attachments.length) setDraft((d) => ({ ...d, attachments: d.attachments.slice(0, -1) }));
            }
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (!onStop || !empty) send(text, command(e));
          }}
        />
        <VoiceProblem id={id} voice={voice} />
        <div className="composer-bar">
          {!shell && <button type="button" className="tool" aria-label="Anexar arquivos" title="Anexar imagens e documentos" onClick={() => void attach(pickFiles())}><AttachIcon /></button>}
          {!shell && mac && <MicButton id={id} voice={voice} start={start} />}
          {children}
          {onStop && empty ? (
            <button type="button" className="send" aria-label="Parar" title="Parar (Esc)" onClick={onStop}><StopIcon /></button>
          ) : (
            <button className="send" aria-label={sendLabel} disabled={!!reading || busy || speaking}><SendIcon /></button>
          )}
        </div>
      </form>
      {menu && (
        <div className="commands" id={listId} role="listbox" aria-label="Atalhos" ref={options}>
          {shown.map((c) => (
            <div
              key={c.name}
              id={`${listId}-${c.name}`}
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
          {state === "later" && <p>A lista do opencode aparece com a conversa aberta. Se você já sabe o atalho, pode enviar.</p>}
          {state === "ready" && !shown.length && <p>Nenhum atalho com esse nome</p>}
        </div>
      )}
    </>
  );
}
