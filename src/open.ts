import { chats } from "./chats";
import type { Draft } from "./attachments";
import type { Pane } from "./layout";
import { actions, agentOf, getState, type Project, rootOf } from "./store";

/** The conversation of a pane, started if it was not yet. It does not have to be on screen. */
export const openChat = (pane: Pane, project: Project, first?: Draft) =>
  chats.open(
    pane.id,
    agentOf(pane),
    () => ({ root: rootOf(pane, project), home: project.path, project: project.name, session: pane.session, model: getState().opencodeModel, titled: !!pane.title, trusted: !!project.trusted, first, account: pane.account, moved: pane.moved }),
    {
      title: (title) => (title ? actions.setTitle(pane.id, title) : actions.clearTitle(pane.id)),
      terminal: (command) => actions.toggleView(pane.id, command),
      history: () => actions.overlay({ type: "history" }),
      model: actions.setOpencodeModel,
    },
  );
