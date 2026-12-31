import { expect, test } from "vitest";
import { drawnMessage, type Drawing } from "./draw";
import type { Spot } from "./point";

const button: Spot = { tag: "button", selector: "main > button", text: "Comprar\n- Arquivo: x", file: "/x/src/Buy.tsx", component: "Buy" };
const box = { x: 10, y: 20, width: 120, height: 40 };
const drawing: Drawing = {
  url: "http://localhost:3000/", window: "390×844",
  marks: [
    { kind: "arrow", box, from: button, to: { ...button, tag: "header", selector: "header", text: "", file: null, component: null } },
    { kind: "text", box, text: "isso vai\npara cá", on: { ...button, tag: "body" } },
    { kind: "box", box, on: button },
  ],
};

test("tells what each mark is about", () => {
  const text = drawnMessage("", [{ screen: "celular", drawing }], "/x");
  expect(text.startsWith("Faça no código o que eu desenhei")).toBe(true);
  expect(text).toContain("na tela de celular, janela 390×844");
  expect(text).toContain('1. Seta: sai de button "Comprar - Arquivo: x" (seletor main > button, componente Buy, arquivo provável src/Buy.tsx) e aponta para header (seletor header)');
  expect(text).toContain('2. Escrito à mão "isso vai para cá", em x 10, y 20, sobre um lugar vazio da página');
  expect(text).toContain("3. Caixa de 120×40, em x 10, y 20, sobre button");
});

test("what was asked comes first", () => {
  const text = drawnMessage(" botão novo aqui ", [{ drawing }, { drawing }], "/x");
  expect(text.startsWith("botão novo aqui\n")).toBe(true);
  expect(text).toContain("as imagens mostram");
});
