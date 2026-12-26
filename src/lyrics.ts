export type Line = { at: number; text: string };

/** Reads LRC: "[01:02.30] words". A line can have several times, and an empty one is a pause. */
export function parseLyrics(source: string): Line[] {
  const offset = Number(/^\[offset:\s*([+-]?\d+)\]/m.exec(source)?.[1] ?? 0);
  return source
    .split("\n")
    .flatMap((raw) => {
      const [, times = "", text] = /^((?:\[\d+:\d+(?:[.:]\d+)?\]\s*)*)(.*)$/.exec(raw.trim()) ?? [];
      return [...times.matchAll(/\[(\d+):(\d+)(?:[.:](\d+))?\]/g)].map(([, m, s, f = "0"]) => ({
        at: (Number(m) * 60 + Number(s) + Number(`0.${f}`)) * 1000 - offset,
        // Some files also time each word
        text: text.replace(/<\d+:\d+(?:[.:]\d+)?>/g, "").replace(/\s+/g, " ").trim(),
      }));
    })
    .sort((a, b) => a.at - b.at);
}

/** Index of the line being sung, or -1 before the first. */
export function lineAt(lines: Line[], position: number): number {
  let low = 0;
  let high = lines.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (lines[mid].at <= position) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}
