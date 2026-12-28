import { actions, currentTab, getState } from "./store";
import { terminals } from "./term";

/** App shortcuts, caught before the terminal sees them. Returns true when handled. */
function handle(e: KeyboardEvent): boolean {
  if (e.key === "Tab" && e.ctrlKey) return actions.cycleTab(e.shiftKey ? -1 : 1), true;
  if (!e.metaKey || e.ctrlKey) return false;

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
  if (e.shiftKey) {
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
      if (e.key === "Meta") document.documentElement.dataset.command = "";
      else delete document.documentElement.dataset.command;
      const { overlay } = getState();
      // ⌘P and ⌘Y switch between lists; anything else waits for the dialog to close
      if (overlay && !(e.metaKey && (overlay.type === "palette" || overlay.type === "history") && /^[py]$/i.test(e.key))) return;
      if (handle(e)) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true,
  );
  const release = () => delete document.documentElement.dataset.command;
  window.addEventListener("keyup", (e) => e.key === "Meta" && release(), true);
  window.addEventListener("blur", release);
}
