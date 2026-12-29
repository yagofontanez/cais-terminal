import { type CSSProperties, useState } from "react";
import { CheckIcon, CopyIcon } from "./icons";
import { type Period, PERIODS } from "./period";
import { Planet } from "./Planet";
import { editReport, useReport, writeReport } from "./report";
import { bodyOf, currentTheme, useStore } from "./store";
import { accentOf, corona } from "./theme";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function ReportContent({ project }: { project?: string }) {
  const state = useStore();
  const { projects, agent } = state;
  const report = useReport();
  const [picked, setPicked] = useState(() => new Set([project ?? state.activeProject ?? projects[0]?.id]));
  const [period, setPeriod] = useState<Period>("week");
  const [copied, setCopied] = useState(false);
  const chosen = projects.filter((p) => picked.has(p.id));
  const toggle = (id: string) => {
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
  };
  const copy = () =>
    void navigator.clipboard.writeText(report.text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    });
  const nothing = report.from && !report.from.commits && !report.from.conversations;
  return (
    <>
      <h1>Relatório do que foi feito</h1>
      <p>Seus commits e conversas viram um texto sem termos técnicos. Quem escreve é o {agent === "opencode" ? "opencode" : "Claude"}, e nada é mandado para mais ninguém.</p>
      <div className="report-of" role="group" aria-label="Projetos">
        {projects.map((p) => (
          <button key={p.id} type="button" aria-pressed={picked.has(p.id)} disabled={report.writing} style={{ "--c": accentOf(corona(p.corona), currentTheme(state)) } as CSSProperties} onClick={() => toggle(p.id)}>
            <Planet of={p.corona} body={bodyOf(p)} /><span>{p.name}</span>
          </button>
        ))}
      </div>
      <div className="modes" role="radiogroup" aria-label="Período">
        {PERIODS.map(([id, name]) => <button key={id} type="button" role="radio" aria-checked={id === period} disabled={report.writing} onClick={() => setPeriod(id)}>{name}</button>)}
      </div>
      {(report.text || report.writing) && (
        <textarea aria-label="Relatório" value={report.writing ? "" : report.text} readOnly={report.writing} placeholder="Lendo os commits e as conversas, e escrevendo. Leva até um minuto, e você pode fechar esta janela." onChange={(e) => editReport(e.target.value)} />
      )}
      <div className="report-go">
        <span role="status" data-failed={!!report.error || undefined}>
          {report.writing ? "Escrevendo"
            : report.error ? report.error
            : nothing ? `Nenhum commit seu nem conversa: ${report.said}.`
            : report.text && report.from ? `${report.said}: ${plural(report.from.commits, "commit", "commits")} e ${plural(report.from.conversations, "conversa", "conversas")}. Leia antes de mandar.`
            : ""}
        </span>
        <button className={report.text ? undefined : "primary"} disabled={report.writing || !chosen.length} onClick={() => void writeReport(chosen, period)}>{report.text ? "Escrever de novo" : "Escrever"}</button>
        {report.text && !report.writing && <button className="primary" onClick={copy}>{copied ? <CheckIcon /> : <CopyIcon />} {copied ? "Copiado" : "Copiar"}</button>}
      </div>
    </>
  );
}
