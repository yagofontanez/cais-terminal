import type { IBuffer, IMarker, Terminal } from "@xterm/xterm";

export type Mark =
  | { type: "ready" }
  | { type: "typed" }
  | { type: "run"; command: string; cwd: string }
  | { type: "end"; code: number };

const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** Reads an OSC 133 mark, as sent by src-tauri/shell/zshenv and by fish. */
export function parseMark(data: string): Mark | null {
  const [kind, ...rest] = data.split(";");
  const field = (name: string) => decode(rest.find((r) => r.startsWith(`${name}=`))?.slice(name.length + 1) ?? "");
  if (kind === "A") return { type: "ready" };
  if (kind === "B") return { type: "typed" };
  if (kind === "C") return { type: "run", command: field("cmdline_url"), cwd: field("cwd") };
  if (kind === "D") return { type: "end", code: Number.parseInt(rest[0] ?? "", 10) || 0 };
  return null;
}

export function took(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  if (s < 9.95) return `${s.toFixed(1).replace(".", ",")} s`;
  if (s < 60) return `${Math.floor(s)} s`;
  const pair = (big: number, unit: string, small: number, minor: string) => `${big} ${unit}${small ? ` ${small} ${minor}` : ""}`;
  return s < 3600 ? pair(Math.floor(s / 60), "min", Math.floor(s % 60), "s") : pair(Math.floor(s / 3600), "h", Math.floor((s % 3600) / 60), "min");
}

/** Where a command ran, when that is not the project folder itself. */
export function place(cwd: string, root: string): string {
  if (!cwd || cwd === root) return "";
  if (cwd.startsWith(`${root}/`)) return cwd.slice(root.length + 1);
  return cwd.replace(/^\/Users\/[^/]+/, "~");
}

/** Text of whole rows, with lines the terminal wrapped put back together. */
export function textOf(buffer: IBuffer, from: number, to: number): string {
  let text = "";
  for (let y = from; y < to; y++) {
    const line = buffer.getLine(y);
    if (!line) break;
    const wraps = !!buffer.getLine(y + 1)?.isWrapped && y + 1 < to;
    text += line.translateToString(!wraps) + (wraps ? "" : "\n");
  }
  return text.replace(/\s+$/, "");
}

type Block = {
  command: string;
  cwd: string;
  /** Row of the command. The row above it is empty when `spaced`. */
  start: IMarker;
  output: IMarker;
  end?: IMarker;
  spaced: boolean;
  began: number;
  ms?: number;
  code?: number;
};
type Drawn = { root: HTMLElement; rail: HTMLElement; note: HTMLElement; state?: string };

