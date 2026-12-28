import { type Draft, quote } from "./attachments";
import { chats } from "./chats";
import { drops } from "./Composer";
import { isChat, leaves } from "./layout";
import { actions, currentProject, currentTab, getState } from "./store";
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

/** The conversation on screen, if there is one. */
function talk() {
  const tab = currentTab();
  const talks = tab ? leaves(tab.root).filter((p) => p.kind === "claude") : [];
  return talks.find((p) => p.id === tab?.active) ?? talks.find(isChat) ?? talks[0];
}

/** Sends a message to the conversation on screen, or starts one with it. */
export function sendToAgent(draft: Draft) {
  const pane = talk();
  const chat = pane && chats.get(pane.id);
  if (chat) return chat.enqueue(draft);
  if (!pane) {
    const { agent } = getState();
    return actions.newTab("claude", agent === "opencode" ? { agent } : {}, draft);
  }
  // In the agent's own interface it is typed, for the user to send
  const files = draft.attachments.filter((a) => a.path).map((a) => quote(a.path));
  terminals.get(pane.id)?.term.paste([draft.text, ...files].join(" "));
  terminals.get(pane.id)?.term.focus();
}

/** Hands a file to the conversation on screen, or to a new one when there is none. */
export function deliverToAgent(path: string) {
  const tab = currentTab();
  const pane = talk();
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
