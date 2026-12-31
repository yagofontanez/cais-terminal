import { Channel, invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import { chats } from "./chats";
import { leaves } from "./layout";
import { mac } from "./platform";
import { hush } from "./sounds";
import { cancels, chosen, headline, type News, type Spoken, spokenAsk, yesOrNo } from "./spoken";
import { currentTab, getState, paneTitle, panesOf, rootOf, subscribe } from "./store";
import type { Playback } from "./useSpotify";
import { cancel as cancelVoice, dictate, finish } from "./voice";

const VOICE = "radio";
/** How long an answer is waited for after the voice stops. */
const WINDOW = 20000;

export type OnAir = {
  is: "speaking" | "open" | "listening" | "sending" | "failed";
  /** What was just said, by the radio or by the user. */
  text: string;
  /** Who an answer goes to; without it there is only something to hear. */
  to?: { pane: string; project: string };
};
let air: OnAir | null = null;
/** What the answer is about: a permission, a question or, without it, the next message. */
let about: { ask: string; spoken: Spoken } | null = null;
let turn = 0;
let timer = 0;
let held = false;
const listeners = new Set<() => void>();
function show(next: OnAir | null) {
  air = next;
  listeners.forEach((l) => l());
}
export const useRadio = () => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), () => air);
/** The right ⌥ answers the radio now, wherever the cursor is. */
export const answering = () => !!air?.to && air.is !== "failed";

// Music goes down while someone talks, and back to where it was unless it was moved meanwhile.
// One change at a time: reading the volume in the middle of another would take the low one for the user's.
let lowered: { was: number; low: number } | null = null;
let quiet = false;
let changing: Promise<void> = Promise.resolve();
const spotify = () => invoke<Omit<Playback, "at">>("spotify_state").catch(() => null);
const volume = (value: number) => invoke("spotify_send", { command: "volume", value }).catch(() => {});
function setQuiet(on: boolean) {
  quiet = on;
  hush(on);
  return (changing = changing.then(async () => {
    if (quiet === !!lowered) return;
    const now = await spotify();
    if (quiet) {
      if (now?.status !== "playing" || now.volume < 8) return;
      lowered = { was: now.volume, low: Math.round(now.volume * 0.25) };
      return void (await volume(lowered.low));
    }
    const { was, low } = lowered!;
    lowered = null;
    if (now && Math.abs(now.volume - low) <= 2) await volume(was);
  }));
}

/** True when it was said to the end. */
async function say(text: string): Promise<boolean> {
  const mine = turn;
  await setQuiet(true);
  if (mine !== turn) return false;
  try {
    return await invoke<boolean>("radio_say", { text });
  } finally {
    // Whoever interrupted it may still be talking
    if (air?.is !== "listening") void setQuiet(false);
  }
}

/** The difficult client of the preview has the voice now, and the news wait. */
let guest = false;
/** True when it was said to the end. */
export async function speakAs(who: string, text: string): Promise<boolean> {
  if (air && air.is !== "failed") hangUp();
  guest = true;
  await setQuiet(true);
  // Told to stop before it even started
  if (!guest) return false;
  return invoke<boolean>("radio_say", { text, who });
}
export function silence() {
  if (!guest) return;
  guest = false;
  void invoke("radio_stop");
  void setQuiet(false);
  if (news.size) timer = window.setTimeout(announce, 1500);
}

function find(id: string) {
  for (const project of getState().projects) for (const pane of panesOf(project)) if (pane.id === id) return { project, pane };
  return null;
}

export function hangUp() {
  turn++;
  clearTimeout(timer);
  const was = air?.is;
  held = false;
  about = null;
  show(null);
  void invoke("radio_unkey");
  void invoke("radio_stop");
  if (was === "listening") cancelVoice(VOICE);
  void setQuiet(false);
  // Others may have finished meanwhile
  if (news.size) timer = window.setTimeout(announce, 1500);
}

function fail(error: unknown) {
  hangUp();
  show({ is: "failed", text: String(error) });
  timer = window.setTimeout(() => air?.is === "failed" && show(null), 9000);
}

/** Says something and then waits for an answer, if there is who to answer to. */
async function speak(text: string, to?: OnAir["to"]) {
  const mine = ++turn;
  clearTimeout(timer);
  show({ is: "speaking", text, to });
  // Answers are spoken, and only macOS recognizes speech by itself
  const answerable = mac && !!to;
  if (answerable) watchKey();
  try {
    await say(text);
  } catch (error) {
    if (mine === turn) fail(error);
    return;
  }
  if (mine !== turn) return;
  if (!answerable) return hangUp();
  show({ is: "open", text, to });
  timer = window.setTimeout(hangUp, WINDOW);
}

function watchKey() {
  const channel = new Channel<boolean>();
  channel.onmessage = (down) => {
    if (!answering()) return;
    if (down) listen();
    else if (held) {
      held = false;
      finish(VOICE);
    }
  };
  void invoke("radio_key", { on: channel });
}

