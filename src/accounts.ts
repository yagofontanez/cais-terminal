export type Limit = { /** From 0 to 100. */ used: number; resets: string | null };
/** A Claude login. The one with no id is the one the user's terminal has. */
export type Account = { id: string; email: string | null; plan: string | null; organization: string | null; /** As Claude last saw them. */ session: Limit | null; week: Limit | null };

/** What the user called it, or the shortest part of the address that tells it from the others. */
export function accountName(id: string, accounts: Account[], names: Record<string, string>): string {
  if (names[id]) return names[id];
  const email = accounts.find((a) => a.id === id)?.email;
  if (!email) return id ? "Conta sem login" : "Conta padrão";
  const user = (e: string | null) => e?.split("@")[0];
  return accounts.some((a) => a.id !== id && user(a.email) === user(email)) ? email : user(email)!;
}

/** It was read some time ago, and what was used comes back when the limit resets. */
export const used = (limit: Limit | null, now = Date.now()) => (!limit ? null : limit.resets && +new Date(limit.resets) <= now ? 0 : Math.round(limit.used));

/** The limit that ends first, in a few words. */
export function room({ email, session, week }: Account, now = Date.now()): string {
  if (!email) return "sem login";
  const [s, w] = [used(session, now), used(week, now)];
  if (s === null && w === null) return "";
  return (s ?? -1) > (w ?? -1) ? `${s}% da sessão` : `${w}% da semana`;
}

export const when = (ms: number, now = Date.now()) =>
  (ms - now < 20 * 3_600_000 ? "às " : "") + new Date(ms).toLocaleString("pt-BR", { ...(ms - now < 20 * 3_600_000 ? {} : { weekday: "long" }), hour: "2-digit", minute: "2-digit" });

/** Why Claude stopped, when it is about whose login it is. */
export type Trouble = { is: "limit" | "login" | "owner"; until?: number };
export const troubleOf = (said: string): Trouble | null =>
  /session.*(another|different|other) account/i.test(said) ? { is: "owner" }
  : /not logged in|run \/login|claude auth login|login (has )?expired|OAuth token/i.test(said) ? { is: "login" }
  : null;
