import type { Hunk, Tool } from "./chat";
import { Code, languageOf } from "./Markdown";
import { hunks } from "./tools";

const MAX_LINES = 600;

export function Lines({ hunk, path }: { hunk: Hunk; path: string }) {
  const language = languageOf(path);
  let before = hunk.oldStart;
  let after = hunk.newStart;
  return (
    <>
      {hunk.lines.slice(0, MAX_LINES).map((line, i) => {
        const sign = line[0];
        const number = sign === "-" ? before++ : (sign === "+" || before++, after++);
        return (
          <div key={i} data-sign={sign === " " ? undefined : sign}>
            <i>{hunk.newStart || hunk.oldStart ? number : ""}</i>
            <Code code={line.slice(1) || " "} language={language} />
          </div>
        );
      })}
      {hunk.lines.length > MAX_LINES && <p>E mais {hunk.lines.length - MAX_LINES} linhas</p>}
    </>
  );
}

export function Diff({ tool }: { tool: Pick<Tool, "name" | "input" | "patch"> }) {
  const list = hunks(tool);
  const many = new Set(list.map((h) => h.file)).size > 1;
  return (
    <div className="diff">
      {list.map((hunk, h) => (
        <div key={h} className="hunk">
          {many && hunk.file !== list[h - 1]?.file && <p>{hunk.file}</p>}
          <Lines hunk={hunk} path={(many && hunk.file) || String(tool.input.file_path ?? "")} />
        </div>
      ))}
    </div>
  );
}
