import { type Content, type Draft, fromContent, nameOf } from "./attachments";
import { type Ask, Chat, type Hunk, type Item, type ModeOption, next, settle, type Tool } from "./chat";
import { remember } from "./commands";

/** Reads a unified diff, which may cover many files. */
export function parsePatch(diff: string): Hunk[] {
  const hunks: Hunk[] = [];
  let file = "";
  let before = 0;
  let after = 0;
  for (const line of diff.split("\n")) {
    const hunk = hunks.at(-1);
    if (hunk && (before > 0 || after > 0)) {
      if (line.startsWith("\\")) continue;
      if (line[0] !== "+") before--;
      if (line[0] !== "-") after--;
      hunk.lines.push(line || " ");
      continue;
    }
    const path = /^(?:Index: |\+\+\+ (?:b\/)?)([^\t]+)/.exec(line)?.[1];
    if (path && path !== "/dev/null") file = path;
    const at = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!at) continue;
    before = Number(at[2] ?? 1);
    after = Number(at[4] ?? 1);
    hunks.push({ oldStart: Number(at[1]), newStart: Number(at[3]), lines: [], file });
  }
  return hunks;
}

/** opencode's tools under the names the interface already knows. */
export function toolOf(call: any, old?: Tool): Pick<Tool, "name" | "input" | "patch"> {
  const raw = call.rawInput ?? {};
  const { metadata = {} } = call.rawOutput ?? {};
  const diff = metadata.diff ?? raw.diff;
  const patch = typeof diff === "string" && diff ? parsePatch(diff) : old?.patch;
  const files = [...new Set(patch?.map((h) => h.file))];
  const path = raw.filePath ?? raw.filepath ?? call.locations?.[0]?.path;
  const input: Record<string, any> = { ...old?.input };
  const put = (values: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(values)) if (value !== undefined) input[key] = value;
  };
  const kind = call.kind;
  let name = old?.name ?? call.title ?? "";
  if (kind === "execute") {
    name = "Bash";
    put({ command: raw.command, description: raw.description });
  } else if (kind === "edit") {
    name = raw.content !== undefined || call.title === "write" ? "Write" : old?.name === "Write" ? "Write" : "Edit";
    put({ file_path: path ?? files[0], content: raw.content, old_string: raw.oldString, new_string: raw.newString, files: files.length > 1 ? files.length : undefined });
  } else if (kind === "read") {
    name = "Read";
    put({ file_path: path });
  } else if (kind === "search") {
    name = call.title === "grep" || raw.include !== undefined ? "Grep" : (old?.name ?? "Glob");
    put({ pattern: raw.pattern, path: raw.path });
  } else if (kind === "fetch") {
    name = raw.query !== undefined ? "WebSearch" : "WebFetch";
    put({ url: raw.url, query: raw.query });
  } else if (raw.todos) {
    name = "TodoWrite";
    put({ todos: raw.todos });
  } else if (raw.subagent_type || call.title === "task") {
    name = "Agent";
    put({ description: raw.description, prompt: raw.prompt });
  } else if (call.title === "skill" || /^Loaded skill/.test(call.title ?? "")) {
    name = "Skill";
    put({ skill: raw.name });
  } else if (!old || !["Agent", "Skill", "TodoWrite"].includes(old.name)) put(raw);
  if (name === "Grep" || (name === "Glob" && metadata.matches !== undefined)) name = "Grep";
  return { name, input, patch };
}

const plain = (item: Item): Item => ("live" in item && item.live ? { ...item, live: undefined } : item);

