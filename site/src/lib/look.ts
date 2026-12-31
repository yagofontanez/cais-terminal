/** The theme and the project color the visitor chose. Everything on the page is mixed from them, as in the app. */
import { accentOf, corona, THEMES, themeVariables, type Theme } from "../../../src/theme";

export const look: { theme: Theme; own: number; corona: number } = { theme: THEMES[0], own: 0, corona: 0 };
const listeners = new Set<() => void>();
export const onLook = (listener: () => void) => void listeners.add(listener);

export function setLook(change: Partial<typeof look>) {
  Object.assign(look, change);
  const root = document.documentElement;
  for (const [name, value] of Object.entries(themeVariables(look.theme))) root.style.setProperty(name, value);
  root.style.setProperty("--accent", accentOf(corona(look.corona), look.theme));
  root.style.colorScheme = look.theme.light ? "light" : "dark";
  root.toggleAttribute("data-light", !!look.theme.light);
  listeners.forEach((l) => l());
}
