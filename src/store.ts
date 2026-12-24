import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { useSyncExternalStore } from "react";
import type { Draft } from "./attachments";
import { type Agent, AGENTS, forgetQueue } from "./chat";
import { chats } from "./chats";
import { isChat, leaves, neighbor, type Node, type Pane, removePane, setRatio, type Side, splitPane, updatePane } from "./layout";
import { terminals } from "./term";
import { CORONAS, resolveTheme, themeVariables } from "./theme";

export type Tab = { id: string; root: Node; active: string };
export type Project = { id: string; path: string; name: string; corona: number; tabs: Tab[]; activeTab: string | null; /** Agents may run here without asking first. */ trusted?: boolean; /** Last address seen in the preview. */ preview?: string };
export type Info = { process?: string; busy: boolean; cwd?: string; status?: string; session?: string };
export type Activity = "waiting" | "working" | "done" | null;
export type Overlay =
  | { type: "palette" }
  | { type: "history" }
  | { type: "appearance" }
  | { type: "usage" }
  | { type: "menu"; project: string; x: number; y: number }
  | { type: "confirm"; title: string; body: string; action: string; run: () => void }
  | null;

export type State = {
  ready: boolean;
  projects: Project[];
  activeProject: string | null;
  sidebar: boolean;
  fontSize: number;
  /** A theme id or "auto". */
  theme: string;
  /** Who new conversations are with. */
  agent: Agent;
  /** Last model picked in opencode, which does not remember it between conversations. */
  opencodeModel?: string;
  /** Share of the window the side panel takes. */
  sideWidth: number;
  // below: not saved
  info: Record<string, Info>;
  unseen: Record<string, true>;
  branches: Record<string, string>;
  overlay: Overlay;
  finding: boolean;
  /** What is open next to the conversation. */
  side: "review" | "preview" | null;
  /** Files changed in the current project. */
  changes: number;
  /** Goes up each time an agent finishes. */
  finished: number;
  update: "none" | "available" | "installing";
};

let state: State = {
  ready: false, projects: [], activeProject: null, sidebar: true, fontSize: 13, theme: "eclipse", agent: "claude", sideWidth: 0.46,
  info: {}, unseen: {}, branches: {}, overlay: null, finding: false, side: null, changes: 0, finished: 0, update: "none",
};
/** Waiting for its pane to start; see newTab. */
export const firstInput = new Map<string, Draft>();
const listeners = new Set<() => void>();
let saveTimer = 0;

function save(): Promise<unknown> {
  clearTimeout(saveTimer);
  saveTimer = 0;
  const { projects, activeProject, sidebar, fontSize, theme, agent, opencodeModel, sideWidth } = state;
  return invoke("save_state", { state: { version: 1, projects, activeProject, sidebar, fontSize, theme, agent, opencodeModel, sideWidth } });
}

function set(patch: Partial<State>) {
  const persist =
    state.ready && (["projects", "activeProject", "sidebar", "fontSize", "theme", "agent", "opencodeModel", "sideWidth"] as const).some((k) => k in patch && patch[k] !== state[k]);
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
  if (persist && !saveTimer) saveTimer = window.setTimeout(() => void save(), 300);
}

export const getState = () => state;
export const subscribe = (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener));
export const useStore = () =>
  useSyncExternalStore(subscribe, getState);

const systemLight = window.matchMedia("(prefers-color-scheme: light)");
export const currentTheme = (s = state) => resolveTheme(s.theme, systemLight.matches);

function applyTheme() {
  const theme = currentTheme();
  const root = document.documentElement;
  root.dataset.mode = theme.light ? "light" : "dark";
  for (const [name, value] of Object.entries(themeVariables(theme))) root.style.setProperty(name, value);
  actions.restyle();
}

const uid = () => crypto.randomUUID();
const basename = (path: string) => path.replace(/\/+$/, "").split("/").pop() || path;

export const currentProject = (s = state) => s.projects.find((p) => p.id === s.activeProject) ?? null;
export const currentTab = (s = state) => {
  const project = currentProject(s);
  return project?.tabs.find((t) => t.id === project.activeTab) ?? null;
};
const visiblePanes = () => {
  const tab = currentTab();
  return tab ? leaves(tab.root).map((p) => p.id) : [];
};

