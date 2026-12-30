import { invoke } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { accountName, room } from "./accounts";
import { AccountsContent } from "./AccountsDialog";
import { AmbientContent } from "./Ambient";
import { DeploysContent } from "./DeploysDialog";
import { ago, useHistory } from "./Home";
import { AccountIcon, AgentIcon, AmbientIcon, BranchIcon, ClaudeIcon, CoinIcon, DeployIcon, FolderIcon, GalaxyIcon, DatabaseIcon, GlobeIcon, HistoryIcon, MissionsIcon, MusicIcon, ReportIcon, ShellIcon, SplitIcon, ThemeIcon, TownIcon } from "./icons";
import { score } from "./search";
import { play, SOUNDS, soundPlaying, stop } from "./sounds";
import { isChat } from "./layout";
import { bodyOf, actions, agentOf, currentPane, currentProject, getState, type Overlay, type Project, useStore } from "./store";
import { Planet } from "./Planet";
import { Moon } from "./Sidebar";
import { BODIES, BODY_NAMES } from "./stars";
import { corona, CORONAS, resolveTheme, type Theme, THEMES } from "./theme";
import { UsageContent } from "./UsageDialog";
import { MissionsContent } from "./MissionsDialog";
import { ReportContent } from "./ReportDialog";
import { useKnown } from "./deploys";
import { PictureContent } from "./PictureViewer";
import { MusicContent, start } from "./MusicDialog";
import { sendSpotify } from "./useSpotify";
import { keys, mac } from "./platform";

const close = () => actions.overlay(null);

function Modal({ className, style, label, children }: { className: string; style?: CSSProperties; label: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={className}
      style={style}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onPointerDown={(e) => e.target === e.currentTarget && close()}
    >
      {children}
    </dialog>
  );
}

type Item = { key: string; group: string; label: string; hint?: string; icon: ReactNode; run: () => void };

function Picker({ label, placeholder, items, empty }: { label: string; placeholder: string; items: Item[]; empty: string }) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => {
    const trimmed = query.trim();
    if (!trimmed) return items;
    return items
      .map((item) => ({ item, s: score(trimmed, item.label) }))
      .filter((r) => r.s > 0)
      .sort((a, b) => b.s - a.s)
      .map((r) => r.item);
  }, [items, query]);
  const at = Math.min(index, shown.length - 1);
  useEffect(() => {
    list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [at, shown]);
  const choose = (item?: Item) => {
    if (!item) return;
    close();
    item.run();
  };
  return (
    <Modal className="picker" label={label}>
      <input
        autoFocus
        role="combobox"
        aria-expanded
        aria-controls="picker-list"
        aria-activedescendant={shown[at] ? `pick-${at}` : undefined}
        aria-label={placeholder}
        placeholder={placeholder}
        spellCheck={false}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setIndex(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") setIndex(Math.min(at + 1, shown.length - 1));
          else if (e.key === "ArrowUp") setIndex(Math.max(at - 1, 0));
          else if (e.key === "Enter") choose(shown[at]);
          else return;
          e.preventDefault();
        }}
      />
      <div className="results" id="picker-list" role="listbox" ref={list}>
        {shown.map((item, i) => (
          <div key={item.key}>
            {!query.trim() && item.group !== shown[i - 1]?.group && <h2>{item.group}</h2>}
            <div id={`pick-${i}`} role="option" aria-selected={i === at} onPointerMove={() => i !== at && setIndex(i)} onClick={() => choose(item)}>
              {item.icon}
              <span>{item.label}</span>
              {item.hint && <small>{item.hint}</small>}
            </div>
          </div>
        ))}
        {!shown.length && <p>{query.trim() ? keys("Nada encontrado. ⌘O abre qualquer pasta do computador.") : empty}</p>}
      </div>
    </Modal>
  );
}

type Candidate = { path: string; name: string; modified: number };

