import { type CSSProperties, useEffect, useRef, useState } from "react";
import { AgentIcon, CloseIcon, ReloadIcon, SendIcon } from "./icons";
import { addMissions, again, forget, nameOfMission, promote, startRun, stopRun, untrusted } from "./missions";
import { dollars } from "./money";
import { Planet } from "./Planet";
import { keys } from "./platform";
import { actions, bodyOf, currentTheme, type Mission, type MissionPlan, panesOf, type Project, useStore } from "./store";
import { accentOf, corona } from "./theme";

const LIMITS = [2, 5, 10, 20, 50];
const MODES: [MissionPlan["mode"], string, string][] = [
  ["auto", "Automático", "O Claude roda o que julga seguro e só para no que for arriscado"],
  ["acceptEdits", "Só edições", "Edita sem perguntar, mas espera você para rodar comandos"],
];

/** Goes to the conversation, or to the copy it left. */
function visit(mission: Mission, project: Project) {
  const pane = panesOf(project).find((p) => p.id === mission.pane);
  const task = project.tasks?.find((t) => t.path === mission.work?.path);
  if (!pane && !task) return;
  actions.overlay(null);
  if (pane) actions.reveal(pane.id);
  else {
    actions.selectProject(project.id);
    actions.openWork({ ...task!, session: mission.session ?? task!.session }, project.id);
  }
}

function Row({ mission, first }: { mission: Mission; first: boolean }) {
  const state = useStore();
  const project = state.projects.find((p) => p.id === mission.project);
  if (!project) return null;
  const { id, text, why, cost } = mission;
  const waiting = mission.state === "working" && !!mission.pane && state.info[mission.pane]?.status === "waiting";
  const is = waiting ? "waiting" : mission.state;
  const there = panesOf(project).some((p) => p.id === mission.pane) || project.tasks?.some((t) => t.path === mission.work?.path);
  const says = { waiting: "esperando você", working: "trabalhando", queued: why ?? "na fila", done: there ? "pronta para revisar" : "terminou", failed: why ?? "falhou" }[is];
  return (
    <li data-is={is} style={{ "--c": accentOf(corona(project.corona), currentTheme(state)) } as CSSProperties}>
      {is === "working" || is === "waiting" || is === "done" ? <span className="signal" data-is={is} /> : <span className="pip" />}
      <button className="mission" disabled={!there} title={text} onClick={() => visit(mission, project)}>
        <strong>{nameOfMission(text)}</strong>
        <small>{[project.name, says, cost > 0 && dollars(cost)].filter(Boolean).join(" · ")}</small>
      </button>
      {mission.agent && <AgentIcon of={mission.agent} />}
      {is === "queued" && !first && <button className="tool" aria-label={`Fazer ${nameOfMission(text)} antes`} title="Fazer antes" onClick={() => promote(id)}><SendIcon /></button>}
      {is === "failed" && <button className="tool" aria-label={`Tentar ${nameOfMission(text)} de novo`} title="Tentar de novo" onClick={() => again(id)}><ReloadIcon /></button>}
      {mission.state !== "working" && <button className="tool" aria-label={`Tirar ${nameOfMission(text)} da lista`} title="Tirar da lista" onClick={() => forget(id)}><CloseIcon /></button>}
    </li>
  );
}

function Choice<T extends string | number>({ label, options, value, disabled, onPick }: { label: string; options: [T, string, string?][]; value: T; disabled: boolean; onPick: (value: T) => void }) {
  return (
    <div className="plan-row">
      <span>{label}</span>
      <div className="modes" role="radiogroup" aria-label={label}>
        {options.map(([v, name, about]) => <button key={v} type="button" role="radio" aria-checked={v === value} title={about} disabled={disabled} onClick={() => onPick(v)}>{name}</button>)}
      </div>
    </div>
  );
}

