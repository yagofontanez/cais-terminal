import { type CSSProperties, useEffect } from "react";
import { CloseIcon } from "./icons";
import { hangUp, radioTitle, useRadio } from "./onair";
import { actions, currentTheme, panesOf, useStore } from "./store";
import { accentOf, corona } from "./theme";

const HINTS = { speaking: "Falando", open: "Segure ⌥ direita e responda", listening: "Ouvindo", sending: "Enviando", failed: "O rádio parou" };
const heading = (is: keyof typeof HINTS, project?: string) => (project ? `${HINTS[is]} · ${project}` : HINTS[is]);

/** What the radio is saying, for who is looking. */
export function RadioBar() {
  const air = useRadio();
  const state = useStore();
  const on = !!air;
  useEffect(() => {
    if (!on) return;
    const keys = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      hangUp();
    };
    window.addEventListener("keydown", keys, true);
    return () => window.removeEventListener("keydown", keys, true);
  }, [on]);
  if (!air) return null;
  const { to } = air;
  const project = to && state.projects.find((p) => panesOf(p).some((pane) => pane.id === to.pane));
  return (
    <div className="radio" role="status" data-is={air.is} style={project && ({ "--c": accentOf(corona(project.corona), currentTheme(state)) } as CSSProperties)}>
      <span className="talk" aria-hidden>{Array.from({ length: 5 }, (_, i) => <i key={i} />)}</span>
      <button disabled={!to} title={to && `Abrir ${radioTitle(to.pane)}`} onClick={() => to && (hangUp(), actions.reveal(to.pane))}>
        <b>{heading(air.is, to?.project)}</b>
        <span>{air.text || "Pode falar"}</span>
      </button>
      <button className="tool" aria-label={air.is === "sending" ? "Não enviar" : "Desligar"} title={`${air.is === "sending" ? "Não enviar" : "Desligar"} (Esc)`} onClick={hangUp}><CloseIcon /></button>
    </div>
  );
}
