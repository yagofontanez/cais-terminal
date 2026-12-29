import { Channel, invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal } from "@xterm/xterm";
import { Blocks } from "./blocks";
import { pastedFiles, quote, savePasted } from "./attachments";
import type { Pane } from "./layout";
import { corona, terminalTheme, type Theme } from "./theme";
import { command, mac } from "./platform";

const FONT =
  '"Geist Mono Variable", "Symbols Nerd Font Mono", "MesloLGS NF", "JetBrainsMono Nerd Font", "Hack Nerd Font", Menlo, "Cascadia Mono", Consolas, monospace';
const ACK_EVERY = 128 * 1024;

type Style = { corona: number; fontSize: number; theme: Theme };
export type Context = Style & { root: string; project: string; first?: string };

// Keeps text readable when a program picked its colors for another background
const minimumContrast = (theme: Theme) => (theme.light ? 4.5 : 2.5);

const encoder = (key: string, e: KeyboardEvent, claude: boolean): string | null => {
  if (key === "Enter" && e.shiftKey && claude) return "\x1b\r"; // new line in the prompt
  if (!mac) return null;
  if (e.metaKey && !e.altKey && !e.ctrlKey) {
    if (key === "ArrowLeft") return "\x01";
    if (key === "ArrowRight") return "\x05";
    if (key === "Backspace") return "\x15";
  }
  if (e.altKey && !e.metaKey && !e.ctrlKey) {
    if (key === "ArrowLeft") return "\x1bb";
    if (key === "ArrowRight") return "\x1bf";
    if (key === "Backspace") return "\x1b\x7f";
  }
  return null;
};

/** A terminal outlives its place on screen: switching project or tab only moves its element. */
class Session {
  readonly term: Terminal;
  readonly search = new SearchAddon();
  private readonly element = document.createElement("div");
  private readonly fitter = new FitAddon();
  private webgl?: WebglAddon;
  private observer?: ResizeObserver;
  private started = false;
  private live = false;
  /** Sent before the shell was ready. The console of Windows asks where the cursor is, and waits for the answer. */
  private early = "";
  private disposed = false;
  private unacked = 0;
  readonly blocks?: Blocks;
  /** Typed as soon as the shell can take it. */
  private first?: string;
  private waiting?: ReturnType<typeof setTimeout>;

  constructor(private pane: Pane, private context: Context, onTitle: (title: string) => void) {
    this.element.className = "terminal";
    this.term = new Terminal({
      allowProposedApi: true,
      allowTransparency: true,
      cursorBlink: true,
      cursorStyle: "bar",
      cursorWidth: 2,
      fontFamily: FONT,
      fontSize: context.fontSize,
      lineHeight: pane.kind === "shell" ? 1.4 : 1.3,
      scrollback: 10_000,
      theme: terminalTheme(corona(context.corona), context.theme),
      minimumContrastRatio: minimumContrast(context.theme),
      ...(mac ? {} : { windowsPty: { backend: "conpty" as const } }),
      linkHandler: { activate: (e, url) => void (command(e) && openUrl(url)) },
    });
    this.term.loadAddon(this.fitter);
    this.term.loadAddon(this.search);
    this.term.loadAddon(new Unicode11Addon());
    this.term.unicode.activeVersion = "11";
    this.term.loadAddon(new WebLinksAddon((e, url) => void (command(e) && openUrl(url))));
    this.term.onData((data) => this.send(data));
    if (pane.kind === "shell") {
      this.first = context.first;
      this.blocks = new Blocks(this.term, context.root, () => this.typeFirst());
      this.element.addEventListener("mousemove", (e) => this.blocks!.point(e.clientY - this.element.getBoundingClientRect().top));
      this.element.addEventListener("mouseleave", () => this.blocks!.point(null));
    }
    this.term.onResize(({ cols, rows }) => {
      if (this.live) void invoke("resize", { id: pane.id, cols, rows });
    });
    if (pane.kind === "claude") this.term.onTitleChange(onTitle);
    this.term.attachCustomKeyEventHandler((e) => {
      if (!mac && this.clipboard(e)) return false;
      const data = encoder(e.key, e, pane.kind === "claude");
      if (data === null) return true;
      if (e.type === "keydown") {
        e.preventDefault();
        this.send(data);
      }
      return false;
    });
  }

  /** Ctrl+C copies when something is selected, and Ctrl+V is left for the web view to paste. */
  private clipboard(e: KeyboardEvent) {
    if (!command(e) || e.altKey) return false;
    const key = e.key.toLowerCase();
    if (key === "v") return true;
    if (key !== "c" || !(e.shiftKey || this.term.hasSelection())) return false;
    if (e.type === "keydown") {
      e.preventDefault();
      if (this.term.hasSelection()) void navigator.clipboard.writeText(this.term.getSelection());
      this.term.clearSelection();
    }
    return true;
  }

