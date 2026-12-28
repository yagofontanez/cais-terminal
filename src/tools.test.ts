import { expect, test } from "vitest";
import { going } from "./tools";

test("says what a tool is doing in a few words", () => {
  const say = (name: string, input: Record<string, unknown> = {}) => going({ name, input });
  expect(say("Edit", { file_path: "/x/cais/src/store.ts" })).toBe("editando store.ts");
  expect(say("Bash", { command: "cd /x/cais && pnpm test\necho" })).toBe("rodando pnpm test");
  expect(say("Agent", { description: "Rever o tema" })).toBe("com um ajudante: Rever o tema");
  expect(say("mcp__claude_ai_Vercel__list")).toBe("usando Vercel");
  // The input arrives after the name
  expect(say("Edit")).toBe("editando um arquivo");
  expect(say("Bash")).toBe("rodando um comando");
  expect(say("Agent")).toBe("com um ajudante");
});
