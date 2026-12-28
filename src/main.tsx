import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "@xterm/xterm/css/xterm.css";
import "./styles.css";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { installKeys } from "./keys";
import { startRadio } from "./onair";
import { start } from "./store";
import { startTray } from "./tray";

// Cell size is measured once, so the font has to be there before the first terminal.
await Promise.all([
  document.fonts.load('400 13px "Geist Mono Variable"'),
  document.fonts.load('700 13px "Geist Mono Variable"'),
]).catch(() => {});
await start();
installKeys();
void startTray();
startRadio();
createRoot(document.getElementById("root")!).render(<App />);
