import { useSyncExternalStore } from "react";
import type { Ambient } from "./store";
import { keepWatching, playback, watchSpotify } from "./useSpotify";

export type Sound = Ambient["sound"];
export const SOUNDS: [Sound, string][] = [["rain", "Chuva"], ["cafe", "Café"], ["noise", "Ruído"]];

/** Under music it stays as a hint of itself. */
const UNDER = 0.22;

/** The end of a recording melts into its start, so it repeats without a seam. `fade` is in samples. */
export function seamless(samples: Float32Array, fade: number): Float32Array {
  const length = samples.length - fade;
  const out = samples.slice(0, length);
  for (let i = 0; i < fade; i++) {
    const t = ((i + 0.5) / fade) * (Math.PI / 2);
    out[i] = samples[i] * Math.sin(t) + samples[length + i] * Math.cos(t);
  }
  return out;
}

/** Brown noise: deep, like being inside a plane. */
export function brown(length: number, random = Math.random): Float32Array {
  const out = new Float32Array(length);
  let last = 0;
  for (let i = 0; i < length; i++) {
    last = (last + 0.02 * (random() * 2 - 1)) / 1.02;
    out[i] = last * 1.1;
  }
  return out;
}

let context: AudioContext | null = null;
let gain: GainNode | null = null;
let source: { node: AudioBufferSourceNode; gain: GainNode } | null = null;
let playing: Sound | null = null;
let volume = 0.5;
let stopWatching: (() => void) | null = null;
const ready = new Map<Sound, Promise<AudioBuffer>>();
const listeners = new Set<() => void>();

async function load(sound: Sound, audio: AudioContext): Promise<AudioBuffer> {
  const files = { rain: () => new URL("./sounds/rain.m4a", import.meta.url), cafe: () => new URL("./sounds/cafe.m4a", import.meta.url) };
  let channels: Float32Array[];
  if (sound === "noise") channels = [0, 1].map(() => brown(audio.sampleRate * 14));
  else {
    const raw = await audio.decodeAudioData(await (await fetch(files[sound]())).arrayBuffer());
    channels = Array.from({ length: raw.numberOfChannels }, (_, i) => raw.getChannelData(i));
  }
  const loops = channels.map((c) => seamless(c, Math.round(audio.sampleRate * 3)));
  const buffer = audio.createBuffer(loops.length, loops[0].length, audio.sampleRate);
  loops.forEach((l, i) => buffer.copyToChannel(l as Float32Array<ArrayBuffer>, i));
  return buffer;
}

/** Off for a moment, so the microphone does not hear it. */
let hushed = false;
export function hush(on: boolean) {
  hushed = on;
  adjust(0.2);
}

/** Ears hear loudness in steps, so half the slider is a quarter of the signal. */
export const level = (volume: number, music: boolean) => volume ** 2 * (music ? UNDER : 1);

function adjust(seconds = 0.8) {
  if (context && gain) gain.gain.setTargetAtTime(hushed ? 0 : level(volume, playback()?.status === "playing"), context.currentTime, seconds / 3);
}

function silence() {
  if (!source || !context) return;
  const { node, gain: own } = source;
  own.gain.setTargetAtTime(0, context.currentTime, 0.25);
  node.stop(context.currentTime + 1.5);
  source = null;
}

export async function play(sound: Sound, at: number) {
  volume = at;
  playing = sound;
  listeners.forEach((l) => l());
  if (!context) {
    context = new AudioContext();
    gain = context.createGain();
    gain.gain.value = 0;
    gain.connect(context.destination);
  }
  const audio = context;
  void audio.resume();
  if (!stopWatching) {
    stopWatching = watchSpotify(() => adjust(1.6));
    keepWatching(true);
  }
  if (!ready.has(sound)) ready.set(sound, load(sound, audio));
  try {
    const buffer = await ready.get(sound)!;
    // Another one was picked, or none, while this one loaded
    if (playing !== sound) return;
    silence();
    const node = new AudioBufferSourceNode(audio, { buffer, loop: true });
    const own = new GainNode(audio, { gain: 0 });
    node.connect(own).connect(gain!);
    node.start(0, Math.random() * buffer.duration);
    own.gain.setTargetAtTime(1, audio.currentTime, 0.5);
    source = { node, gain: own };
    adjust();
  } catch (error) {
    console.error(error);
    ready.delete(sound);
    if (playing === sound) stop();
  }
}

export function stop() {
  playing = null;
  listeners.forEach((l) => l());
  silence();
  stopWatching?.();
  stopWatching = null;
  keepWatching(false);
  // A context left open keeps the sound card awake
  const audio = context;
  window.setTimeout(() => playing || void audio?.suspend(), 1600);
}

export function setVolume(at: number) {
  volume = at;
  adjust(0.15);
}

/** The sound playing now, or null. */
export const useSound = () => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), () => playing);
export const soundPlaying = () => playing;
