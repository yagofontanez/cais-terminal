import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { useSyncExternalStore } from "react";
import { type Account, accountName } from "./accounts";
import type { Draft } from "./attachments";
import { type Agent, AGENTS, forgetQueue } from "./chat";
import { chats } from "./chats";
import { isChat, leaves, neighbor, type Node, type Pane, removePane, setRatio, type Side, splitPane, updatePane, type Work } from "./layout";
import { terminals } from "./term";
import type { Body } from "./stars";
import { CORONAS, resolveTheme, themeVariables } from "./theme";
import { nameOf } from "./platform";

export type Tab = { id: string; root: Node; active: string };
/** What Cais remembers about a copy. That it exists, and what is in it, git tells. */
export type Task = Work & { title?: string; session?: string; agent?: Pane["agent"] };
export type Project = { id: string; path: string; name: string; corona: number; /** What is in its sky; Saturn when not chosen. */ body?: Body; tabs: Tab[]; activeTab: string | null; /** Agents may run here without asking first. */ trusted?: boolean; /** Who its new conversations are signed in as, once chosen; "" is the login of the user's terminal. */ account?: string; /** Last address seen in the preview. */ preview?: string; /** Which of its databases the user let Cais look at. */ database?: string; tasks?: Task[] };
export type Info = { process?: string; busy: boolean; cwd?: string; status?: string; session?: string };
export type Activity = "waiting" | "working" | "done" | null;
export type City = { name: string; region: string; latitude: number; longitude: number };
export type Ambient = {
  /** Undefined until the user answers: it sends the name of the song to a server. */
  lyrics?: boolean;
  /** The moon as it is today, instead of one that turns slowly. */
  moon: boolean;
  /** Where the weather comes from; without it the sky is always clear. */
  city?: City;
  agenda: boolean;
  /** The eclipse moves with the music, which needs macOS to let Cais hear Spotify. */
  pulse?: boolean;
  /** Says out loud who finished or needs an answer. */
  radio?: boolean;
  /** Last background sound picked, and how loud, from 0 to 1. */
  sound: "rain" | "cafe" | "noise";
  volume: number;
};
/** A playlist, album, artist or song of Spotify kept in Cais. */
export type Music = { uri: string; name: string; by: string; artwork: string };
/** A task agents take from the list by themselves. Each one runs in a copy of its project. */
export type Mission = {
  id: string; project: string; text: string; agent?: Pane["agent"];
  state: "queued" | "working" | "done" | "failed";
  /** Where it runs, once it began. */
  pane?: string; session?: string; work?: Work;
  /** The agent was told about it, so from now on it continues. */
  begun?: boolean;
  /** In dollars, all runs together. */
  cost: number;
  /** Why it stopped or failed. */
  why?: string;
};
/** How much a project was used, all conversations together. `modified` is when the last one was touched. */
export type Total = { cost: number; tokens: number; conversations: number; modified: number };
export type MissionPlan = { /** In dollars, for the whole run. */ limit: number; atOnce: number; mode: "auto" | "acceptEdits" };
export type MissionRun = MissionPlan & { spent: number; done: number; failed: number; /** Waiting for the plan's limit to reset, in milliseconds. */ until?: number };
export type Overlay =
  | { type: "accounts"; /** Signs in to this one right away. */ login?: string }
  | { type: "missions" }
  | { type: "report"; project?: string }
  | { type: "palette" }
  | { type: "history" }
  | { type: "appearance" }
  | { type: "usage" }
  | { type: "ambient" }
  | { type: "music" }
  | { type: "deploys" }
  | { type: "picture"; images: string[]; at: number }
  | { type: "menu"; project: string; x: number; y: number }
  | { type: "confirm"; title: string; body: string; action: string; run: () => void; /** There is nothing to choose. */ notice?: true }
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
  /** Who new conversations with Claude are signed in as, in projects that have not chosen; see accounts.ts. */
  account?: string;
  accountNames: Record<string, string>;
  /** Share of the window the side panel takes. */
  sideWidth: number;
  ambient: Ambient;
  music: Music[];
  missions: Mission[];
  missionPlan: MissionPlan;
  // below: not saved
  accounts: Account[];
  info: Record<string, Info>;
  unseen: Record<string, true>;
  branches: Record<string, string>;
  overlay: Overlay;
  finding: boolean;
  /** What is open next to the conversation. */
  side: "review" | "preview" | "data" | null;
  /** Files changed in the folder on screen. */
  changes: number;
  /** Goes up each time an agent finishes. */
  finished: number;
  /** When the status of each pane last changed. */
  changed: Record<string, number>;
  /** Finished conversations whose star has not fallen into the sky of their project yet. */
  fallen: Record<string, true>;
  update: "none" | "available" | "installing";
  /** Present while agents take missions. */
  run: MissionRun | null;
  /** How the last run ended. */
  outcome: string | null;
  /** Seeing every project at once, from far away. */
  galaxy: boolean;
  /** Walking through the code of the current project, maybe with a file open. */
  town: { file: { path: string; root: string } | null } | null;
  totals: Record<string, Total>;
};

