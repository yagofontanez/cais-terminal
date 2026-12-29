import { invoke } from "@tauri-apps/api/core";
import type { Chat, End } from "./chat";
import { chats } from "./chats";
import { isChat } from "./layout";
import { openChat } from "./open";
import { actions, getState, locate, type Mission, type MissionRun } from "./store";

const HOUR = 3_600_000;
/** Below this an agent would only read the project and stop. */
const enough = (limit: number) => Math.min(0.25, limit / 2);

/**
 * What one mission may spend: a fair part of what is free, and never so much that one alone eats the
 * night. While there is a `line` longer than the places, something stays free, for when one waits for the user.
 */
export const shareOf = (free: number, slots: number, limit: number, line: number, busy = 0) =>
  Math.min(free / (Math.min(slots, line) + (line > slots ? 0.7 : 0)), (3 * limit) / (line + busy));

const BULLET = /^(?:[-*•]|\d+[.)])\s+(?:\[[ x]?\]\s+)?/i;
/** A pasted list is many missions; anything else is one. What is indented belongs to the item above. */
export function splitMissions(text: string): string[] {
  const lines = text.trim().split("\n");
  if (lines.filter((l) => BULLET.test(l)).length < 2 || !BULLET.test(lines[0])) return text.trim() ? [text.trim()] : [];
  const items: string[] = [];
  for (const line of lines) {
    if (BULLET.test(line)) items.push(line.replace(BULLET, ""));
    else if (!line.trim() || /^\s/.test(line)) items[items.length - 1] += `\n${line}`;
    else return [text.trim()];
  }
  return items.map((i) => i.trim()).filter(Boolean);
}

const RULES = "Ninguém está acompanhando agora. Decida o que for razoável em vez de perguntar, confira se funcionou, não faça push nem deploy, e termine com um resumo curto do que mudou e do que ficou em dúvida.";
export const promptOf = ({ text, begun }: Pick<Mission, "text" | "begun">) =>
  begun ? `Continue de onde parou esta tarefa:\n\n${text}\n\n${RULES}` : text.startsWith("/") ? text : `${text}\n\n${RULES}`;

export const nameOfMission = (text: string) => text.split("\n")[0].slice(0, 80);

export function addMissions(text: string, project: string, agent?: Mission["agent"]) {
  const added = splitMissions(text).map((text): Mission => ({ id: crypto.randomUUID(), project, text, agent, state: "queued", cost: 0 }));
  actions.setMissions((all) => [...all, ...added]);
  step();
}
/** Goes next. */
export const promote = (id: string) => actions.setMissions((all) => [...all.filter((m) => m.id === id), ...all.filter((m) => m.id !== id)]);
export const again = (id: string) => (actions.patchMission(id, { state: "queued", why: undefined }), step());
export const forget = (id: string) => actions.setMissions((all) => all.filter((m) => m.id !== id));

type Live = { chat: Chat; pane: string; share: number; base: number; at: number };
/** Missions agents are on, by id. */
const live = new Map<string, Live>();
/** Changes when a run starts or stops, so what was on its way knows it is late. */
let turn = 0;
let launching = false;
/** Missions that ended and whose cost is not known yet. */
let settling = 0;
let timer = 0;
let awake = false;

const waits = (l: Live) => l.chat.untrusted || getState().info[l.pane]?.status === "waiting";
const queued = () => {
  const { missions } = getState();
  // One that was just stopped may still be finishing its last step
  return missions.filter((m) => m.state === "queued" && !live.has(m.id) && (chats.get(m.pane ?? "")?.since ?? null) === null);
};
const patchRun = (patch: Partial<MissionRun>) => {
  const { run } = getState();
  if (run) actions.setRun({ ...run, ...patch });
};
/** With nothing to do but wait for the user, the computer may sleep. */
function keepAwake(on: boolean) {
  if (on !== awake) void invoke("awake", { on: (awake = on) });
}
const money = (n: number) => Math.max(0, Number.isFinite(n) ? n : 0);

