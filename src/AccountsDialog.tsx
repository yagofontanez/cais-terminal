import { Channel, invoke } from "@tauri-apps/api/core";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { type Account, accountName, type Limit, room, used, when } from "./accounts";
import type { ChatContext } from "./chat";
import { Choice } from "./Choice";
import { AccountIcon, CloseIcon, PlusIcon } from "./icons";
import { actions, refreshAccounts, useStore } from "./store";

const MANAGE = "+";

/** Who Claude is signed in as. Only shows up once there is somebody to choose from. */
export function AccountChoice({ label, value = "", onChange }: { label: string; value: ChatContext["account"]; onChange: (id: string) => void }) {
  const { accounts, accountNames } = useStore();
  if (accounts.length < 2) return null;
  const options = accounts
    .filter((a) => a.email || a.id === value)
    .map((a): [string, string, string?] => [a.id, accountName(a.id, accounts, accountNames), room(a) || undefined]);
  if (!options.some(([id]) => id === value)) options.push([value, "Conta removida"]);
  return (
    <div className="who">
      <Choice label={label} value={value} options={[...options, [MANAGE, "Gerenciar contas"]]} onChange={(id) => (id === MANAGE ? actions.overlay({ type: "accounts" }) : onChange(id))} />
    </div>
  );
}

function Meter({ name, limit }: { name: string; limit: Limit | null }) {
  const now = Date.now();
  const share = used(limit, now);
  if (share === null) return null;
  const resets = limit!.resets && +new Date(limit!.resets) > now ? `volta ${when(+new Date(limit!.resets), now)}` : "";
  return (
    <div className="allowance" data-high={share >= 80 || undefined} style={{ "--full": Math.min(1, share / 100) } as CSSProperties}>
      <span>{name}</span> <b>{share}%</b> <small>{resets}</small>
      <i aria-hidden />
    </div>
  );
}

function Row({ account, busy, signIn }: { account: Account; busy: boolean; signIn: () => void }) {
  const { accounts, accountNames, account: chosen = "", projects } = useStore();
  const { id, email, plan, session, week } = account;
  const name = accountName(id, accounts, accountNames);
  const inUse = accounts.length > 1 ? projects.filter((p) => p.account === id).map((p) => p.name).join(", ") : "";
  const [text, setText] = useState(name);
  useEffect(() => setText(name), [name]);
  const rename = () => {
    if (text.trim() !== name) actions.nameAccount(id, text);
    if (!text.trim()) setText(accountName(id, accounts, {}));
  };
  const remove = () =>
    actions.overlay({
      type: "confirm",
      title: `Remover a conta ${name}?`,
      body: "O login dela é apagado deste computador. As conversas ficam, e as que estão abertas nela, com os projetos que a usavam, passam para a conta padrão.",
      action: "Remover conta",
      run: () => {
        actions.overlay({ type: "accounts" });
        actions.removeAccount(id).catch((error) => actions.overlay({ type: "confirm", title: "A conta não foi removida", body: String(error), action: "Entendi", notice: true, run: () => {} }));
      },
    });
  return (
    <li>
      <AccountIcon />
      <div>
        <input aria-label={`Nome da conta ${email ?? ""}`} title="Clique para mudar o nome" value={text} spellCheck={false} onChange={(e) => setText(e.target.value)} onBlur={rename} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
        <p>{[email ?? "Entre para usar", plan && `plano ${plan}`, !id && "a do seu terminal"].filter(Boolean).join(" · ")}</p>
        {inUse && <p title={inUse}>Escolhida em {inUse}</p>}
        <Meter name="Sessão" limit={session} />
        <Meter name="Semana" limit={week} />
      </div>
      {!email ? <button className="quiet" disabled={busy} onClick={signIn}>Entrar</button>
        : accounts.length > 1 && (
          <button className="quiet" role="radio" aria-checked={id === chosen} title="Conta dos projetos que ainda não têm uma escolhida" onClick={() => actions.setAccount(id)}>{id === chosen ? "Padrão" : "Usar como padrão"}</button>
        )}
      {id ? <button className="tool" aria-label={`Remover ${name}`} title="Remover conta" disabled={busy} onClick={remove}><CloseIcon /></button> : <span className="tool" />}
    </li>
  );
}

type Answer = { url?: string; wrong?: boolean; account?: Account; same?: string; error?: string | null };

export function AccountsContent({ login }: { login?: string }) {
  const { accounts, accountNames } = useStore();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const live = useRef(true);
  const signIn = async (id: string | null) => {
    setBusy(true);
    setUrl("");
    setCode("");
    setCopied(false);
    setError("");
    const output = new Channel<Answer>();
    output.onmessage = (m) => {
      if (m.wrong) return live.current ? setError("Esse código não está completo. Copie tudo, inclusive o # no meio.") : undefined;
      if (!m.url) void refreshAccounts();
      if (m.account) actions.signedIn(m.account.id);
      if (!live.current) return;
      if (m.url) return setUrl(m.url);
      setBusy(false);
      if (m.same !== undefined) setError(`O navegador entrou com ${accountName(m.same, accounts, accountNames)}, que já está aqui. Tente de novo, copie o link e abra numa janela anônima para entrar com a outra.`);
      else if (m.error) setError(`O login não terminou: ${m.error}`);
    };
    try {
      await invoke("account_login", { id, output });
    } catch (e) {
      setBusy(false);
      setError(String(e));
    }
  };
  useEffect(() => {
    live.current = true;
    void refreshAccounts();
    if (login !== undefined) void signIn(login);
    return () => {
      live.current = false;
      void invoke("account_cancel");
    };
  }, []);
  return (
    <>
      <h1>Contas do Claude</h1>
      <p>Cada conversa usa uma conta, e você pode trocar no meio dela. Cada projeto lembra a que você escolheu na tela inicial dele. O histórico, as skills e as configurações são os mesmos em todas.</p>
      <ul>{accounts.map((a) => <Row key={a.id} account={a} busy={busy} signIn={() => void signIn(a.id)} />)}</ul>
      {error && <p className="notice" data-error role="alert">{error}</p>}
      {busy ? (
        <section role="status">
          <h2><span className="signal" data-is="working" /> Autorize no navegador</h2>
          <p>Se ele abrir na conta errada, copie o link e abra numa janela anônima. Se a página mostrar um código, cole aqui.</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setError("");
              if (code.trim()) invoke("account_code", { code }).then(() => setCode(""), (e) => setError(String(e)));
            }}
          >
            <input aria-label="Código de autorização" placeholder="Código, se aparecer um" value={code} spellCheck={false} autoComplete="off" onChange={(e) => setCode(e.target.value)} />
            {code.trim() ? <button className="primary">Confirmar</button>
              : <button type="button" disabled={!url} onClick={() => void navigator.clipboard.writeText(url).then(() => setCopied(true))}>{copied ? "Link copiado" : "Copiar link"}</button>}
            <button type="button" onClick={() => void invoke("account_cancel")}>Cancelar</button>
          </form>
        </section>
      ) : (
        <button className="primary" onClick={() => void signIn(null)}><PlusIcon /> Adicionar conta</button>
      )}
    </>
  );
}
