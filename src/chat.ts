import { Channel, invoke } from "@tauri-apps/api/core";
import { type Draft, fromContent, fromPaths, type Shown, toContent } from "./attachments";
import { type Trouble, troubleOf } from "./accounts";
import { COMMON, type SlashCommand } from "./commands";

export type Hunk = { oldStart: number; newStart: number; lines: string[]; /** Set when one change covers many files. */ file?: string };
export type Tool = {
  kind: "tool";
  id: string;
  name: string;
  input: Record<string, any>;
  result?: { text: string; images: string[]; error: boolean };
  patch?: Hunk[];
  /** What a subagent is doing. */
  steps?: { count: number; last: Pick<Tool, "name" | "input"> };
  stopped?: boolean;
};
export type Item =
  | ({ kind: "user"; id: string } & Shown)
  | { kind: "text" | "thinking"; id: string; text: string; live?: string }
  | Tool
  | { kind: "notice"; id: string; text: string; error?: boolean }
  /** Printed by a command such as /usage, without the model. `missing` when it only exists in Claude's own interface. */
  | { kind: "output"; id: string; text: string; command: string; missing?: boolean };
export type Ask = { id: string; tool: string; input: Record<string, any>; description?: string; suggestions: any[]; patch?: Hunk[]; /** The answers opencode accepts. */ options?: any[] };
export type ModeOption = [value: string, label: string, about: string];
export type Model = { value: string; resolvedModel?: string; displayName: string; description: string; supportsAutoMode?: boolean };
export type Mode = "default" | "acceptEdits" | "plan" | "auto" | string;

/** Counted by the agent itself, at the list price of the API. */
export type Usage = { /** In dollars, since the conversation began. */ cost?: number; /** Tokens the model has to read again, out of `size`. */ used?: number; size?: number; /** By model, since the conversation began. */ models?: Record<string, { inputTokens?: number; outputTokens?: number; cacheReadInputTokens?: number; cacheCreationInputTokens?: number; costUSD?: number }> };
/** A message written ahead, sent when the agent finishes. */
export type Queued = { id: string; draft: Draft };

export type Agent = "claude" | "opencode";
export const AGENTS: Record<Agent, string> = { claude: "Claude", opencode: "opencode" };

let serial = 0;
export const next = () => `i${++serial}`;

const textOf = (content: unknown): string =>
  typeof content === "string" ? content : Array.isArray(content) ? content.filter((p) => p.type === "text").map((p) => p.text).join("\n") : "";

// eslint-disable-next-line no-control-regex
const plain = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, "");
const MISSING = /^\/\S+ isn't available in this environment/;
function output(items: Item[], text: string, missing = MISSING.test(text)): Item {
  const asked = items.findLast((i) => i.kind === "user");
  return { kind: "output", id: next(), text, command: asked && asked.text.startsWith("/") ? asked.text : "", ...(missing ? { missing } : {}) };
}

/** Text the CLI adds around commands. Null when there is nothing to show. */
function command(items: Item[], text: string): Item | null | undefined {
  if (!text.startsWith("<")) return undefined;
  const name = /<command-name>\/?([^<]*)<\/command-name>/.exec(text)?.[1];
  if (name) {
    const args = /<command-args>([^]*?)<\/command-args>/.exec(text)?.[1] ?? "";
    return { kind: "user", id: next(), text: `/${name} ${args}`.trim(), images: [], files: [] };
  }
  const printed = /<local-command-std(?:out|err)>([^]*?)<\/local-command-std(?:out|err)>/.exec(text)?.[1];
  const clean = printed && plain(printed).trim();
  if (clean) return output(items, clean);
  return /^<(command-|local-command-|task-notification|system-reminder|bash-)/.test(text) ? null : undefined;
}

