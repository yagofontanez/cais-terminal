import { expect, test } from "vitest";
import { columnsOf, csv, parseRow, peek, show, type Table } from "./data";

test("long numbers keep every digit", () => {
  const row = parseRow('{"id":9007199254740993,"total":10.50,"note":"n 9007199254740993 \\"12345678901234567\\"","list":[12345678901234567]}');
  expect(row).toEqual({ id: "9007199254740993", total: 10.5, note: 'n 9007199254740993 "12345678901234567"', list: ["12345678901234567"] });
});

test("cells are told to a person", () => {
  expect([null, true, 1040, 1250.5, { a: 1 }, "2026-12-30", "2026-12-30T10:20:30.5", "texto"].map(show)).toEqual(["vazio", "sim", "1040", "1.250,50", '{"a":1}', "30/12/2026", "30/12/2026 10:20", "texto"]);
  expect(show("2026-12-30T10:20:30+00:00")).toMatch(/^\d\d\/12\/2026 \d\d:\d\d$/);
});

test("a spreadsheet gets the texts, not formulas", () => {
  const rows = [{ a: "=HYPERLINK(1)", b: -5 }, { a: 'x "y", z', c: null }];
  expect(columnsOf(rows)).toEqual(["a", "b", "c"]);
  expect(csv(rows)).toBe(`a,b,c\n'=HYPERLINK(1),-5,\n"x ""y"", z",,`);
});

test("opens a table by the newest rows, unless it is too big to sort", () => {
  const column = { type: "text", about: null, values: null, primary: false, refs: null };
  const table: Table = { schema: "public", name: 'a"b', rows: 10, about: null, checks: null, columns: [{ ...column, name: "id", primary: true }, { ...column, name: "created_at" }] };
  expect(peek(table)).toBe('select *\nfrom "public"."a""b"\norder by "created_at" desc\nlimit 200');
  expect(peek({ ...table, rows: 9_000_000 })).not.toContain("order");
});
