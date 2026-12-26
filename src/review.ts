import type { Hunk } from "./chat";
import { parsePatch } from "./opencode";

type Raw = { header: string; hunks: string[]; hidden: "binary" | "large" | null };
export type Changed = { path: string; kind: "changed" | "new" | "deleted" | "untracked" | "conflict"; accepted: Raw | null; pending: Raw | null };
export type Review = { root: string; branch: string | null; upstream: string | null; ahead: number; behind: number; remote: boolean; files: Changed[]; more: number };

/** A piece of a file that can be accepted or discarded. Without a patch it is all of the file's side. */
export type Piece = { key: string; accepted: boolean; patch?: string; hunk?: Hunk; hidden?: Raw["hidden"] };

/** In the order they have in the file, whichever side they are on. */
export function pieces(file: Changed): Piece[] {
  const side = (raw: Raw | null, accepted: boolean): Piece[] => {
    if (!raw) return [];
    if (raw.hidden || !raw.hunks.length) return [{ key: `${accepted}`, accepted, hidden: raw.hidden }];
    return raw.hunks.map((text, i) => ({
      key: `${accepted}${i}${text}`,
      accepted,
      hunk: parsePatch(text)[0],
      // A new file has no header to apply a part of it with
      patch: raw.header && raw.hunks.length > 1 ? raw.header + text : undefined,
    }));
  };
  return [...side(file.accepted, true), ...side(file.pending, false)].sort((a, b) => (a.hunk?.newStart ?? 0) - (b.hunk?.newStart ?? 0));
}

export const tally = (list: Piece[]) => {
  const of = (sign: string) => list.reduce((n, p) => n + (p.hunk?.lines.filter((l) => l[0] === sign).length ?? 0), 0);
  return { added: of("+"), removed: of("-") };
};

/** What a copy has that the project does not. */
export type Joining = {
  /** The branch the project is on; null when it is on none. */
  target: string | null;
  commits: number;
  files: Changed[];
  /** Files that cannot be joined without someone choosing. */
  conflicts: string[];
};
