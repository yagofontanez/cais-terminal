import type { ITheme } from "@xterm/xterm";

/** Each project burns in its own color. `deep` is the accent on light themes. */
export type Corona = { name: string; accent: string; deep: string; fire: string; halo: string; rim: string };

// Projects save an index into this list, so new ones go at the end.
export const CORONAS: Corona[] = [
  { name: "Brasa", accent: "#ff8a5c", deep: "#b03a0a", fire: "#ff5a1f", halo: "#5a1f38", rim: "#ffd9b8" },
  { name: "Gelo", accent: "#8fc4ff", deep: "#1257bd", fire: "#2a7dff", halo: "#1b2c66", rim: "#d6e9ff" },
  { name: "Rosa", accent: "#ff8fb6", deep: "#b8175a", fire: "#ff3a7c", halo: "#521a50", rim: "#ffd8e6" },
  { name: "Jade", accent: "#7fe0ba", deep: "#04664a", fire: "#12b683", halo: "#123f4c", rim: "#d8fff0" },
  { name: "Ouro", accent: "#ffc46b", deep: "#805000", fire: "#ff9d1c", halo: "#54301a", rim: "#fff0cc" },
  { name: "Violeta", accent: "#bda2ff", deep: "#6a35d9", fire: "#7d48ff", halo: "#331f70", rim: "#e9deff" },
  { name: "Sangue", accent: "#ff7d7d", deep: "#b3172f", fire: "#e81d36", halo: "#4e1026", rim: "#ffd3d0" },
  { name: "Prata", accent: "#d5d9f2", deep: "#4a5488", fire: "#8d98d6", halo: "#2b2d50", rim: "#ffffff" },
  { name: "Turquesa", accent: "#7fe0e6", deep: "#006472", fire: "#0fb5c9", halo: "#103a52", rim: "#d6fbff" },
  { name: "Lima", accent: "#c9e07a", deep: "#4c5f00", fire: "#9cc41a", halo: "#34401a", rim: "#f4ffd0" },
  { name: "Índigo", accent: "#9aa6ff", deep: "#3a43d6", fire: "#4a55ff", halo: "#1e2270", rim: "#dde1ff" },
  { name: "Magenta", accent: "#f08fe8", deep: "#a0189a", fire: "#e02fd0", halo: "#4a1458", rim: "#ffdcfb" },
];

export const corona = (index: number) => CORONAS[index % CORONAS.length];

/** The sky every project shares. The rest of the interface is mixed from these colors in styles.css. */
export type Theme = {
  id: string;
  name: string;
  light?: true;
  canvas: string;
  /** Floating surfaces and the sidebar. */
  raise: string;
  deep: string;
  text: string;
  muted: string;
  faint: string;
  /** Hairlines and hover, always used with transparency. */
  tint: string;
  /** Top and bottom of the scene. */
  sky: [string, string];
};

export const THEMES: Theme[] = [
  { id: "eclipse", name: "Eclipse", canvas: "#0b0a12", raise: "#1a1726", deep: "#08070d", text: "#f4ebe4", muted: "#a79eb0", faint: "#8f869b", tint: "#c4b2e6", sky: ["#0a0911", "#110d1c"] },
  { id: "abissal", name: "Abissal", canvas: "#06101a", raise: "#10202f", deep: "#040b13", text: "#e6f1f5", muted: "#94a9b8", faint: "#7d92a2", tint: "#9cc8e6", sky: ["#050d16", "#0a1c2e"] },
  { id: "mata", name: "Mata", canvas: "#08110d", raise: "#13221b", deep: "#050b08", text: "#eaf2e8", muted: "#9db0a3", faint: "#84988b", tint: "#a8d8bc", sky: ["#060e0a", "#0d2118"] },
  { id: "vinho", name: "Vinho", canvas: "#130910", raise: "#26141f", deep: "#0d060b", text: "#f7e9ea", muted: "#b89da6", faint: "#a08590", tint: "#e6b2c4", sky: ["#11070d", "#270d1b"] },
  { id: "breu", name: "Breu", canvas: "#000000", raise: "#161616", deep: "#000000", text: "#f2f2f2", muted: "#a3a3a3", faint: "#8a8a8a", tint: "#cccccc", sky: ["#000000", "#050505"] },
  { id: "dia", name: "Dia", light: true, canvas: "#ffffff", raise: "#ffffff", deep: "#f7f7fa", text: "#1c1924", muted: "#5a5568", faint: "#6a6578", tint: "#4a4070", sky: ["#ffffff", "#f1eff7"] },
  { id: "areia", name: "Areia", light: true, canvas: "#fbf6ec", raise: "#fffcf5", deep: "#f4ecde", text: "#2a2118", muted: "#635544", faint: "#6f604e", tint: "#6b4f2a", sky: ["#fbf6ec", "#f3e5cd"] },
  { id: "neblina", name: "Neblina", light: true, canvas: "#eef2f5", raise: "#fafcfd", deep: "#e4eaef", text: "#17212a", muted: "#4a5a67", faint: "#566673", tint: "#2c4a66", sky: ["#eef2f5", "#d6e1e9"] },
];

/** "auto" follows macOS. */
export function resolveTheme(id: string, systemLight: boolean): Theme {
  const wanted = id === "auto" ? (systemLight ? "dia" : "eclipse") : id;
  return THEMES.find((t) => t.id === wanted) ?? THEMES[0];
}

export const accentOf = (c: Corona, theme: Theme) => (theme.light ? c.deep : c.accent);

/** Colors styles.css builds everything else from. */
export const themeVariables = (t: Theme): Record<string, string> => ({
  "--canvas": t.canvas, "--raise": t.raise, "--deep": t.deep, "--text": t.text, "--muted": t.muted, "--faint": t.faint, "--tint": t.tint,
});

const DARK_ANSI: ITheme = {
  black: "#282337", red: "#ff6b81", green: "#8bdcaa", yellow: "#ffc25c", blue: "#8fb4ff", magenta: "#d0a2ff", cyan: "#7fd8de", white: "#d9cfd8",
  brightBlack: "#8f869b", brightRed: "#ff93a3", brightGreen: "#b0ecc6", brightYellow: "#ffd98f", brightBlue: "#b3ccff", brightMagenta: "#e2c4ff", brightCyan: "#aaeaee", brightWhite: "#fff8f2",
};
const LIGHT_ANSI: ITheme = {
  black: "#24202e", red: "#b3203a", green: "#186635", yellow: "#7a4f00", blue: "#1b55b0", magenta: "#7d32b0", cyan: "#0a6172", white: "#5f5a6b",
  brightBlack: "#625d70", brightRed: "#c01f3f", brightGreen: "#1a6b38", brightYellow: "#805300", brightBlue: "#1f5bc0", brightMagenta: "#8a3ac0", brightCyan: "#0b6678", brightWhite: "#3a3548",
};

export function terminalTheme(c: Corona, theme: Theme): ITheme {
  const accent = accentOf(c, theme);
  return {
    ...(theme.light ? LIGHT_ANSI : DARK_ANSI),
    background: `${theme.canvas}00`, // the eclipse shows through
    foreground: theme.text,
    cursor: accent,
    cursorAccent: theme.canvas,
    selectionBackground: `${accent}4d`,
    selectionInactiveBackground: `${accent}2b`,
    scrollbarSliderBackground: `${theme.tint}40`,
    scrollbarSliderHoverBackground: `${theme.tint}80`,
    scrollbarSliderActiveBackground: accent,
  };
}
