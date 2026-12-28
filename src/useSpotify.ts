import { invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";

export type Playback = {
  status: "playing" | "paused" | "stopped" | "closed" | "not-installed" | "permission" | "error";
  title: string;
  artist: string;
  artwork: string;
  durationMs: number;
  positionMs: number;
  uri: string;
  /** From 0 to 100. */
  volume: number;
  shuffling: boolean;
  repeating: boolean;
  /** When this was true, on the clock of performance.now(). */
  at: number;
};
export type Command = "playpause" | "next" | "previous" | "open" | "volume" | "seek" | "shuffle" | "repeat";

let state: Playback | null = null;
const listeners = new Set<() => void>();
let timer = 0;
let busy = false;
/** Something depends on knowing it even while the window is hidden. */
let always = false;

function show(next: Playback) {
  state = next;
  listeners.forEach((l) => l());
}

/** Asks often while music plays and rarely otherwise. */
async function poll() {
  clearTimeout(timer);
  if (busy || !listeners.size || (document.hidden && !always)) return;
  busy = true;
  const asked = performance.now();
  const next = await invoke<Omit<Playback, "at">>("spotify_state").catch(() => null);
  busy = false;
  // The answer is about some moment while it was being asked
  if (next) show({ ...next, at: (asked + performance.now()) / 2 });
  timer = window.setTimeout(poll, next?.status === "playing" || (always && next?.status !== "not-installed") ? 3000 : 8000);
}

function soon() {
  clearTimeout(timer);
  // Spotify takes a moment to publish the new track
  timer = window.setTimeout(poll, 350);
}

export function watchSpotify(listener: () => void) {
  if (!listeners.size) {
    window.addEventListener("focus", soon);
    document.addEventListener("visibilitychange", soon);
  }
  listeners.add(listener);
  if (listeners.size === 1) void poll();
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    clearTimeout(timer);
    window.removeEventListener("focus", soon);
    document.removeEventListener("visibilitychange", soon);
  };
}
export const playback = () => state;
export function keepWatching(on: boolean) {
  if (on === always) return;
  always = on;
  if (on) soon();
}

/** What each command changes, shown before Spotify confirms it. */
const after = (s: Playback, command: Command, value: number): Partial<Playback> | null => {
  if (command === "volume") return { volume: value };
  if (command === "shuffle") return { shuffling: !!value };
  if (command === "repeat") return { repeating: !!value };
  if (command === "seek") return { positionMs: value, at: performance.now() };
  if (command === "playpause") return { positionMs: positionOf(s), at: performance.now(), status: s.status === "playing" ? "paused" : "playing" };
  return null;
};

export function sendSpotify(command: Command, value = 0) {
  // Answer the click right away; the next poll corrects it if needed
  const change = state && after(state, command, value);
  if (change) show({ ...state!, ...change });
  void invoke("spotify_send", { command, value }).catch(() => {}).then(soon);
}

/** A playlist, or a song inside one. Rejects with a sentence for the user. */
export const playSpotify = (uri: string, context?: string) => invoke<void>("spotify_play", { uri, context }).finally(soon);

/** Where the song is now, not when Spotify was last asked. */
export const positionOf = (p: Playback, now = performance.now()) =>
  p.status === "playing" ? Math.min(p.durationMs || Infinity, p.positionMs + Math.max(0, now - p.at)) : p.positionMs;

export const useSpotify = () => ({ state: useSyncExternalStore(watchSpotify, playback), send: sendSpotify });
