import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { type CSSProperties, type ReactNode, useContext, useEffect, useState } from "react";
import type { Access } from "./agenda";
import { CloseIcon } from "./icons";
import { tryRadio, useRadio } from "./onair";
import { play, setVolume, SOUNDS, stop, useSound } from "./sounds";
import { usePulseProblem } from "./pulse";
import { SkyContext } from "./sky";
import { actions, type City, useStore } from "./store";
import { mac } from "./platform";

const PRIVACY = "x-apple.systempreferences:com.apple.preference.security?Privacy_";

function Switch({ on, change, label, children }: { on: boolean; change: (on: boolean) => void; label: string; children?: ReactNode }) {
  return (
    <button className="switch" role="switch" aria-checked={on} aria-label={label} onClick={() => change(!on)}>
      <span><b>{label}</b>{children && <small>{children}</small>}</span>
      <i aria-hidden />
    </button>
  );
}

function Sounds() {
  const { ambient } = useStore();
  const sound = useSound();
  return (
    <section>
      <h2>Som de fundo</h2>
      <div className="sounds" role="group" aria-label="Som de fundo">
        {SOUNDS.map(([id, name]) => (
          <button key={id} data-sound={id} aria-pressed={sound === id} onClick={() => (sound === id ? stop() : (actions.setAmbient({ sound: id }), void play(id, ambient.volume)))}>
            <span className="wave" aria-hidden>{Array.from({ length: 22 }, (_, i) => <i key={i} />)}</span>
            {name}
          </button>
        ))}
      </div>
      <label className="volume">
        <span>Volume</span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={ambient.volume}
          style={{ "--at": ambient.volume } as CSSProperties}
          onChange={(e) => {
            const volume = Number(e.target.value);
            actions.setAmbient({ volume });
            setVolume(volume);
          }}
        />
      </label>
      {mac && <p className="hint">Quando você dá play no Spotify, ele abaixa sozinho.</p>}
    </section>
  );
}

function CityField() {
  const { city } = useStore().ambient;
  const { outside } = useContext(SkyContext);
  const [name, setName] = useState("");
  const [found, setFound] = useState<City[] | null>(null);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    const wanted = name.trim();
    setProblem("");
    if (wanted.length < 2) return setFound(null);
    let gone = false;
    const timer = window.setTimeout(() => {
      invoke<City[]>("cities", { name: wanted }).then((l) => !gone && setFound(l), (e) => !gone && setProblem(String(e)));
    }, 350);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [name]);
  if (city)
    return (
      <div className="city">
        <span><b>{city.name}</b><small>{[outside, city.region].filter(Boolean).join(" · ")}</small></span>
        <button className="tool" aria-label={`Tirar ${city.name}`} title="Tirar cidade" onClick={() => actions.setAmbient({ city: undefined })}><CloseIcon /></button>
      </div>
    );
  return (
    <div className="city-search">
      <input aria-label="Sua cidade" placeholder="Sua cidade, para o céu seguir o clima" value={name} spellCheck={false} onChange={(e) => setName(e.target.value)} />
      {found?.map((c) => (
        <button key={`${c.latitude},${c.longitude}`} onClick={() => actions.setAmbient({ city: c })}>{c.name}<small>{c.region}</small></button>
      ))}
      {(problem || found?.length === 0) && <p className="hint" role="status">{problem || "Nenhuma cidade com esse nome."}</p>}
    </div>
  );
}

function Calendar() {
  const { agenda } = useStore().ambient;
  const [access, setAccess] = useState<Access | null>(null);
  useEffect(() => {
    const check = () => void invoke<Access>("agenda_access", { ask: false }).then(setAccess);
    check();
    // Back from System Settings
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, []);
  const change = async (on: boolean) => {
    if (!on) return actions.setAmbient({ agenda: false });
    const now = await invoke<Access>("agenda_access", { ask: true });
    setAccess(now);
    actions.setAmbient({ agenda: now === "granted" });
  };
  return (
    <>
      <Switch on={agenda && access !== "denied"} change={(on) => void change(on)} label="Próxima reunião no topo">
        Lê o app Calendário, com as contas que você tem nele. Nada sai do Mac.
      </Switch>
      {access === "denied" && (
        <p className="hint" role="status">O macOS não deixou o Cais ver o Calendário. <button onClick={() => void openUrl(`${PRIVACY}Calendars`)}>Abrir Ajustes</button></p>
      )}
    </>
  );
}

function Pulse() {
  const { pulse } = useStore().ambient;
  const problem = usePulseProblem();
  return (
    <>
      <Switch on={!!pulse} change={(pulse) => actions.setAmbient({ pulse })} label="Eclipse no ritmo da música">
        Ouve só o Spotify, na tela inicial. O som não é gravado nem sai do Mac.
      </Switch>
      {pulse && problem === "unsupported" && <p className="hint" role="status">Precisa do macOS 14.2 ou mais novo.</p>}
      {pulse && problem === "silent" && (
        <p className="hint" role="status">O som do Spotify não está chegando. Se ele toca neste Mac, permita o Cais em Gravação de Áudio do Sistema. <button onClick={() => void openUrl(`${PRIVACY}AudioCapture`)}>Abrir Ajustes</button></p>
      )}
    </>
  );
}

function RadioSwitch() {
  const { radio } = useStore().ambient;
  const air = useRadio();
  return (
    <section>
      <h2>Rádio dos agentes</h2>
      <Switch on={!!radio} change={(radio) => actions.setAmbient({ radio })} label="Avisar em voz alta">
        {mac ? "A música abaixa e uma voz diz quem terminou ou espera você. Segure ⌥ direita para responder, em qualquer app." : "Uma voz diz quem terminou ou espera você."}
      </Switch>
      <p className="hint" role="status">{air?.is === "failed" ? air.text : "Fica quieto enquanto o microfone está em uso, como numa chamada."} <button onClick={tryRadio}>{air && air.is !== "failed" ? "Parar" : "Ouvir a voz"}</button></p>
    </section>
  );
}

export function AmbientContent() {
  const { ambient } = useStore();
  return (
    <>
      <Sounds />
      <RadioSwitch />
      <section>
        <h2>Céu</h2>
        <Switch on={ambient.moon} change={(moon) => actions.setAmbient({ moon })} label="Lua na fase de hoje">Nos projetos que têm a Lua. Calculada no próprio computador.</Switch>
        <CityField />
        <p className="hint">{ambient.city ? "Clima do Open-Meteo.com." : "O clima vem do Open-Meteo.com, que recebe o que você buscar aqui e a cidade escolhida."}</p>
      </section>
      {mac && <section>
        <h2>Música e agenda</h2>
        <Switch on={!!ambient.lyrics} change={(lyrics) => actions.setAmbient({ lyrics })} label="Letra na tela inicial">O nome da música que está tocando é enviado ao lrclib.net.</Switch>
        <Pulse />
        <Calendar />
      </section>}
    </>
  );
}