function Palette() {
  const state = useStore();
  const { projects, activeProject, ambient, music, accounts, accountNames } = state;
  const pane = currentPane(state);
  const vercel = !!useKnown(projects.find((p) => p.id === activeProject) ?? null)?.list?.length;
  const [folders, setFolders] = useState<Candidate[]>([]);
  useEffect(() => {
    void invoke<Candidate[]>("list_candidates", { known: getState().projects.map((p) => p.path) }).then(setFolders);
  }, []);
  const items = useMemo<Item[]>(() => {
    const open = new Set(projects.map((p) => p.path));
    const commands: Item[] = activeProject
      ? [
          { key: "claude", label: "Nova conversa", hint: keys("⌘N"), icon: <ClaudeIcon />, run: () => actions.home() },
          { key: "history", label: "Conversas anteriores", hint: keys("⌘Y"), icon: <HistoryIcon />, run: () => actions.overlay({ type: "history" }) },
          { key: "shell", label: "Novo terminal", hint: keys("⌘T"), icon: <ShellIcon />, run: () => actions.newTab("shell") },
          { key: "right", label: "Dividir para a direita", hint: keys("⌘D"), icon: <SplitIcon />, run: () => actions.split("row") },
          { key: "down", label: "Dividir para baixo", hint: keys("⇧⌘D"), icon: <SplitIcon />, run: () => actions.split("col") },
          { key: "next", label: "Ir para a conversa que precisa de você", hint: keys("⌘J"), icon: <ClaudeIcon />, run: actions.nextAttention },
          { key: "review", label: "Revisar mudanças e fazer commit", hint: keys("⌘G"), icon: <BranchIcon />, run: () => actions.side("review") },
          { key: "preview", label: "Prévia do site", hint: keys("⌘E"), icon: <GlobeIcon />, run: () => actions.side("preview") },
          { key: "data", label: "Banco de dados: ver as tabelas e perguntar", icon: <DatabaseIcon />, run: () => actions.side("data") },
          { key: "missions", label: "Missões: tarefas que os agentes pegam sozinhos", hint: keys("⌘I"), icon: <MissionsIcon />, run: () => actions.overlay({ type: "missions" }) },
          { key: "galaxy", label: "Galáxia: ver todos os projetos", hint: keys("⌘R"), icon: <GalaxyIcon />, run: () => actions.galaxy(true) },
          { key: "town", label: "Cidade do código: andar pelos arquivos do projeto", hint: keys("⌘."), icon: <TownIcon />, run: () => actions.town(true) },
          { key: "report", label: "Relatório do que foi feito", icon: <ReportIcon />, run: () => actions.overlay({ type: "report" }) },
          { key: "usage", label: "Uso e custo", hint: keys("⌘U"), icon: <CoinIcon />, run: () => actions.overlay({ type: "usage" }) },
          ...(vercel ? [{ key: "deploys", label: "Deploys na Vercel", icon: <DeployIcon />, run: () => actions.overlay({ type: "deploys" }) }] : []),
          { key: "view", label: "Alternar entre a conversa e o terminal do Claude ou opencode", icon: <ClaudeIcon />, run: () => actions.toggleView() },
          ...(mac ? [
            { key: "play", label: "Spotify: tocar ou pausar", icon: <MusicIcon />, run: () => void sendSpotify("playpause") },
            { key: "skip", label: "Spotify: próxima faixa", icon: <MusicIcon />, run: () => void sendSpotify("next") },
          ] : []),
        ].map((c) => ({ ...c, group: "Ações" }))
      : [];
    if (pane && isChat(pane) && agentOf(pane) === "claude")
      for (const a of accounts)
        if (a.email && a.id !== (pane.account ?? ""))
          commands.push({ key: `account-${a.id}`, group: "Ações", label: `Continuar esta conversa na conta ${accountName(a.id, accounts, accountNames)}`, hint: room(a), icon: <AccountIcon />, run: () => actions.useAccount(pane.id, a.id) });
    commands.push({ key: "accounts", group: "Ações", label: "Contas do Claude", icon: <AccountIcon />, run: () => actions.overlay({ type: "accounts" }) });
    commands.push({ key: "appearance", group: "Ações", label: "Aparência: tema e cor do projeto", hint: keys("⌘,"), icon: <ThemeIcon />, run: () => actions.overlay({ type: "appearance" }) });
    commands.push({ key: "ambient", group: "Ações", label: mac ? "Ambiente: sons, rádio, letra, céu e agenda" : "Ambiente: sons, rádio e céu", icon: <AmbientIcon />, run: () => actions.overlay({ type: "ambient" }) });
    if (mac) commands.push({ key: "music", group: "Ações", label: "Música: playlists, faixas e volume", hint: keys("⌘L"), icon: <MusicIcon />, run: () => actions.overlay({ type: "music" }) });
    commands.push({ key: "radio", group: "Ações", label: ambient.radio ? "Rádio dos agentes: desligar" : "Rádio dos agentes: ligar", icon: <AmbientIcon />, run: () => actions.setAmbient({ radio: !ambient.radio }) });
    for (const m of mac ? music : []) commands.push({ key: m.uri, group: "Ações", label: `Tocar ${m.name}`, icon: <MusicIcon />, run: () => void start(m.uri) });
    const sound = soundPlaying();
    for (const [id, name] of SOUNDS)
      commands.push(
        id === sound
          ? { key: id, group: "Ações", label: `Som de fundo: parar ${name.toLowerCase()}`, icon: <AmbientIcon />, run: stop }
          : { key: id, group: "Ações", label: `Som de fundo: ${name.toLowerCase()}`, icon: <AmbientIcon />, run: () => (actions.setAmbient({ sound: id }), void play(id, ambient.volume)) },
      );
    return [
      ...projects
        .filter((p) => p.id !== activeProject)
        .map((p) => ({
          key: p.id,
          group: "Projetos abertos",
          label: p.name,
          icon: <Planet of={p.corona} body={bodyOf(p)} />,
          run: () => actions.selectProject(p.id),
        })),
      ...commands,
      ...folders
        .filter((f) => !open.has(f.path))
        .map((f) => ({ key: f.path, group: "Pastas no computador", label: f.name, hint: ago(f.modified), icon: <FolderIcon />, run: () => actions.addProject(f.path) })),
      { key: "pick", group: "Pastas no computador", label: "Escolher outra pasta", hint: keys("⌘O"), icon: <FolderIcon />, run: () => void actions.pickFolder() },
    ];
  }, [projects, activeProject, folders, vercel, ambient.volume, ambient.radio, music, accounts, accountNames, pane]);
  return <Picker label="Projetos e ações" placeholder="Buscar projeto ou ação" items={items} empty="" />;
}

