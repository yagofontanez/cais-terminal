import { Channel, invoke } from "@tauri-apps/api/core";
import { useEffect, useSyncExternalStore } from "react";

/** What moves the eclipse: the beat and how full the sound is, from 0 to 1. Read on every frame. */
export const pulse = { beat: 0, loud: 0 };

type Heard = { now: [number, number] } | "silent" | "unsupported";
export type Problem = "silent" | "unsupported" | null;
let problem: Problem = null;
const listeners = new Set<() => void>();
function tell(next: Problem) {
  if (next === problem) return;
  problem = next;
  listeners.forEach((l) => l());
}
/** Why the eclipse does not follow the music, when it should. */
export const usePulseProblem = () => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), () => problem);

/** Follows the music while `on`. The Mac is only listened to during that time. */
export function usePulse(on: boolean) {
  useEffect(() => {
    if (!on) return;
    let gone = false;
    const channel = new Channel<Heard>();
    channel.onmessage = (heard) => {
      if (gone) return;
      if (typeof heard === "string") return tell(heard);
      [pulse.beat, pulse.loud] = heard.now;
      if (heard.now[1] > 0.02) tell(null);
    };
    void invoke("music_listen", { on: channel });
    return () => {
      gone = true;
      pulse.beat = pulse.loud = 0;
      void invoke("music_stop");
    };
  }, [on]);
}
