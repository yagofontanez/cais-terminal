import { expect, test } from "vitest";
import { CLIENTS, complaintMessage, type Heard } from "./client";

const heard: Heard = { at: 1, say: "Cadê o preço?", fix: "Mostrar o preço ao lado do botão.", spot: { tag: "button", selector: "main > button", text: "Assinar", file: "src/Plans.tsx", component: null } };
const at = { url: "http://localhost:3000/", screen: "celular" };

test("one complaint asks for what solves it", () => {
  const text = complaintMessage(CLIENTS[0], [heard], at, "/x");
  expect(text.startsWith("Resolva esta reclamação sobre o site: Mostrar o preço ao lado do botão.\n")).toBe(true);
  expect(text).toContain("o apressado, que leu a página http://localhost:3000/ na tela de celular");
  expect(text).toContain('Sobre: button "Assinar" (seletor main > button, arquivo provável src/Plans.tsx)');
});

test("several are numbered, each with what to do", () => {
  const text = complaintMessage(CLIENTS[1], [heard, { ...heard, fix: "", spot: null }], { url: at.url }, "/x");
  expect(text).toContain('1. "Cadê o preço?"\n   O que fazer: Mostrar o preço ao lado do botão.\n   Sobre:');
  expect(text.endsWith('2. "Cadê o preço?"')).toBe(true);
});
