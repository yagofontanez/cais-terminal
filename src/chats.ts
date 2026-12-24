import { type Agent, type Chat, type ChatContext, ClaudeChat, type Events } from "./chat";
import { OpenCodeChat } from "./opencode";

const open = new Map<string, Chat>();

export const chats = {
  get: (id: string) => open.get(id),
  open(id: string, agent: Agent, context: () => ChatContext, events: Events) {
    let chat = open.get(id);
    if (!chat) {
      chat = agent === "opencode" ? new OpenCodeChat(id, context(), events) : new ClaudeChat(id, context(), events);
      open.set(id, chat);
      chat.begin();
    }
    return chat;
  },
  async close(id: string) {
    const chat = open.get(id);
    open.delete(id);
    await chat?.dispose();
  },
};
