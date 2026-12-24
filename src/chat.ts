import { Channel, invoke } from "@tauri-apps/api/core";
import { type Draft, fromContent, type Shown, toContent } from "./attachments";
import { COMMON, type SlashCommand } from "./commands";

export type Hunk = { oldStart: number; newStart: number; lines: string[] };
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
  | { kind: "notice"; id: string; text: string; error?: boolean };
export type Ask = { id: string; tool: string; input: Record<string, any>; description?: string; suggestions: any[] };
export type Model = { value: string; resolvedModel?: string; displayName: string; description: string; supportsAutoMode?: boolean };
export type Mode = "default" | "acceptEdits" | "plan" | "auto" | string;

let serial = 0;
const next = () => `i${++serial}`;

const textOf = (content: unknown): string =>
  typeof content === "string" ? content : Array.isArray(content) ? content.filter((p) => p.type === "text").map((p) => p.text).join("\n") : "";

/** Text the CLI adds around commands. Null when there is nothing to show. */
function command(text: string): Item | null | undefined {
  if (!text.startsWith("<")) return undefined;
  const name = /<command-name>\/?([^<]*)<\/command-name>/.exec(text)?.[1];
  if (name) {
    const args = /<command-args>([^]*?)<\/command-args>/.exec(text)?.[1] ?? "";
    return { kind: "user", id: next(), text: `/${name} ${args}`.trim(), images: [], files: [] };
  }
  const output = /<local-command-std(?:out|err)>([^]*?)<\/local-command-std(?:out|err)>/.exec(text)?.[1];
  // eslint-disable-next-line no-control-regex
  const clean = output?.replace(/\x1b\[[0-9;]*m/g, "").trim();
  if (clean) return { kind: "notice", id: next(), text: clean };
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
    const special = command(text);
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

export type ChatContext = { root: string; project: string; session: string; titled: boolean; trusted: boolean; first?: Draft };
type Events = { title: (title: string | null) => void; terminal: (command: string) => void; history: () => void };

/** A conversation outlives its place on screen, like a terminal does. */
export class Chat {
  items: Item[] = [];
  asks: Ask[] = [];
  models: Model[] = [];
  commands: SlashCommand[] | null = null;
  model = "";
  mode: Mode = "default";
  /** When the current answer started. */
  since: number | null = null;
  loading = true;
  /** The user has not said yet whether Claude may run in this folder. */
  untrusted = false;
  /** Why Claude is not running, if it is not. */
  ended: string | null = null;
  version = 0;

  private listeners = new Set<() => void>();
  private frame = 0;
  private ready = false;
  private waiting: Draft[] = [];
  private disposed = false;
  private titled: boolean;
  private session: string;

  constructor(readonly id: string, private context: ChatContext, private events: Events) {
    this.titled = context.titled;
    this.session = context.session;
    if (context.first) this.send(context.first);
    void this.start(true);
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  snapshot = () => this.version;

  /** Text arrives faster than the screen refreshes. */
  private changed() {
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      this.version++;
      this.listeners.forEach((l) => l());
    });
  }

  private async start(history: boolean) {
    this.ended = null;
    this.ready = false;
    const cwd = this.context.root;
    const output = new Channel<string>();
    output.onmessage = (line) => {
      if (!this.disposed) this.receive(JSON.parse(line));
    };
    try {
      if (history) {
        const past = await invoke<any[]>("chat_transcript", { cwd, session: this.session });
        this.items = [...settle(past.reduce(read, [] as Item[])), ...this.items];
        this.loading = false;
        this.changed();
      }
      this.untrusted = !this.context.trusted && !(await invoke<boolean>("claude_trusts", { cwd }));
      if (this.disposed || this.untrusted) return this.changed();
      await invoke("chat_open", { req: { id: this.id, cwd, project: this.context.project, session: this.session }, output });
      if (this.disposed) return void invoke("chat_kill", { id: this.id });
      this.control("initialize");
    } catch (error) {
      this.loading = false;
      this.stop(String(error));
    }
  }

  private write(message: object) {
    invoke("chat_send", { id: this.id, line: JSON.stringify(message) }).catch((e) => this.stop(String(e)));
  }
  private control(subtype: string, extra: object = {}) {
    this.write({ type: "control_request", request_id: `${subtype}:${next()}`, request: { subtype, ...extra } });
  }

  private stop(error: string) {
    this.ended = error;
    this.since = null;
    this.asks = [];
    this.items = settle(this.items);
    this.changed();
  }

  private receive(m: any) {
    if (m.type === "control_response") {
      const { request_id: id, subtype, response, error } = m.response;
      if (subtype === "error") {
        if (!id.startsWith("generate_session_title")) this.items = [...this.items, { kind: "notice", id: next(), text: String(error), error: true }];
      } else if (id.startsWith("initialize")) {
        this.models = response.models ?? [];
        this.mode = response.current_permission_mode ?? this.mode;
        this.commands = (response.commands ?? [])
          .filter((c: any) => c.name && !c.name.startsWith("__"))
          .map((c: any) => ({ name: c.name, description: c.description ?? "", hint: c.argumentHint ?? "" }));
        this.model ||= this.models[0]?.resolvedModel ?? "";
        this.ready = true;
        for (const draft of this.waiting.splice(0)) this.deliver(draft);
      } else if (id.startsWith("set_model")) this.model = response?.model ?? this.model;
      else if (id.startsWith("set_permission_mode")) this.mode = response?.mode ?? this.mode;
      else if (id.startsWith("generate_session_title") && response?.title) this.events.title(response.title);
    } else if (m.type === "control_request") {
      if (m.request.subtype !== "can_use_tool") return;
      const { tool_name: tool, input, description, permission_suggestions: suggestions = [] } = m.request;
      this.asks = [...this.asks, { id: m.request_id, tool, input, description, suggestions }];
    } else if (m.type === "control_cancel_request") {
      this.asks = this.asks.filter((a) => a.id !== m.request_id);
    } else if (m.type === "conversation_reset") {
      this.items = [];
      this.titled = false;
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
      const failed = m.is_error && m.terminal_reason !== "aborted_streaming" && m.terminal_reason !== "aborted_tools";
      const why = typeof m.result === "string" ? m.result : (m.errors ?? []).join("\n");
      const last = this.items.at(-1);
      if (failed && why && !(last && "text" in last && last.text === why) && !(last?.kind === "notice")) this.items = [...this.items, { kind: "notice", id: next(), text: why, error: true }];
    } else if (m.type === "exit") {
      return this.stop(m.error || "O Claude foi encerrado.");
    } else if (m.isReplay && m.local_command_run?.command === "model") {
      return; // the model button already shows it
    } else this.items = read(this.items, m);
    this.changed();
  }

  send(draft: Draft) {
    const text = draft.text.trim();
    const name = /^\/(\S+)/.exec(text)?.[1];
    if (name === "resume") return this.events.history();
    this.items = [...this.items, { kind: "user", id: next(), ...fromContent(toContent({ ...draft, text })) }];
    this.since ??= Date.now();
    if (this.ready) this.deliver({ ...draft, text });
    else {
      this.waiting.push({ ...draft, text });
      if (this.ended !== null) void this.start(false);
    }
    this.changed();
  }

  private deliver(draft: Draft) {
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
    this.control("set_model", { model });
  }
  setMode(mode: Mode) {
    this.control("set_permission_mode", { mode });
  }
  trust() {
    this.context.trusted = true;
    this.restart();
  }
  restart() {
    void this.start(false);
    this.changed();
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

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    return invoke("chat_kill", { id: this.id });
  }
}

const open = new Map<string, Chat>();

export const chats = {
  get: (id: string) => open.get(id),
  open(id: string, context: () => ChatContext, events: Events) {
    let chat = open.get(id);
    if (!chat) open.set(id, (chat = new Chat(id, context(), events)));
    return chat;
  },
  async close(id: string) {
    const chat = open.get(id);
    open.delete(id);
    await chat?.dispose();
  },
};
