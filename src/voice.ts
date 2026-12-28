import { Channel, invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import { hush } from "./sounds";

type Heard = { kind: "text"; text: string; end: boolean; last: boolean } | { kind: "level"; value: number } | { kind: "error"; text: string };
type Access = "granted" | "unasked" | "microphone" | "speech";
export type Voice = {
  /** The field being dictated to. */
  id: string;
  is: "opening" | "listening" | "ending" | "failed";
  problem?: string;
  /** Which part of the system settings solves it. */
  settings?: "Privacy_Microphone" | "Privacy_SpeechRecognition";
  /** It is not a failure, only something to know. */
  notice?: boolean;
};

const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * Puts together what the Mac understands. It rewrites the sentence as it hears more, and after a
 * pause it may start again from nothing, forgetting what came before.
 */
export class Said {
  private before = "";
  private now = "";
  private ended = false;

  hear(text: string, end = false): string {
    const [old, fresh] = [words(this.now), words(text)];
    if (fresh.length) {
      const same = fresh[0] === old[0];
      // Half of it does not disappear in a revision
      const again = old.length > 0 && !same && (this.ended || (old.length > 3 && fresh.length * 2 <= old.length));
      if (again) this.before = join(this.before, this.now);
      this.now = text;
    }
    this.ended = end;
    return join(this.before, this.now);
  }
}

/** Adds what was said to what was written, with a space only where it is missing. */
export function join(...parts: string[]): string {
  return parts.reduce((all, part) => (!all || !part || /\s$/.test(all) || /^[\s.,;:!?)]/.test(part) ? all + part : `${all} ${part}`), "");
}

/** Long enough to tell holding the key from typing an accent with it. */
export const HOLD = 220;

let voice: Voice | null = null;
let turn = 0;
let say: (text: string) => void = () => {};
let over: (problem?: string) => void = () => {};
let timer = 0;
const listeners = new Set<() => void>();
/** How loud the voice is, for what moves with it without drawing the whole field again. */
export const levels = new Set<(level: number) => void>();

function show(next: Voice | null) {
  voice = next;
  listeners.forEach((l) => l());
}
export const useVoice = (id: string) =>
  useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), () => (voice?.id === id ? voice : null));

function done(problem?: Omit<Voice, "id" | "is">) {
  turn++;
  clearTimeout(timer);
  hush(false);
  levels.forEach((l) => l(0));
  const id = voice?.id;
  show(problem && id ? { id, is: "failed", ...problem } : null);
  if (problem) timer = window.setTimeout(() => voice?.is === "failed" && show(null), 9000);
  const tell = over;
  over = () => {};
  tell(problem?.problem);
}

const DENIED = {
  microphone: { problem: "O macOS não deixou o Cais usar o microfone.", settings: "Privacy_Microphone" },
  speech: { problem: "O macOS não deixou o Cais reconhecer a sua voz.", settings: "Privacy_SpeechRecognition" },
} as const;

/**
 * `heard` gets everything said so far, each time it changes, and "" when it is cancelled. `ended` is
 * called once nothing else will come, with what went wrong, if something did.
 */
export async function dictate(id: string, held: boolean, heard: (text: string) => void, ended: (problem?: string) => void = () => {}) {
  if (voice && voice.is !== "failed") return ended("O microfone já está em uso em outra mensagem.");
  clearTimeout(timer);
  const mine = ++turn;
  const gone = () => mine !== turn;
  show({ id, is: "opening" });
  say = heard;
  over = ended;
  try {
    let access = await invoke<Access>("voice_access", { ask: false });
    if (gone()) return;
    if (access === "unasked") {
      access = await invoke<Access>("voice_access", { ask: true });
      if (gone()) return;
      // Answering the system's questions takes the hand off the key
      if (access === "granted" && held) return done({ problem: "Pronto. Segure ⌥ direita e fale.", notice: true });
    }
    if (access !== "granted") return done(access === "unasked" ? { problem: "O macOS ainda não respondeu sobre o microfone." } : DENIED[access]);
    const said = new Said();
    const channel = new Channel<Heard>();
    channel.onmessage = (h) => {
      if (gone()) return;
      if (h.kind === "level") return levels.forEach((l) => l(h.value));
      if (h.kind === "error") return done({ problem: h.text });
      heard(said.hear(h.text, h.end));
      if (!h.last) return;
      // It can also stop by itself, with the microphone still open
      if (voice?.is === "listening") void invoke("voice_stop", { cancel: true });
      done();
    };
    hush(true);
    await invoke("voice_start", { on: channel });
    if (gone()) return void invoke("voice_stop", { cancel: true });
    if (voice?.is === "ending") return end();
    show({ id, is: "listening" });
  } catch (error) {
    if (!gone()) done({ problem: String(error) });
  }
}

function end() {
  void invoke("voice_stop", { cancel: false });
  levels.forEach((l) => l(0));
  // The last words take a moment to be understood
  timer = window.setTimeout(() => done(), 2500);
}

/** Stops listening and keeps what was said. */
export function finish(id: string) {
  if (voice?.id !== id || (voice.is !== "listening" && voice.is !== "opening")) return;
  const open = voice.is === "listening";
  show({ id, is: "ending" });
  if (open) end();
}

/** Stops listening and forgets it. */
export function cancel(id: string) {
  if (voice?.id !== id) return;
  if (voice.is !== "failed") {
    void invoke("voice_stop", { cancel: true });
    say("");
  }
  done();
}