const COPY = '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.500V4A1.500 1.500 0 0 0 9 2.500H4A1.500 1.500 0 0 0 2.500 4v5A1.500 1.500 0 0 0 4 10.500h1.500"/>';
const CHECK = '<path d="m3.500 8.500 3 3 6-7"/>';
const AGAIN = '<path d="M13 8a5 5 0 1 1-1.500-3.550M13 2.750v2.500h-2.500"/>';
const icon = (path: string) =>
  `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;

/** Draws each command as a block over the terminal's own text, which stays untouched. */
export class Blocks {
  readonly layer = document.createElement("div");
  private readonly pin = document.createElement("button");
  private blocks: Block[] = [];
  private drawn = new Map<Block, Drawn>();
  private typed?: IMarker;
  private prompt?: IMarker;
  private pinned?: Block;
  private chosen?: Block;
  private hover = -1;
  private clock?: ReturnType<typeof setInterval>;

  constructor(private term: Terminal, private root: string, private onReady: () => void) {
    this.layer.className = "blocks";
    this.pin.className = "pin";
    this.pin.title = "Ir para o comando";
    this.pin.hidden = true;
    this.pin.onclick = () => this.pinned && this.show(this.pinned);
    this.layer.append(this.pin);
    term.parser.registerOscHandler(133, (data) => {
      const mark = parseMark(data);
      if (mark) this.mark(mark);
      return true;
    });
    term.onRender(() => this.draw());
    term.onData(() => {
      if (this.chosen) this.choose(undefined);
    });
  }

  private mark(mark: Mark) {
    const { term } = this;
    if (mark.type === "ready") {
      this.prompt = term.registerMarker(0);
      this.onReady();
    } else if (mark.type === "typed") {
      this.typed = term.registerMarker(0);
    } else if (mark.type === "run") {
      const start = this.typed ?? this.prompt;
      const output = term.registerMarker(0);
      const spaced = !!this.typed;
      this.typed = this.prompt = undefined;
      if (!start || start.isDisposed || !output) return;
      this.blocks = this.blocks.filter((b) => !b.start.isDisposed);
      this.blocks.push({ command: mark.command, cwd: mark.cwd, start, output, spaced, began: Date.now() });
      this.clock ??= setInterval(() => this.draw(), 1000);
    } else {
      const block = this.blocks.at(-1);
      this.stopClock();
      if (!block || block.code !== undefined) return;
      block.code = mark.code;
      block.ms = Date.now() - block.began;
      block.end = term.registerMarker(0);
    }
  }

  private stopClock() {
    clearInterval(this.clock);
    this.clock = undefined;
  }

  /** Row after the last one of the block. */
  private bottom(i: number): number {
    const { end } = this.blocks[i];
    const next = this.blocks[i + 1]?.start;
    if (end && !end.isDisposed) return end.line;
    if (next && !next.isDisposed) return next.line - 1;
    const { baseY, cursorY } = this.term.buffer.normal;
    return end ? baseY : baseY + cursorY + 1;
  }

  draw() {
    const { term, layer } = this;
    const screen = term.element?.querySelector<HTMLElement>(".xterm-screen");
    const buffer = term.buffer.active;
    const seen = new Set<Block>();
    layer.hidden = !screen || buffer.type === "alternate";
    if (!screen || layer.hidden) return;
    const row = screen.clientHeight / term.rows;
    const top = buffer.viewportY;
    layer.style.setProperty("--row", `${row}px`);
    layer.style.width = `${screen.clientWidth}px`;
    layer.style.height = `${screen.clientHeight}px`;

    let pinned: Block | undefined;
    for (let i = this.blocks.length - 1; i >= 0; i--) {
      const block = this.blocks[i];
      if (block.start.isDisposed) continue;
      const bottom = this.bottom(i);
      if (bottom <= top) break;
      if (block.start.line - 1 >= top + term.rows) continue;
      seen.add(block);
      const from = block.start.line - top;
      const until = Math.max(bottom - top, from + 1);
      const { root, rail, note } = this.element(block);
      root.style.transform = `translateY(${from * row}px)`;
      rail.style.height = `${(Math.min(until, term.rows) - from) * row}px`;
      root.toggleAttribute("data-on", block === this.chosen || (this.hover >= 0 && this.hover >= from - 1 && this.hover < until));
      const text = this.note(block);
      if (note.textContent !== text) note.textContent = text;
      if (from < 0 && bottom > top + 1 && top < buffer.baseY) pinned = block;
    }
    for (const [block, { root }] of this.drawn) {
      if (seen.has(block)) continue;
      root.remove();
      this.drawn.delete(block);
    }
    this.pinned = pinned;
    this.pin.hidden = !pinned;
    if (pinned && this.pin.textContent !== pinned.command) this.pin.textContent = pinned.command;
  }

  private note(block: Block): string {
    const parts = [place(block.cwd, this.root)];
    if (block.code === undefined) {
      const ms = Date.now() - block.began;
      if (ms >= 1000) parts.push(took(Math.floor(ms / 1000) * 1000).replace(",0", ""));
    } else {
      if (block.code === 130) parts.push("interrompido");
      else if (block.code) parts.push(`erro ${block.code}`);
      if (block.ms! >= 100) parts.push(took(block.ms!));
    }
    return parts.filter(Boolean).join("  ·  ");
  }

  private element(block: Block): Drawn {
    let drawn = this.drawn.get(block);
    if (!drawn) {
      const root = document.createElement("div");
      root.className = "block";
      root.toggleAttribute("data-spaced", block.spaced);
      const rail = document.createElement("i");
      const head = document.createElement("div");
      const note = document.createElement("span");
      const tools = document.createElement("div");
      const copy = this.button("Copiar saída", COPY, () => {
        const text = textOf(this.term.buffer.normal, block.output.line, this.bottom(this.blocks.indexOf(block)));
        void navigator.clipboard.writeText(text).then(() => {
          copy.innerHTML = icon(CHECK);
          setTimeout(() => (copy.innerHTML = icon(COPY)), 1200);
        });
      });
      tools.append(copy);
      // Only typed, never run: any program can print these marks
      if (block.command && !block.command.endsWith("…"))
        tools.append(this.button("Digitar de novo", AGAIN, () => {
          this.term.paste(block.command);
          this.term.focus();
          this.term.scrollToBottom();
        }));
      head.append(note, tools);
      root.append(rail, head);
      this.layer.prepend(root);
      this.drawn.set(block, (drawn = { root, rail, note }));
    }
    const state = block.code === undefined ? "running" : block.code === 0 ? "ok" : block.code === 130 ? "stopped" : "failed";
    if (drawn.state !== state) drawn.root.dataset.state = drawn.state = state;
    return drawn;
  }

  private button(title: string, path: string, run: () => void) {
    const button = document.createElement("button");
    button.title = title;
    button.setAttribute("aria-label", title);
    button.innerHTML = icon(path);
    button.onclick = run;
    return button;
  }

  /** Shows the tools of the block under the pointer. */
  point(y: number | null) {
    const height = this.layer.clientHeight;
    const hover = y === null || !height ? -1 : Math.floor((y / height) * this.term.rows);
    if (hover === this.hover) return;
    this.hover = hover;
    this.draw();
  }

  private choose(block?: Block) {
    this.chosen = block;
    this.draw();
  }

  private show(block: Block) {
    this.term.scrollToLine(Math.max(0, block.start.line - 1));
    this.choose(block);
  }

  /** Goes to the previous (-1) or next (1) command. */
  jump(by: -1 | 1) {
    const all = this.blocks.filter((b) => !b.start.isDisposed);
    const at = this.chosen ? all.indexOf(this.chosen) : -1;
    const target = at < 0 ? (by < 0 ? all.at(-1) : undefined) : all[Math.max(0, at + by)];
    if (target) return this.show(target);
    this.choose(undefined);
    this.term.scrollToBottom();
  }

  dispose() {
    this.stopClock();
    this.layer.remove();
  }
}