function History() {
  const project = currentProject(useStore());
  const history = useHistory(project);
  const items = useMemo<Item[]>(
    () => (history ?? []).map((c) => ({ key: c.id, group: `Conversas em ${project?.name}`, label: c.title, hint: ago(c.modified), icon: <AgentIcon of={c.agent} />, run: () => actions.resume(c.id, c.title, c.agent) })),
    [history, project?.name],
  );
  return (
    <Picker
      label="Conversas anteriores"
      placeholder="Buscar conversa"
      items={items}
      empty={history ? keys("Nenhuma conversa neste projeto ainda. ⌘N começa a primeira.") : "Carregando conversas"}
    />
  );
}

const Colors = ({ project }: { project: Project }) => (
  <div className="hues" role="radiogroup" aria-label="Cor do projeto">
    {CORONAS.map((c, i) => (
      <button key={c.name} role="radio" aria-checked={i === project.corona} aria-label={c.name} title={c.name} onClick={() => actions.updateProject(project.id, { corona: i })}><Moon of={i} /></button>
    ))}
  </div>
);

const Bodies = ({ project }: { project: Project }) => (
  <div className="bodies" role="radiogroup" aria-label="Astro do projeto">
    {BODIES.map((body) => (
      <button key={body} role="radio" aria-checked={body === bodyOf(project)} title={BODY_NAMES[body]} onClick={() => actions.updateProject(project.id, { body })}><Planet of={project.corona} body={body} /><span>{BODY_NAMES[body]}</span></button>
    ))}
  </div>
);

function Appearance() {
  const state = useStore();
  const project = currentProject(state);
  const color = corona(project?.corona ?? 0);
  const preview = (t: Theme) => ({ "--sky": t.sky[1], "--disc": t.canvas, "--fire": color.fire }) as CSSProperties;
  const option = (id: string, name: string, themes: Theme[]) => (
    <button key={id} role="radio" aria-checked={state.theme === id} onClick={() => actions.setTheme(id)}>
      <span className="skies">{themes.map((t) => <span key={t.id} className="sky" data-light={t.light} style={preview(t)}><Planet of={project?.corona ?? 0} body={bodyOf(project)} /></span>)}</span>
      {name}
    </button>
  );
  return (
    <Modal className="appearance" label="Aparência">
      <h1>Aparência</h1>
      <div className="themes" role="radiogroup" aria-label="Tema">
        {option("auto", "Automático", [resolveTheme("auto", false), resolveTheme("auto", true)])}
        {THEMES.map((t) => option(t.id, t.name, [t]))}
      </div>
      {project && (
        <>
          <h2>Astro de {project.name}</h2>
          <Bodies project={project} />
          <h2>Cor de {project.name}</h2>
          <Colors project={project} />
        </>
      )}
    </Modal>
  );
}

