import { type CSSProperties, memo, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { accountName, room, when } from "./accounts";
import { AccountChoice } from "./AccountsDialog";
import { AGENTS, type Ask, type Chat, type Item, type Tool } from "./chat";
import { Choice } from "./Choice";
import { COMMON, NEW } from "./commands";
import { Composer, refill } from "./Composer";
import { Diff } from "./Diff";
import { ChevronIcon, CloseIcon, CoinIcon, EditIcon, FileIcon, SendIcon } from "./icons";
import type { Pane } from "./layout";
import { Block, Code, Copy, Markdown } from "./Markdown";
import { commandOf } from "./output";
import { Output } from "./OutputCard";
import { Thumb } from "./PictureViewer";
import { amount, dollars } from "./money";
import { openChat } from "./open";
import { actions, firstInput, type Project, useStore, rootOf } from "./store";
import { always, count, describe, hunks, pasted } from "./tools";
import { keys } from "./platform";

const isEdit = (tool: Pick<Tool, "name">) => tool.name === "Edit" || tool.name === "Write";

function Answers({ tool }: { tool: Tool }) {
  const said = [...(tool.result?.text ?? "").matchAll(/"([^"]+)"="([^"]*)"/g)];
  return <dl className="answers">{said.map(([, question, answer]) => <div key={question}><dt>{question}</dt><dd>{answer}</dd></div>)}</dl>;
}

const ToolRow = memo(function ToolRow({ tool, root }: { tool: Tool; root: string }) {
  const edit = isEdit(tool);
  const [chosen, setOpen] = useState<boolean | null>(null);
  const { verb, target } = describe(tool, root);
  const { added, removed } = useMemo(() => count(edit ? hunks(tool) : []), [tool, edit]);
  const state = tool.result ? (tool.result.error ? "failed" : "done") : tool.stopped ? "stopped" : "working";
  if (tool.name === "AskUserQuestion" && state === "done") return <Answers tool={tool} />;
  if (tool.name === "ExitPlanMode" && tool.input.plan && state === "done") return <div className="plan"><Markdown text={tool.input.plan} /></div>;

  const open = chosen ?? (edit && state === "done" && added + removed <= 24);
  const output = tool.result?.text.trim() ?? "";
  const step = tool.steps && state === "working" ? describe(tool.steps.last, root) : null;
  return (
    <div className="tool-row" data-state={state}>
      <button aria-expanded={open} onClick={() => setOpen(!open)}>
        {state === "working" ? <span className="signal" data-is="working" /> : <span className="pip" />}
        <span className="verb">{verb}</span>
        {target && <code>{target}</code>}
        {edit && !!(added + removed) && <span className="delta"><b>+{added}</b> <s>−{removed}</s></span>}
        {tool.steps && <small>{tool.steps.count} {tool.steps.count === 1 ? "passo" : "passos"}{step && `: ${step.verb} ${step.target}`}</small>}
        {state === "failed" && <small>falhou</small>}
        {state === "stopped" && <small>interrompido</small>}
        <ChevronIcon />
      </button>
      {open && (
        <div className="detail">
          {edit ? <Diff tool={tool} /> : tool.name === "Bash" ? <pre className="command"><Code code={String(tool.input.command ?? "")} language="bash" /></pre>
            : tool.name === "Agent" || tool.name === "Task" ? <Markdown text={String(tool.input.prompt ?? "")} />
            : !["Read", "Glob"].includes(tool.name) && <pre><Code code={JSON.stringify(tool.input, null, 2)} language="json" /></pre>}
          {tool.result?.images.map((src, i, images) => <Thumb key={src.slice(-40)} images={images} at={i} alt="" />)}
          {output && (!edit || state === "failed") && <pre className="output">{output.length > 20_000 ? `${output.slice(0, 20_000)}\n…` : output}</pre>}
        </div>
      )}
    </div>
  );
});

const Entry = memo(function Entry({ item, root, chat }: { item: Item; root: string; chat: Chat }) {
  switch (item.kind) {
    case "user": {
      const command = commandOf(item.text);
      return (
        <div className="said">
          {!!(item.images.length + item.files.length) && (
            <ul className="files">
              {item.images.map((_, i, images) => <li key={i} data-kind="image"><Thumb images={images} at={i} alt="imagem enviada" /></li>)}
              {item.files.map((name, i) => <li key={`f${i}`}><FileIcon /><span>{name}</span></li>)}
            </ul>
          )}
          {command ? <div className="prose command-said"><code>/{command.name}</code>{command.args && <span>{command.args}</span>}</div> : pasted(item.text).map((part, i) => (part.output ? <Block key={i} code={part.text} language="" /> : <Markdown key={i} text={part.text} said />))}
        </div>
      );
    }
    case "text":
      return <div className="answer"><Markdown text={item.text} live={!!item.live} />{!item.live && <Copy text={item.text} />}</div>;
    case "thinking":
      return item.text ? <details className="thinking"><summary>Raciocínio</summary><Markdown text={item.text} /></details> : null;
    case "tool":
      return <ToolRow tool={item} root={root} />;
    case "notice":
      return <p className="notice" data-error={item.error || undefined}>{item.text}</p>;
    case "output":
      return <Output item={item} chat={chat} />;
  }
});

type Question = { question: string; header: string; multiSelect?: boolean; options: { label: string; description?: string }[] };

function Questions({ chat, ask }: { chat: Chat; ask: Ask }) {
  const questions: Question[] = ask.input.questions ?? [];
  const [chosen, setChosen] = useState<Record<string, string[]>>({});
  const [other, setOther] = useState<Record<string, string>>({});
  const answers = Object.fromEntries(
    questions.map((q) => [q.question, [...(chosen[q.question] ?? []), other[q.question]?.trim()].filter(Boolean).join(", ")]),
  );
  const ready = questions.every((q) => answers[q.question]);
  const reply = (all = answers) => chat.allow(ask, { ...ask.input, answers: all });
  const pick = (q: Question, label: string) => {
    // One question with one answer needs no confirmation
    if (questions.length === 1 && !q.multiSelect) return reply({ [q.question]: label });
    setChosen((c) => {
      const now = c[q.question] ?? [];
      return { ...c, [q.question]: q.multiSelect ? (now.includes(label) ? now.filter((l) => l !== label) : [...now, label]) : [label] };
    });
    if (!q.multiSelect) setOther((o) => ({ ...o, [q.question]: "" }));
  };
  return (
    <form className="ask" onSubmit={(e) => (e.preventDefault(), ready && reply())}>
      {questions.map((q) => (
        <fieldset key={q.question}>
          <legend>{q.question}</legend>
          <div className="choices">
            {q.options.map((o) => (
              <button key={o.label} type="button" aria-pressed={!!chosen[q.question]?.includes(o.label)} onClick={() => pick(q, o.label)}>
                <strong>{o.label}</strong>
                {o.description && <span>{o.description}</span>}
              </button>
            ))}
          </div>
          <input
            placeholder="Outra resposta"
            aria-label={`Outra resposta para: ${q.question}`}
            value={other[q.question] ?? ""}
            onChange={(e) => {
              const { value } = e.target;
              setOther((o) => ({ ...o, [q.question]: value }));
              if (!q.multiSelect) setChosen((c) => ({ ...c, [q.question]: [] }));
            }}
          />
        </fieldset>
      ))}
      <div className="ask-actions">
        <button className="primary" disabled={!ready}>Responder</button>
        <button type="button" onClick={() => chat.deny(ask, "O usuário preferiu não responder.")}>Pular</button>
      </div>
    </form>
  );
}

function Permission({ chat, ask, root }: { chat: Chat; ask: Ask; root: string }) {
  if (ask.tool === "AskUserQuestion") return <Questions chat={chat} ask={ask} />;
  if (ask.tool === "ExitPlanMode")
    return (
      <div className="ask">
        <h2>O plano está pronto</h2>
        <div className="ask-body"><Markdown text={String(ask.input.plan ?? "")} /></div>
        <div className="ask-actions">
          <button className="primary" onClick={() => chat.allow(ask, ask.input, [{ type: "setMode", mode: "acceptEdits", destination: "session" }])}>Aprovar e aceitar edições</button>
          <button onClick={() => chat.allow(ask)}>Aprovar</button>
          <button onClick={() => chat.deny(ask, "O usuário quer ajustar o plano antes de aprovar.")}>Ajustar</button>
        </div>
      </div>
    );
  const call = { name: ask.tool, input: ask.input, patch: ask.patch };
  const edit = isEdit(call) && !!hunks(call).length;
  const { verb, target } = describe(call, root);
  const forever = always(ask.suggestions);
  return (
    <div className="ask">
      <h2>{ask.tool === "Bash" ? "Posso rodar este comando?" : isEdit(call) ? <>Posso alterar <code>{target}</code>?</> : <>Posso usar <b>{verb}</b>{target && <> em <code>{target}</code></>}?</>}</h2>
      {ask.tool === "Bash" && ask.input.description && <p>{ask.input.description}</p>}
      <div className="ask-body">
        {edit ? <Diff tool={call} /> : ask.tool === "Bash" ? <pre className="command"><Code code={String(ask.input.command)} language="bash" /></pre> : <pre><Code code={JSON.stringify(ask.input, null, 2)} language="json" /></pre>}
      </div>
      <div className="ask-actions">
        <button className="primary" onClick={() => chat.allow(ask)}>Permitir</button>
        {forever && <button title={forever} onClick={() => chat.allow(ask, ask.input, ask.suggestions)}>{forever}</button>}
        <button onClick={() => chat.deny(ask)}>Recusar</button>
      </div>
    </div>
  );
}

function Elapsed({ since }: { since: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((Date.now() - since) / 1000));
  return <time>{seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}min ${seconds % 60}s`}</time>;
}

/** Another login gets it going again, so it is one click away. */
function Stuck({ chat, pane }: { chat: Chat; pane: Pane }) {
  const { accounts, accountNames } = useStore();
  const { trouble } = chat;
  if (!trouble) return null;
  const mine = pane.account ?? "";
  const name = (id: string) => accountName(id, accounts, accountNames);
  const go = (id: string) => actions.useAccount(pane.id, id, () => chat.send({ text: "Continue de onde parou.", attachments: [] }));
  const others = accounts.filter((a) => a.id !== mine && a.email);
  return (
    <div className="ask" role="alert">
      <h2>{trouble.is === "limit" ? `O limite da conta ${name(mine)} acabou` : trouble.is === "login" ? `A conta ${name(mine)} precisa entrar de novo` : "Esta conversa começou em outra conta"}</h2>
      <p>{trouble.is === "limit" ? `${trouble.until ? `Volta ${when(trouble.until)}. ` : ""}${others.length ? "Dá para continuar agora em outra conta, com tudo o que já foi dito." : "Com outra conta sua, dá para continuar agora, com tudo o que já foi dito."}`
        : trouble.is === "login" ? "O Claude não aceitou o login guardado. A conversa continua aqui." : `Continuar com ${name(mine)} manda a conversa inteira para essa conta.`}</p>
      <div className="ask-actions">
        {trouble.is === "login" && <button className="primary" onClick={() => actions.overlay({ type: "accounts", login: mine })}>Entrar de novo</button>}
        {trouble.is === "owner" && <button className="primary" onClick={() => go(mine)}>Continuar com {name(mine)}</button>}
        {others.map((a, i) => <button key={a.id} className={trouble.is === "limit" && !i ? "primary" : undefined} title={room(a)} onClick={() => go(a.id)}>Continuar com {name(a.id)}</button>)}
        {trouble.is === "limit" && !others.length && <button className="primary" onClick={() => actions.overlay({ type: "accounts" })}>Adicionar outra conta</button>}
      </div>
    </div>
  );
}

/** What the agent does next, in order. */
function Queue({ chat }: { chat: Chat }) {
  const { queue, paused, since } = chat;
  if (!queue.length) return null;
  return (
    <section className="queue" aria-label="Fila de mensagens">
      <header>
        <h2>{paused ? "Fila em pausa" : queue.length === 1 ? "Depois desta resposta" : `Depois desta resposta, ${queue.length} mensagens`}</h2>
        {paused && <button onClick={() => chat.resumeQueue()}>Continuar</button>}
      </header>
      <ol>
        {queue.map(({ id, draft }) => (
          <li key={id}>
            <span title={draft.text}>{draft.text || "Só anexos"}</span>
            {!!draft.attachments.length && <small>{draft.attachments.length === 1 ? "1 anexo" : `${draft.attachments.length} anexos`}</small>}
            <button className="tool" aria-label="Editar" title="Editar" onClick={() => refill.get(chat.id)?.(chat.unqueue(id)!)}><EditIcon /></button>
            <button className="tool" aria-label="Enviar agora" title={since !== null ? "Enviar agora, sem esperar a resposta terminar" : "Enviar agora"} onClick={() => chat.send(chat.unqueue(id)!)}><SendIcon /></button>
            <button className="tool" aria-label="Tirar da fila" title="Tirar da fila" onClick={() => chat.unqueue(id)}><CloseIcon /></button>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Spent({ chat }: { chat: Chat }) {
  const { cost, used, size } = chat.usage;
  if (cost === undefined && !used) return null;
  const full = used && size ? Math.min(1, used / size) : null;
  const context = used ? `Contexto: ${amount(used)}${size ? ` de ${amount(size)}` : ""} tokens` : "";
  return (
    <button type="button" className="spent" title={[context, keys("Ver uso e custo (⌘U)")].filter(Boolean).join("\n")} onClick={() => actions.overlay({ type: "usage" })}>
      {full === null ? <CoinIcon /> : <i style={{ "--full": full } as CSSProperties} role="img" aria-label={`${Math.round(full * 100)}% do contexto usado`} />}
      {cost !== undefined && <span>{dollars(cost)}</span>}
    </button>
  );
}

/** Finds text in the conversation, with the same calls the terminal search has. */
export function chatSearch(pane: string) {
  const highlights = (CSS as any).highlights as Map<string, unknown> | undefined;
  const Mark = (window as any).Highlight;
  let at = -1;
  let last = "";
  const go = (text: string, by: number) => {
    const scroller = document.querySelector(`[data-pane="${pane}"] .scroll`);
    highlights?.clear();
    if (!scroller || !text || !Mark) return;
    const ranges: Range[] = [];
    const walker = document.createTreeWalker(scroller, NodeFilter.SHOW_TEXT);
    const wanted = text.toLowerCase();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const content = node.textContent!.toLowerCase();
      for (let i = content.indexOf(wanted); i >= 0; i = content.indexOf(wanted, i + wanted.length)) {
        const range = new Range();
        range.setStart(node, i);
        range.setEnd(node, Math.min(i + wanted.length, node.textContent!.length));
        ranges.push(range);
      }
    }
    if (!ranges.length) return;
    at = text === last && at >= 0 ? (at + by + ranges.length) % ranges.length : ranges.length - 1;
    last = text;
    highlights!.set("found", new Mark(...ranges));
    highlights!.set("found-now", new Mark(ranges[at]));
    ranges[at].startContainer.parentElement?.scrollIntoView({ block: "center" });
  };
  return {
    findPrevious: (text: string, _options?: object) => go(text, -1),
    findNext: (text: string) => go(text, 1),
    clearDecorations: () => highlights?.clear(),
  };
}

export function ChatView({ pane, project, active }: { pane: Pane; project: Project; active: boolean }) {
  const { overlay, finding, fontSize } = useStore();
  const root = rootOf(pane, project);
  const [chat] = useState(() => {
    const first = firstInput.get(pane.id);
    firstInput.delete(pane.id);
    return openChat(pane, project, first);
  });
  useSyncExternalStore(chat.subscribe, chat.snapshot);
  const { items, asks, since, model, models, mode, modes } = chat;
  const agent = AGENTS[chat.agent];
  const free = active && !overlay && !finding;

  // Follows the answer while the end is in view
  const scroll = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const top = useRef(0);
  const [away, setAway] = useState(false);
  const toEnd = () => {
    follow.current = true;
    setAway(false);
    scroll.current!.scrollTop = scroll.current!.scrollHeight;
  };
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => follow.current && toEnd());
    observer.observe(content.current!);
    observer.observe(scroll.current!);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!free) return;
    const keys = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && chat.since !== null) {
        e.preventDefault();
        return chat.interrupt();
      }
      // Typing anywhere writes the message
      if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey && e.key !== " " && document.activeElement === document.body)
        document.querySelector<HTMLElement>(`[data-pane="${pane.id}"] .composer textarea`)?.focus();
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [free, chat, pane.id]);

  const commands = useMemo(() => {
    if (chat.agent === "opencode") return [NEW, ...(chat.commands ?? [])];
    const known = new Map(COMMON.map((c) => [c.name, c]));
    const reported = chat.commands ?? [];
    const names = new Set(reported.map((c) => c.name));
    return [...COMMON, ...reported.filter((c) => !known.has(c.name))].sort((a, b) => Number(names.has(b.name) && known.has(b.name)) - Number(names.has(a.name) && known.has(a.name)));
  }, [chat.commands]);
  const current = models.find((m) => m.resolvedModel === model && m.value !== "default") ?? models.find((m) => m.value === model);
  let status: ReactNode = null;
  if (chat.untrusted)
    status = (
      <div className="ask" role="alert">
        <h2>Você confia nesta pasta?</h2>
        <p>O {agent} pode ler, alterar e executar arquivos daqui, e as configurações do projeto podem rodar comandos sem perguntar. Continue só se você conhece a origem de <code>{project.path.replace(/^\/Users\/[^/]+/, "~")}</code>.</p>
        <div className="ask-actions">
          <button className="primary" onClick={() => (actions.updateProject(project.id, { trusted: true }), chat.trust())}>Confiar e continuar</button>
          <button onClick={() => actions.closePane()}>Fechar conversa</button>
        </div>
      </div>
    );
  else if (chat.ended !== null)
    status = (
      <div className="ended" role="alert">
        <p>O {agent} parou.</p>
        {chat.ended && <pre>{chat.ended}</pre>}
        <button onClick={() => chat.restart()}>Abrir de novo</button>
      </div>
    );
  else if (since !== null && !asks.length)
    status = <p className="working" role="status"><span className="signal" data-is="working" /> Trabalhando <Elapsed since={since} /></p>;

  return (
    <div className="chat" style={{ "--size": `${fontSize + 1.5}px`, "--c": "var(--accent)" } as CSSProperties}>
      <div
        className="scroll"
        ref={scroll}
        onScroll={(e) => {
          const el = e.currentTarget;
          // Content that grew under a still view is not the reader leaving; scrolling up is
          if (el.scrollHeight - el.scrollTop - el.clientHeight < 60) follow.current = true;
          else if (el.scrollTop < top.current) follow.current = false;
          top.current = el.scrollTop;
          setAway(!follow.current);
        }}
      >
        <div className="column" ref={content}>
          {!items.length && chat.loading && !!pane.title && <p className="blank">Abrindo a conversa</p>}
          {!items.length && !chat.loading && !chat.untrusted && chat.ended === null && <p className="blank">Conversa nova. Escreva abaixo para começar.</p>}
          {items.map((item) => <Entry key={item.id} item={item} root={root} chat={chat} />)}
          {asks.map((ask) => <Permission key={ask.id} chat={chat} ask={ask} root={root} />)}
          {status}
          {since === null && !chat.untrusted && <Stuck chat={chat} pane={pane} />}
        </div>
      </div>
      <div className="dock">
        {away && <button className="to-end" onClick={toEnd}>Ir para o fim <ChevronIcon /></button>}
        <Queue chat={chat} />
        <Composer
          id={pane.id}
          active={free}
          label={`Mensagem para o ${agent}`}
          sendLabel="Enviar"
          placeholder={since !== null ? keys("Deixe o próximo pedido pronto (⌘↵ envia agora)") : "Responda, peça outra coisa ou arraste um arquivo"}
          commands={() => ({ list: commands, state: chat.commands ? "ready" : "loading" })}
          onStop={since !== null ? () => chat.interrupt() : undefined}
          onSend={(draft, now) => {
            if (!draft.text && !draft.attachments.some((a) => !a.error)) return;
            if (now) chat.send(draft);
            else chat.enqueue(draft);
            toEnd();
          }}
        >
          {!!modes.length && <Choice label="Modo de permissão" value={mode} options={modes} onChange={(m) => chat.setMode(m)} />}
          <span className="where" />
          <Spent chat={chat} />
          {chat.agent === "claude" && <AccountChoice label="Conta desta conversa" value={pane.account} onChange={(id) => actions.useAccount(pane.id, id)} />}
          {!!models.length && (
            <Choice
              label="Modelo"
              value={current?.value ?? model}
              options={models.filter((m) => m.value !== "default").map((m) => [m.value, m.displayName])}
              onChange={(m) => chat.setModel(m)}
            />
          )}
        </Composer>
      </div>
    </div>
  );
}
