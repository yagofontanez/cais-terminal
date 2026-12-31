import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { fromPaths } from "./attachments";
import { type Client, CLIENTS, complaintMessage, type Heard, reading, type Visit } from "./client";
import { sendToAgent } from "./deliver";
import { BackIcon, CheckIcon, CloseIcon, ForwardIcon, PauseIcon, PlayIcon, VolumeIcon } from "./icons";
import { silence, speakAs } from "./onair";
import type { Spot } from "./point";
import { capture, type Screen } from "./preview";
import { accountOf, getState, type Project } from "./store";

const Face = ({ of }: { of: Client }) => (
  <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{of.face.map((d) => <path key={d} d={d} />)}</svg>
);

type Props = { screen: Screen; project: Project; root: string; sizeOf: (view: number) => number; fail: (error: unknown) => void; close: () => void };

/** The difficult client: someone who reads the site and complains about it out loud. */
export function ClientBar({ screen, project, root, sizeOf, fail, close }: Props) {
  const [client, setClient] = useState<Client | null>(null);
  const [visit, setVisit] = useState<{ url: string; heard: Heard[]; end: string } | null>(null);
  const [at, setAt] = useState(0);
  const [talking, setTalking] = useState(false);
  const [mute, setMute] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [sent, setSent] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const quiet = useRef(false);
  /** Goes up whenever what is being said has to stop. */
  const turn = useRef(0);

  const page = async (input: object) => {
    const said = await invoke<string | null>("preview_client", { input: JSON.stringify(input), screen: screen.view });
    return said ? JSON.parse(said) : null;
  };
  const stop = () => {
    turn.current++;
    silence();
    setTalking(false);
  };
  useEffect(() => () => {
    turn.current++;
    silence();
    void invoke("preview_clean");
  }, []);

  const lines = visit ? [...visit.heard, ...(visit.end ? [{ at: null, say: visit.end, fix: "", spot: null }] : [])] : [];
  const put = (who: Client, line: Heard) =>
    page({ act: "say", say: line.say, at: line.at, selector: line.spot?.selector ?? null, face: who.face, color: getComputedStyle(document.documentElement).getPropertyValue("--accent").trim(), size: sizeOf(screen.view) });

  const play = async (who: Client, all: Heard[], from: number) => {
    const mine = ++turn.current;
    const over = () => mine !== turn.current;
    setTalking(true);
    try {
      if (!quiet.current && !(await invoke<boolean>("radio_free"))) {
        quiet.current = true;
        setMute(true);
        setNote("O microfone está em uso, então vai só por escrito.");
      }
      for (let i = from; i < all.length; i++) {
        if (over()) return;
        setAt(i);
        await put(who, all[i]);
        if (over()) return;
        const wait = (ms: number) => new Promise((go) => setTimeout(go, ms));
        if (quiet.current) await wait(reading(all[i].say));
        else {
          try {
            const whole = await speakAs(who.id, all[i].say);
            // Someone else needed the voice
            if (!whole && !over() && !quiet.current) return stop();
            if (!whole && !over()) await wait(reading(all[i].say));
          } catch (e) {
            // Without a voice, it is still worth reading
            quiet.current = true;
            setMute(true);
            setNote(String(e));
            await wait(reading(all[i].say));
          }
        }
        if (!over()) await wait(450);
      }
      if (!over()) stop();
    } catch (e) {
      if (!over()) stop(), fail(e);
    }
  };

  const call = async (who: Client) => {
    const mine = ++turn.current;
    setClient(who);
    try {
      const seen = await page({ act: "look" });
      if (mine !== turn.current) return;
      if (!seen) throw "Não deu para ler esta página.";
      const { agent, opencodeModel } = getState();
      const got = await invoke<Visit>("client_visit", { who: who.id, seen, opencode: agent === "opencode", model: opencodeModel ?? null, account: accountOf(project) || null });
      if (mine !== turn.current) return;
      const places = got.complaints.map((c) => c.at).filter((n): n is number => n !== null);
      const spots: (Spot | null)[] = (await page({ act: "about", at: places })) ?? [];
      if (mine !== turn.current) return;
      const heard = got.complaints.map((c) => ({ ...c, spot: c.at === null ? null : spots[places.indexOf(c.at)] ?? null }));
      setVisit({ url: seen.url, heard, end: got.end });
      void play(who, [...heard, ...(got.end ? [{ at: null, say: got.end, fix: "", spot: null }] : [])], 0);
    } catch (e) {
      if (mine !== turn.current) return;
      setClient(null);
      fail(e);
    }
  };
  const go = (to: number) => {
    // Whoever is walking through them wants to read, not to start the talk over
    stop();
    setAt(to);
    void put(client!, lines[to]).catch(fail);
  };
  const hush = () => {
    quiet.current = !quiet.current;
    setMute(quiet.current);
    setNote(null);
    if (quiet.current && talking) void invoke("radio_stop");
  };
  const solve = async (which: number[]) => {
    stop();
    setBusy(true);
    try {
      const heard = which.map((i) => visit!.heard[i]);
      const one = heard.length === 1 && heard[0].spot;
      if (one) await put(client!, heard[0]);
      const attachments = one ? await fromPaths([await capture(visit!.url, screen)]) : [];
      sendToAgent({ text: complaintMessage(client!, heard, { url: visit!.url, screen: screen.is }, root), attachments });
      setSent((s) => [...new Set([...s, ...which])]);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || (e.target as Element).closest?.("textarea, input")) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener("keydown", press, true);
    return () => window.removeEventListener("keydown", press, true);
  }, []);

  const leave = <button className="tool" aria-label="Mandar embora" title="Mandar embora (Esc)" onClick={close}><CloseIcon /></button>;
  if (!client) {
    return (
      <div className="clients" role="group" aria-label="Quem vai olhar o site">
        <p><b>Quem vai olhar o site?</b>{leave}</p>
        <div>{CLIENTS.map((c) => <button key={c.id} onClick={() => void call(c)}><Face of={c} /><b>{c.short}</b><small>{c.wants}</small></button>)}</div>
      </div>
    );
  }
  if (!visit) {
    return (
      <div className="complaint" role="status" data-looking>
        <Face of={client} />
        <div><b>{client.name}</b><p>Olhando o site{screen.is ? ` no ${screen.is}` : ""}…</p></div>
        {leave}
      </div>
    );
  }
  const line = lines[at];
  const last = at >= visit.heard.length;
  const left = visit.heard.map((_, i) => i).filter((i) => !sent.includes(i));
  return (
    <div className="complaint" data-talking={talking || undefined}>
      <Face of={client} />
      <div aria-live="polite">
        <b>{client.name}<small>{last ? "no fim" : `${at + 1} de ${visit.heard.length}`}</small></b>
        <p>“{line.say}”</p>
        {line.fix && <p className="fix">{line.fix}</p>}
        {note && <p className="fix">{note}</p>}
      </div>
      {leave}
      <footer>
        <button className="tool" aria-label="Reclamação anterior" disabled={!at} onClick={() => go(at - 1)}><BackIcon /></button>
        <button className="tool" aria-label={talking ? "Pausar" : "Ouvir"} title={talking ? "Pausar" : "Ouvir"} onClick={() => (talking ? stop() : void play(client, lines, at === lines.length - 1 ? 0 : at))}>{talking ? <PauseIcon /> : <PlayIcon />}</button>
        <button className="tool" aria-label="Próxima reclamação" disabled={at === lines.length - 1} onClick={() => go(at + 1)}><ForwardIcon /></button>
        <button className="tool" aria-label="Falar em voz alta" title={mute ? "Falar em voz alta" : "Só por escrito"} aria-pressed={!mute} onClick={hush}><VolumeIcon /></button>
        <i />
        {!last && (sent.includes(at) ? <span><CheckIcon /> Pedido</span> : <button disabled={busy} onClick={() => void solve([at])}>Arrumar isto</button>)}
        {left.length > 1 && <button data-main disabled={busy} onClick={() => void solve(left)}>Arrumar {left.length === visit.heard.length ? "tudo" : `as outras ${left.length}`}</button>}
      </footer>
    </div>
  );
}
