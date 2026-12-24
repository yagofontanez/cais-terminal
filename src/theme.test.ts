import { expect, test } from "vitest";
import { accentOf, CORONAS, resolveTheme, terminalTheme, THEMES } from "./theme";

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test.each(THEMES)("$name is readable", (theme) => {
  const weak: string[] = [];
  const check = (what: string, color: string, on: string) => {
    const ratio = contrast(color, on);
    if (ratio < 4.5) weak.push(`${what} ${ratio.toFixed(2)}`);
  };
  for (const surface of ["canvas", "raise", "deep"] as const)
    for (const key of ["text", "muted", "faint"] as const) check(`${key} on ${surface}`, theme[key], theme[surface]);
  for (const c of CORONAS) {
    check(`${c.name} on canvas`, accentOf(c, theme), theme.canvas);
    check(`button text on ${c.name}`, theme.light ? "#ffffff" : "#1d0c06", accentOf(c, theme));
  }
  const terminal = terminalTheme(CORONAS[0], theme);
  // On dark themes "black" is meant to recede
  for (const key of ["red", "green", "yellow", "blue", "magenta", "cyan", "white", "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite"] as const)
    check(key, terminal[key]!, theme.canvas);
  expect(weak).toEqual([]);
});

test("auto follows the system and unknown themes fall back", () => {
  expect(resolveTheme("auto", true).light).toBe(true);
  expect(resolveTheme("auto", false).id).toBe("eclipse");
  expect(resolveTheme("removed", true).id).toBe("eclipse");
});
