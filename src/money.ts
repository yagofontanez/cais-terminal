import type { Usage } from "./chat";

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "USD" });
const compact = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });

export const dollars = (cost: number) => (cost > 0 && cost < 0.01 ? `< ${money.format(0.01)}` : money.format(cost));
export const amount = (tokens: number) => compact.format(tokens);

export type Spent = { id: string; title: string; opencode: boolean; modified: number; cost: number; tokens: number; cached: number; models: string[] };

/** Claude only writes what a conversation cost when it closes, so open ones tell it themselves. */
export function withOpen(list: Spent[], open: { id: string; title: string; usage: Usage }[]): Spent[] {
  const live = open.flatMap(({ id, title, usage }): Spent[] => {
    const known = list.find((s) => s.id === id);
    if (!usage.cost || !usage.models || (known && known.cost >= usage.cost)) return [];
    const models = Object.entries(usage.models).sort(([, a], [, b]) => (b.costUSD ?? 0) - (a.costUSD ?? 0));
    const sum = (count: (m: (typeof models)[0][1]) => number) => models.reduce((n, [, m]) => n + count(m), 0);
    return [{
      id,
      title: known?.title ?? title,
      opencode: false,
      modified: Date.now() / 1000,
      cost: usage.cost,
      tokens: sum((m) => (m.inputTokens ?? 0) + (m.outputTokens ?? 0) + (m.cacheCreationInputTokens ?? 0)),
      cached: sum((m) => m.cacheReadInputTokens ?? 0),
      models: models.map(([name]) => name),
    }];
  });
  return [...live, ...list.filter((s) => !live.some((l) => l.id === s.id))].sort((a, b) => b.cost - a.cost);
}
