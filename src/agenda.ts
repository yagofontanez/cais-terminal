import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { useStore } from "./store";

export type Meeting = { title: string; start: number; end: number; link: string | null };

/** The one that matters at `now`, in seconds: just started, or starting within the hour. */
export function upcoming(list: Meeting[], now: number): { meeting: Meeting; when: string; near: boolean } | null {
  // Late is still worth joining, but not for the whole meeting
  const fits = list.filter((m) => m.end > now && now - m.start < 600 && m.start - now <= 3600);
  const meeting = fits.find((m) => m.start - now > -60 && m.start - now <= 300) ?? fits[0];
  if (!meeting) return null;
  const minutes = Math.ceil((meeting.start - now) / 60);
  const late = Math.floor((now - meeting.start) / 60);
  const when = minutes > 0 ? `em ${minutes} min` : late > 0 ? `começou há ${late} min` : "agora";
  return { meeting, when, near: minutes <= 5 };
}

export type Access = "granted" | "denied" | "unasked";

export function useMeeting() {
  const on = useStore().ambient.agenda;
  const [list, setList] = useState<Meeting[]>([]);
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    if (!on) return setList([]);
    let gone = false;
    let read = 0;
    const tick = () => {
      if (document.hidden) return;
      setNow(Date.now() / 1000);
      if (Date.now() - read < 58000) return;
      read = Date.now();
      invoke<Meeting[]>("agenda_next").then((l) => !gone && setList(l), () => {});
    };
    tick();
    const timer = window.setInterval(tick, 10000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      gone = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [on]);
  return upcoming(list, now);
}