const Usage = () => (
  <Modal className="usage" label="Uso e custo">
    <h1>Uso e custo</h1>
    <p>Preço de tabela da API. Se você usa assinatura, é uma estimativa, não uma cobrança.</p>
    <UsageContent />
  </Modal>
);

const Ambient = () => (
  <Modal className="appearance ambient" label="Ambiente">
    <h1>Ambiente</h1>
    <AmbientContent />
  </Modal>
);

const Music = () => (
  <Modal className="appearance music" label="Música">
    <MusicContent />
  </Modal>
);

const Deploys = () => (
  <Modal className="deploys" label="Deploys na Vercel">
    <DeploysContent />
  </Modal>
);

const Accounts = ({ login }: Extract<Overlay, { type: "accounts" }>) => (
  <Modal className="accounts" label="Contas do Claude">
    <AccountsContent login={login} />
  </Modal>
);

const Missions = () => (
  <Modal className="missions" label="Missões">
    <MissionsContent />
  </Modal>
);

const Report = ({ project }: Extract<Overlay, { type: "report" }>) => (
  <Modal className="report" label="Relatório do que foi feito">
    <ReportContent project={project} />
  </Modal>
);

const Picture = ({ images, at }: Extract<Overlay, { type: "picture" }>) => (
  <Modal className="picture" label="Imagem">
    <PictureContent images={images} at={at} />
  </Modal>
);

function ProjectMenu({ id, x, y }: { id: string; x: number; y: number }) {
  const project = useStore().projects.find((p) => p.id === id);
  const [name, setName] = useState(project?.name ?? "");
  if (!project) return null;
  const rename = () => name.trim() && name.trim() !== project.name && actions.updateProject(id, { name: name.trim() });
  const then = (run: () => void) => () => {
    rename();
    close();
    run();
  };
  return (
    <Modal className="menu" label={`Opções de ${project.name}`} style={{ left: x, top: Math.min(y, window.innerHeight - 404) }}>
      <input aria-label="Nome do projeto" value={name} spellCheck={false} onChange={(e) => setName(e.target.value)} onBlur={rename} onKeyDown={(e) => e.key === "Enter" && then(() => {})()} />
      <Bodies project={project} />
      <Colors project={project} />
      <button onClick={() => actions.moveProject(id, -1)}>Mover para cima</button>
      <button onClick={() => actions.moveProject(id, 1)}>Mover para baixo</button>
      <button onClick={then(() => (actions.selectProject(id), actions.town(true)))}>Cidade do código</button>
      <button onClick={then(() => actions.overlay({ type: "report", project: id }))}>Relatório do que foi feito</button>
      <button onClick={then(() => void revealItemInDir(project.path))}>{mac ? "Mostrar no Finder" : "Mostrar no Explorador"}</button>
      <button onClick={then(() => actions.removeProject(id))}>Remover da lista</button>
    </Modal>
  );
}

function Confirm({ overlay }: { overlay: Extract<Overlay, { type: "confirm" }> }) {
  return (
    <Modal className="confirm" label={overlay.title}>
      <h1>{overlay.title}</h1>
      <p>{overlay.body}</p>
      <div>
        {!overlay.notice && <button onClick={close}>Cancelar</button>}
        <button
          autoFocus
          className="primary"
          onClick={() => {
            close();
            overlay.run();
          }}
        >
          {overlay.action}
        </button>
      </div>
    </Modal>
  );
}

export function Overlays() {
  const { overlay } = useStore();
  switch (overlay?.type) {
    case "palette": return <Palette />;
    case "history": return <History />;
    case "appearance": return <Appearance />;
    case "menu": return <ProjectMenu id={overlay.project} x={overlay.x} y={overlay.y} />;
    case "usage": return <Usage />;
    case "accounts": return <Accounts {...overlay} />;
    case "missions": return <Missions />;
    case "report": return <Report {...overlay} />;
    case "ambient": return <Ambient />;
    case "music": return <Music />;
    case "deploys": return <Deploys />;
    case "picture": return <Picture {...overlay} />;
    case "confirm": return <Confirm overlay={overlay} />;
    default: return null;
  }
}