/** Folders where the user never said an agent may run. */
export async function untrusted(): Promise<string[]> {
  const { missions, projects } = getState();
  const wanted = projects.filter((p) => !p.trusted && missions.some((m) => m.state === "queued" && m.project === p.id));
  const known = await Promise.all(wanted.map((p) => invoke<boolean>("claude_trusts", { cwd: p.path })));
  return wanted.filter((_, i) => !known[i]).map((p) => p.id);
}

export function startRun() {
  if (getState().run) return;
  turn++;
  actions.setRun({ ...getState().missionPlan, spent: 0, done: 0, failed: 0 });
  clearInterval(timer);
  timer = window.setInterval(step, 5000);
  step();
}

function end(outcome: string) {
  turn++;
  clearInterval(timer);
  actions.setRun(null, outcome);
  keepAwake(false);
}

/** What was going on goes back to the list, and continues in the next run. */
export function stopRun(outcome = "Você parou.") {
  if (!getState().run) return;
  end(outcome);
  for (const [id, { chat, base }] of live) {
    if (chat.job)
      chat.job.ended = () => {
        actions.patchMission(id, { cost: Math.max(base, chat.usage.cost ?? 0) });
        later(chat);
      };
    chat.halt();
    actions.patchMission(id, { state: "queued", why: "Parou no meio; continua na próxima vez" });
  }
  live.clear();
}

/** Its process is only in the way now. The status takes a moment to reach the interface, so not at once. */
const later = (chat: Chat) => void setTimeout(() => chat.job || void chat.rest(), 4000);

/** Decides what happens next. Called when something changes and every few seconds. */
export function step() {
  const { run, missions } = getState();
  if (!run) return;
  for (const [id, l] of live) {
    const at = locate(l.pane);
    const mission = missions.find((m) => m.id === id);
    if (!mission || !at || !isChat(at.pane)) {
      live.delete(id);
      return void settle(id, l, { how: "stopped" }, at ? "Você levou esta conversa para o terminal" : "A conversa foi fechada");
    }
    // Claude stops by itself; opencode has to be told
    if (l.chat.agent === "opencode" && (l.chat.usage.cost ?? 0) - l.base >= l.share) {
      const { job } = l.chat;
      if (job) job.ended = () => void ended(id, l, { how: "budget" });
      l.chat.interrupt();
    }
  }
  if (launching || settling) return;
  if (run.until) {
    if (Date.now() < run.until) return;
    patchRun({ until: undefined });
  }
  const line = queued();
  keepAwake(!!line.length || [...live.values()].some((l) => !waits(l)));
  if (!line.length) {
    if (!live.size && !missions.some((m) => m.state === "queued")) end(run.failed ? `Terminou: ${run.done} de ${run.done + run.failed} deram certo.` : "Todas as missões terminaram.");
    return;
  }
  const slots = run.atOnce - [...live.values()].filter((l) => !waits(l)).length;
  if (slots < 1) return;
  const free = run.limit - run.spent - [...live.values()].reduce((sum, l) => sum + l.share, 0);
  if (free < enough(run.limit)) {
    if (!live.size) end("Parou no limite de custo. O que faltou continua na próxima vez.");
    return;
  }
  void launch(line[0], shareOf(free, slots, run.limit, line.length, live.size));
}

