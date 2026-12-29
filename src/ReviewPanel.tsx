import { invoke } from "@tauri-apps/api/core";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AGENTS } from "./chat";
import { chats } from "./chats";
import { Lines } from "./Diff";
import { refreshDeploys } from "./deploys";
import { CheckIcon, ChevronIcon, CloseIcon } from "./icons";
import { isChat, type Work } from "./layout";
import { type Changed, type Joining, type Piece, pieces, type Review, tally } from "./review";
import { accountOf, actions, currentPane, panesOf, type Project, useStore } from "./store";
import { command, keys } from "./platform";

/** Messages being written, one per folder. */
const messages = new Map<string, string>();
/** What was discarded, the last first. Lives as long as the app is open. */
const discarded = new Map<string, { label: string; patch: string }[]>();

/** `from` is the project, when `path` is a copy of it. */
function useReview(path: string, from?: string) {
  const [review, setReview] = useState<Review | null | undefined>();
  const [joining, setJoining] = useState<Joining | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const turn = useRef(0);
  const refresh = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const [found, join] = await Promise.all([
        invoke<Review | null>("git_review", { path }),
        from ? invoke<Joining>("work_review", { path: from, work: path }) : null,
      ]);
      // An answer from before the last action would undo it on screen for a moment
      if (mine !== turn.current) return;
      setReview((old) => (JSON.stringify(old) === JSON.stringify(found) ? old : found));
      setJoining((old) => (JSON.stringify(old) === JSON.stringify(join) ? old : join));
      setProblem(null);
      if (found) actions.setChanges(found.files.length + found.more);
    } catch (error) {
      if (mine === turn.current) setProblem(String(error));
    }
  }, [path, from]);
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
  return { review, joining, problem, refresh };
}

const KIND: Partial<Record<Changed["kind"], string>> = { new: "novo", untracked: "novo", deleted: "apagado", conflict: "em conflito" };
const HIDDEN = { binary: "Arquivo sem texto para mostrar.", large: "Mudança grande demais para mostrar aqui." };

type Act = (command: "git_accept" | "git_unaccept" | "git_discard", file: Changed, piece?: Piece) => void;