/** Adds one message from Claude, live or from the history, to what is on screen. */
export function read(items: Item[], m: any): Item[] {
  const edit = (index: number, item: Item) => (index < 0 ? items : items.map((old, i) => (i === index ? item : old)));
  const toolAt = (id: string) => items.findLastIndex((i) => i.kind === "tool" && i.id === id);

  if (m.type === "system" && m.subtype === "compact_boundary")
    return [...items, { kind: "notice", id: next(), text: "Conversa resumida para liberar espaço" }];

  // A subagent's work shows as progress on the tool that started it
  if (m.parent_tool_use_id) {
    const at = toolAt(m.parent_tool_use_id);
    const parent = items[at] as Tool | undefined;
    const calls = m.type === "assistant" ? m.message.content.filter((b: any) => b.type === "tool_use") : [];
    if (!parent || !calls.length) return items;
    const last = calls.at(-1);
    return edit(at, { ...parent, steps: { count: (parent.steps?.count ?? 0) + calls.length, last: { name: last.name, input: last.input } } });
  }

  if (m.type === "stream_event") {
    const { event } = m;
    const live = (index: number) => items.findLastIndex((i) => "live" in i && !!i.live && i.live.endsWith(`:${index}`));
    if (event.type === "content_block_start") {
      const { type } = event.content_block;
      if (type === "text" || type === "thinking") return [...items, { kind: type, id: next(), text: "", live: `:${event.index}` }];
      if (type === "tool_use") return [...items, { kind: "tool", id: event.content_block.id, name: event.content_block.name, input: {} }];
    }
    if (event.type === "content_block_delta") {
      const more = event.delta.text ?? event.delta.thinking;
      const at = more ? live(event.index) : -1;
      const item = items[at];
      if (item?.kind === "text" || item?.kind === "thinking") return edit(at, { ...item, text: item.text + more });
    }
    return items;
  }

  if (m.type === "assistant" && typeof m.local_command_source === "string") {
    const text = plain(textOf(m.message.content)).trim();
    return text ? [...items, output(items, text, m.local_command_outcome?.kind === "unavailable_headless" || undefined)] : items;
  }

  if (m.type === "assistant") {
    let list = items;
    for (const block of m.message.content) {
      if (block.type === "tool_use") {
        const at = list.findLastIndex((i) => i.kind === "tool" && i.id === block.id);
        const tool: Tool = { kind: "tool", id: block.id, name: block.name, input: block.input ?? {} };
        list = at < 0 ? [...list, tool] : list.map((old, i) => (i === at ? { ...(old as Tool), input: tool.input } : old));
      } else if (block.type === "text" || block.type === "thinking") {
        const text: string = block.text ?? block.thinking ?? "";
        const at = list.findIndex((i) => i.kind === block.type && "live" in i && !!i.live);
        if (at >= 0) list = text ? list.map((old, i) => (i === at ? { kind: block.type, id: old.id, text } : old)) : list.filter((_, i) => i !== at);
        else if (text.trim()) list = [...list, { kind: block.type, id: next(), text }];
      }
    }
    return list;
  }

  if (m.type === "user") {
    const { content } = m.message;
    if (m.isCompactSummary) return items;
    let list = items;
    if (Array.isArray(content))
      for (const block of content) {
        if (block.type !== "tool_result") continue;
        list = list.map((old) =>
          old.kind === "tool" && old.id === block.tool_use_id
            ? {
                ...old,
                result: { text: textOf(block.content), images: fromContent(block.content).images, error: !!block.is_error },
                patch: m.tool_use_result?.structuredPatch ?? undefined,
              }
            : old,
        );
      }
    if (Array.isArray(content) && content.some((b) => b.type === "tool_result")) return list;
    const text = textOf(content).trim();
    if (text.startsWith("[Request interrupted")) return [...list, { kind: "notice", id: next(), text: "Você parou aqui" }];
    const special = command(items, text);
    if (special !== undefined) return special ? [...list, special] : list;
    const shown = fromContent(content);
    return shown.text || shown.images.length || shown.files.length ? [...list, { kind: "user", id: next(), ...shown }] : list;
  }
  return items;
}

/** Nothing is running anymore: half-written text stays, unfinished tools are marked. */
export const settle = (items: Item[]): Item[] =>
  items
    .filter((i) => !("live" in i && i.live && !i.text))
    .map((i) => (i.kind === "tool" && !i.result && !i.stopped ? { ...i, stopped: true } : "live" in i && i.live ? { ...i, live: undefined } : i));

export type ChatContext = { root: string; /** The project's own folder. A copy of it is trusted when it is. */ home: string; project: string; session?: string; titled: boolean; trusted: boolean; first?: Draft; /** Model to start new conversations with. */ model?: string; /** Who Claude is signed in as. */ account?: string; moved?: boolean };
export type Events = { title: (title: string | null) => void; terminal: (command: string) => void; history: () => void; model: (model: string) => void };

/** How an answer ended when nothing else is going to be answered. `until` is when the plan's limit resets, in milliseconds. */
export type End = { how: "done" | "budget" | "stopped" | "limit" | "error"; text?: string; until?: number };
/** Work given to a conversation by the mission list, with nobody watching. */
export type Job = { /** In dollars, for this run only. */ budget: number; mode: Mode; ended: (end: End) => void };

