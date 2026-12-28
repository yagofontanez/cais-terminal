export type Song = { uri: string; title: string; artist: string; durationMs: number };

/** Spotify's own name for a link copied from it, in any of the shapes it has used. */
export function linkOf(text: string): string | null {
  const found = text.trim().match(
    /^(?:https?:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(?:embed\/)?(?:user\/[^/\s]+\/)?|spotify:(?:user:[^:\s]+:)?)(playlist|album|artist|track|show|episode)[/:]([A-Za-z0-9]+)(?:[/?#]\S*)?$/i,
  );
  return found && `spotify:${found[1].toLowerCase()}:${found[2]}`;
}

export const looksLikeLink = (text: string) => /^(https?:|spotify:|www\.)/i.test(text.trim());

/** 3:07, or 1:02:09 */
export function clock(ms: number) {
  const s = Math.floor(ms / 1000);
  const two = (n: number) => String(n).padStart(2, "0");
  const minutes = Math.floor(s / 60);
  return minutes < 60 ? `${minutes}:${two(s % 60)}` : `${Math.floor(minutes / 60)}:${two(minutes % 60)}:${two(s % 60)}`;
}
