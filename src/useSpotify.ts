import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useState } from "react";

export type Playback = {
  status: "playing" | "paused" | "stopped" | "closed" | "not-installed" | "permission" | "error";
  title: string;
  artist: string;
  artwork: string;
  durationMs: number;
  positionMs: number;
};
export type Command = "playpause" | "next" | "previous" | "open";

export async function sendSpotify(command: Command) {
  await invoke("spotify_send", { command }).catch(() => {});
  window.dispatchEvent(new Event("spotify"));
}

/** Asks often while music plays, rarely otherwise, and never while the window is hidden. */
export function useSpotify() {
  const [state, setState] = useState<Playback | null>(null);
  useEffect(() => {
    let timer = 0;
    let busy = false;
    let stopped = false;
    const poll = async () => {
      clearTimeout(timer);
      if (busy || document.hidden) return;
      busy = true;
      const next = await invoke<Playback>("spotify_state").catch(() => null);
      busy = false;
      if (stopped) return;
      if (next) setState(next);
      timer = window.setTimeout(poll, next?.status === "playing" ? 3000 : 8000);
    };
    // Spotify takes a moment to publish the new track
    const soon = () => {
      clearTimeout(timer);
      timer = window.setTimeout(poll, 350);
    };
    void poll();
    window.addEventListener("spotify", soon);
    window.addEventListener("focus", soon);
    document.addEventListener("visibilitychange", soon);
    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener("spotify", soon);
      window.removeEventListener("focus", soon);
      document.removeEventListener("visibilitychange", soon);
    };
  }, []);

  const send = useCallback((command: Command) => {
    // Answer the click right away; the next poll corrects it if needed
    if (command === "playpause")
      setState((s) => s && { ...s, status: s.status === "playing" ? "paused" : "playing" });
    void sendSpotify(command);
  }, []);
  return { state, send };
}
