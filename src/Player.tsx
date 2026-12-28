import { type CSSProperties } from "react";
import { MusicIcon, NextIcon, PauseIcon, PlayIcon, PreviousIcon } from "./icons";
import { actions } from "./store";
import { useSpotify } from "./useSpotify";
import { keys } from "./platform";

const open = () => actions.overlay({ type: "music" });

const NOTICE: Record<string, string> = {
  permission: "Libere o Spotify para o Cais em Ajustes, Privacidade, Automação",
  error: "O Spotify não respondeu. Tentando de novo",
};

/** The cover is the moon and the time played is the light around it. */
export function Player() {
  const { state, send } = useSpotify();
  if (!state || state.status === "not-installed") return null;
  if (state.status === "closed")
    return <button className="player-open" onClick={open}><MusicIcon /> Ouvir música</button>;
  if (NOTICE[state.status]) return <p className="player-notice">{NOTICE[state.status]}</p>;

  const playing = state.status === "playing";
  const progress = state.durationMs ? state.positionMs / state.durationMs : 0;
  return (
    <section className="player" aria-label="Spotify" data-playing={playing || undefined} style={{ "--played": progress } as CSSProperties}>
      <button className="cover" aria-label="Playlists e mais" title={keys("Playlists e mais (⌘L)")} onClick={open}>
        <MusicIcon />
        {state.artwork && <span className="art" style={{ backgroundImage: `url(${JSON.stringify(state.artwork)})` }} />}
      </button>
      <button className="track" title={state.title && `${state.title}, ${state.artist}`} onClick={open}>
        <strong>{state.title || "Nada tocando"}</strong>
        <span>{state.artist || "Spotify"}</span>
      </button>
      <div className="controls">
        <button aria-label="Faixa anterior" onClick={() => send("previous")}><PreviousIcon /></button>
        <button aria-label={playing ? "Pausar" : "Tocar"} onClick={() => send("playpause")}>{playing ? <PauseIcon /> : <PlayIcon />}</button>
        <button aria-label="Próxima faixa" onClick={() => send("next")}><NextIcon /></button>
      </div>
    </section>
  );
}