  send(data: string) {
    if (this.live) void invoke("write", { id: this.pane.id, data });
    else this.early += data;
  }

  private typeFirst() {
    clearTimeout(this.waiting);
    if (!this.first || !this.live) return;
    this.send(`${this.first}\r`);
    this.first = undefined;
  }

  /** Without marks from the shell, silence is the best sign that it is ready. */
  private typeFirstAfter(ms: number) {
    clearTimeout(this.waiting);
    if (this.first) this.waiting = setTimeout(() => this.typeFirst(), ms);
  }

  /** An image on the clipboard has no text to type, so it becomes a file and its path is typed. */
  private pasteFiles(e: ClipboardEvent) {
    const files = pastedFiles(e.clipboardData);
    if (!files.length) return;
    e.preventDefault();
    e.stopPropagation();
    void Promise.all(files.map(savePasted)).then((saved) => this.term.paste(`${saved.map((f) => quote(f.path)).join(" ")} `));
  }

  attach(host: HTMLElement) {
    host.append(this.element);
    if (!this.term.element) {
      this.term.open(this.element);
      if (this.blocks) this.element.append(this.blocks.layer);
      this.element.addEventListener("paste", (e) => this.pasteFiles(e), true);
    }
    // Browsers cap WebGL contexts at about 16, so only visible terminals hold one.
    try {
      this.webgl = new WebglAddon();
      this.webgl.onContextLoss(() => this.dropWebgl());
      this.term.loadAddon(this.webgl);
    } catch {
      this.webgl = undefined; // falls back to the DOM renderer
    }
    this.observer = new ResizeObserver(() => this.fit());
    this.observer.observe(host);
    this.fit();
    if (!this.started) void this.start();
  }

  detach() {
    this.observer?.disconnect();
    this.dropWebgl();
    this.element.remove();
  }

  private dropWebgl() {
    this.webgl?.dispose();
    this.webgl = undefined;
  }

  fit() {
    if (this.element.clientWidth > 20 && this.element.clientHeight > 20) this.fitter.fit();
  }

  private async start() {
    this.started = true;
    const { id, kind, session, cwd, agent } = this.pane;
    const { root, project, first } = this.context;
    const output = new Channel<ArrayBuffer>();
    let marks = true;
    output.onmessage = (data) => {
      if (this.disposed) return;
      if (!marks) this.typeFirstAfter(300);
      const bytes = new Uint8Array(data);
      this.term.write(bytes, () => {
        this.unacked += bytes.length;
        if (this.unacked < ACK_EVERY) return;
        void invoke("ack", { id, bytes: this.unacked });
        this.unacked = 0;
      });
    };
    const { cols, rows } = this.term;
    try {
      marks = await invoke<boolean>("spawn", {
        req: { id, cwd: cwd ?? root, root, project, session: kind === "claude" ? session : null, opencode: agent === "opencode", prompt: kind === "claude" ? first : null, account: this.pane.account ?? null, light: !!this.context.theme.light, cols, rows },
        output,
      });
      if (this.disposed) return void invoke("kill", { id });
      this.live = true;
      if (this.early) this.send(this.early);
      this.early = "";
      this.typeFirstAfter(marks ? 10_000 : 1000);
      if (this.term.cols !== cols || this.term.rows !== rows)
        void invoke("resize", { id, cols: this.term.cols, rows: this.term.rows });
    } catch (error) {
      this.term.write(`\x1b[31mNão foi possível abrir o terminal.\x1b[0m\r\n${error}\r\n`);
    }
  }

  restyle(style: Style) {
    const { corona: color, fontSize, theme } = this.context;
    if (color !== style.corona || theme !== style.theme) {
      this.term.options.minimumContrastRatio = minimumContrast(style.theme);
      this.term.options.theme = terminalTheme(corona(style.corona), style.theme);
    }
    if (fontSize !== style.fontSize) this.term.options.fontSize = style.fontSize;
    this.context = { ...this.context, ...style };
    if (this.element.isConnected) this.fit();
  }

  dispose() {
    this.disposed = true;
    clearTimeout(this.waiting);
    this.blocks?.dispose();
    this.detach();
    this.term.dispose();
    return invoke("kill", { id: this.pane.id });
  }
}

const sessions = new Map<string, Session>();

export const terminals = {
  get: (id: string) => sessions.get(id),
  open(pane: Pane, context: Context, onTitle: (title: string) => void) {
    let session = sessions.get(pane.id);
    if (!session) sessions.set(pane.id, (session = new Session(pane, context, onTitle)));
    return session;
  },
  async close(id: string) {
    const session = sessions.get(id);
    sessions.delete(id);
    await session?.dispose();
  },
};
