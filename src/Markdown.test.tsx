import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { Markdown } from "./Markdown";
import { pasted } from "./tools";

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: () => {} }));

const said = (text: string) => renderToStaticMarkup(<>{pasted(text).map((p, i) => <Markdown key={i} text={p.text} said />)}</>);

it("shows what was written, character by character", () => {
  expect(said("chama __init__ e C:\\_x")).toContain("<p>chama __init__ e C:\\_x</p>");
  expect(said("[x]: http://a.com")).toContain("http://a.com");
  expect(said("isso é **forte** e *leve*")).toContain("<strong>forte</strong> e <em>leve</em>");
});

it("keeps the indentation of pasted code", () => {
  expect(said("\n    if (x) {\n      y()\n    }\n")).toContain("if (x) {\n  y()\n}");
});