export function MissionsContent() {
  const state = useStore();
  const { projects, missions, run, outcome, missionPlan, branches } = state;
  const [text, setText] = useState("");
  const [into, setInto] = useState(state.activeProject ?? projects[0]?.id);
  const [agent, setAgent] = useState(state.agent);
  const [asking, setAsking] = useState<string[]>([]);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => field.current?.focus(), []);
  const project = projects.find((p) => p.id === into);
  if (!project) return <><h1>Missões</h1><p>Abra um projeto para dar tarefas aos agentes.</p></>;
  const git = !!branches[project.path];
  const add = () => {
    if (!text.trim() || !git) return;
    addMissions(text, project.id, agent === "opencode" ? "opencode" : undefined);
    setText("");
    field.current?.focus();
  };
  const begin = async () => {
    const strangers = await untrusted();
    if (strangers.length) setAsking(strangers);
    else startRun();
  };
  const plan = run ?? missionPlan;
  const waiting = missions.filter((m) => m.state === "queued");
  const over = missions.filter((m) => m.state === "done" || m.state === "failed");
  // What is going on first, then the line in its order, then what ended
  const shown = [...missions.filter((m) => m.state === "working"), ...waiting, ...over.toReversed()];
  return (
    <>
      <h1>Missões</h1>
      <p>Os agentes pegam uma tarefa de cada vez, cada um numa cópia do projeto. No fim você revisa e junta.</p>
      <div className="mission-new">
        <textarea
          ref={field}
          rows={2}
          value={text}
          aria-label="Nova missão"
          placeholder="O que precisa ser feito? Cole uma lista para criar várias."
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            add();
          }}
        />
        <div>
          <label className="into">
            <Planet of={project.corona} body={bodyOf(project)} />
            <select aria-label="Projeto da missão" value={project.id} onChange={(e) => setInto(e.target.value)}>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          </label>
          <div className="modes" role="radiogroup" aria-label="Agente">
            {(["claude", "opencode"] as const).map((a) => <button key={a} type="button" role="radio" aria-checked={agent === a} onClick={() => setAgent(a)}><AgentIcon of={a} /> {a === "claude" ? "Claude" : "opencode"}</button>)}
          </div>
          <button className="send" aria-label="Adicionar missão" disabled={!text.trim() || !git} onClick={add}><SendIcon /></button>
        </div>
      </div>
      {!git && <p className="hint">{project.name} não tem um repositório git com commit, e as cópias saem do último commit.</p>}
      {shown.length ? <ul>{shown.map((m) => <Row key={m.id} mission={m} first={m === waiting[0]} />)}</ul> : <p className="nothing">Nenhuma missão ainda.</p>}
      {over.length > 1 && !run && <button className="quiet" onClick={() => over.forEach((m) => forget(m.id))}>Limpar as que terminaram</button>}
      <div className="mission-plan">
        <Choice label="Limite de custo" options={LIMITS.map((l) => [l, `US$ ${l}`])} value={plan.limit} disabled={!!run} onPick={(limit) => actions.setMissionPlan({ limit })} />
        <Choice label="Ao mesmo tempo" options={[[1, "1"], [2, "2"], [3, "3"]]} value={plan.atOnce} disabled={!!run} onPick={(atOnce) => actions.setMissionPlan({ atOnce })} />
        <Choice label="Permissões" options={MODES} value={plan.mode} disabled={!!run} onPick={(mode) => actions.setMissionPlan({ mode })} />
        {asking.length ? (
          <div className="mission-go" role="alert">
            <span>Os agentes vão ler, alterar e rodar coisas sozinhos em {projects.filter((p) => asking.includes(p.id)).map((p) => p.name).join(", ")}. Você confia no que tem lá?</span>
            <button onClick={() => setAsking([])}>Cancelar</button>
            <button className="primary" onClick={() => (asking.forEach((id) => actions.updateProject(id, { trusted: true })), setAsking([]), startRun())}>Confiar e começar</button>
          </div>
        ) : (
          <div className="mission-go">
            <span role="status">
              {run ? `${run.until ? `Esperando o limite do plano voltar às ${new Date(run.until).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}. ` : ""}${dollars(run.spent)} de ${dollars(run.limit)}. O computador fica acordado, mas com a tampa fechada ele dorme.`
                : outcome ?? "O valor é pelo preço da API. O último passo de uma missão pode passar um pouco dele."}
            </span>
            {run ? <button onClick={() => stopRun()}>Parar</button> : <button className="primary" disabled={!waiting.length} title={keys("Começar as missões")} onClick={() => void begin()}>Começar</button>}
          </div>
        )}
      </div>
    </>
  );
}