const storage = globalThis.localStorage as Storage | undefined;
const queueKey = (id: string) => `queue:${id}`;
/** For a conversation that is gone for good. */
export const forgetQueue = (id: string) => storage?.removeItem(queueKey(id));

/** A conversation outlives its place on screen, like a terminal does. */
export abstract class Chat {
  abstract readonly agent: Agent;
  items: Item[] = [];
  asks: Ask[] = [];
  models: Model[] = [];
  commands: SlashCommand[] | null = null;
  model = "";
  mode: Mode = "default";
  /** When the current answer started. */
  since: number | null = null;
  loading = true;
  /** The user has not said yet whether an agent may run in this folder. */
  untrusted = false;
  usage: Usage = {};
  queue: Queued[] = [];
  /** The queue waits for the user, because the last answer did not end well. */
  paused = false;
  /** Why the agent is not running, if it is not. */
  ended: string | null = null;
  version = 0;
  job: Job | null = null;
  /** Set when only another login, or the same one again, gets it going. */
  trouble: Trouble | null = null;

  protected ready = false;
  protected waiting: Draft[] = [];
  private later: (() => void)[] = [];
  /** Which process is being listened to. What an older one still says is ignored. */
  private run = 0;
  /** Set while the process was let go because nothing was happening. */
  private asleep: Promise<unknown> | null = null;
  protected disposed = false;
  protected titled: boolean;
  session?: string;
  private listeners = new Set<() => void>();
  private frame = 0;

  constructor(readonly id: string, protected context: ChatContext, protected events: Events) {
    this.titled = context.titled;
    this.session = context.session;
  }

  /** Apart from the constructor, which runs before the fields of a subclass exist. */
  begin() {
    if (this.context.first) this.send(this.context.first);
    void this.recover();
    void this.start(true);
  }

  /** Messages of a queue left behind when the app closed. They wait for the user. */
  private async recover() {
    const saved: { text: string; paths: string[] }[] = JSON.parse(storage?.getItem(queueKey(this.id)) ?? "[]");
    if (!saved.length) return;
    const old = await Promise.all(saved.map(async ({ text, paths }) => ({ id: next(), draft: { text, attachments: await fromPaths(paths) } })));
    this.paused = true;
    this.setQueue([...old, ...this.queue]);
  }
  private setQueue(queue: Queued[]) {
    this.queue = queue;
    if (!queue.length) this.paused = false;
    if (queue.length) storage?.setItem(queueKey(this.id), JSON.stringify(queue.map(({ draft }) => ({ text: draft.text, paths: draft.attachments.filter((a) => a.path).map((a) => a.path) }))));
    else storage?.removeItem(queueKey(this.id));
    this.changed();
  }

  /** Sends now, or right after what the agent is doing. */
  enqueue(draft: Draft) {
    if (this.since === null) return this.send(draft);
    this.setQueue([...this.queue, { id: next(), draft }]);
  }
  /** Takes a message out of the queue, to edit, send now or give up on. */
  unqueue(id: string): Draft | undefined {
    const found = this.queue.find((q) => q.id === id);
    if (found) this.setQueue(this.queue.filter((q) => q !== found));
    return found?.draft;
  }
  resumeQueue() {
    this.paused = false;
    this.advance();
    this.changed();
  }
  private advance() {
    const [first, ...rest] = this.queue;
    if (!first || this.paused || this.since !== null || this.ended !== null) return;
    this.setQueue(rest);
    this.send(first.draft);
    // It did not start an answer, so nothing would call for the next one
    if (this.since === null && rest.length) this.paused = true;
  }
  /** An answer ended. After a stop or an error, the next message may not make sense anymore. */
  protected finish(end: End) {
    if (end.how !== "done" && this.queue.length) this.paused = true;
    this.advance();
    if (this.since !== null) return;
    const { job } = this;
    this.job = null;
    job?.ended(end);
  }