/** Adds one update from opencode to what is on screen. */
export function follow(items: Item[], u: any): Item[] {
  const add = (item: Item) => [...items.map((old, i) => (i === items.length - 1 ? plain(old) : old)), item];
  if (u.sessionUpdate === "agent_message_chunk" || u.sessionUpdate === "agent_thought_chunk") {
    const kind = u.sessionUpdate === "agent_message_chunk" ? "text" : "thinking";
    const text = u.content?.text ?? "";
    const last = items.at(-1);
    const live = u.messageId ?? "message";
    if (last?.kind === kind && last.live === live) return [...items.slice(0, -1), { ...last, text: last.text + text }];
    return text ? add({ kind, id: next(), text, live }) : items;
  }
  if (u.sessionUpdate !== "tool_call" && u.sessionUpdate !== "tool_call_update") return items;
  const at = items.findLastIndex((i) => i.kind === "tool" && i.id === u.toolCallId);
  const old = items[at] as Tool | undefined;
  const tool: Tool = { kind: "tool", id: u.toolCallId, result: old?.result, ...toolOf(u, old) };
  if (u.status === "completed" || u.status === "failed") {
    const parts: any[] = (u.content ?? []).filter((c: any) => c.type === "content").map((c: any) => c.content);
    tool.result = {
      text: parts.filter((c) => c.type === "text").map((c) => c.text).join("\n") || (u.rawOutput?.error ?? ""),
      images: parts.filter((c) => c.type === "image").map((c) => `data:${c.mimeType};base64,${c.data}`),
      error: u.status === "failed",
    };
    if (u.rawOutput?.metadata?.interrupted) Object.assign(tool, { result: undefined, stopped: true });
  }
  return at < 0 ? add(tool) : items.map((i) => (i === old ? tool : i));
}

/** What a message was made of. opencode writes the content of text files into it, before the link. */
function said(blocks: any[]): Item[] {
  const content = blocks.flatMap((b): any[] => {
    if (b.type === "image") return [{ type: "image", source: { type: "base64", media_type: b.mimeType, data: b.data } }];
    if (b.type === "resource_link" || b.type === "resource") {
      const uri: string = b.uri ?? b.resource?.uri ?? "";
      return [{ type: "document", title: b.name || nameOf(decodeURIComponent(uri)) }];
    }
    return b.type === "text" && !/^(Called the Read tool with the following input:|<path>)/.test(b.text) ? [b] : [];
  });
  const shown = fromContent(content);
  return shown.text || shown.images.length || shown.files.length ? [{ kind: "user", id: next(), ...shown }] : [];
}

/** A whole conversation, from the updates opencode sends when it is opened again. */
export function replay(updates: any[]): Item[] {
  let items: Item[] = [];
  let blocks: any[] = [];
  let message: unknown;
  const flush = () => {
    items = [...items, ...said(blocks)];
    blocks = [];
  };
  for (const u of updates) {
    const mine = u.sessionUpdate === "user_message_chunk";
    if (blocks.length && (!mine || u.messageId !== message)) flush();
    if (mine) {
      message = u.messageId;
      blocks.push(u.content);
    } else items = follow(items, u);
  }
  flush();
  return settle(items);
}

const uri = (path: string) => `file://${path.split("/").map(encodeURIComponent).join("/")}`;

/** Images go inside the message; opencode reads everything else from its place. */
export function toPrompt({ text, attachments }: Draft): object[] {
  const ready = attachments.filter((a) => !a.error);
  const images = ready.filter((a) => a.kind === "image" && a.data);
  return [
    ...ready.map((a) =>
      images.includes(a)
        ? { type: "image", mimeType: a.media, data: a.data }
        : { type: "resource_link", name: a.name, uri: uri(a.path), ...(/\.pdf$/i.test(a.name) ? { mimeType: "application/pdf" } : {}) },
    ),
    ...(text ? [{ type: "text", text }] : []),
    ...images.map((a): Content => ({ type: "text", text: `[Anexo em: ${a.path}]` })),
  ];
}

const MODES: Record<string, [string, string]> = {
  build: ["Executar", "Edita e roda comandos, conforme as permissões do seu opencode"],
  plan: ["Planejar", "Lê e propõe, sem editar arquivos"],
};

