import { openUrl } from "@tauri-apps/plugin-opener";
import { type RefObject, useEffect, useRef } from "react";
import { CloseIcon, MicIcon } from "./icons";
import { answering } from "./onair";
import { cancel, dictate, finish, HOLD, join, levels, useVoice, type Voice } from "./voice";
import { mac } from "./platform";

/** Hold the right ⌥, or click the button, and speak: the words appear where the cursor is. */
export function useDictation(id: string, on: boolean, field: RefObject<HTMLTextAreaElement | null>, write: (text: string) => void) {
  const voice = useVoice(id);
  const start = (held: boolean) => {
    const el = field.current;
    if (!el) return;
    const [before, after] = [el.value.slice(0, el.selectionStart), el.value.slice(el.selectionEnd)];
    const whole = el.value;
    void dictate(id, held, (said) => {
      const upTo = join(before, said);
      write(said ? join(upTo, after) : whole);
      // After React writes the text, which moves the cursor to the end
      requestAnimationFrame(() => said && field.current?.setSelectionRange(upTo.length, upTo.length));
    });
  };
  const latest = useRef(start);
  latest.current = start;
  useEffect(() => {
    // Only macOS recognizes speech by itself, and on Windows this key types accents
    if (!on || !mac) return;
    let timer = 0;
    let held = false;
    const down = (e: KeyboardEvent) => {
      clearTimeout(timer);
      if (e.code !== "AltRight" || e.repeat || e.metaKey || e.ctrlKey || e.shiftKey) return;
      // The radio is waiting for an answer, or the cursor is in another field that takes the voice
      const own = document.activeElement?.closest("[data-voice]");
      if (answering() || (own && own !== field.current)) return;
      timer = window.setTimeout(() => {
        held = true;
        latest.current(true);
      }, HOLD);
    };
    const up = () => {
      clearTimeout(timer);
      if (held) finish(id);
      held = false;
    };
    const release = (e: KeyboardEvent) => e.code === "AltRight" && up();
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", release, true);
    window.addEventListener("blur", up);
    return () => {
      up();
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", release, true);
      window.removeEventListener("blur", up);
    };
  }, [id, on]);
  useEffect(() => () => cancel(id), [id]);
  return { voice, start: () => start(false) };
}

export function MicButton({ id, voice, start }: { id: string; voice: Voice | null; start: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  const live = !!voice && voice.is !== "failed";
  useEffect(() => {
    if (!live) return;
    const show = (level: number) => button.current?.style.setProperty("--level", level.toFixed(3));
    levels.add(show);
    return () => {
      levels.delete(show);
      show(0);
    };
  }, [live]);
  return (
    <button
      ref={button}
      type="button"
      className="tool mic"
      data-is={live ? voice.is : undefined}
      aria-pressed={live}
      aria-label={live ? "Parar de ouvir" : "Ditar"}
      title={live ? "Parar de ouvir (Esc descarta)" : "Ditar (ou segure ⌥ direita e fale)"}
      // Keeps the cursor in the text
      onPointerDown={(e) => e.preventDefault()}
      onClick={() => (live ? finish(id) : start())}
    >
      <MicIcon />
    </button>
  );
}

export function VoiceProblem({ id, voice }: { id: string; voice: Voice | null }) {
  if (voice?.is !== "failed") return null;
  const { settings } = voice;
  return (
    <p className="voice-problem" role={voice.notice ? "status" : "alert"}>
      <span>{voice.problem}</span>
      {settings && <button type="button" onClick={() => void openUrl(`x-apple.systempreferences:com.apple.preference.security?${settings}`)}>Abrir Ajustes</button>}
      <button type="button" className="tool" aria-label="Fechar aviso" onClick={() => cancel(id)}><CloseIcon /></button>
    </p>
  );
}
