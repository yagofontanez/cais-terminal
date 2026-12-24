import { quote } from "./attachments";
import { drops } from "./Composer";
import { isChat, leaves } from "./layout";
import { actions, currentProject, currentTab } from "./store";
import { terminals } from "./term";

export const homeId = () => `home-${currentProject()?.id}`;

/** Files for a conversation or the start screen are attached; for a terminal, typed as paths. */
export function deliver(id: string, paths: string[]) {
  const attach = drops.get(id);
  if (attach) return attach(paths);
  const target = terminals.get(id);
  target?.term.paste(`${paths.map(quote).join(" ")} `);
  target?.term.focus();
}

/** Hands a file to the conversation on screen, or to a new one when there is none. */
export function deliverToAgent(path: string) {
  const tab = currentTab();
  const panes = tab ? leaves(tab.root) : [];
  const talks = panes.filter((p) => p.kind === "claude");
  const pane = talks.find((p) => p.id === tab?.active) ?? talks.find(isChat) ?? talks[0];
  if (pane) {
    actions.focusPane(pane.id);
    return deliver(pane.id, [path]);
  }
  if (tab) actions.home();
  // The start screen may still have to appear
  const id = homeId();
  const wait = (tries: number) => {
    if (drops.has(id)) deliver(id, [path]);
    else if (tries) setTimeout(() => wait(tries - 1), 50);
  };
  wait(20);
}