/** Enough to read back; opencode itself still remembers everything. */
const MAX_ITEMS = 800;

/** A conversation with opencode, over the Agent Client Protocol. */
export class OpenCodeChat extends Chat {
  readonly agent = "opencode";
  modes: ModeOption[] = [];

  private pending = new Map<string, { resolve: (result: any) => void; reject: (error: Error) => void }>();
  /** Updates of the past, while the conversation is being opened. */
  private past: any[] | null = null;
  private answering = 0;

  private request(method: string, params: object): Promise<any> {
    const id = next();
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.write({ jsonrpc: "2.0", id, method, params });
    });
  }

  protected async hello(history: boolean) {
    this.pending.clear();
    this.answering = 0;
    const cwd = this.context.root;
    try {
      await this.request("initialize", {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: "cais", version: "1" },
      });
      let opened: any;
      if (this.session) {
        this.past = history ? [] : null;
        try {
          opened = await this.request(history ? "session/load" : "session/resume", { sessionId: this.session, cwd, mcpServers: [] });
          if (this.past) this.items = [...replay(this.past).slice(-MAX_ITEMS), ...this.items];
        } catch {
          this.session = undefined;
          this.items = [{ kind: "notice", id: next(), text: "O opencode não encontrou esta conversa. A próxima mensagem começa outra.", error: true }, ...this.items];
        }
        this.past = null;
      }
      if (!opened) opened = await this.create();
      this.setup(opened);
      this.loading = false;
      this.ready = true;
      for (const draft of this.waiting.splice(0)) this.deliver(draft);
      this.changed();
    } catch (error) {
      this.stop(String((error as Error).message));
    }
  }

  private async create() {
    const opened = await this.request("session/new", { cwd: this.context.root, mcpServers: [] });
    this.session = opened.sessionId;
    this.setup(opened);
    const wanted = this.model !== this.context.model && this.models.some((m) => m.value === this.context.model);
    return wanted ? await this.configure("model", this.context.model!) : opened;
  }

  private setup(result: any) {
    for (const option of result?.configOptions ?? []) {
      if (option.id === "model") {
        this.model = option.currentValue;
        this.models = option.options.map((o: any) => ({ value: o.value, displayName: o.name, description: "" }));
      } else if (option.id === "mode") {
        this.mode = option.currentValue;
        this.modes = option.options.map((o: any): ModeOption => [o.value, ...(MODES[o.value] ?? [o.name, o.description ?? ""])] as ModeOption);
      }
    }
    this.changed();
  }

  private configure = (configId: string, value: string) =>
    this.request("session/set_config_option", { sessionId: this.session, configId, value });

  protected receive(m: any) {
    if (!m.method) {
      const waiting = this.pending.get(m.id);
      this.pending.delete(m.id);
      if (m.error) waiting?.reject(new Error(m.error.data?.message ?? m.error.message ?? "erro"));
      else waiting?.resolve(m.result);
      return;
    }
    if (m.method === "session/request_permission") {
      const { toolCall, options } = m.params;
      const known = this.items.find((i): i is Tool => i.kind === "tool" && i.id === toolCall.toolCallId);
      this.asks = [...this.asks, {
        id: JSON.stringify(m.id),
        ...((({ name, input, patch }) => ({ tool: name, input, patch }))(toolOf(toolCall, known?.name === toolOf(toolCall).name ? known : undefined))),
        suggestions: options.filter((o: any) => o.kind === "allow_always"),
        options,
      }];
    } else if (m.method === "session/update") {
      const { sessionId, update } = m.params;
      if (this.session && sessionId !== this.session) return; // a subagent's own conversation
      if (update.sessionUpdate === "available_commands_update") {
        this.commands = update.availableCommands.map((c: any) => ({ name: c.name, description: c.description ?? "", hint: c.input?.hint ?? "" }));
        remember(this.context.root, this.commands!);
      } else if (update.sessionUpdate === "config_option_update") this.setup(update);
      else if (update.sessionUpdate === "current_mode_update") this.mode = update.currentModeId;
      else if (update.sessionUpdate === "usage_update") this.usage = { used: update.used, size: update.size, cost: update.cost?.amount ?? this.usage.cost };
      else if (this.past) this.past.push(update);
      else this.items = follow(this.items, update);
    } else if (m.id !== undefined) {
      // It also offers to write files through the editor; Cais has none, and opencode writes them itself
      this.write({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "Method not found" } });
      return;
    }
    this.changed();
  }

  protected deliver(draft: Draft) {
    const name = /^\/(\S+)/.exec(draft.text)?.[1];
    if (name === "new" || name === "clear") return void this.clear();
    // opencode ends the turn without a word when the command does not exist
    if (name && this.commands && !name.includes("/") && !this.commands.some((c) => c.name === name)) {
      if (!this.answering) this.since = null;
      return this.note(`O opencode não tem o comando /${name} aqui. Abra o terminal dele pelo botão no topo para usar os demais.`, true);
    }
    void this.prompt(draft);
    if (this.titled || !draft.text || name) return;
    this.events.title(draft.text.split("\n")[0].slice(0, 80));
  }

  private async prompt(draft: Draft) {
    this.answering++;
    let failure = "";
    let stopped = false;
    try {
      const result = await this.request("session/prompt", { sessionId: this.session, prompt: toPrompt(draft) });
      stopped = result?.stopReason === "cancelled";
    } catch (error) {
      failure = (error as Error).message;
    }
    if (--this.answering === 0) {
      this.since = null;
      this.asks = [];
      this.items = settle(this.items);
      if (stopped) this.note("Você parou aqui");
    }
    if (failure) this.note(failure, true);
    if (!this.answering) this.finish(!stopped && !failure);
    this.changed();
    if (!this.titled && !failure) void this.name();
  }

  /** opencode names the conversation after the first answer. */
  private async name() {
    const list = await this.request("session/list", { cwd: this.context.root }).catch(() => null);
    const title: string | undefined = list?.sessions?.find((s: any) => s.sessionId === this.session)?.title;
    if (!title || title.startsWith("New session")) return;
    this.titled = true;
    this.events.title(title);
  }

  private async clear() {
    if (this.answering) {
      return this.note("Pare a resposta atual antes de começar outra conversa.", true);
    }
    try {
      const opened = await this.create();
      this.setup(opened);
      this.items = [];
      this.usage = {};
      this.titled = false;
      this.events.title(null);
    } catch (error) {
      this.note((error as Error).message, true);
    }
    this.since = null;
    this.finish(true);
    this.changed();
  }

  interrupt() {
    if (this.since === null || !this.ready) return;
    for (const ask of this.asks) this.answer(ask, { outcome: "cancelled" });
    this.write({ jsonrpc: "2.0", method: "session/cancel", params: { sessionId: this.session } });
  }
  setModel(model: string) {
    this.events.model(model);
    this.configure("model", model).then((r) => this.setup(r), (e) => this.note(e.message, true));
  }
  setMode(mode: string) {
    this.configure("mode", mode).then((r) => this.setup(r), (e) => this.note(e.message, true));
  }

  allow(ask: Ask, _input?: Ask["input"], always?: any[]) {
    this.choose(ask, always ? "allow_always" : "allow_once");
  }
  deny(ask: Ask) {
    this.choose(ask, "reject_once");
  }
  private choose(ask: Ask, kind: string) {
    const option = ask.options?.find((o) => o.kind === kind);
    this.answer(ask, option ? { outcome: "selected", optionId: option.optionId } : { outcome: "cancelled" });
  }
  private answer(ask: Ask, outcome: object) {
    this.asks = this.asks.filter((a) => a.id !== ask.id);
    this.write({ jsonrpc: "2.0", id: JSON.parse(ask.id), result: { outcome } });
    this.changed();
  }
}
