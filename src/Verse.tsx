import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useState } from "react";
import { CloseIcon, MusicIcon } from "./icons";
import { lineAt, parseLyrics } from "./lyrics";
import { actions, useStore } from "./store";
import { type Playback, positionOf, useSpotify } from "./useSpotify";

/** Spotify's own answer takes a moment, and reading a line does too. */
const AHEAD = 250;

function Sung({ song }: { song: Playback }) {
  const [source, setSource] = useState<string | null>(null);
  const { title, artist, durationMs } = song;
  useEffect(() => {
    let gone = false;
    setSource(null);
    // Songs skipped on the way to another one are not worth asking about
    const timer = window.setTimeout(() => {
      invoke<string | null>("lyrics", { title, artist, durationMs }).then((l) => !gone && setSource(l), () => {});
    }, 600);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [title, artist, durationMs]);
  const lines = useMemo(() => parseLyrics(source ?? ""), [source]);
  const [at, setAt] = useState(-1);
  useEffect(() => {
    let timer = 0;
    const tick = () => {
      clearTimeout(timer);
      const position = positionOf(song) + AHEAD;
      const index = lineAt(lines, position);
      setAt(index);
      const next = lines[index + 1];
      // Hidden windows are not drawn, and the clock may have been stopped
      if (next && song.status === "playing") timer = window.setTimeout(tick, Math.min(Math.max(next.at - position, 30), 5000));
    };
    tick();
    return () => clearTimeout(timer);
  }, [lines, song]);
  if (!lines.length) return null;
  const text = lines[at]?.text;
  return (
    <div className="verse" aria-hidden data-still={song.status !== "playing" || undefined}>
      <p key={at}>{text || "♪"}</p>
      <small key={`next${at}`}>{lines[at + 1]?.text}</small>
    </div>
  );
}

/** The song passes over the disc, line by line. */
export function Verse() {
  const { ambient } = useStore();
  const { state: song } = useSpotify();
  if (!song?.title || (song.status !== "playing" && song.status !== "paused")) return null;
  if (ambient.lyrics) return <Sung song={song} />;
  if (ambient.lyrics === false || song.status !== "playing") return null;
  return (
    <div className="verse offer">
      <button onClick={() => actions.setAmbient({ lyrics: true })}>
        <MusicIcon /> <span>Mostrar a letra aqui<small>O nome da música é enviado ao lrclib.net</small></span>
      </button>
      <button className="tool" aria-label="Não mostrar letras" title="Não mostrar letras" onClick={() => actions.setAmbient({ lyrics: false })}><CloseIcon /></button>
    </div>
  );
}
