import { invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import { type Period, rangeOf, sayRange } from "./period";
import { accountOf, getState, type Project } from "./store";

type Written = { text: string; commits: number; conversations: number };
export type ReportState = { writing: boolean; said: string; text: string; from: Pick<Written, "commits" | "conversations"> | null; error: string };

/** Kept while the app is open: writing goes on with the window closed, and what was edited stays. */
let report: ReportState = { writing: false, said: "", text: "", from: null, error: "" };
const listeners = new Set<() => void>();
const set = (patch: Partial<ReportState>) => {
  report = { ...report, ...patch };
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
export const useReport = () => useSyncExternalStore(subscribe, () => report);
export const editReport = (text: string) => set({ text });

export async function writeReport(projects: Project[], period: Period) {
  if (report.writing || !projects.length) return;
  const range = rangeOf(period);
  const said = sayRange(range);
  const { agent, opencodeModel, account } = getState();
  // The one they share, or else the default
  const chosen = new Set(projects.map((p) => accountOf(p)));
  set({ writing: true, error: "" });
  try {
    const { text, ...from } = await invoke<Written>("report", {
      places: projects.map((p) => ({ name: p.name, path: p.path, copies: (p.tasks ?? []).map((t) => t.path), trusted: !!p.trusted })),
      period: { since: range.since.toISOString(), until: range.until.toISOString(), from: +range.since / 1000, to: +range.until / 1000 },
      name: said,
      opencode: agent === "opencode",
      model: opencodeModel ?? null,
      account: (chosen.size === 1 ? [...chosen][0] : account) || null,
    });
    set({ text, from, said });
  } catch (error) {
    set({ error: String(error) });
  }
  set({ writing: false });
}
