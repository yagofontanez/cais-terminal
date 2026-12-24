import { invoke } from "@tauri-apps/api/core";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AGENTS } from "./chat";
import { Lines } from "./Diff";
import { CheckIcon, ChevronIcon, CloseIcon } from "./icons";
import { type Changed, type Piece, pieces, type Review, tally } from "./review";
import { actions, type Project, useStore } from "./store";

/** Messages being written, one per project. */
const messages = new Map<string, string>();
/** What was discarded, the last first. Lives as long as the app is open. */
const discarded = new Map<string, { label: string; patch: string }[]>();

function useReview(path: string) {
  const [review, setReview] = useState<Review | null | undefined>();
  const [problem, setProblem] = useState<string | null>(null);
  const turn = useRef(0);
  const refresh = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const found = await invoke<Review | null>("git_review", { path });
      // An answer from before the last action would undo it on screen for a moment
      if (mine !== turn.current) return;
      setReview((old) => (JSON.stringify(old) === JSON.stringify(found) ? old : found));
      setProblem(null);
      if (found) actions.setChanges(found.files.length + found.more);
    } catch (error) {
      if (mine === turn.current) setProblem(String(error));
    }
  }, [path]);
  useEffect(() => {
    let timer = 0;
    let stopped = false;
    const loop = async () => {
      if (!document.hidden) await refresh();
      if (!stopped) timer = window.setTimeout(loop, 1500);
    };
    void loop();
    return () => {
      stopped = true;
      turn.current++;
      clearTimeout(timer);
    };
  }, [refresh]);
  return { review, problem, refresh };
}

const KIND: Partial<Record<Changed["kind"], string>> = { new: "novo", untracked: "novo", deleted: "apagado", conflict: "em conflito" };
const HIDDEN = { binary: "Arquivo sem texto para mostrar.", large: "Mudança grande demais para mostrar aqui." };

type Act = (command: "git_accept" | "git_unaccept" | "git_discard", file: Changed, piece?: Piece) => void;