async function launch(mission: Mission, share: number) {
  const { id, text, agent } = mission;
  const mine = turn;
  launching = true;
  actions.patchMission(id, { state: "working", why: undefined });
  try {
    const project = getState().projects.find((p) => p.id === mission.project);
    if (!project) return forget(id);
    let pane = mission.pane && locate(mission.pane) ? mission.pane : undefined;
    if (!pane) {
      const task = project.tasks?.find((t) => t.path === mission.work?.path);
      const title = nameOfMission(text);
      pane = task
        ? actions.openWork({ ...task, session: mission.session ?? task.session, title: task.title ?? title }, project.id, true)
        : await actions.newWork(project, title, { title, agent }, undefined, true);
      // The conversation of a copy that is gone is gone too
      if (!task) actions.patchMission(id, { begun: false, session: undefined, cost: 0 });
    }
    const at = pane && locate(pane);
    if (!at) throw "A conversa foi fechada";
    if (!isChat(at.pane)) throw "Esta conversa está no terminal. Volte para o Cais e tente de novo.";
    actions.patchMission(id, { pane, work: at.pane.work, session: at.pane.session });
    // It may still have a process, with what was left of another limit
    await chats.get(at.pane.id)?.rest();
    if (mine !== turn) return void actions.patchMission(id, { state: "queued" });
    const now = getState().missions.find((m) => m.id === id);
    if (!now) return;
    const chat = openChat(at.pane, at.project);
    const l: Live = { chat, pane: at.pane.id, share, base: now.cost, at: Date.now() };
    chat.job = { budget: share, mode: getState().run!.mode, ended: (how) => void ended(id, l, how) };
    live.set(id, l);
    chat.send({ text: promptOf(now), attachments: [] });
    actions.patchMission(id, { begun: true });
  } catch (error) {
    actions.patchMission(id, { state: "failed", why: String(error) });
    if (mine === turn) patchRun({ failed: (getState().run?.failed ?? 0) + 1 });
  } finally {
    launching = false;
    step();
  }
}

async function ended(id: string, l: Live, how: End) {
  if (live.get(id) !== l) return;
  live.delete(id);
  later(l.chat);
  await settle(id, l, how);
}

async function settle(id: string, l: Live, how: End, why?: string) {
  settling++;
  await account(id, l, how, why).finally(() => settling--);
  step();
}

async function account(id: string, l: Live, { how, text, until }: End, why?: string) {
  let total = l.chat.usage.cost ?? 0;
  // It did not get to say what it cost, but its transcript tells
  if (total <= l.base && how !== "done" && l.chat.agent === "claude" && l.chat.session) {
    const known = await invoke<{ cost: number } | null>("usage_of", { cwd: getState().missions.find((m) => m.id === id)?.work?.path ?? "", session: l.chat.session }).catch(() => null);
    total = Math.max(total, known?.cost ?? 0);
  }
  const spent = money(total - l.base);
  const { run } = getState();
  const session = locate(l.pane)?.pane.session;
  const mission = { cost: l.base + spent, ...(session ? { session } : {}) };
  if (run) patchRun({ spent: run.spent + spent });
  const back = (why: string) => {
    actions.patchMission(id, { ...mission, state: "queued", why });
    // Behind the ones that had no chance yet
    actions.setMissions((all) => [...all.filter((m) => m.id !== id), ...all.filter((m) => m.id === id)]);
  };
  const count = (key: "done" | "failed") => {
    const { run } = getState();
    if (run) patchRun({ [key]: run[key] + 1 });
  };
  if (how === "done") {
    actions.patchMission(id, { ...mission, state: "done", why: undefined });
    count("done");
  } else if (how === "budget") back("Chegou na parte dela do limite; continua se sobrar");
  else if (how === "limit") {
    back("O limite do seu plano acabou no meio");
    const at = until ?? Date.now() + HOUR;
    if (at > Date.now() + 12 * HOUR) return stopRun(`O limite do seu plano acabou e só volta ${new Date(at).toLocaleString("pt-BR", { weekday: "long", hour: "2-digit", minute: "2-digit" })}.`);
    patchRun({ until: at });
  } else if (how === "error" && !spent && Date.now() - l.at < 60_000) {
    // Not about the mission: no network, not logged in. The next ones would fail the same way
    back(text || "O agente não começou");
    return stopRun(text ? `Parou: ${text.split("\n")[0].slice(0, 160)}` : "Parou: o agente não começou.");
  } else {
    actions.patchMission(id, { ...mission, state: "failed", why: why ?? (how === "stopped" ? "Você parou esta missão" : text || "O agente parou com um erro") });
    count("failed");
  }
}