  /** Lets the process go. The conversation stays, and the next message brings it back. */
  rest() {
    if (this.asleep) return this.asleep;
    if (this.since !== null || this.disposed) return Promise.resolve();
    this.run++;
    this.ready = false;
    this.ended = null;
    this.loading = false;
    this.asleep = invoke("chat_kill", { id: this.id }).catch(() => {});
    this.changed();
    return this.asleep;
  }
  private wake() {
    const { asleep } = this;
    if (!asleep) return;
    this.asleep = null;
    void asleep.then(() => this.start(false));
  }
  /** The same conversation, signed in as somebody else from the next message on. */
  signIn(account: string, note?: string) {
    Object.assign(this.context, { account: account || undefined, moved: true });
    this.trouble = null;
    this.remember();
    if (note) this.note(note);
    // Nothing was said to the other one yet
    if (this.waiting.length && !this.asleep) return void this.start(false);
    if (this.since !== null) {
      this.items = settle(this.items);
      this.asks = [];
      this.since = null;
      this.finish({ how: "stopped" });
    }
    void this.rest();
  }
  /** Keeps what a new process would forget. */
  protected remember() {}
  /** Stops the answer even when the process did not get to start. */
  halt() {
    if (this.since === null) return;
    if (this.ready) return this.interrupt();
    this.waiting = [];
    this.since = null;
    this.finish({ how: "stopped" });
    void this.rest();
  }
  /** For what only a running process can do. */
  protected whenReady(act: () => void) {
    if (this.ready) return act();
    this.later.push(act);
    this.wake();
  }
  /** The process took the greeting, so it can take the rest. */
  protected opened() {
    this.ready = true;
    for (const act of this.later.splice(0)) act();
    for (const draft of this.waiting.splice(0)) this.deliver(draft);
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  snapshot = () => this.version;

  /** Text arrives faster than the screen refreshes. */
  protected changed() {
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      this.version++;
      this.listeners.forEach((l) => l());
    });
  }

  abstract get modes(): ModeOption[];
  /** What was said before, when it can be read without starting the agent. */
  protected async recall() {}
  /** The process is up: say hello and get ready for messages. */
  protected abstract hello(history: boolean): void;
  protected abstract receive(m: any): void;
  protected abstract deliver(draft: Draft): void;
  abstract interrupt(): void;
  abstract setModel(model: string): void;
  abstract setMode(mode: Mode): void;
  abstract allow(ask: Ask, input?: Ask["input"], updatedPermissions?: any[]): void;
  abstract deny(ask: Ask, message?: string): void;

  protected async start(history: boolean) {
    const run = ++this.run;
    const gone = () => this.disposed || run !== this.run;
    this.asleep = null;
    this.ended = null;
    this.ready = false;
    const cwd = this.context.root;
    const output = new Channel<string>();
    output.onmessage = (line) => {
      if (gone()) return;
      const m = JSON.parse(line);
      if (m.type === "exit") this.stop(m.error || `O ${AGENTS[this.agent]} foi encerrado.`);
      else this.receive(m);
    };
    try {
      if (history) await this.recall();
      if (gone()) return;
      this.untrusted = !this.context.trusted && !(await invoke<boolean>("claude_trusts", { cwd: this.context.home }));
      if (this.untrusted) this.loading = false;
      if (gone() || this.untrusted) return this.changed();
      const { project } = this.context;
      await invoke("chat_open", { req: { id: this.id, cwd, project, opencode: this.agent === "opencode", session: this.session ?? null, budget: this.job?.budget ?? null, account: this.context.account ?? null, moved: !!this.context.moved }, output });
      if (gone()) return void invoke("chat_kill", { id: this.id });
      this.hello(history || !this.started);
      this.started = true;
    } catch (error) {
      if (!gone()) this.stop(String(error));
    }
  }
  /** False until the agent ran once; before that, its history was not read either. */
  private started = false;

  protected write(message: object) {
    invoke("chat_send", { id: this.id, line: JSON.stringify(message) }).catch((e) => this.stop(String(e)));
  }

  protected stop(error: string) {
    this.loading = false;
    this.ready = false;
    this.ended = /command not found: opencode|opencode: (command )?not found/.test(error)
      ? "O opencode não está instalado. Instale com: npm install -g opencode-ai"
      : /unknown option '--allow-account-switch'/.test(error)
        ? "Esta versão do Claude Code não continua conversas em outra conta. Atualize com: claude update"
        : error;
    this.trouble = troubleOf(error);
    this.since = null;
    this.asks = [];
    this.items = settle(this.items);
    this.finish({ how: "error", text: this.ended });
    this.changed();
  }

  protected note(text: string, error = false) {
    this.items = [...this.items, { kind: "notice", id: next(), text, error }];
    this.changed();
  }

  send(draft: Draft) {
    const text = draft.text.trim();
    if (/^\/resume\b/.test(text)) return this.events.history();
    this.items = [...this.items, { kind: "user", id: next(), ...fromContent(toContent({ ...draft, text })) }];
    this.trouble = null;
    this.since ??= Date.now();
    if (this.ready) this.deliver({ ...draft, text });
    else {
      this.waiting.push({ ...draft, text });
      if (this.asleep) this.wake();
      else if (this.ended !== null) void this.start(false);
    }
    this.changed();
  }

  /** For a screen that only exists in the agent's own interface. */
  inTerminal(command: string) {
    this.events.terminal(command);
  }
  trust() {
    this.context.trusted = true;
    this.restart();
  }
  restart() {
    void this.start(false);
    this.changed();
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    return invoke("chat_kill", { id: this.id });
  }
}