function FileChange({ file, act, busy, start }: { file: Changed; act: Act; busy: boolean; start: boolean }) {
  const [chosen, setOpen] = useState<boolean | null>(null);
  const list = useMemo(() => pieces(file), [file]);
  const { added, removed } = useMemo(() => tally(list), [list]);
  const open = chosen ?? (start && added + removed <= 300);
  const slash = file.path.lastIndexOf("/") + 1;
  const pending = list.some((p) => !p.accepted);
  const accepted = list.some((p) => p.accepted);
  const conflict = file.kind === "conflict";
  return (
    <section className="change" data-accepted={(!pending && accepted) || undefined}>
      <header>
        <button aria-expanded={open} title={file.path} onClick={() => setOpen(!open)}>
          <ChevronIcon />
          <span className="path"><small>{file.path.slice(0, slash)}</small>{file.path.slice(slash)}</span>
          {KIND[file.kind] && <em data-kind={file.kind}>{KIND[file.kind]}</em>}
          {!!(added + removed) && <span className="delta"><b>+{added}</b> <s>−{removed}</s></span>}
        </button>
        {!conflict && (
          <div className="does">
            {pending && <button disabled={busy} onClick={() => act("git_discard", file)}>Descartar</button>}
            {pending && <button className="yes" disabled={busy} onClick={() => act("git_accept", file)}>Aceitar</button>}
            {!pending && <button disabled={busy} onClick={() => act("git_unaccept", file)}>Desfazer</button>}
          </div>
        )}
      </header>
      {open && conflict && <p className="aside">Dois lados mudaram o mesmo trecho. Resolva no arquivo, ou peça ao agente, antes do commit.</p>}
      {open && !conflict && (
        <div className="diff">
          {list.map((piece) => (
            <div key={piece.key} className="hunk" data-accepted={piece.accepted || undefined}>
              {list.length > 1 && (
                <div className="hunk-bar">
                  <span>{piece.accepted ? <><CheckIcon /> Aceito</> : piece.hunk ? `Linha ${piece.hunk.newStart || piece.hunk.oldStart}` : "Ainda não aceito"}</span>
                  <div className="does">
                    {piece.accepted ? (
                      <button disabled={busy} onClick={() => act("git_unaccept", file, piece)}>Desfazer</button>
                    ) : (
                      <>
                        <button disabled={busy} onClick={() => act("git_discard", file, piece)}>Descartar</button>
                        <button className="yes" disabled={busy} onClick={() => act("git_accept", file, piece)}>Aceitar</button>
                      </>
                    )}
                  </div>
                </div>
              )}
              {piece.hunk ? <Lines hunk={piece.hunk} path={file.path} /> : <p>{piece.hidden ? HIDDEN[piece.hidden] : "Arquivo vazio ou só com permissões diferentes."}</p>}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export function ReviewPanel({ project }: { project: Project }) {
  const { agent, opencodeModel } = useStore();
  const { review, problem, refresh } = useReview(project.path);
  const [message, setText] = useState(messages.get(project.id) ?? "");
  const [busy, setBusy] = useState<"act" | "write" | "commit" | "push" | null>(null);
  const [error, setError] = useState<{ title: string; text: string } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const setMessage = (text: string) => {
    messages.set(project.id, text);
    setText(text);
  };
  const files = review?.files ?? [];
  const accepted = files.flatMap(pieces).filter((p) => p.accepted).length;
  const conflicts = files.some((f) => f.kind === "conflict");
  // Nothing accepted means the whole change goes in
  const all = !accepted;
  const undo = discarded.get(project.id) ?? [];

  const run = async (what: NonNullable<typeof busy>, title: string, work: () => Promise<unknown>) => {
    setBusy(what);
    setError(null);
    setDone(null);
    try {
      await work();
      return true;
    } catch (e) {
      setError({ title, text: String(e) });
      return false;
    } finally {
      await refresh();
      setBusy(null);
    }
  };
  const act: Act = (command, file, piece) =>
    void run("act", "O arquivo mudou enquanto isso. Confira e tente de novo.", async () => {
      const patch = await invoke<string | null>(command, { root: review!.root, path: file.path, patch: piece?.patch ?? null });
      if (command === "git_discard") discarded.set(project.id, [{ label: `${piece?.patch ? "Um trecho de " : ""}${file.path}`, patch: patch! }, ...undo]);
    });
  const restore = () =>
    void run("act", "Não deu para trazer de volta: o arquivo já mudou nesse ponto.", async () => {
      await invoke("git_restore", { root: review!.root, patch: undo[0].patch });
      discarded.set(project.id, undo.slice(1));
    });
  const write = () =>
    void run("write", `O ${AGENTS[agent]} não escreveu a mensagem.`, async () =>
      setMessage(await invoke<string>("git_message", { root: review!.root, all, opencode: agent === "opencode", model: opencodeModel ?? null })));
  const push = (failure = "O envio não foi aceito.") => run("push", failure, async () => {
    await invoke("git_push", { root: review!.root });
    setDone("Enviado.");
  });
  const commit = async (send: boolean) => {
    const title = message.trim().split("\n")[0];
    const well = await run("commit", "O commit não foi feito.", () => invoke("git_commit", { root: review!.root, message, all }));
    if (!well) return;
    setMessage("");
    setDone(`Commit feito: ${title}`);
    if (send && (await push("O commit foi feito, mas o envio não foi aceito."))) setDone(`Commit feito e enviado: ${title}`);
  };

  const working = busy !== null;
  const ready = !!message.trim() && !working && !conflicts;
  const what = all ? "tudo" : accepted === 1 ? "1 trecho aceito" : `${accepted} trechos aceitos`;
  let body: ReactNode;
  if (review === undefined) body = <p className="nothing">{problem ?? "Lendo as mudanças"}</p>;
  else if (review === null) body = <p className="nothing">Esta pasta ainda não é um repositório do git. Rode <code>git init</code> em um terminal daqui para começar.</p>;
  else if (!files.length)
    body = (
      <div className="nothing">
        <h2>Tudo em dia</h2>
        <p>{review.ahead ? `${review.ahead === 1 ? "1 commit espera" : `${review.ahead} commits esperam`} para ser ${review.ahead === 1 ? "enviado" : "enviados"}.` : "Quando o agente mudar um arquivo, ele aparece aqui."}</p>
      </div>
    );
  else
    body = (
      <div className="changes">
        {files.map((f) => <FileChange key={f.path} file={f} act={act} busy={working} start={files.length <= 12} />)}
        {!!review.more && <p className="aside">E mais {review.more} arquivos. Se forem gerados, como node_modules, inclua a pasta no .gitignore.</p>}
      </div>
    );

  return (
    <section className="side-panel review" aria-label="Revisar mudanças">
      <header className="side-top">
        <h1>Revisar</h1>
        {!!review?.files.length && <small>{review.files.length + review.more === 1 ? "1 arquivo" : `${review.files.length + review.more} arquivos`}</small>}
        <span className="grow" />
        {!!review?.ahead && <small>{review.ahead} para enviar</small>}
        {!!review?.behind && <small title="Faça git pull antes de enviar">{review.behind} para baixar</small>}
        <button className="tool" aria-label="Fechar" title="Fechar (⌘G)" onClick={() => actions.side(null)}><CloseIcon /></button>
      </header>
      {body}
      {review && (
        <footer className="commit">
          {!!undo.length && (
            <p className="strip"><span>{undo[0].label} foi descartado.</span><button disabled={working} onClick={restore}>Trazer de volta</button></p>
          )}
          {done && !error && <p className="strip" role="status"><CheckIcon /><span>{done}</span></p>}
          {error && <div className="failure" role="alert"><p>{error.title}</p><pre>{error.text}</pre></div>}
          {files.length > 0 ? (
            <>
              <div className="message">
                <textarea
                  aria-label="Mensagem do commit"
                  placeholder={busy === "write" ? "Lendo as mudanças para escrever" : "Mensagem do commit"}
                  value={message}
                  spellCheck={false}
                  rows={Math.min(8, Math.max(2, message.split("\n").length))}
                  onChange={(e) => setMessage(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" || !e.metaKey || !ready) return;
                    e.preventDefault();
                    void commit(false);
                  }}
                />
                <button disabled={working} onClick={write}>{busy === "write" && <span className="signal" data-is="working" />}{busy === "write" ? "Escrevendo" : `Escrever com o ${AGENTS[agent]}`}</button>
              </div>
              <div className="ask-actions">
                <button className="primary" disabled={!ready} onClick={() => void commit(false)}>{busy === "commit" ? "Fazendo commit" : `Commit de ${what}`}</button>
                {review.remote && <button disabled={!ready} onClick={() => void commit(true)}>{busy === "push" ? "Enviando" : "Commit e push"}</button>}
              </div>
            </>
          ) : (
            review.remote && (review.ahead > 0 || !review.upstream) && review.branch && (
              <div className="ask-actions"><button className="primary" disabled={working} onClick={() => void push()}>{busy === "push" ? "Enviando" : review.ahead ? `Enviar ${review.ahead === 1 ? "1 commit" : `${review.ahead} commits`}` : "Publicar branch"}</button></div>
            )
          )}
        </footer>
      )}
    </section>
  );
}
