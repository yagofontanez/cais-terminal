import { invoke } from "@tauri-apps/api/core";
import { type CSSProperties, type FormEvent, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ChevronIcon, MusicIcon, NextIcon, PauseIcon, PlayIcon, PreviousIcon, RepeatIcon, SearchIcon, ShuffleIcon, VolumeIcon } from "./icons";
import { clock, linkOf, looksLikeLink, type Song } from "./spotify";
import { actions, type Music, useStore } from "./store";
import { playSpotify, positionOf, sendSpotify, useSpotify } from "./useSpotify";

type Found = Music & { songs: Song[] };
/** Songs change little, so each list is asked for once. */
const known = new Map<string, Promise<Found | null>>();
function look(uri: string) {
  const asked = known.get(uri) ?? invoke<Found | null>("spotify_look", { uri });
  known.set(uri, asked);
  asked.catch(() => known.delete(uri));
  return asked;
}

/** Spotify does not say which playlist is on, only Cais knows the one it started. */
let sound = { on: "", starting: "", problem: "" };
const listeners = new Set<() => void>();
const tell = (next: Partial<typeof sound>) => {
  sound = { ...sound, ...next };
  listeners.forEach((l) => l());
};
const useStarted = () => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), () => sound);

export async function start(uri: string, context?: string) {
  tell({ starting: uri, problem: "" });
  try {
    await playSpotify(uri, context);
    tell({ on: context ?? uri, starting: "" });
  } catch (error) {
    tell({ starting: "", problem: String(error) });
  }
}

/** Moves with the hand and tells Spotify at the end, or along the way when `live`. */
function Slider({ label, value, max, step, live, text, change }: { label: string; value: number; max: number; step: number; live?: boolean; text: (v: number) => string; change: (v: number) => void }) {
  const [held, setHeld] = useState<number | null>(null);
  const last = useRef({ at: 0, value: -1 });
  const shown = held ?? Math.min(value, max);
  const end = () => {
    if (held === null) return;
    if (!live || last.current.value !== held) change(held);
    setHeld(null);
  };
  return (
    <input
      type="range"
      aria-label={label}
      aria-valuetext={text(shown)}
      min={0}
      max={max}
      step={step}
      value={shown}
      style={{ "--at": max ? shown / max : 0 } as CSSProperties}
      onChange={() => {}}
      // React's onChange also comes after the hand lets go, which would hold it again
      onInput={(e) => {
        const next = Number(e.currentTarget.value);
        setHeld(next);
        if (!live || performance.now() - last.current.at < 150) return;
        last.current = { at: performance.now(), value: next };
        change(next);
      }}
      onPointerUp={end}
      onKeyUp={end}
      onBlur={end}
    />
  );
}

function Time({ duration }: { duration: number }) {
  const { state } = useSpotify();
  const [, tick] = useState(0);
  const playing = state?.status === "playing";
  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(timer);
  }, [playing]);
  const at = state ? positionOf(state) : 0;
  return (
    <div className="volume">
      <span>{clock(at)}</span>
      <Slider label="Posição na música" value={at} max={duration} step={1000} text={clock} change={(v) => sendSpotify("seek", v)} />
      <span>{clock(duration)}</span>
    </div>
  );
}

