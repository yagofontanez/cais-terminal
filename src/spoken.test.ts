import { expect, test } from "vitest";
import { cancels, chosen, headline, spokenAsk, yesOrNo } from "./spoken";

const ask = (tool: string, input: object) => ({ id: "1", tool, input, suggestions: [] });

test("says who finished and who waits, each project once", () => {
  expect(headline([{ project: "Cais", title: "Arrumar login", is: "done" }])).toBe("Cais terminou: Arrumar login.");
  expect(headline([{ project: "Cais", title: "a", is: "done" }, { project: "Loja", title: "b", is: "waiting" }])).toBe("Cais terminou. Loja está esperando você.");
  expect(headline(["A", "B", "C", "A"].map((project) => ({ project, title: "", is: "done" as const })))).toBe("A, B e C terminaram.");
});

test("only a command that can be heard whole is approved by voice", () => {
  expect(spokenAsk(ask("Bash", { command: "npm test" }), "/x")).toEqual({ is: "permission", text: "Quer rodar: npm test. Pode?" });
  expect(spokenAsk(ask("Bash", { command: "ls -la src/app" }), "/x").text).toContain("ls traço la src barra app");
  for (const command of ["rm -rf dist", "npm test; echo a", "npm test && rm x", "echo $(id)", "cat a > b", "ls\nid", "git push", "/bin/rm x", "npm run deploy", "vercel --prod", "a".repeat(80), "npm t\u202est", ""])
    expect(spokenAsk(ask("Bash", { command }), "/x").is, command).toBe("look");
  expect(spokenAsk(ask("WebFetch", { url: "https://a.b" }), "/x").is).toBe("look");
});

test("only files of the project are changed by voice", () => {
  const edit = (file_path: string) => spokenAsk(ask("Edit", { file_path, old_string: "a", new_string: "b\nc" }), "/x");
  expect(edit("/x/src/a.ts")).toEqual({ is: "permission", text: "Quer mudar o arquivo src barra a ponto ts: 2 linhas entram e 1 sai. Pode?" });
  for (const path of ["/etc/hosts", "/Users/eu/.zshrc", "/x/../y", "/x/.env"]) expect(edit(path).is, path).toBe("look");
});

test("only a clear yes is a yes", () => {
  for (const said of ["Sim", "Pode.", "pode sim", "Permitir"]) expect(yesOrNo(said), said).toBe(true);
  for (const said of ["Não", "não pode", "Recusar"]) expect(yesOrNo(said), said).toBe(false);
  for (const said of ["", "sim mas antes rode os testes", "pode ser que não", "acho que sim", "simples"]) expect(yesOrNo(said), said).toBeNull();
  expect(cancels("Deixa pra lá.")).toBe(true);
  expect(cancels("Cancela o pedido 12")).toBe(false);
});

test("an option is chosen by number or name", () => {
  const options = ["Postgres", "SQLite", "Nenhum"];
  expect(chosen("a segunda", options)).toBe("SQLite");
  expect(chosen("Opção 1.", options)).toBe("Postgres");
  expect(chosen("sqlite", options)).toBe("SQLite");
  expect(chosen("quatro", options)).toBe("quatro");
  expect(chosen("Usa o que já existe", options)).toBe("Usa o que já existe");
});
