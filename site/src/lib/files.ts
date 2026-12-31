import { readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

/** Built from site/, so the project is one folder up. Only what is meant to be seen is listed. */
const ROOT = resolve(process.cwd(), "..");
const PLACES = ["src", "src-tauri/src", "src-tauri/shell", "src-tauri/icons", "docs", "site/src", "README.md", "README.pt-BR.md", "LICENSE", "package.json", "index.html", "vite.config.ts"];

function walk(path: string): { path: string; size: number }[] {
  const stat = statSync(path, { throwIfNoEntry: false });
  if (!stat) return [];
  if (stat.isDirectory()) return readdirSync(path).filter((name) => !name.startsWith(".")).flatMap((name) => walk(join(path, name)));
  return [{ path: relative(ROOT, path), size: stat.size }];
}

/** The files of Cais when the page was built, for the city. */
export const ownFiles = () => PLACES.flatMap((place) => walk(join(ROOT, place))).sort((a, b) => (a.path < b.path ? -1 : 1));
