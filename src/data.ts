/** The project's database, as src-tauri/src/db.rs gives it. */
export type Source = { id: string; supabase: boolean; name: string; host: string; file: string; key: string };
export type Column = { name: string; type: string; about: string | null; values: string[] | null; primary: boolean; refs: string | null };
export type Table = { schema: string; name: string; rows: number | null; about: string | null; checks: string[] | null; columns: Column[] };
export type Found = { rows: string[]; more: boolean };
export type Answer = { say: string; sql: string | null; found: Found | null; error: string | null };

export type Row = Record<string, unknown>;

/** Numbers too long for JavaScript stay as they were written: an id with a digit changed is another id. */
export function parseRow(text: string): Row {
  const safe = text.replace(/"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g, (piece) => (piece[0] !== '"' && piece.replace(/\D/g, "").length > 15 ? `"${piece}"` : piece));
  return JSON.parse(safe);
}

export const columnsOf = (rows: Row[]) => [...new Set(rows.flatMap((r) => Object.keys(r)))];

const pad = (n: number) => String(n).padStart(2, "0");
/** What a cell shows. Moments are told in the user's own time; days have none. */
export function show(value: unknown): string {
  if (value === null || value === undefined) return "vazio";
  if (typeof value === "boolean") return value ? "sim" : "não";
  if (typeof value === "object") return JSON.stringify(value);
  const text = String(value);
  // Whole numbers are often codes, which have no dots
  if (typeof value === "number") return Number.isInteger(value) ? text : value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 6 });
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(text)) {
    const d = new Date(text);
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  const day = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2}):\d{2}(?:\.\d+)?)?$/.exec(text);
  return day ? `${day[3]}/${day[2]}/${day[1]}${day[4] ? ` ${day[4]}` : ""}` : text;
}

/** Spreadsheets run what starts like a formula, and these texts were written by anyone. */
const cell = (value: unknown) => {
  if (value === null || value === undefined) return "";
  const raw = typeof value === "object" ? JSON.stringify(value) : String(value);
  const text = typeof value === "string" && /^[=+\-@\t\r]/.test(raw) && !/^-?\d+(\.\d+)?$/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
export function csv(rows: Row[]): string {
  const columns = columnsOf(rows);
  return [columns, ...rows.map((r) => columns.map((c) => r[c]))].map((line) => line.map(cell).join(",")).join("\n");
}

const name = (text: string) => `"${text.replace(/"/g, '""')}"`;
/** The first rows of a table, the newest ones when it says which those are. */
export function peek(table: Table): string {
  const sorted = table.rows !== null && table.rows < 500_000;
  const by = sorted && (["created_at", "createdAt", "criado_em"].find((c) => table.columns.some((k) => k.name === c)) ?? table.columns.find((c) => c.primary)?.name);
  return `select *\nfrom ${name(table.schema)}.${name(table.name)}${by ? `\norder by ${name(by)} desc` : ""}\nlimit 200`;
}

export function countOf(rows: number | null): string {
  if (rows === null) return "";
  return new Intl.NumberFormat("pt-BR", { notation: "compact" }).format(rows);
}
