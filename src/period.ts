export const PERIODS = [["today", "Hoje"], ["yesterday", "Ontem"], ["week", "Esta semana"], ["last-week", "Semana passada"], ["month", "Este mês"], ["last-month", "Mês passado"]] as const;
export type Period = (typeof PERIODS)[number][0];

/** From the start of the first day to the start of the day after the last, in the user's own time. Weeks begin on Monday. */
export function rangeOf(period: Period, now = new Date()): { since: Date; until: Date } {
  const [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()];
  const monday = d - ((now.getDay() + 6) % 7);
  const [from, to] = (
    {
      today: [[m, d], [m, d + 1]],
      yesterday: [[m, d - 1], [m, d]],
      week: [[m, monday], [m, d + 1]],
      "last-week": [[m, monday - 7], [m, monday]],
      month: [[m, 1], [m, d + 1]],
      "last-month": [[m - 1, 1], [m, 1]],
    } as const
  )[period];
  return { since: new Date(y, from[0], from[1]), until: new Date(y, to[0], to[1]) };
}

/** "de 22 a 28 de dezembro de 2026", as the reader would say it. */
export function sayRange({ since, until }: { since: Date; until: Date }): string {
  const last = new Date(until.getFullYear(), until.getMonth(), until.getDate() - 1);
  const say = (date: Date, options: Intl.DateTimeFormatOptions) => date.toLocaleDateString("pt-BR", options);
  const full = { day: "numeric", month: "long", year: "numeric" } as const;
  if (+last === +since) return say(since, full);
  if (last.getFullYear() !== since.getFullYear()) return `de ${say(since, full)} a ${say(last, full)}`;
  return `de ${say(since, last.getMonth() === since.getMonth() ? { day: "numeric" } : { day: "numeric", month: "long" })} a ${say(last, full)}`;
}
