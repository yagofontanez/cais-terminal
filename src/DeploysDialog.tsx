import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useState } from "react";
import { AGENTS } from "./chat";
import { complaint, type Deployment, moving, useKnown } from "./deploys";
import { ago } from "./Home";
import { OutsideIcon } from "./icons";
import { actions, currentProject, type Project, useStore } from "./store";

const STATE = { building: "Publicando", queued: "Na fila", ready: "No ar", error: "Falhou", canceled: "Cancelado" };
const lasted = (ms: number) => (ms < 60000 ? `${Math.round(ms / 1000)} s` : `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s`);

function Row({ d, project, first }: { d: Deployment; project: Project; first: boolean }) {
  const { agent } = useStore();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const send = async () => {
    setBusy(true);
    setProblem("");
    try {
      const log = await invoke<string>("vercel_log", { path: project.path, id: d.id });
      actions.overlay(null);
      actions.newTab("claude", agent === "opencode" ? { agent } : {}, { text: complaint(d, log), attachments: [] }, project.id);
    } catch (error) {
      setProblem(String(error));
      setBusy(false);
    }
  };
  return (
    <li data-state={d.state}>
      <i aria-hidden>{moving(d) && <span className="signal" data-is="working" />}</i>
      <div>
        <strong>{d.message || "Deploy sem commit"}</strong>
        <small>{[STATE[d.state], d.production ? "produção" : "prévia", d.branch, ago(d.created / 1000), d.took && lasted(d.took)].filter(Boolean).join(" · ")}</small>
        {d.state === "error" && (first || problem) && (
          <>
            {d.error && <p>{d.error}</p>}
            {problem && <p role="alert">{problem}</p>}
            <button className="primary" disabled={busy} onClick={() => void send()}>{busy ? "Buscando o log" : `Mandar o erro para o ${AGENTS[agent]}`}</button>
          </>
        )}
      </div>
      {d.state === "error" && !first && !problem && <button className="quiet" disabled={busy} onClick={() => void send()}>{busy ? "Buscando" : "Mandar o erro"}</button>}
      {d.state === "ready" && d.url && <button className="quiet" onClick={() => void openUrl(d.url)}>Abrir site</button>}
      <button className="tool" aria-label="Ver na Vercel" title="Ver na Vercel" onClick={() => void openUrl(d.page)}><OutsideIcon /></button>
    </li>
  );
}

export function DeploysContent() {
  const project = currentProject(useStore());
  const deploys = useKnown(project);
  if (!project) return null;
  return (
    <>
      <h1>Deploys de {project.name}</h1>
      {deploys?.problem && <p role="status">{deploys.problem === "missing" ? "O comando vercel não foi encontrado neste computador." : `Sem notícias novas da Vercel: ${deploys.problem}`}</p>}
      <ul>{deploys?.list?.map((d, i) => <Row key={d.id} d={d} project={project} first={i === 0} />)}</ul>
    </>
  );
}
