/** What changes between macOS and Windows in the interface. */
export const mac = /Mac/.test(navigator.userAgent);

type Modifiers = Pick<KeyboardEvent, "metaKey" | "ctrlKey">;
/** ⌘ on macOS, Ctrl on Windows. */
export const command = (e: Modifiers) => (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey);

/** Shortcuts are written as on macOS. On Windows letters take Shift, since a terminal needs Ctrl with them. */
export const keys = (text: string, on = mac) =>
  on ? text : text.replace(/⇧⌘D/g, "Ctrl+Shift+S").replace(/⌘↵/g, "Ctrl+Enter").replace(/⌘(?=[A-Z])/g, "Ctrl+Shift+").replace(/⌘/g, "Ctrl+");

const windowsPath = (path: string) => /^([a-z]:|\\\\)/i.test(path);
const slashes = (path: string) => (windowsPath(path) ? path.replace(/\\/g, "/") : path);

export const nameOf = (path: string) => slashes(path).replace(/\/+$/, "").split("/").pop() || path;

export const fromHome = (path: string) => path.replace(/^(\/Users\/[^/]+|[a-z]:[\\/]Users[\\/][^\\/]+)/i, "~");

/** The path from a folder on, or null when it is outside of it. Windows does not tell cases apart. */
export function inside(path: string, root: string): string | null {
  const [full, from] = [slashes(path), `${slashes(root)}/`];
  const same = windowsPath(root) ? full.toLowerCase().startsWith(from.toLowerCase()) : full.startsWith(from);
  return same ? full.slice(from.length) : null;
}

/** A path as seen from a folder: empty for the folder itself, and from the home folder when outside of it. */
export const shortPath = (path: string, root: string) => (slashes(path) === slashes(root) ? "" : inside(path, root) ?? fromHome(path));

export const fileUri = (path: string) =>
  `file://${windowsPath(path) ? "/" : ""}${slashes(path).split("/").map((part) => (/^[a-z]:$/i.test(part) ? part : encodeURIComponent(part))).join("/")}`;
