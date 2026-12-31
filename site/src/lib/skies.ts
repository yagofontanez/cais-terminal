/** What is in the sky behind each section. The keys are the ids of the sections. */
import type { Body, Disc } from "../../../src/stars";

type Sky = {
  body: Body;
  /** Index in CORONAS; "own" is the one chosen in the themes section. */
  corona: number | "own";
  /** How bright, from 0 to 1. Behind text it has to be low. */
  light: number;
  /** The camera looks around with the pointer, and flies when it comes and goes. */
  home?: true;
  galaxy?: true;
  working?: true;
  at: (w: number, h: number) => Disc;
};

const narrow = (w: number) => w < 820;

/** The page starts and ends in front of the same planet. The titles there have to fit in it. */
export const facing = (w: number, h: number): Disc =>
  narrow(w) ? { x: w / 2, y: h * 0.27, r: Math.min(w * 0.27, h * 0.17) } : h < 780 ? { x: w / 2, y: h * 0.4, r: Math.min(h * 0.28, w * 0.22) } : { x: w / 2, y: h * 0.43, r: Math.min(h * 0.33, w * 0.22) };

export const SKIES: Record<string, Sky> = {
  inicio: { body: "saturn", corona: 0, light: 1, home: true, working: true, at: facing },
  janela: { body: "saturn", corona: 0, light: 0.4, at: (w, h) => ({ x: w * 0.5, y: h * 1.02, r: h * 0.5 }) },
  conversas: { body: "moon", corona: 1, light: 0.45, at: (w, h) => ({ x: w * (narrow(w) ? 1 : 0.06), y: h * (narrow(w) ? 0.08 : 0.95), r: Math.min(w, h) * 0.42 }) },
  previa: { body: "jupiter", corona: 2, light: 0.5, at: (w, h) => ({ x: w * 0.98, y: h * 0.12, r: Math.min(w, h) * 0.46 }) },
  missoes: { body: "moon", corona: 7, light: 0.9, at: (w, h) => (narrow(w) ? { x: w * 0.9, y: h * 0.1, r: w * 0.3 } : { x: w * 0.79, y: h * 0.5, r: Math.min(h * 0.34, w * 0.2) }) },
  galaxia: { body: "saturn", corona: 0, light: 1, home: true, galaxy: true, at: facing },
  cidade: { body: "saturn", corona: 4, light: 0.3, at: (w, h) => ({ x: w * 0.7, y: h * 0.3, r: h * 0.2 }) },
  detalhes: { body: "hole", corona: 5, light: 0.6, at: (w, h) => ({ x: w * (narrow(w) ? 0.85 : 0.18), y: h * (narrow(w) ? 0.12 : 0.72), r: Math.min(w, h) * 0.17 }) },
  temas: { body: "moon", corona: "own", light: 1, home: true, at: (w, h) => (narrow(w) ? { x: w / 2, y: h * 0.72, r: w * 0.4 } : { x: w * 0.72, y: h * 0.5, r: Math.min(h * 0.36, w * 0.21) }) },
  instalar: { body: "jupiter", corona: 3, light: 0.45, at: (w, h) => ({ x: w * 0.96, y: h * 0.9, r: Math.min(w, h) * 0.44 }) },
  cafe: { body: "jupiter", corona: 4, light: 0.9, at: (w, h) => {
    if (narrow(w)) return { x: w / 2, y: h * 0.74, r: w * 0.56 };
    const side = Math.max((w - 1240) / 2, Math.min(72, w * 0.05));
    return { x: w - side - Math.min(w * 0.34, 420) / 2, y: h * 0.5, r: Math.min(h * 0.38, w * 0.2) };
  } },
  participar: { body: "saturn", corona: 0, light: 1, home: true, working: true, at: facing },
};

/** The projects of the galaxy. The first is where the camera comes from. */
export const PROJECTS: { id: string; name: string; says: string; body: Body; corona: number; size: number; is?: "energy" | "flare" | "rest" }[] = [
  { id: "cais", name: "Cais", says: "trabalhando", body: "saturn", corona: 0, size: 1, is: "energy" },
  { id: "loja", name: "Loja", says: "esperando você", body: "saturn", corona: 1, size: 0.8, is: "flare" },
  { id: "api", name: "API", says: "2 conversas", body: "moon", corona: 5, size: 0.66 },
  { id: "site", name: "Site", says: "1 conversa", body: "jupiter", corona: 4, size: 0.72 },
  { id: "blog", name: "Blog", says: "trabalhando", body: "hole", corona: 3, size: 0.6, is: "energy" },
  { id: "app", name: "Aplicativo", says: "terminou", body: "moon", corona: 2, size: 0.52, is: "rest" },
];