function listen() {
  const to = air?.to;
  if (!to) return;
  held = true;
  const mine = ++turn;
  clearTimeout(timer);
  let said = "";
  show({ is: "listening", text: "", to });
  void invoke("radio_stop");
  void setQuiet(true);
  void dictate(VOICE, true, (text) => {
    if (mine !== turn) return;
    said = text;
    show({ is: "listening", text, to });
  }, (problem) => {
    if (mine !== turn) return;
    held = false;
    void setQuiet(false);
    if (problem) return fail(problem);
    void answer(said.trim(), to);
  });
}

async function answer(said: string, to: NonNullable<OnAir["to"]>) {
  if (!said) return speak("Não ouvi nada. Tente de novo.", to);
  if (cancels(said)) return speak("Cancelado.");
  const chat = chats.get(to.pane);
  if (!chat) return speak("Essa conversa foi fechada.");
  if (about) {
    const { ask: id, spoken } = about;
    // It may have been answered on the screen in the meantime
    const ask = chat.asks.find((a) => a.id === id);
    if (!ask) return speak("Isso já foi respondido.");
    if (spoken.is === "permission") {
      const yes = yesOrNo(said);
      if (yes === null) return speak("Não entendi. Diga sim ou não.", to);
      if (yes) chat.allow(ask);
      else chat.deny(ask);
      return speak(yes ? "Permitido." : "Recusado.");
    }
    if (spoken.is === "question") {
      const reply = chosen(said, spoken.options);
      chat.allow(ask, { ...ask.input, answers: { [spoken.question]: reply } });
      return speak(`Respondi: ${reply}`);
    }
  }
  // Read back before it goes, since nobody is looking; speaking again replaces it
  const mine = ++turn;
  show({ is: "sending", text: said, to });
  try {
    await say(`Enviando: ${said}`);
  } catch (error) {
    if (mine === turn) fail(error);
    return;
  }
  // Given up on, or replaced by another answer
  if (mine !== turn) return;
  if (chats.get(to.pane) !== chat || chat.ended !== null) return fail("A conversa não está mais aberta, e a mensagem não foi enviada.");
  chat.enqueue({ text: said, attachments: [] });
  hangUp();
}

/** What happened and was not said yet, by pane. */
const news = new Map<string, News["is"]>();

async function announce() {
  if ((air && air.is !== "failed") || guest) return; // hangUp and silence call again
  const { info, ambient } = getState();
  const all = [...news].flatMap(([id, is]) => {
    const at = find(id);
    // Seen or answered in the meantime
    return at && info[id]?.status === is ? [{ id, is, ...at }] : [];
  });
  news.clear();
  if (!ambient.radio || !all.length || !(await invoke<boolean>("radio_free"))) return;
  if ((air && air.is !== "failed") || guest) return;
  const target = all.findLast((n) => n.is === "waiting") ?? all.at(-1)!;
  const chat = chats.get(target.id);
  const ask = target.is === "waiting" ? chat?.asks[0] : undefined;
  const spoken = ask && spokenAsk(ask, rootOf(target.pane, target.project));
  about = ask && spoken ? { ask: ask.id, spoken } : null;
  const heading = headline(all.map((n) => ({ project: n.project.name, title: n.pane.title ?? "", is: n.is })));
  // In the agent's own interface, or waiting for something to be read, there is nothing to answer here
  const can = !!chat && (target.is === "done" || (!!spoken && spoken.is !== "look"));
  void speak([heading, spoken && (all.length > 1 ? `${target.project.name}. ${spoken.text}` : spoken.text)].filter(Boolean).join(" "), can ? { pane: target.id, project: target.project.name } : undefined);
}

/** So the voice and its settings can be tried. */
export const tryRadio = () => {
  if (air && air.is !== "failed") return hangUp();
  silence();
  void speak("Rádio dos agentes no ar. Quando alguém terminar ou precisar de você, eu aviso.");
};

export function startRadio() {
  let last = getState().info;
  subscribe(() => {
    const { info, ambient, projects } = getState();
    if (info === last) return;
    const before = last;
    last = info;
    if (!ambient.radio) return;
    const tab = currentTab();
    const seen = document.hasFocus() && !document.hidden && tab ? leaves(tab.root).map((p) => p.id) : [];
    for (const pane of projects.flatMap(panesOf)) {
      const [was, is] = [before[pane.id]?.status, info[pane.id]?.status];
      if (pane.kind !== "claude" || was === is) continue;
      if ((is === "waiting" || (is === "done" && (was === "working" || was === "waiting"))) && !seen.includes(pane.id)) news.set(pane.id, is);
    }
    if (!news.size || (air && air.is !== "failed")) return;
    // Those who finish together are announced together
    clearTimeout(timer);
    timer = window.setTimeout(announce, 1200);
  });
}

export const radioTitle = (id: string) => {
  const at = find(id);
  return at ? paneTitle(at.pane, at.project) : "";
};