let state: State = {
  ready: false, projects: [], activeProject: null, sidebar: true, fontSize: 13, theme: "eclipse", agent: "claude", accountNames: {}, sideWidth: 0.46, ambient: { moon: true, agenda: false, sound: "rain", volume: 0.5 }, music: [], missions: [], missionPlan: { limit: 5, atOnce: 2, mode: "auto" },
  accounts: [], info: {}, unseen: {}, branches: {}, overlay: null, finding: false, side: null, changes: 0, finished: 0, changed: {}, fallen: {}, update: "none", run: null, outcome: null, galaxy: false, town: null, totals: {},
};
/** Waiting for its pane to start; see newTab. */
export const firstInput = new Map<string, Draft>();
const listeners = new Set<() => void>();
let saveTimer = 0;

function save(): Promise<unknown> {
  clearTimeout(saveTimer);
  saveTimer = 0;
  const { projects, activeProject, sidebar, fontSize, theme, agent, opencodeModel, account, accountNames, sideWidth, ambient, music, missions, missionPlan } = state;
  return invoke("save_state", { state: { version: 1, projects, activeProject, sidebar, fontSize, theme, agent, opencodeModel, account, accountNames, sideWidth, ambient, music, missions, missionPlan } });
}

function set(patch: Partial<State>) {
  const persist =
    state.ready && (["projects", "activeProject", "sidebar", "fontSize", "theme", "agent", "opencodeModel", "account", "accountNames", "sideWidth", "ambient", "music", "missions", "missionPlan"] as const).some((k) => k in patch && patch[k] !== state[k]);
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

export const currentProject = (s = state) => s.projects.find((p) => p.id === s.activeProject) ?? null;
/** None on the start screen, nor in the galaxy or the city, where no conversation is in sight. */
export const currentTab = (s = state) => {
  if (s.galaxy || s.town) return null;
  const project = currentProject(s);
  return project?.tabs.find((t) => t.id === project.activeTab) ?? null;
};
/** Where a pane works: the project's folder or a copy of it. */
export const rootOf = (pane: Pane | undefined | null, project: Project) => pane?.work?.path ?? project.path;
export const currentPane = (s = state) => {
  const tab = currentTab(s);
  return tab ? leaves(tab.root).find((p) => p.id === tab.active) ?? null : null;
};
export const panesOf = (project: Project) => project.tabs.flatMap((t) => leaves(t.root));
/** Copies nobody has open. */
export const idleTasks = (project: Project) => {
  const open = new Set(panesOf(project).map((p) => p.work?.path));
  return (project.tasks ?? []).filter((t) => !open.has(t.path));
};
const visiblePanes = () => {
  const tab = currentTab();
  return tab ? leaves(tab.root).map((p) => p.id) : [];
};

const setProject = (id: string, change: (p: Project) => Project) =>
  set({ projects: state.projects.map((p) => (p.id === id ? change(p) : p)) });
const setTab = (project: string, tab: string, change: (t: Tab) => Tab) =>
  setProject(project, (p) => ({ ...p, tabs: p.tabs.map((t) => (t.id === tab ? change(t) : t)) }));

export function locate(pane: string) {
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

export const bodyOf = (project: Project | null | undefined): Body => project?.body ?? "saturn";
export const accountOf = (project: Project | null | undefined, s = state): string => project?.account ?? s.account ?? "";
export const agentOf = (pane: Pane): Agent => pane.agent ?? "claude";

export function paneTitle(pane: Pane, project: Project, s = state): string {
  if (pane.kind === "claude") return pane.title || AGENTS[agentOf(pane)];
  const info = s.info[pane.id];
  if (info?.busy && info.process) return /^\d+\.\d+/.test(info.process) ? "claude" : info.process;
  const cwd = info?.cwd ?? pane.cwd;
  return cwd && cwd !== rootOf(pane, project) ? nameOf(cwd) : "Terminal";
}

const makePane = (kind: Pane["kind"], extra: Partial<Pane> = {}): Pane => ({
  type: "pane", id: uid(), kind, ...(kind === "claude" && !extra.agent ? { session: uid() } : {}), ...extra,
});

async function dropPanes(panes: Pane[]) {
  const info = { ...state.info };
  const unseen = { ...state.unseen };
  const fallen = { ...state.fallen };
  const closing: Promise<unknown>[] = [];
  for (const { id } of panes) {
    closing.push(terminals.close(id), chats.close(id));
    forgetQueue(id);
    delete info[id];
    delete unseen[id];
    delete fallen[id];
  }
  set({ info, unseen, fallen });
  await Promise.all(closing);
}

const setTask = (project: string, path: string, change: (t: Task) => Task | null) =>
  setProject(project, (p) => ({ ...p, tasks: (p.tasks ?? []).flatMap((t) => (t.path === path ? (change(t) ?? []) : t)) }));

/** A copy nobody has open anymore goes away on its own only when there is nothing in it to lose. */
async function leaveWork(project: string, work: Work, discard: boolean) {
  const at = state.projects.find((p) => p.id === project);
  const task = at?.tasks?.find((t) => t.path === work.path);
  if (!at || !task || !idleTasks(at).includes(task)) return;
  const { path, branch, session, agent } = task;
  try {
    await invoke("work_remove", { path: at.path, work: { path, branch }, force: discard, session: (!agent && session) || null });
    setTask(project, path, () => null);
  } catch (error) {
    // Not being ready to go is the usual case, and the start screen lists it
    if (discard) set({ overlay: { type: "confirm", title: "A cópia não foi apagada", body: String(error), action: "Tentar de novo", run: () => void leaveWork(project, work, true) } });
  }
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

function detachPane(id: string, discard = false) {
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
  const { work, kind, title, session, agent } = at.pane;
  if (work && kind === "claude") setTask(project.id, work.path, (t) => ({ ...t, title: title ?? t.title, session: session ?? t.session, agent }));
  void dropPanes([at.pane]).then(() => work && leaveWork(project.id, work, discard));
  markSeen();
}

export const actions = {
  overlay: (overlay: Overlay) => set({ overlay, finding: false }),
  find: (finding: boolean) => set({ finding }),
  /** Opens a side panel, or closes it if it is the one open. */
  side: (side: State["side"]) => set({ side: side === state.side || state.galaxy || state.town || !currentProject() ? null : side }),
  resizeSide: (width: number) => set({ sideWidth: Math.min(0.72, Math.max(0.28, width)) }),
  setChanges: (changes: number) => changes !== state.changes && set({ changes }),
  /** Newest first; adding one again brings what changed in it. */
  keepMusic: (item: Music) =>
    set({ music: state.music.some((m) => m.uri === item.uri) ? state.music.map((m) => (m.uri === item.uri ? item : m)) : [item, ...state.music] }),
  dropMusic: (uri: string) => set({ music: state.music.filter((m) => m.uri !== uri) }),
  setAmbient: (patch: Partial<Ambient>) => set({ ambient: { ...state.ambient, ...patch } }),
  landed(id: string) {
    const { [id]: _, ...fallen } = state.fallen;
    set({ fallen });
  },
  setMissions: (change: (missions: Mission[]) => Mission[]) => set({ missions: change(state.missions) }),
  patchMission: (id: string, patch: Partial<Mission>) => set({ missions: state.missions.map((m) => (m.id === id ? { ...m, ...patch } : m)) }),
  setMissionPlan: (patch: Partial<MissionPlan>) => set({ missionPlan: { ...state.missionPlan, ...patch } }),
  setRun: (run: MissionRun | null, outcome: string | null = null) => set({ run, outcome }),
  setTotals: (totals: State["totals"]) => set({ totals }),
  galaxy(on = !state.galaxy) {
    if (on === state.galaxy || (on && !state.projects.length)) return;
    // It looks from one of them, so there has to be one
    set({ galaxy: on, town: null, finding: false, activeProject: state.activeProject ?? state.projects[0]?.id ?? null, ...(on ? { side: null } : {}) });
    if (!on) markSeen();
  },
  /** Down to the city of the current project, or back up to where the user was. */
  town(on = !state.town) {
    if (on === !!state.town || (on && !currentProject())) return;
    set({ town: on ? { file: null } : null, galaxy: false, finding: false, ...(on ? { side: null } : {}) });
    if (!on) markSeen();
  },
  townFile: (file: { path: string; root: string } | null) => state.town && set({ town: { file } }),
  toggleSidebar: () => set({ sidebar: !state.sidebar }),

  zoom(delta: number) {
    const fontSize = delta === 0 ? 13 : Math.min(28, Math.max(9, state.fontSize + delta));
    set({ fontSize });
    actions.restyle();
  },
  setAgent: (agent: Agent) => set({ agent }),
  /** For new conversations, in the projects that have not chosen. */
  setAccount: (account: string) => set({ account: account || undefined }),
  nameAccount(id: string, name: string) {
    const { [id]: _, ...accountNames } = state.accountNames;
    // What comes before a slash is taken for a group in the lists
    const clean = name.replace(/\//g, " ").trim();
    set({ accountNames: clean ? { ...accountNames, [id]: clean } : accountNames });
  },
  /** Goes on with a conversation in another account. It keeps everything that was said. */
  useAccount(id: string, account: string, then?: () => void) {
    const at = locate(id);
    if (!at || !isChat(at.pane)) return;
    guard([at.pane], "Trocar mesmo assim", () => {
      patchPane(id, { account: account || undefined, moved: true });
      chats.get(id)?.signIn(account, `Daqui em diante com a conta ${accountName(account, state.accounts, state.accountNames)}`);
      then?.();
    }, "Trocar de conta agora interrompe a resposta. A conversa continua na outra conta.");
  },
  /** What was running with the login that did not work starts again with the new one. */
  signedIn(id: string) {
    for (const pane of state.projects.flatMap(panesOf)) {
      const chat = chats.get(pane.id);
      if ((pane.account ?? "") === id && chat?.trouble?.is === "login") chat.signIn(id, "Login refeito. Pode mandar a mensagem de novo.");
    }
  },
  /** Its conversations go back to the login of the user's terminal. */
  async removeAccount(id: string) {
    for (const pane of state.projects.flatMap(panesOf)) {
      if (pane.account !== id) continue;
      patchPane(pane.id, { account: undefined, moved: true });
      chats.get(pane.id)?.signIn("");
    }
    await invoke("account_remove", { id });
    actions.nameAccount(id, "");
    await refreshAccounts();
  },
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
    const project: Project = { id: uid(), path, name: nameOf(path), corona, tabs: [], activeTab: null };
    set({ projects: [...state.projects, project], activeProject: project.id, galaxy: false, town: null });
    void refreshBranches();
  },
  async pickFolder() {
    const path = await openDialog({ directory: true, title: "Escolha a pasta do projeto" });
    if (path) actions.addProject(path);
  },
  selectProject(id: string) {
    set({ activeProject: id, finding: false, galaxy: false, town: null });
    markSeen();
    void refreshChanges();
  },
  updateProject(id: string, patch: Partial<Pick<Project, "name" | "corona" | "body" | "trusted" | "preview" | "account" | "database">>) {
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
    const panes = panesOf(project);
    const copies = project.tasks?.length;
    const body = copies ? `${copies === 1 ? "Uma cópia deste projeto continua" : `${copies} cópias deste projeto continuam`} no computador e ${copies === 1 ? "volta" : "voltam"} a aparecer quando você abrir a pasta de novo.` : undefined;
    const remove = () => {
      const index = state.projects.findIndex((p) => p.id === id);
      const projects = state.projects.filter((p) => p.id !== id);
      const next = projects[Math.min(index, projects.length - 1)]?.id ?? null;
      set({ projects, activeProject: state.activeProject === id ? next : state.activeProject, missions: state.missions.filter((m) => m.project !== id), ...(projects.length ? {} : { galaxy: false }), ...(state.activeProject === id ? { town: null } : {}) });
      void dropPanes(panes);
    };
    if (body) set({ overlay: { type: "confirm", title: `Remover ${project.name} da lista?`, body, action: "Remover projeto", run: () => guard(panes, "Remover projeto", remove) } });
    else guard(panes, "Remover projeto", remove);
  },

  /** The start screen of a project, where a new conversation is written. */
  home(id = state.activeProject) {
    if (!id) return set({ overlay: { type: "palette" } });
    setProject(id, (p) => ({ ...p, activeTab: null }));
    set({ activeProject: id, finding: false, galaxy: false, town: null });
  },
  /**
   * `first` is a message for Claude or a command for the shell. It is never saved, so it runs once.
   * `behind` leaves on screen what is there. Gives the pane back.
   */
  newTab(kind: Pane["kind"], extra?: Partial<Pane>, first?: Draft, into = state.activeProject, behind = false): string | undefined {
    const project = state.projects.find((p) => p.id === into);
    if (!project) return void set({ overlay: { type: "palette" } });
    const pane = makePane(kind, { ...(kind === "claude" && extra?.agent !== "opencode" ? { account: accountOf(project) || undefined } : {}), ...extra });
    if (first) firstInput.set(pane.id, first);
    const tab: Tab = { id: uid(), root: pane, active: pane.id };
    setProject(project.id, (p) => ({ ...p, tabs: [...p.tabs, tab], activeTab: behind ? p.activeTab : tab.id }));
    if (!behind && (state.galaxy || state.town)) set({ galaxy: false, town: null });
    return pane.id;
  },
  /** Starts a conversation in a copy of the project, made from its last commit. */
  async newWork(project: Project, name: string, extra: Partial<Pane>, first?: Draft, behind = false) {
    const work = await invoke<Work>("work_create", { path: project.path, name });
    setProject(project.id, (p) => ({ ...p, tasks: [...(p.tasks ?? []), { ...work, title: name, agent: extra.agent }] }));
    const pane = actions.newTab("claude", { ...extra, work }, first, project.id, behind);
    void refreshBranches();
    return pane;
  },
  /** Back to a copy that was left for later. */
  openWork(task: Task, project = state.activeProject, behind = false) {
    const { path, branch, session, title, agent } = task;
    return actions.newTab("claude", { work: { path, branch }, agent, ...(session ? { session, title } : {}) }, undefined, project, behind);
  },
  /** Copies git knows about and Cais does not, as after the project was removed from the list. */
  foundWork(project: string, found: Work[]) {
    const { tasks = [] } = state.projects.find((p) => p.id === project) ?? {};
    const missing = found.filter((w) => !tasks.some((t) => t.path === w.path));
    if (missing.length) setProject(project, (p) => ({ ...p, tasks: [...(p.tasks ?? []), ...missing.map(({ path, branch }) => ({ path, branch }))] }));
  },
  /** Closes everything open in a copy. With `discard` its work goes too, joined or not. */
  closeWork(project: Project, work: Work, discard: boolean) {
    const panes = panesOf(project).filter((p) => p.work?.path === work.path);
    const run = () => {
      if (!panes.length) return void leaveWork(project.id, work, discard);
      panes.forEach((p) => detachPane(p.id, discard));
    };
    if (!discard) return guard(panes, "Fechar", run);
    set({
      overlay: {
        type: "confirm",
        title: "Descartar esta cópia?",
        body: "Tudo o que foi feito nela e não foi juntado é apagado, e não dá para desfazer. O projeto não muda.",
        action: "Descartar cópia",
        run,
      },
    });
  },
  /** Opens a past conversation, or goes to it if it is already open. */
  resume(session: string, title: string, agent?: Pane["agent"]) {
    for (const tab of currentProject()?.tabs ?? [])
      for (const pane of leaves(tab.root)) if (pane.session === session) return actions.reveal(pane.id);
    const task = currentProject()?.tasks?.find((t) => t.session === session);
    if (task) return void actions.openWork(task);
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
    set({ activeProject: project.id, finding: false, galaxy: false, town: null });
    markSeen();
    void refreshChanges();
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
    if (!project || !tab) return void actions.newTab("shell");
    const pane = makePane("shell", { cwd: state.info[tab.active]?.cwd, work: currentPane()?.work });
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

export async function refreshAccounts() {
  const accounts = await invoke<Account[]>("accounts");
  const gone = (id?: string) => !!id && !accounts.some((a) => a.id === id);
  set({
    accounts,
    ...(gone(state.account) ? { account: undefined } : {}),
    ...(state.projects.some((p) => gone(p.account)) ? { projects: state.projects.map((p) => (gone(p.account) ? { ...p, account: undefined } : p)) } : {}),
  });
}

async function refreshBranches() {
  const branches = await invoke<Record<string, string>>("branches", { paths: state.projects.flatMap((p) => [p.path, ...(p.tasks ?? []).map((t) => t.path)]) });
  if (JSON.stringify(branches) !== JSON.stringify(state.branches)) set({ branches });
}

/** The folder of what is on screen. */
export const currentRoot = (s = state) => {
  const project = currentProject(s);
  return project && rootOf(currentPane(s), project);
};

let counting = false;
async function refreshChanges() {
  const path = currentRoot();
  if (!path || !state.branches[path]) return actions.setChanges(0);
  if (counting || document.hidden) return;
  counting = true;
  const changes = await invoke<number>("git_changes", { path }).finally(() => (counting = false));
  if (path === currentRoot()) actions.setChanges(changes);
}

async function checkUpdate() {
  if (state.update !== "none") return;
  if (await invoke<boolean>("update_available")) set({ update: "available" });
}

export async function start() {
  await listen<Record<string, Info>>("panes", ({ payload }) => {
    const unseen = { ...state.unseen };
    const fallen = { ...state.fallen };
    const changed = { ...state.changed };
    let { finished } = state;
    const visible = document.hasFocus() ? visiblePanes() : [];
    for (const [id, info] of Object.entries(payload)) {
      const before = state.info[id]?.status;
      if (info.status !== before) changed[id] = Date.now();
      if (info.status === "done" && before && before !== "done") {
        finished++;
        fallen[id] = true;
      }
      if (info.status !== "done") delete unseen[id];
      else if (before && before !== "done" && !visible.includes(id)) unseen[id] = true;
    }
    // What was used only changes then
    if (finished !== state.finished) void refreshAccounts();
    set({ info: payload, unseen, finished, changed, fallen });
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
    account: saved?.account,
    accountNames: saved?.accountNames ?? {},
    sideWidth: saved?.sideWidth ?? 0.46,
    ambient: { ...state.ambient, ...saved?.ambient },
    music: saved?.music ?? [],
    // The app closed in the middle of them
    missions: (saved?.missions ?? []).map((m) => (m.state === "working" ? { ...m, state: "queued", why: "O Cais fechou no meio" } : m)),
    missionPlan: { ...state.missionPlan, ...saved?.missionPlan },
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
  void refreshAccounts();
  void checkUpdate();
  window.setInterval(checkUpdate, 15000);
  window.addEventListener("focus", markSeen);
  window.addEventListener("beforeunload", () => void (saveTimer && save()));
}
