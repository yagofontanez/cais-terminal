import { actions, currentTab, getState } from "./store";
import { terminals } from "./term";
import { command, mac } from "./platform";

const inTerminal = (e: KeyboardEvent) => !!(e.target as Element).closest?.(".terminal");
const COMMAND = mac ? "Meta" : "Control";

/** What the web view of Windows would do by itself, such as reloading the interface. */
const browserKey = (e: KeyboardEvent) => !mac && !inTerminal(e) && (/^F[357]$/.test(e.key) || (command(e) && !e.altKey && /^[rfgp]$/i.test(e.key)));

/** App shortcuts, caught before the terminal sees them. Returns true when handled. */
function handle(e: KeyboardEvent): boolean {
  if (e.key === "Escape" && getState().galaxy) return actions.galaxy(false), true;
  if (e.key === "Escape" && getState().town && !(e.target as Element).closest?.(".town-search")) return getState().town!.file ? actions.townFile(null) : actions.town(false), true;
  if (e.key === "Tab" && e.ctrlKey) return actions.cycleTab(e.shiftKey ? -1 : 1), true;
  if (!command(e)) return false;

  if (e.altKey) {
    const side = ({ ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" } as const)[e.key];
    return side ? (actions.focusSide(side), true) : false;
  }
  if (/^Digit[1-9]$/.test(e.code) && !e.shiftKey) {
    const project = getState().projects[Number(e.code[5]) - 1];
    if (project) actions.selectProject(project.id);
    return true;
  }
  if (e.key === "ArrowUp" || e.key === "ArrowDown") {
    const blocks = terminals.get(currentTab()?.active ?? "")?.blocks;
    if (!blocks || e.shiftKey || (e.target as Element).closest?.(".find, .side")) return false;
    return blocks.jump(e.key === "ArrowUp" ? -1 : 1), true;
  }
  const key = e.key.toLowerCase();
  const letter = !mac && /^[a-z]$/.test(key);
  // On Windows the terminal needs Ctrl with letters for itself; with Shift they are always Cais's
  if (letter && !e.shiftKey && inTerminal(e)) return false;
  if (letter && e.shiftKey && key === "s") return actions.split("col"), true;
  if (e.shiftKey && !letter) {
    if (key === "d") return actions.split("col"), true;
    if (e.code === "BracketLeft" || key === "{") return actions.cycleTab(-1), true;
    if (e.code === "BracketRight" || key === "}") return actions.cycleTab(1), true;
    if (key !== "+" && key !== "=") return false;
  }
  const run = {
    p: () => actions.overlay({ type: "palette" }),
    y: () => actions.overlay({ type: "history" }),
    o: () => void actions.pickFolder(),
    n: () => actions.home(),
    t: () => actions.newTab("shell"),
    ",": () => actions.overlay({ type: "appearance" }),
    w: () => actions.closePane(),
    d: () => actions.split("row"),
    g: () => actions.side("review"),
    e: () => actions.side("preview"),
    u: () => actions.overlay({ type: "usage" }),
    l: () => actions.overlay({ type: "music" }),
    j: () => actions.nextAttention(),
    i: () => actions.overlay({ type: "missions" }),
    r: () => actions.galaxy(),
    ".": () => actions.town(),
    b: () => actions.toggleSidebar(),
    f: () => currentTab() && actions.find(true),
    k: () => terminals.get(currentTab()?.active ?? "")?.term.clear(),
    "=": () => actions.zoom(1),
    "+": () => actions.zoom(1),
    "-": () => actions.zoom(-1),
    "0": () => actions.zoom(0),
  }[key];
  if (!run) return false;
  run();
  return true;
}

export function installKeys() {
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key === COMMAND) document.documentElement.dataset.command = "";
      else delete document.documentElement.dataset.command;
      const { overlay } = getState();
      // ⌘P and ⌘Y switch between lists; anything else waits for the dialog to close
      if (browserKey(e)) e.preventDefault();
      if (overlay && !(command(e) && (overlay.type === "palette" || overlay.type === "history") && /^[py]$/i.test(e.key))) return;
      if (handle(e)) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true,
  );
  const release = () => delete document.documentElement.dataset.command;
  window.addEventListener("keyup", (e) => e.key === COMMAND && release(), true);
  window.addEventListener("blur", release);
}