const CLAUDE_MODES: ModeOption[] = [
  ["default", "Perguntar antes", "Pede permissão para editar e rodar comandos"],
  ["acceptEdits", "Aceitar edições", "Edita arquivos sem perguntar"],
  ["plan", "Planejar", "Só lê e propõe um plano"],
  ["auto", "Automático", "O Claude decide quando precisa perguntar"],
];

/** Said by Claude Code when the plan has nothing left for now. */
const LIMIT = /(hit|reached) your .*limit|usage limit reached/i;

export class ClaudeChat extends Chat {
  readonly agent = "claude";
  /** When the plan's limit resets, once it stopped an answer. */
  private blocked: number | undefined;
  private kept: { model: string; mode: Mode } | null = null;

  protected remember() {
    if (!this.models.length) return;
    // The model an account starts with depends on its plan, so only a chosen one goes along
    this.kept = { model: this.model === this.models[0].resolvedModel ? "" : this.model, mode: this.mode };
    this.blocked = undefined;
  }

  get modes() {
    const current = this.models.find((m) => m.resolvedModel === this.model && m.value !== "default") ?? this.models.find((m) => m.value === this.model);
    return CLAUDE_MODES.filter(([value]) => value !== "auto" || current?.supportsAutoMode || this.mode === "auto");
  }

  protected async recall() {
    const past = await invoke<any[]>("chat_transcript", { cwd: this.context.root, session: this.session });
    this.items = [...settle(past.reduce(read, [] as Item[])), ...this.items];
    past.forEach((m) => this.measure(m));
    this.loading = false;
    this.changed();
    const before = past.length ? await invoke<{ cost: number } | null>("usage_of", { cwd: this.context.root, session: this.session }) : null;
    if (before) this.usage = { cost: before.cost, ...this.usage };
  }