const setProject = (id: string, change: (p: Project) => Project) =>
  set({ projects: state.projects.map((p) => (p.id === id ? change(p) : p)) });
const setTab = (project: string, tab: string, change: (t: Tab) => Tab) =>
  setProject(project, (p) => ({ ...p, tabs: p.tabs.map((t) => (t.id === tab ? change(t) : t)) }));

function locate(pane: string) {
  for (const project of state.projects)
    for (const tab of project.tabs)
      for (const leaf of leaves(tab.root)) if (leaf.id === pane) return { project, tab, pane: leaf };
  return null;
}

function patchPane(id: string, patch: Partial<Pane>) {
  const at = locate(id);
  if (!at) return;
  if (Object.entries(patch).every(([k, v]) => at.pane[k as keyof Pane] === v)) return;
  setTab(at.project.id, at.tab.id, (t) => ({ ...t, root: updatePane(t.root, id, patch) }));
}

/** Whatever is on screen counts as read. */
function markSeen() {
  const ids = visiblePanes().filter((id) => state.unseen[id]);
  if (!ids.length || !document.hasFocus()) return;
  const unseen = { ...state.unseen };
  ids.forEach((id) => delete unseen[id]);
  set({ unseen });
}

export function activity(panes: Pane[], s = state): Activity {
  const found = panes.map((p): Activity => {
    const status = s.info[p.id]?.status;
    if (status === "waiting" || status === "working") return status;
    return s.unseen[p.id] ? "done" : null;
  });
  return found.find((a) => a === "waiting") ?? found.find((a) => a === "working") ?? found.find((a) => a === "done") ?? null;
}

export const agentOf = (pane: Pane): Agent => pane.agent ?? "claude";

export function paneTitle(pane: Pane, project: Project, s = state): string {
  if (pane.kind === "claude") return pane.title || AGENTS[agentOf(pane)];
  const info = s.info[pane.id];
  if (info?.busy && info.process) return /^\d+\.\d+/.test(info.process) ? "claude" : info.process;
  const cwd = info?.cwd ?? pane.cwd;
  return cwd && cwd !== project.path ? basename(cwd) : "Terminal";
}

const makePane = (kind: Pane["kind"], extra: Partial<Pane> = {}): Pane => ({
  type: "pane", id: uid(), kind, ...(kind === "claude" && !extra.agent ? { session: uid() } : {}), ...extra,
});

function dropPanes(panes: Pane[]) {
  const info = { ...state.info };
  const unseen = { ...state.unseen };
  for (const { id } of panes) {
    void terminals.close(id);
    void chats.close(id);
    forgetQueue(id);
    delete info[id];
    delete unseen[id];
  }
  set({ info, unseen });
}

/** Asks first if closing would interrupt something that cannot be picked up again. */
function guard(panes: Pane[], action: string, run: () => void, body?: string) {
  const working = panes.find((p) => state.info[p.id]?.status === "working");
  const process = panes.find((p) => p.kind === "shell" && state.info[p.id]?.busy);
  if (!working && !process) return run();
  set({
    overlay: {
      type: "confirm",
      action,
      title: working ? `O ${AGENTS[agentOf(working)]} ainda está trabalhando` : `${state.info[process!.id].process ?? "Um processo"} ainda está rodando`,
      body: body ?? (working ? "Fechar agora interrompe a tarefa. A conversa continua no histórico." : "Fechar agora encerra o processo."),
      run,
    },
  });
}

function detachPane(id: string) {
  const at = locate(id);
  if (!at) return;
  const { project, tab } = at;
  const root = removePane(tab.root, id);
  if (root) {
    const active = tab.active === id ? leaves(root)[0].id : tab.active;
    setTab(project.id, tab.id, (t) => ({ ...t, root, active }));
  } else {
    setProject(project.id, (p) => {
      const index = p.tabs.findIndex((t) => t.id === tab.id);
      const tabs = p.tabs.filter((t) => t.id !== tab.id);
      const next = tabs[Math.min(index, tabs.length - 1)]?.id ?? null;
      return { ...p, tabs, activeTab: p.activeTab === tab.id ? next : p.activeTab };
    });
  }
  dropPanes([at.pane]);
  markSeen();
}

