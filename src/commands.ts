import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { score } from "./search";

export type SlashCommand = { name: string; description: string; hint: string };

const known = (name: string, description: string, hint = ""): SlashCommand => ({ name, description, hint });

/**
 * Shown first, and before Claude answers. Many of these open a screen inside Claude, and
 * Claude leaves those out of the list it reports.
 */
export const COMMON: SlashCommand[] = [
  known("resume", "Retomar uma conversa"),
  known("usage", "Limites e uso do plano"),
  known("model", "Trocar de modelo", "[modelo]"),
  known("effort", "Quanto o Claude pensa antes de responder", "[nível]"),
  known("config", "Configurações"),
  known("status", "Versão, conta e conexões"),
  known("mcp", "Servidores MCP"),
  known("plugin", "Plugins"),
  known("skills", "Skills"),
  known("agents", "Agentes"),
  known("permissions", "O que o Claude pode fazer sem perguntar"),
  known("memory", "Editar a memória"),
  known("init", "Criar o CLAUDE.md do projeto"),
  known("code-review", "Revisar as mudanças"),
  known("hooks", "Hooks"),
  known("theme", "Tema do Claude"),
  known("stats", "Estatísticas de uso"),
  known("tasks", "Tarefas em segundo plano"),
  known("add-dir", "Dar acesso a outra pasta", "<pasta>"),
  known("sandbox", "Isolar os comandos"),
  known("diff", "Ver as mudanças do git"),
  known("btw", "Pergunta rápida, à parte", "<pergunta>"),
  known("export", "Exportar a conversa"),
  known("rewind", "Voltar a um ponto anterior"),
  known("mobile", "Continuar pelo celular"),
  known("release-notes", "Novidades do Claude Code"),
  known("help", "Ajuda"),
];

/** Common ones first, then everything else this project has. */
export function merge(reported: SlashCommand[]): SlashCommand[] {
  const names = new Set(COMMON.map((c) => c.name));
  return [...COMMON, ...reported.filter((c) => !names.has(c.name))];
}

export function matching(all: SlashCommand[], query: string): SlashCommand[] {
  if (!query) return all;
  return all
    .map((c) => {
      // "/deploy" should find "vercel:deploy" as easily as a command without a prefix
      const short = c.name.slice(c.name.indexOf(":") + 1);
      const name = Math.max(score(query, c.name), score(query, short));
      return { c, points: c.name === query ? Infinity : name };
    })
    .filter((x) => x.points > 0)
    .sort((a, b) => b.points - a.points)
    .map((x) => x.c);
}

/** opencode only tells its commands to an open conversation. */
const reported = new Map<string, SlashCommand[]>();
export const remember = (path: string, list: SlashCommand[]) => void reported.set(path, list);
export const NEW: SlashCommand = known("new", "Começar outra conversa");

const cache = new Map<string, SlashCommand[]>();

/** Asks Claude only when the menu opens, again on each opening so new skills show up. */
export function useCommands(path: string, open: boolean, opencode = false) {
  const [, refresh] = useState(0);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  useEffect(() => {
    if (!open || opencode) return;
    let current = true;
    setState("loading");
    invoke<SlashCommand[]>("claude_commands", { path })
      .then((list) => {
        cache.set(path, merge(list));
        if (current) setState("ready");
      })
      .catch(() => current && setState("failed"))
      .finally(() => current && refresh((n) => n + 1));
    return () => void (current = false);
  }, [path, open, opencode]);
  if (opencode) return { list: reported.get(path) ?? [], state: reported.has(path) ? "ready" : "later" };
  return { list: cache.get(path) ?? COMMON, state: cache.has(path) ? "ready" : state };
}
