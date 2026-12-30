import { invoke } from "@tauri-apps/api/core";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { savePasted } from "./attachments";
import { type Answer, columnsOf, countOf, csv, type Found, parseRow, peek, type Row, show, type Source, type Table } from "./data";
import { deliverToAgent } from "./deliver";
import { BackIcon, CheckIcon, ChevronIcon, CloseIcon, CopyIcon, DatabaseIcon, ReloadIcon, SendIcon } from "./icons";
import { accountOf, actions, type Project, useStore } from "./store";

type Sources = { found: Source[]; keyless: string | null };
/** What is on screen: rows, and where they came from. */
type View = { title: string; say?: string; sql: string | null; rows: Row[] | null; more: boolean; error?: string | null; asked?: string };

/** Closing the panel does not lose the answer. */
const kept = new Map<string, View>();

const lines = (n: number, more: boolean) => (more ? `Primeiras ${n} linhas` : n === 1 ? "1 linha" : `${n} linhas`);
const read = (found: Found) => ({ rows: found.rows.map(parseRow), more: found.more });

function Rows({ rows }: { rows: Row[] }) {
  const columns = useMemo(() => columnsOf(rows), [rows]);
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => setOpen(null), [rows]);
  if (!rows.length) return <p className="aside">Nenhuma linha.</p>;
  if (rows.length === 1 && columns.length === 1) return <p className="figure"><strong>{typeof rows[0][columns[0]] === "number" ? (rows[0][columns[0]] as number).toLocaleString("pt-BR") : show(rows[0][columns[0]])}</strong><span>{columns[0]}</span></p>;
  const toggle = (i: number) => getSelection()?.toString() || setOpen(open === i ? null : i);
  return (
    <div className="grid" tabIndex={0} role="region" aria-label="Linhas">
      <table>
        <thead><tr>{columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
        <tbody>
          {rows.map((row, i) => (
            <Fragment key={i}>
              <tr aria-expanded={open === i} onClick={() => toggle(i)}>
                {columns.map((c) => <td key={c} data-empty={row[c] == null || undefined} data-number={typeof row[c] === "number" || undefined}>{show(row[c]).slice(0, 200)}</td>)}
              </tr>
              {open === i && (
                <tr className="whole">
                  <td colSpan={columns.length}><dl>{columns.map((c) => <div key={c}><dt>{c}</dt><dd>{row[c] !== null && typeof row[c] === "object" ? JSON.stringify(row[c], null, 2) : show(row[c])}</dd></div>)}</dl></td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function DataPanel({ project }: { project: Project }) {
  const state = useStore();
  const [sources, setSources] = useState<Sources | null>(null);
  const [tables, setTables] = useState<Table[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View | null>(kept.get(project.id) ?? null);
  const [question, setQuestion] = useState("");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [sql, setSql] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  /** Only the last thing asked can change the screen. */
  const turn = useRef(0);
  const source = sources?.found.find((s) => s.id === project.database);

  const look = () => {
    setError(null);
    invoke<Sources>("db_sources", { path: project.path }).then(setSources, (e) => setError(String(e)));
  };
  useEffect(look, [project.path]);
  const load = (id: string, fresh: boolean) => {
    const mine = ++turn.current;
    setError(null);
    setTables(null);
    setBusy(null);
    invoke<Table[]>("db_tables", { path: project.path, source: id, fresh }).then((found) => mine === turn.current && setTables(found), (e) => mine === turn.current && setError(String(e)));
  };
  useEffect(() => {
    if (source) load(source.id, false);
  }, [source?.id]);

  const put = (next: View | null) => {
    if (next) kept.set(project.id, next);
    else kept.delete(project.id);
    setView(next);
    setSql(null);
  };
  const choose = (id: string | undefined) => {
    turn.current++;
    put(null);
    setTables(null);
    setError(null);
    actions.updateProject(project.id, { database: id });
  };
  const run = async (next: View) => {
    const mine = ++turn.current;
    setBusy("Buscando");
    try {
      const found = await invoke<Found>("db_run", { path: project.path, source: source!.id, sql: next.sql });
      if (mine === turn.current) put({ ...next, ...read(found), error: null });
    } catch (e) {
      if (mine === turn.current) put({ ...next, rows: null, more: false, error: String(e) });
    } finally {
      if (mine === turn.current) setBusy(null);
    }
  };
  const ask = async () => {
    const asked = question.trim();
    if (!asked || busy || !tables) return;
    const mine = ++turn.current;
    setBusy("Montando a consulta");
    setError(null);
    try {
      const { agent, opencodeModel } = state;
      const got = await invoke<Answer>("db_ask", {
        path: project.path, source: source!.id, question: asked, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        before: view?.asked && view.sql ? { question: view.asked, sql: view.sql } : null,
        opencode: agent === "opencode", model: opencodeModel ?? null, account: accountOf(project, state) || null,
      });
      if (mine !== turn.current) return;
      put({ title: asked, asked, say: got.say, sql: got.sql, error: got.error, ...(got.found ? read(got.found) : { rows: null, more: false }) });
      setQuestion("");
    } catch (e) {
      if (mine === turn.current) setError(String(e));
    } finally {
      if (mine === turn.current) setBusy(null);
    }
  };
  const said = (text: string) => {
    setDone(text);
    setTimeout(() => setDone(null), 2500);
  };
  const copy = () => void navigator.clipboard.writeText(csv(view!.rows!)).then(() => said("Copiado."));
  const take = async () => {
    try {
      const { path } = await savePasted(new File([csv(view!.rows!)], "consulta.csv", { type: "text/csv" }));
      deliverToAgent(path);
      said("Anexado à conversa.");
    } catch (e) {
      setError(String(e));
    }
  };

  const wanted = search.trim().toLowerCase();
  const listed = tables?.filter((t) => !wanted || `${t.schema}.${t.name}`.toLowerCase().includes(wanted)) ?? [];
  const agent = state.agent === "opencode" ? "opencode" : "Claude";

  return (
    <section className="side-panel data" aria-label="Banco de dados">
      <header className="side-top">
        <h1>Banco de dados</h1>
        {source && (sources!.found.length > 1 ? (
          <select aria-label="Qual banco" title={`${source.host}, de ${source.file}`} value={source.id} onChange={(e) => choose(e.target.value)}>
            {sources!.found.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.file})</option>)}
          </select>
        ) : <small title={`${source.host}, de ${source.file}`}>{source.name}</small>)}
        <span className="grow" />
        {source && <button className="tool" aria-label="Ler as tabelas de novo" title="Ler as tabelas de novo" disabled={!!busy} onClick={() => load(source.id, true)}><ReloadIcon /></button>}
        <button className="tool" aria-label="Fechar" title="Fechar" onClick={() => actions.side(null)}><CloseIcon /></button>
      </header>

      {source && (
        <form className="request" onSubmit={(e) => (e.preventDefault(), void ask())}>
          <div>
            <textarea
              rows={1}
              autoFocus
              aria-label="Pergunta para o banco"
              placeholder={view?.asked ? "Continue ou faça outra pergunta" : "Quais pedidos falharam hoje?"}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
                e.preventDefault();
                e.currentTarget.form!.requestSubmit();
              }}
            />
            <button className="send" aria-label="Perguntar" disabled={!!busy || !tables || !question.trim()}><SendIcon /></button>
          </div>
        </form>
      )}
      {error && <div className="failure" role="alert"><p>{error}</p>{source && !tables && <button onClick={() => load(source.id, true)}>Tentar de novo</button>}</div>}
      {busy && <p className="strip" role="status"><span className="signal" data-is="working" /><span>{busy}</span></p>}

      {!source ? sources && (
        <div className="nothing">
          {sources.found.length ? (
            <>
              <h2>{sources.found.length > 1 ? "Qual banco abrir?" : "Abrir o banco deste projeto?"}</h2>
              <p>O Cais só lê, nunca altera nada. A chave continua no seu arquivo e não aparece aqui nem vai para o agente.</p>
              <ul className="sources">
                {sources.found.map((s) => (
                  <li key={s.id}><DatabaseIcon /><div><b>{s.name}</b><small>{s.host}</small><small title={`${s.key} em ${s.file}`}>{s.key} em {s.file}</small></div><button onClick={() => choose(s.id)}>Ligar</button></li>
                ))}
              </ul>
            </>
          ) : sources.keyless ? (
            <>
              <h2>Falta a chave do Supabase</h2>
              <p>Achei o projeto <code>{sources.keyless}</code>, mas não como entrar nele. Crie um token em supabase.com, em Account, Access Tokens, e ponha no <code>.env</code> como <code>SUPABASE_ACCESS_TOKEN</code>.</p>
              <div className="ask-actions"><button onClick={look}>Procurar de novo</button></div>
            </>
          ) : (
            <>
              <h2>Nenhum banco encontrado</h2>
              <p>O Cais procura no <code>.env</code> do projeto um endereço <code>postgres://</code> ou um projeto do Supabase com <code>SUPABASE_ACCESS_TOKEN</code>.</p>
              <div className="ask-actions"><button onClick={look}>Procurar de novo</button></div>
            </>
          )}
        </div>
      ) : view ? (
        <div className="answer" data-busy={!!busy || undefined}>
          <div className="answer-top">
            <button className="tool" aria-label="Voltar às tabelas" title="Voltar às tabelas" onClick={() => (turn.current++, setBusy(null), put(null))}><BackIcon /></button>
            <h2>{view.title}</h2>
          </div>
          {view.say && <p className="say">{view.say}</p>}
          {view.error && <div className="failure" role="alert"><p>{view.error}</p></div>}
          {view.rows && <Rows rows={view.rows} />}
          {view.rows && !!view.rows.length && (
            <div className="answer-does">
              <span role="status">{done ? <><CheckIcon /> {done}</> : lines(view.rows.length, view.more)}</span>
              <button onClick={copy} title="Copia as linhas para colar em uma planilha"><CopyIcon /> Copiar</button>
              <button onClick={() => void take()} title="Anexa estas linhas à conversa. O agente passa a ver os dados.">Levar para a conversa</button>
            </div>
          )}
          {view.sql && (
            <details className="query" open={!!view.error || undefined}>
              <summary><ChevronIcon /> Consulta</summary>
              <textarea aria-label="Consulta em SQL" spellCheck={false} value={sql ?? view.sql} onChange={(e) => setSql(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && !busy && void run({ ...view, sql: sql ?? view.sql })} />
              <button disabled={!!busy} onClick={() => void run({ ...view, sql: sql ?? view.sql })}>Rodar</button>
            </details>
          )}
        </div>
      ) : (
        <div className="tables">
          {tables === null ? !error && <p className="aside">Lendo as tabelas</p> : (
            <>
              {tables.length > 12 && <input aria-label="Procurar tabela" placeholder="Procurar tabela" spellCheck={false} value={search} onChange={(e) => setSearch(e.target.value)} />}
              <ul>
                {listed.map((t) => (
                  <li key={`${t.schema}.${t.name}`}>
                    <button disabled={!!busy} title={t.about ?? t.columns.map((c) => c.name).join(", ")} onClick={() => void run({ title: t.name, sql: peek(t), rows: null, more: false })}>
                      <b>{t.schema !== "public" && <small>{t.schema}.</small>}{t.name}</b>
                      <span>{t.columns.map((c) => c.name).join(", ")}</span>
                      <em title={t.rows === null ? undefined : "Número aproximado de linhas"}>{countOf(t.rows)}</em>
                    </button>
                  </li>
                ))}
              </ul>
              {!listed.length && <p className="aside">{tables.length ? "Nenhuma tabela com esse nome." : "Este banco não tem tabelas que dê para ler."}</p>}
              <p className="aside">Só leitura. Para montar a consulta, o {agent} recebe a pergunta e os nomes das tabelas e colunas, e às vezes as opções de uma coluna, como os tipos de status. Ele não vê as linhas.</p>
            </>
          )}
        </div>
      )}
    </section>
  );
}