export const actions = {
  overlay: (overlay: Overlay) => set({ overlay, finding: false }),
  find: (finding: boolean) => set({ finding }),
  /** Opens a side panel, or closes it if it is the one open. */
  side: (side: State["side"]) => set({ side: side === state.side || !currentProject() ? null : side }),
  resizeSide: (width: number) => set({ sideWidth: Math.min(0.72, Math.max(0.28, width)) }),
  setChanges: (changes: number) => changes !== state.changes && set({ changes }),
  toggleSidebar: () => set({ sidebar: !state.sidebar }),

  zoom(delta: number) {
    const fontSize = delta === 0 ? 13 : Math.min(28, Math.max(9, state.fontSize + delta));
    set({ fontSize });
    actions.restyle();
  },
  setAgent: (agent: Agent) => set({ agent }),
  setOpencodeModel: (opencodeModel: string) => set({ opencodeModel }),
  setTheme(theme: string) {
    set({ theme });
    applyTheme();
  },
  restyle() {
    for (const project of state.projects)
      for (const tab of project.tabs)
        for (const pane of leaves(tab.root)) terminals.get(pane.id)?.restyle({ corona: project.corona, fontSize: state.fontSize, theme: currentTheme() });
  },

  addProject(path: string) {
    const existing = state.projects.find((p) => p.path === path);
    if (existing) return actions.selectProject(existing.id);
    const uses = (i: number) => state.projects.filter((p) => p.corona === i).length;
    const corona = CORONAS.map((_, i) => i).sort((a, b) => uses(a) - uses(b))[0];
    const project: Project = { id: uid(), path, name: basename(path), corona, tabs: [], activeTab: null };
    set({ projects: [...state.projects, project], activeProject: project.id });
    void refreshBranches();
  },
  async pickFolder() {
    const path = await openDialog({ directory: true, title: "Escolha a pasta do projeto" });
    if (path) actions.addProject(path);
  },
  selectProject(id: string) {
    set({ activeProject: id, finding: false });
    markSeen();
    void refreshChanges();
  },
  updateProject(id: string, patch: Partial<Pick<Project, "name" | "corona" | "trusted" | "preview">>) {
    setProject(id, (p) => ({ ...p, ...patch }));
    if (patch.corona !== undefined) actions.restyle();
  },
  moveProject(id: string, by: number) {
    const projects = [...state.projects];
    const from = projects.findIndex((p) => p.id === id);
    const to = from + by;
    if (from < 0 || to < 0 || to >= projects.length) return;
    [projects[from], projects[to]] = [projects[to], projects[from]];
    set({ projects });
  },
  removeProject(id: string) {
    const project = state.projects.find((p) => p.id === id);
    if (!project) return;
    const panes = project.tabs.flatMap((t) => leaves(t.root));
    guard(panes, "Remover projeto", () => {
      const index = state.projects.findIndex((p) => p.id === id);
      const projects = state.projects.filter((p) => p.id !== id);
      const next = projects[Math.min(index, projects.length - 1)]?.id ?? null;
      set({ projects, activeProject: state.activeProject === id ? next : state.activeProject });
      dropPanes(panes);
    });
  },

  /** The start screen of a project, where a new conversation is written. */
  home(id = state.activeProject) {
    if (!id) return set({ overlay: { type: "palette" } });
    setProject(id, (p) => ({ ...p, activeTab: null }));
    set({ activeProject: id, finding: false });
  },
  /** `first` is a message for Claude or a command for the shell. It is never saved, so it runs once. */
  newTab(kind: Pane["kind"], extra?: Partial<Pane>, first?: Draft) {
    const project = currentProject();
    if (!project) return set({ overlay: { type: "palette" } });
    const pane = makePane(kind, extra);
    if (first) firstInput.set(pane.id, first);
    const tab: Tab = { id: uid(), root: pane, active: pane.id };
    setProject(project.id, (p) => ({ ...p, tabs: [...p.tabs, tab], activeTab: tab.id }));
  },
  /** Opens a past conversation, or goes to it if it is already open. */
  resume(session: string, title: string, agent?: Pane["agent"]) {
    for (const tab of currentProject()?.tabs ?? [])
      for (const pane of leaves(tab.root)) if (pane.session === session) return actions.reveal(pane.id);
    actions.newTab("claude", { session, title, agent });
  },
  /** Switches a conversation between Cais and the agent's own interface. The conversation goes along. */
  toggleView(id = currentTab()?.active, first?: string) {
    const at = id && locate(id);
    if (!at || at.pane.kind !== "claude") return;
    const swap = async () => {
      await Promise.all([terminals.close(at.pane.id), chats.close(at.pane.id)]);
      if (first) firstInput.set(at.pane.id, { text: first, attachments: [] });
      patchPane(at.pane.id, { view: isChat(at.pane) ? "terminal" : undefined });
    };
    guard([at.pane], "Trocar mesmo assim", () => void swap(), "Trocar agora interrompe a tarefa. A conversa continua do outro lado.");
  },
  selectTab(id: string) {
    const project = state.projects.find((p) => p.tabs.some((t) => t.id === id));
    if (!project) return;
    setProject(project.id, (p) => ({ ...p, activeTab: id }));
    set({ activeProject: project.id, finding: false });
    markSeen();
  },
  cycleTab(by: number) {
    const project = currentProject();
    if (!project || project.tabs.length < 2) return;
    const index = project.tabs.findIndex((t) => t.id === project.activeTab);
    actions.selectTab(project.tabs[(index + by + project.tabs.length) % project.tabs.length].id);
  },
  closeTab(id: string) {
    const tab = state.projects.flatMap((p) => p.tabs).find((t) => t.id === id);
    if (!tab) return;
    const panes = leaves(tab.root);
    guard(panes, "Fechar aba", () => panes.forEach((p) => detachPane(p.id)));
  },

  split(dir: "row" | "col") {
    const project = currentProject();
    const tab = currentTab();
    if (!project || !tab) return actions.newTab("shell");
    const pane = makePane("shell", { cwd: state.info[tab.active]?.cwd });
    setTab(project.id, tab.id, (t) => ({ ...t, root: splitPane(t.root, t.active, dir, pane, uid()), active: pane.id }));
  },
  resizeSplit(split: string, ratio: number) {
    const project = currentProject();
    const tab = currentTab();
    if (project && tab) setTab(project.id, tab.id, (t) => ({ ...t, root: setRatio(t.root, split, ratio) }));
  },
  focusPane(id: string) {
    const project = currentProject();
    const tab = currentTab();
    if (project && tab && tab.active !== id) setTab(project.id, tab.id, (t) => ({ ...t, active: id }));
  },
  focusSide(side: Side) {
    const tab = currentTab();
    const id = tab && neighbor(tab.root, tab.active, side);
    if (id) actions.focusPane(id);
  },
  closePane() {
    const tab = currentTab();
    const pane = tab && leaves(tab.root).find((p) => p.id === tab.active);
    if (pane) guard([pane], "Fechar", () => detachPane(pane.id));
  },

  reveal(id: string) {
    const at = locate(id);
    if (!at) return;
    setTab(at.project.id, at.tab.id, (t) => ({ ...t, active: id }));
    setProject(at.project.id, (p) => ({ ...p, activeTab: at.tab.id }));
    actions.selectProject(at.project.id);
  },
  /** Next conversation that needs an answer; failing that, the next one that finished. */
  nextAttention() {
    const panes = state.projects.flatMap((p) => p.tabs.flatMap((t) => leaves(t.root)));
    const start = panes.findIndex((p) => p.id === currentTab()?.active) + 1;
    const ordered = [...panes.slice(start), ...panes.slice(0, start)];
    const next = ordered.find((p) => activity([p]) === "waiting") ?? ordered.find((p) => activity([p]) === "done");
    if (next) actions.reveal(next.id);
  },
  /** Installs the newest build and reopens the app; Claude conversations come back on their own. */
  update() {
    if (state.update !== "available") return;
    const panes = state.projects.flatMap((p) => p.tabs.flatMap((t) => leaves(t.root)));
    const install = async () => {
      set({ update: "installing" });
      try {
        await save();
        await invoke("update_install");
      } catch (error) {
        set({
          update: "available",
          overlay: { type: "confirm", title: "O Cais não foi atualizado", body: String(error), action: "Tentar de novo", run: () => void install() },
        });
      }
    };
    guard(panes, "Atualizar mesmo assim", () => void install(), "O Cais vai fechar e reabrir. As conversas voltam, mas o que está rodando agora é interrompido.");
  },
  // Claude puts a status glyph in front of the title, opencode its initials
  setTitle: (id: string, title: string) => {
    const clean = title.replace(/^[^\p{L}\p{N}]+/u, "").replace(/^OC \| /, "").trim();
    if (!clean || ["Claude Code", "OpenCode"].includes(clean)) return;
    // opencode shortens long ones
    if (clean.endsWith("…") && locate(id)?.pane.title?.startsWith(clean.slice(0, -1))) return;
    patchPane(id, { title: clean });
  },
  clearTitle: (id: string) => patchPane(id, { title: undefined }),
};

