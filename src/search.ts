const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Every word must match; earlier, contiguous and word-start matches rank higher. 0 = no match. */
export function score(query: string, text: string): number {
  const target = fold(text);
  let total = 1;
  for (const word of fold(query).split(/\s+/).filter(Boolean)) {
    const at = target.indexOf(word);
    if (at >= 0) {
      const boundary = at === 0 || /[^a-z0-9]/.test(target[at - 1]);
      total += 100 + (boundary ? 50 : 0) + (at === 0 ? 30 : 0) - Math.min(at, 20);
      continue;
    }
    let i = -1;
    let gaps = 0;
    for (const ch of word) {
      const next = target.indexOf(ch, i + 1);
      if (next < 0) return 0;
      if (i >= 0) gaps += next - i - 1;
      i = next;
    }
    if (gaps > word.length * 3) return 0;
    total += Math.max(1, 40 - gaps);
  }
  return total;
}