  /** What the model read for its last step is what the conversation takes up. */
  private measure(m: any) {
    const u = m.type === "assistant" && !m.parent_tool_use_id ? m.message.usage : null;
    if (u) this.usage = { ...this.usage, used: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0) || this.usage.used };
  }

  protected hello() {
    this.control("initialize");
  }

  private control(subtype: string, extra: object = {}) {
    this.write({ type: "control_request", request_id: `${subtype}:${next()}`, request: { subtype, ...extra } });
  }

  protected receive(m: any) {
    let ended: End | null = null;
    this.measure(m);
    if (m.type === "control_response") {
      const { request_id: id, subtype, response, error } = m.response;
      if (subtype === "error") {
        // Not every model decides by itself what to ask, and nobody is there to choose another way
        if (this.job && id.startsWith("set_permission_mode") && this.job.mode === "auto") {
          this.job.mode = "acceptEdits";
          this.setMode("acceptEdits");
        } else if (!id.startsWith("generate_session_title")) this.items = [...this.items, { kind: "notice", id: next(), text: String(error), error: true }];
      } else if (id.startsWith("initialize")) {
        this.models = response.models ?? [];
        this.mode = response.current_permission_mode ?? this.mode;
        this.commands = (response.commands ?? [])
          .filter((c: any) => c.name && !c.name.startsWith("__"))
          .map((c: any) => ({ name: c.name, description: c.description ?? "", hint: c.argumentHint ?? "" }));
        const { kept } = this;
        this.kept = null;
        if (kept) this.model = kept.model;
        this.model ||= this.models[0]?.resolvedModel ?? "";
        if (kept?.model) this.control("set_model", { model: kept.model });
        if (kept && !this.job && kept.mode !== this.mode) this.control("set_permission_mode", { mode: kept.mode });
        if (this.job) this.control("set_permission_mode", { mode: this.job.mode });
        this.opened();
      } else if (id.startsWith("set_model")) this.model = response?.model ?? this.model;
      else if (id.startsWith("set_permission_mode")) this.mode = response?.mode ?? this.mode;
      else if (id.startsWith("generate_session_title") && response?.title) this.events.title(response.title);
    } else if (m.type === "control_request") {
      if (m.request.subtype !== "can_use_tool") return;
      const { tool_name: tool, input, description, permission_suggestions: suggestions = [] } = m.request;
      this.asks = [...this.asks, { id: m.request_id, tool, input, description, suggestions }];
    } else if (m.type === "rate_limit_event") {
      const { status, resetsAt } = m.rate_limit_info ?? {};
      this.blocked = status === "rejected" ? (resetsAt ?? 0) * 1000 : undefined;
    } else if (m.type === "control_cancel_request") {
      this.asks = this.asks.filter((a) => a.id !== m.request_id);
    } else if (m.type === "conversation_reset") {
      this.items = [];
      this.titled = false;
      this.usage = {};
      this.events.title(null);
    } else if (m.type === "system" && m.subtype === "init") {
      this.session = m.session_id;
      this.model = m.model;
      this.mode = m.permissionMode;
      this.since ??= Date.now();
    } else if (m.type === "system" && m.subtype === "status") {
      this.mode = m.permissionMode ?? this.mode;
    } else if (m.type === "result") {
      this.items = settle(this.items);
      this.asks = [];
      // Messages written meanwhile are answered next
      this.since = m.queued_turn_count ? Date.now() : null;
      this.usage = { ...this.usage, cost: m.total_cost_usd ?? this.usage.cost, models: m.modelUsage ?? this.usage.models, size: m.modelUsage?.[this.model]?.contextWindow ?? this.usage.size };
      const failed = m.is_error && m.terminal_reason !== "aborted_streaming" && m.terminal_reason !== "aborted_tools";
      const why = typeof m.result === "string" ? m.result : (m.errors ?? []).join("\n");
      if (this.since === null)
        ended = !m.is_error ? { how: "done" }
          : !failed ? { how: "stopped" }
          : m.terminal_reason === "budget_exhausted" ? { how: "budget" }
          : this.blocked !== undefined || LIMIT.test(why) ? { how: "limit", text: why, until: this.blocked || undefined }
          : { how: "error", text: why };
      this.trouble = ended?.how === "limit" ? { is: "limit", until: ended.until } : ended?.how === "error" ? troubleOf(why) : null;
      const last = this.items.at(-1);
      if (failed && why && !(last && "text" in last && last.text === why) && !(last?.kind === "notice")) this.items = [...this.items, { kind: "notice", id: next(), text: why, error: true }];
    } else if (m.isReplay && m.local_command_run?.command === "model") {
      return; // the model button already shows it
    } else this.items = read(this.items, m);
    if (ended !== null) this.finish(ended);
    this.changed();
  }

  protected deliver(draft: Draft) {
    const name = /^\/(\S+)/.exec(draft.text)?.[1];
    // Screens that only exist in Claude's own interface
    if (name && !this.commands?.some((c) => c.name === name) && COMMON.some((c) => c.name === name)) {
      this.items = this.items.slice(0, -1);
      this.since = null;
      return this.events.terminal(draft.text);
    }
    this.write({ type: "user", message: { role: "user", content: toContent(draft) }, parent_tool_use_id: null });
    if (this.titled || !draft.text || name) return;
    this.titled = true;
    this.events.title(draft.text.split("\n")[0].slice(0, 80));
    this.control("generate_session_title", { description: draft.text.slice(0, 2000), persist: true });
  }

  interrupt() {
    if (this.since !== null && this.ready) this.control("interrupt");
  }
  setModel(model: string) {
    this.whenReady(() => this.control("set_model", { model }));
  }
  setMode(mode: Mode) {
    this.whenReady(() => this.control("set_permission_mode", { mode }));
  }
  allow(ask: Ask, input = ask.input, updatedPermissions?: any[]) {
    this.answer(ask, { behavior: "allow", updatedInput: input, ...(updatedPermissions ? { updatedPermissions } : {}) });
  }
  deny(ask: Ask, message = "O usuário recusou.") {
    this.answer(ask, { behavior: "deny", message, interrupt: true });
  }
  private answer(ask: Ask, response: object) {
    this.asks = this.asks.filter((a) => a.id !== ask.id);
    this.write({ type: "control_response", response: { subtype: "success", request_id: ask.id, response } });
    this.changed();
  }
}
