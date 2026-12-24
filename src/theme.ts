import type { ITheme } from "@xterm/xterm";

/** Each project burns in its own color. Everything else is the same night. */
export type Corona = { name: string; accent: string; fire: string; halo: string; rim: string };

export const CORONAS: Corona[] = [
  { name: "Brasa", accent: "#ff8a5c", fire: "#ff5a1f", halo: "#5a1f38", rim: "#ffd9b8" },
  { name: "Gelo", accent: "#8fc4ff", fire: "#2a7dff", halo: "#1b2c66", rim: "#d6e9ff" },
  { name: "Rosa", accent: "#ff8fb6", fire: "#ff3a7c", halo: "#521a50", rim: "#ffd8e6" },
  { name: "Jade", accent: "#7fe0ba", fire: "#12b683", halo: "#123f4c", rim: "#d8fff0" },
  { name: "Ouro", accent: "#ffc46b", fire: "#ff9d1c", halo: "#54301a", rim: "#fff0cc" },
  { name: "Violeta", accent: "#bda2ff", fire: "#7d48ff", halo: "#331f70", rim: "#e9deff" },
  { name: "Sangue", accent: "#ff7d7d", fire: "#e81d36", halo: "#4e1026", rim: "#ffd3d0" },
  { name: "Prata", accent: "#d5d9f2", fire: "#8d98d6", halo: "#2b2d50", rim: "#ffffff" },
];

export const corona = (index: number) => CORONAS[index % CORONAS.length];

export function terminalTheme({ accent }: Corona): ITheme {
  return {
    background: "#0b0a1200", // the eclipse shows through
    foreground: "#f4ebe4",
    cursor: accent,
    cursorAccent: "#0b0a12",
    selectionBackground: `${accent}4d`,
    selectionInactiveBackground: `${accent}2b`,
    scrollbarSliderBackground: "#4a3f5e66",
    scrollbarSliderHoverBackground: "#4a3f5ecc",
    scrollbarSliderActiveBackground: accent,
    black: "#282337",
    red: "#ff6b81",
    green: "#8bdcaa",
    yellow: "#ffc25c",
    blue: "#8fb4ff",
    magenta: "#d0a2ff",
    cyan: "#7fd8de",
    white: "#d9cfd8",
    brightBlack: "#8f869b",
    brightRed: "#ff93a3",
    brightGreen: "#b0ecc6",
    brightYellow: "#ffd98f",
    brightBlue: "#b3ccff",
    brightMagenta: "#e2c4ff",
    brightCyan: "#aaeaee",
    brightWhite: "#fff8f2",
  };
}