function Now() {
  const { state, send } = useSpotify();
  const playing = state?.status === "playing";
  const live = playing || state?.status === "paused";
  const art = live && state.artwork ? { backgroundImage: `url(${JSON.stringify(state.artwork)})` } : undefined;
  const ad = live && state.uri.startsWith("spotify:ad:");
  return (
    <div className="now" data-playing={playing || undefined}>
      {art && <div className="glow" style={art} />}
      <div className="cover" style={{ "--played": live && state.durationMs ? state.positionMs / state.durationMs : 0 } as CSSProperties}>
        <MusicIcon />
        {art && <span className="art" style={art} />}
      </div>
      <div className="now-main">
        <h1>{live ? (ad ? "Anúncio" : state.title) : "Nada tocando"}</h1>
        <p>{live ? (ad ? "A música volta em seguida" : state.artist) : "Escolha algo para ouvir"}</p>
        {live && (
          <>
            {!ad && state.durationMs > 0 && <Time duration={state.durationMs} />}
            <div className="knobs">
              <button className="tool" aria-label="Aleatório" title="Aleatório" aria-pressed={state.shuffling} onClick={() => send("shuffle", state.shuffling ? 0 : 1)}><ShuffleIcon /></button>
              <button className="tool" aria-label="Faixa anterior" onClick={() => send("previous")}><PreviousIcon /></button>
              <button className="go" aria-label={playing ? "Pausar" : "Tocar"} onClick={() => send("playpause")}>{playing ? <PauseIcon /> : <PlayIcon />}</button>
              <button className="tool" aria-label="Próxima faixa" onClick={() => send("next")}><NextIcon /></button>
              <button className="tool" aria-label="Repetir" title="Repetir" aria-pressed={state.repeating} onClick={() => send("repeat", state.repeating ? 0 : 1)}><RepeatIcon /></button>
              <div className="volume">
                <VolumeIcon />
                <Slider live label="Volume do Spotify" value={state.volume} max={100} step={1} text={(v) => `${v}%`} change={(v) => send("volume", v)} />
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** One field for both: a link is kept, words are searched in Spotify. */
function Add() {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  /** A link Spotify tells nothing about, waiting for a name. */
  const [unnamed, setUnnamed] = useState("");
  const field = useRef<HTMLInputElement>(null);
  // After the window opens, which gives the focus to its first control
  useEffect(() => field.current?.focus(), [unnamed]);
  const link = linkOf(text);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const typed = text.trim();
    if (!typed || busy) return;
    setProblem("");
    if (unnamed) {
      actions.keepMusic({ uri: unnamed, name: typed, by: "", artwork: "" });
      setUnnamed("");
      return setText("");
    }
    if (!link) {
      if (looksLikeLink(typed)) return setProblem("Esse link não é de uma playlist, álbum, artista ou música do Spotify.");
      return void invoke("spotify_search", { text: typed }).catch((error) => setProblem(String(error)));
    }
    setBusy(true);
    try {
      const found = await look(link);
      if (found) {
        const { songs: _, ...item } = found;
        actions.keepMusic(item);
      } else {
        known.delete(link); // it may be made public later
        setUnnamed(link);
      }
      setText("");
    } catch (error) {
      setProblem(String(error));
    }
    setBusy(false);
  };
  return (
    <>
      <form className="find-music" onSubmit={submit}>
        {link || unnamed ? <MusicIcon /> : <SearchIcon />}
        <input
          ref={field}
          aria-label={unnamed ? "Nome para guardar" : "Link ou busca"}
          placeholder={unnamed ? "Dê um nome para guardar" : "Cole o link de uma playlist ou busque no Spotify"}
          value={text}
          spellCheck={false}
          onChange={(e) => (setText(e.target.value), setProblem(""))}
        />
        {text.trim() && <button disabled={busy}>{busy ? "Buscando" : link || unnamed ? "Guardar" : "Buscar no Spotify"}</button>}
      </form>
      {unnamed && <p className="hint" role="status">O Spotify não mostra os dados desse link. Se a playlist for privada, ela ainda pode tocar. <button onClick={() => (setUnnamed(""), setText(""))}>Cancelar</button></p>}
      {problem && <p className="hint" role="alert">{problem}</p>}
    </>
  );
}

function Songs({ of }: { of: Music }) {
  const { state } = useSpotify();
  const [found, setFound] = useState<Found | null>();
  const [problem, setProblem] = useState("");
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    let gone = false;
    look(of.uri).then((f) => !gone && setFound(f), (e) => !gone && setProblem(String(e)));
    return () => void (gone = true);
  }, [of.uri]);
  useEffect(() => void box.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }), [found]);
  const songs = found?.songs ?? [];
  return (
    <section className="songs" ref={box} aria-label={`Faixas de ${of.name}`}>
      <header>
        <h2>{of.name}{of.by && <small>{of.by}</small>}</h2>
        <button onClick={() => actions.dropMusic(of.uri)}>Tirar da lista</button>
      </header>
      {problem ? <p className="hint" role="alert">{problem}</p>
        : found === undefined ? <p className="hint" role="status">Buscando as faixas</p>
        : !songs.length && !of.uri.startsWith("spotify:track:") && <p className="hint">O Spotify não mostra as faixas daqui, mas dá para tocar.</p>}
      <ol>
        {songs.map((s, i) => (
          <li key={`${i}${s.uri}`}>
            <button aria-current={state?.uri === s.uri || undefined} onClick={() => void start(s.uri, of.uri)}>
              <i>{i + 1}</i>
              <span><b>{s.title}</b><small>{s.artist}</small></span>
              <small>{clock(s.durationMs)}</small>
            </button>
          </li>
        ))}
      </ol>
      {songs.length >= 100 && <p className="hint">O Spotify mostra só as 100 primeiras. As outras também tocam.</p>}
    </section>
  );
}

export function MusicContent() {
  const { music } = useStore();
  const { state, send } = useSpotify();
  const { on, starting, problem } = useStarted();
  const [open, setOpen] = useState("");
  const chosen = music.find((m) => m.uri === open);
  const playing = state?.status === "playing";
  return (
    <>
      <Now />
      <div className="shelf">
        <Add />
        {problem && <p className="hint" role="alert">{problem}</p>}
        {music.length ? (
          <ul className="moons" aria-label="Guardadas">
            {music.map((m) => (
              <li key={m.uri} data-on={(on === m.uri && playing) || undefined}>
                <button
                  className="disc"
                  aria-label={`Tocar ${m.name}`}
                  title={`Tocar ${m.name}`}
                  aria-busy={starting === m.uri}
                  disabled={!!starting}
                  style={m.artwork ? { backgroundImage: `url(${JSON.stringify(m.artwork)})` } : undefined}
                  onClick={() => void start(m.uri)}
                >
                  {!m.artwork && <MusicIcon />}
                  <span><PlayIcon /></span>
                </button>
                <button className="name" title={`Faixas de ${m.name}`} aria-expanded={open === m.uri} onClick={() => setOpen(open === m.uri ? "" : m.uri)}><b>{m.name}</b><ChevronIcon /></button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="hint">No Spotify, clique com o botão direito na playlist, depois em Compartilhar e Copiar link. Vale também para álbum, artista e música.</p>
        )}
        {chosen && <Songs key={chosen.uri} of={chosen} />}
        <p className="hint out"><button onClick={() => send("open")}>Abrir o Spotify</button></p>
      </div>
    </>
  );
}
