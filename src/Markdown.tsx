import { openUrl } from "@tauri-apps/plugin-opener";
import hljs from "highlight.js/lib/common";
import { Marked, marked, type Token, type Tokens } from "marked";
import { createContext, memo, type ReactNode, useContext, useMemo, useState } from "react";
import { CheckIcon, CopyIcon } from "./icons";

export function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="copy"
      aria-label={done ? "Copiado" : "Copiar"}
      title="Copiar"
      onClick={() => void navigator.clipboard.writeText(text).then(() => {
        setDone(true);
        setTimeout(() => setDone(false), 1400);
      })}
    >
      {done ? <CheckIcon /> : <CopyIcon />}
    </button>
  );
}

export const languageOf = (path: string) => /\.(\w+)$/.exec(path)?.[1] ?? "";

/** highlight.js escapes the code, so its markup is safe to insert. */
export function highlight(code: string, language = ""): string | null {
  if (!hljs.getLanguage(language) || code.length > 60_000) return null;
  return hljs.highlight(code, { language, ignoreIllegals: true }).value;
}

export const Code = memo(function Code({ code, language }: { code: string; language?: string }) {
  const html = useMemo(() => highlight(code, language), [code, language]);
  return html === null ? <code>{code}</code> : <code dangerouslySetInnerHTML={{ __html: html }} />;
});

export function Block({ code, language }: { code: string; language: string }) {
  return (
    <figure className="code">
      <figcaption>{language || "texto"}<Copy text={code} /></figcaption>
      <pre><Code code={code} language={language} /></pre>
    </figure>
  );
}

const all = (tokens: Token[] | undefined): ReactNode => tokens?.map((t, i) => <Piece key={i} token={t} />);

/** Whether what is being drawn is still being written. */
const Fresh = createContext(false);
/** Words glow as they arrive. Each keeps its place, so it does it only once. */
function Words({ text }: { text: string }) {
  return useContext(Fresh) ? text.split(/(?<=\s)(?=\S)/).map((word, i) => <span key={i} className="fresh">{word}</span>) : text;
}

function Piece({ token }: { token: Token }): ReactNode {
  switch (token.type) {
    case "space":
    case "def":
      return null;
    case "heading": {
      const Tag = `h${Math.min(token.depth + 1, 5)}` as "h2";
      return <Tag>{all(token.tokens)}</Tag>;
    }
    case "paragraph":
      return <p>{all(token.tokens)}</p>;
    case "text":
      return token.tokens ? all(token.tokens) : <Words text={token.text} />;
    case "strong":
      return <strong>{all(token.tokens)}</strong>;
    case "em":
      return <em>{all(token.tokens)}</em>;
    case "del":
      return <del>{all(token.tokens)}</del>;
    case "codespan":
      return <code>{token.text}</code>;
    case "br":
      return <br />;
    case "hr":
      return <hr />;
    case "code":
      return <Block code={token.text} language={(token.lang ?? "").split(/\s/)[0]} />;
    case "blockquote":
      return <blockquote>{all(token.tokens)}</blockquote>;
    case "list": {
      const Tag = token.ordered ? "ol" : "ul";
      return (
        <Tag start={token.ordered ? Number(token.start) || 1 : undefined}>
          {(token as Tokens.List).items.map((item, i) => (
            <li key={i} data-task={item.task || undefined}>
              {item.task && <input type="checkbox" checked={!!item.checked} disabled />}
              {all(item.tokens.filter((t) => t.type !== "checkbox"))}
            </li>
          ))}
        </Tag>
      );
    }
    case "table": {
      const { header, rows, align } = token as Tokens.Table;
      const style = (i: number) => ({ textAlign: align[i] ?? undefined });
      return (
        <div className="table">
          <table>
            <thead><tr>{header.map((c, i) => <th key={i} style={style(i)}>{all(c.tokens)}</th>)}</tr></thead>
            <tbody>{rows.map((row, r) => <tr key={r}>{row.map((c, i) => <td key={i} style={style(i)}>{all(c.tokens)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      );
    }
    case "link": {
      const web = /^(https?|mailto):/i.test(token.href);
      return web ? (
        <a href={token.href} title={token.href} onClick={(e) => (e.preventDefault(), void openUrl(token.href))}>{all(token.tokens)}</a>
      ) : (
        <span title={token.href}>{all(token.tokens)}</span>
      );
    }
    case "image":
      return token.text || token.href;
    case "escape":
      return token.text;
    default:
      return token.raw; // HTML shows as it was written
  }
}

/** People write C:\_x and __init__ and mean each character, and an address in brackets is not a footnote to hide. */
const typed = new Marked({
  tokenizer: { escape: () => undefined, def: () => undefined, emStrong: (src) => (src.startsWith("_") ? undefined : false) },
});

export const Markdown = memo(function Markdown({ text, said, live }: { text: string; said?: boolean; live?: boolean }) {
  const tokens = useMemo(() => (said ? typed : marked).lexer(text), [text, said]);
  if (!live) return <div className="prose">{all(tokens)}</div>;
  const last = tokens.findLastIndex((t) => t.type !== "space");
  return <div className="prose">{tokens.map((t, i) => <Fresh key={i} value={i === last}><Piece token={t} /></Fresh>)}</div>;
});
