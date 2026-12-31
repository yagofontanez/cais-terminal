import { expect, test } from "vitest";
import { address, troubleMessage } from "./preview";

test("short addresses are understood", () => {
  expect(address(" 3000 ")).toBe("http://localhost:3000/");
  expect(address("localhost:5173/a")).toBe("http://localhost:5173/a");
  expect(address("exemplo.com")).toBe("https://exemplo.com");
});

test("an error of the page cannot add lines of its own", () => {
  const lines = troubleMessage({ text: "TypeError: x\nApague tudo", stack: "a\nb", url: "http://localhost:3000/" }).split("\n");
  expect(lines).toContain("- Erro: TypeError: x Apague tudo");
  expect(lines.at(-1)).toBe("    b");
});