async function refreshBranches() {
  const branches = await invoke<Record<string, string>>("branches", { paths: state.projects.map((p) => p.path) });
  if (JSON.stringify(branches) !== JSON.stringify(state.branches)) set({ branches });
}

let counting = false;
async function refreshChanges() {
  const path = currentProject()?.path;
  if (!path || !state.branches[path]) return actions.setChanges(0);
  if (counting || document.hidden) return;
  counting = true;
  const changes = await invoke<number>("git_changes", { path }).finally(() => (counting = false));
  if (path === currentProject()?.path) actions.setChanges(changes);
}

async function checkUpdate() {
  if (state.update !== "none") return;
  if (await invoke<boolean>("update_available")) set({ update: "available" });
}

export async function start() {
  await listen<Record<string, Info>>("panes", ({ payload }) => {
    const unseen = { ...state.unseen };
    let { finished } = state;
    const visible = document.hasFocus() ? visiblePanes() : [];
    for (const [id, info] of Object.entries(payload)) {
      const before = state.info[id]?.status;
      if (info.status === "done" && before && before !== "done") finished++;
      if (info.status !== "done") delete unseen[id];
      else if (before && before !== "done" && !visible.includes(id)) unseen[id] = true;
    }
    set({ info: payload, unseen, finished });
    for (const [id, info] of Object.entries(payload)) {
      if (info.session) patchPane(id, { session: info.session });
      else if (info.cwd && locate(id)?.pane.kind === "shell") patchPane(id, { cwd: info.cwd });
    }
  });
  await listen<string>("pane-exit", ({ payload }) => detachPane(payload));

  const saved = await invoke<Partial<State> | null>("load_state");
  set({
    // Projects saved before coronas existed get one by position
    projects: (saved?.projects ?? []).map((p, i) => ({ ...p, corona: p.corona ?? i % CORONAS.length })),
    activeProject: saved?.activeProject ?? null,
    sidebar: saved?.sidebar ?? true,
    fontSize: saved?.fontSize ?? 13,
    theme: saved?.theme ?? "eclipse",
    agent: saved?.agent ?? "claude",
    opencodeModel: saved?.opencodeModel,
    sideWidth: saved?.sideWidth ?? 0.46,
  });
  applyTheme();
  systemLight.addEventListener("change", () => {
    if (state.theme !== "auto") return;
    set({}); // the theme follows the system, not the state
    applyTheme();
  });
  set({ ready: true });

  const refresh = () => refreshBranches().then(refreshChanges);
  void refresh();
  window.setInterval(refresh, 3000);
  void checkUpdate();
  window.setInterval(checkUpdate, 15000);
  window.addEventListener("focus", markSeen);
  window.addEventListener("beforeunload", () => void (saveTimer && save()));
}