/** Without `act` it is only for reading. */
function FileChange({ file, act, busy, start }: { file: Changed; act?: Act; busy?: boolean; start: boolean }) {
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
        {!conflict && act && (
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
              {list.length > 1 && act && (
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

/** `work` is the copy on screen, if it is one. */
export function ReviewPanel({ project, work }: { project: Project; work?: Work }) {
  const state = useStore();
  const { agent, opencodeModel } = state;
  const root = work?.path ?? project.path;
  const { review, joining, problem, refresh } = useReview(root, work && project.path);
  const [message, setText] = useState(messages.get(root) ?? "");
  const [busy, setBusy] = useState<"act" | "write" | "commit" | "push" | "join" | null>(null);
  const [error, setError] = useState<{ title: string; text: string } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const setMessage = (text: string) => {
    messages.set(root, text);
    setText(text);
  };
  const files = review?.files ?? [];
  const accepted = files.flatMap(pieces).filter((p) => p.accepted).length;
  const conflicts = files.some((f) => f.kind === "conflict");
  // Nothing accepted means the whole change goes in
  const all = !accepted;
  const undo = discarded.get(root) ?? [];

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
      if (command === "git_discard") discarded.set(root, [{ label: `${piece?.patch ? "Um trecho de " : ""}${file.path}`, patch: patch! }, ...undo]);
    });
  const restore = () =>
    void run("act", "Não deu para trazer de volta: o arquivo já mudou nesse ponto.", async () => {
      await invoke("git_restore", { root: review!.root, patch: undo[0].patch });
      discarded.set(root, undo.slice(1));
    });
  const write = () =>
    void run("write", `O ${AGENTS[agent]} não escreveu a mensagem.`, async () =>
      setMessage(await invoke<string>("git_message", { root: review!.root, all, opencode: agent === "opencode", model: opencodeModel ?? null, account: accountOf(project, state) || null })));
  const push = (failure = "O envio não foi aceito.") => run("push", failure, async () => {
    await invoke("git_push", { root: review!.root });
    setDone("Enviado.");
    refreshDeploys(4000);
  });
  const commit = async (send: boolean) => {
    const title = message.trim().split("\n")[0];
    const well = await run("commit", "O commit não foi feito.", () => invoke("git_commit", { root: review!.root, message, all }));
    if (!well) return;
    setMessage("");
    setDone(`Commit feito: ${title}`);
    if (send && (await push("O commit foi feito, mas o envio não foi aceito."))) setDone(`Commit feito e enviado: ${title}`);
  };

  const target = joining?.target ?? "o projeto";
  const join = () => run("join", `Não deu para juntar em ${target}. Nada mudou no projeto.`, async () => {
    await invoke("work_merge", { path: project.path, work: root });
    setDone(`Juntado em ${target}.`);
  });
  /** The project's side comes into the copy, and who made the copy sorts it out. */
  const settle = () => run("join", `Não deu para trazer ${target} para a cópia.`, async () => {
    const left = await invoke<string[]>("work_update", { path: project.path, work: root });
    if (!left.length) return setDone(`A cópia agora tem o que há em ${target}.`);
    const here = panesOf(project).filter((p) => isChat(p) && p.work?.path === root);
    const chat = chats.get((here.find((p) => p.id === currentPane(state)?.id) ?? here[0])?.id ?? "");
    if (!chat) return setDone("Os conflitos estão na cópia. Peça ao agente para resolver.");
    chat.enqueue({
      text: `Trouxe ${target} para esta cópia com git merge, e ${left.length === 1 ? "um arquivo ficou" : "alguns arquivos ficaram"} em conflito:\n\n${left.map((f) => `- ${f}`).join("\n")}\n\nResolva mantendo a intenção dos dois lados, marque cada arquivo com git add, confira se tudo funciona e não faça o commit: eu reviso antes.`,
      attachments: [],
    });
    setDone(`O ${AGENTS[chat.agent]} está resolvendo.`);
  });

  const working = busy !== null;
  const ready = !!message.trim() && !working && !conflicts;
  const what = all ? "tudo" : accepted === 1 ? "1 trecho aceito" : `${accepted} trechos aceitos`;
  let body: ReactNode;
  if (review === undefined) body = <p className="nothing">{problem ?? "Lendo as mudanças"}</p>;
  else if (review === null) body = <p className="nothing">Esta pasta ainda não é um repositório do git. Rode <code>git init</code> em um terminal daqui para começar.</p>;
  else if (!files.length && joining?.commits)
    body = null;
  else if (!files.length)
    body = (
      <div className="nothing">
        <h2>Tudo em dia</h2>
        <p>{review.ahead && !work ? `${review.ahead === 1 ? "1 commit espera" : `${review.ahead} commits esperam`} para ser ${review.ahead === 1 ? "enviado" : "enviados"}.` : work ? "Esta cópia está igual ao projeto. O que o agente mudar nela aparece aqui." : "Quando o agente mudar um arquivo, ele aparece aqui."}</p>
      </div>
    );
  if (files.length || joining?.commits)
    body = (
      <div className="changes">
        {files.map((f) => <FileChange key={f.path} file={f} act={act} busy={working} start={files.length <= 12} />)}
        {!!review?.more && <p className="aside">E mais {review.more} arquivos. Se forem gerados, como node_modules, inclua a pasta no .gitignore.</p>}
        {!!joining?.commits && (
          <>
            <h2>{joining.commits === 1 ? "1 commit pronto" : `${joining.commits} commits prontos`} para juntar</h2>
            {joining.files.map((f) => <FileChange key={f.path} file={f} start={!files.length && joining.files.length <= 12} />)}
          </>
        )}
      </div>
    );

  return (
    <section className="side-panel review" aria-label="Revisar mudanças">
      <header className="side-top">
        <h1>{work ? "Revisar cópia" : "Revisar"}</h1>
        {!!review?.files.length && <small>{review.files.length + review.more === 1 ? "1 arquivo" : `${review.files.length + review.more} arquivos`}</small>}
        <span className="grow" />
        {!work && !!review?.ahead && <small>{review.ahead} para enviar</small>}
        {!work && !!review?.behind && <small title="Faça git pull antes de enviar">{review.behind} para baixar</small>}
        <button className="tool" aria-label="Fechar" title={keys("Fechar (⌘G)")} onClick={() => actions.side(null)}><CloseIcon /></button>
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
                    if (e.key !== "Enter" || !command(e) || !ready) return;
                    e.preventDefault();
                    void commit(false);
                  }}
                />
                <button disabled={working} onClick={write}>{busy === "write" && <span className="signal" data-is="working" />}{busy === "write" ? "Escrevendo" : `Escrever com o ${AGENTS[agent]}`}</button>
              </div>
              <div className="ask-actions">
                <button className="primary" disabled={!ready} onClick={() => void commit(false)}>{busy === "commit" ? "Fazendo commit" : `Commit de ${what}`}</button>
                {review.remote && !work && <button disabled={!ready} onClick={() => void commit(true)}>{busy === "push" ? "Enviando" : "Commit e push"}</button>}
              </div>
            </>
          ) : !work && (
            review.remote && (review.ahead > 0 || !review.upstream) && review.branch && (
              <div className="ask-actions"><button className="primary" disabled={working} onClick={() => void push()}>{busy === "push" ? "Enviando" : review.ahead ? `Enviar ${review.ahead === 1 ? "1 commit" : `${review.ahead} commits`}` : "Publicar branch"}</button></div>
            )
          )}
          {work && joining && (
            <>
              {!files.length && !!joining.conflicts.length && (
                <p className="aside">
                  {target} mudou os mesmos trechos em {joining.conflicts.length === 1 ? <code>{joining.conflicts[0]}</code> : `${joining.conflicts.length} arquivos`}. Para juntar sem perder nada, traga {target} para a cópia e resolva nela.
                </p>
              )}
              {!!files.length && <p className="aside">Depois do commit você junta esta cópia em {target}.</p>}
              <div className="ask-actions">
                {!files.length && !!joining.commits && (joining.conflicts.length
                  ? <button className="primary" disabled={working} onClick={() => void settle()}>{busy === "join" ? "Trazendo" : "Trazer e resolver os conflitos"}</button>
                  : <button className="primary" disabled={working} onClick={() => void join()}>{busy === "join" ? "Juntando" : `Juntar em ${target}`}</button>)}
                {!files.length && !joining.commits
                  ? <button disabled={working} onClick={() => actions.closeWork(project, work, false)}>Fechar a cópia</button>
                  : <button disabled={working} onClick={() => actions.closeWork(project, work, true)}>Descartar cópia</button>}
              </div>
            </>
          )}
        </footer>
      )}
    </section>
  );
}
