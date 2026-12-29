import { type CSSProperties, memo, type ReactNode, useMemo, useState } from "react";
import type { Chat, Item } from "./chat";
import { ChevronIcon } from "./icons";
import { Copy, Markdown } from "./Markdown";
import { amount } from "./money";
import { type ContextUse, type Part, type PlanUsage, readContext, readUsage } from "./output";

const percent = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
const share = (n: number) => `${n > 0 && n < 0.1 ? "< 0,1" : percent.format(n)}%`;

/** The number is always written next to it, so the bar is only for the eyes. */
const Bar = ({ of, full }: { of: number; full?: boolean }) => <i className="meter" data-full={full || undefined} aria-hidden style={{ "--of": Math.min(1, Math.max(0, of)) } as CSSProperties} />;

function Plan({ usage: { limits, periods, rest } }: { usage: PlanUsage }) {
  const [at, setAt] = useState(0);
  const period = periods[at];
  return (
    <>
      {limits.map((l) => (
        <section key={l.name + l.about} className="limit">
          <p><strong>{l.name}</strong>{l.about && <span>{l.about}</span>}<b>{l.used >= 100 ? "Acabou" : share(l.used)}</b></p>
          <Bar of={l.used / 100} full={l.used >= 90} />
          <small>{[l.used < 100 && `${share(100 - l.used)} livre`, l.day, l.back].filter(Boolean).join(" · ")}</small>
        </section>
      ))}
      {rest.map((line) => <p key={line} className="fineprint">{line}</p>)}
      {period && (
        <section className="causes">
          <header>
            <h3>O que mais gasta</h3>
            <div className="modes" role="radiogroup" aria-label="Período">
              {periods.map((p, i) => <button key={p.name} role="radio" aria-checked={i === at} onClick={() => setAt(i)}>{p.name}</button>)}
            </div>
          </header>
          <p className="fineprint">{period.about}</p>
          <ul className="bars">
            {period.causes.map((c) => <li key={c.text}><span>{c.text}{c.about && <small>{c.about}</small>}</span><b>{share(c.share)}</b><Bar of={c.share / 100} /></li>)}
          </ul>
          {!!period.tops.length && (
            <dl className="tops">
              {period.tops.map((t) => (
                <div key={t.name}><dt>{t.name}</dt><dd>{t.items.map((i) => <span key={i.name}>{i.name} <b>{share(i.share)}</b></span>)}</dd></div>
              ))}
            </dl>
          )}
          <p className="fineprint">Valores aproximados, só das conversas deste computador. O mesmo uso pode contar em mais de uma linha.</p>
        </section>
      )}
    </>
  );
}

const SOME = 12;
function List({ name, items }: { name: string; items: Part[] }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  return (
    <section className="part-list">
      <button aria-expanded={open} onClick={() => setOpen(!open)}><span>{name}</span><small>{items.length}</small><ChevronIcon /></button>
      {open && (
        <ul>
          {(all ? items : items.slice(0, SOME)).map((i, n) => <li key={n}><span title={i.name}>{i.name}</span><small>{i.from}</small><b>{amount(i.tokens)}</b></li>)}
          {!all && items.length > SOME && <li><button className="more" onClick={() => setAll(true)}>Mostrar mais {items.length - SOME}</button></li>}
        </ul>
      )}
    </section>
  );
}

function Context({ use }: { use: ContextUse }) {
  const full = use.used / use.size;
  const most = use.parts[0].tokens;
  return (
    <>
      <section className="limit">
        <p><strong>{amount(use.used)}</strong><span>de {amount(use.size)} tokens</span><b>{share(full * 100)}</b></p>
        <Bar of={full} full={full >= 0.9} />
        <small>{[`${amount(use.free)} livres`, use.kept && `${amount(use.kept)} reservados para resumir a conversa`].filter(Boolean).join(" · ")}</small>
      </section>
      <section className="causes">
        <h3>O que ocupa espaço</h3>
        <ul className="bars">
          {use.parts.map((p) => <li key={p.name}><span>{p.name}</span><b>{amount(p.tokens)}</b><Bar of={p.tokens / most} /></li>)}
        </ul>
        {!!use.later && <p className="fineprint">Mais {amount(use.later)} em ferramentas que só entram quando são usadas. Elas também aparecem na lista abaixo.</p>}
      </section>
      {!!use.lists.length && <div className="part-lists">{use.lists.map((l) => <List key={l.name} {...l} />)}</div>}
    </>
  );
}

const Card = ({ title, text, children }: { title: string; text: string; children: ReactNode }) => (
  <article className="output-card" aria-label={title}>
    <header><h2>{title}</h2><Copy text={text} /></header>
    {children}
  </article>
);

/** What a command answered. It is the program speaking, not the model, so it does not look like an answer. */
export const Output = memo(function Output({ item: { text, command, missing }, chat }: { item: Extract<Item, { kind: "output" }>; chat: Chat }) {
  const usage = useMemo(() => readUsage(text), [text]);
  const context = useMemo(() => readContext(text), [text]);
  if (missing)
    return (
      <div className="missing">
        <p><code>{command}</code> só funciona no terminal do Claude.</p>
        <button onClick={() => chat.inTerminal(command)}>Abrir no terminal</button>
      </div>
    );
  if (usage) return <Card title="Limites do plano" text={text}><Plan usage={usage} /></Card>;
  if (context) return <Card title="Contexto da conversa" text={text}><Context use={context} /></Card>;
  if (!text.includes("\n") && text.length < 200) return <p className="notice">{text}</p>;
  // Written for people as Markdown, or for a terminal, where each line and space counts
  const rich = /^#{1,6} |^\|.*\|$|\*\*\S|^```/m.test(text);
  return <Card title={command.split(/\s/)[0] || "Resultado"} text={text}>{rich ? <Markdown text={text} /> : <pre>{text}</pre>}</Card>;
});
