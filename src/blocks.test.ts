import { expect, test } from "vitest";
import { parseMark, place, textOf, took } from "./blocks";

test("marks carry the command, its folder and its result", () => {
  expect(parseMark("A;click_events=1")).toEqual({ type: "ready" });
  expect(parseMark("C;cmdline_url=echo 100%25%3B ls%0Afim ção;cwd=/a b")).toEqual({ type: "run", command: "echo 100%; ls\nfim ção", cwd: "/a b" });
  expect(parseMark("C")).toEqual({ type: "run", command: "", cwd: "" });
  expect(parseMark("C;cmdline_url=50%")).toMatchObject({ command: "50%" });
  expect(parseMark("D;127")).toEqual({ type: "end", code: 127 });
  expect(parseMark("D")).toEqual({ type: "end", code: 0 });
  expect(parseMark("Z")).toBeNull();
});

test("durations and folders are short", () => {
  expect([320, 1240, 9960, 42_900, 60_000, 72_000, 3_600_000, 7_500_000].map(took)).toEqual(["320 ms", "1,2 s", "9 s", "42 s", "1 min", "1 min 12 s", "1 h", "2 h 5 min"]);
  expect(place("/Users/a/p", "/Users/a/p")).toBe("");
  expect(place("/Users/a/p/src", "/Users/a/p")).toBe("src");
  expect(place("/Users/a/pp", "/Users/a/p")).toBe("~/pp");
  expect(place("/etc", "/Users/a/p")).toBe("/etc");
});

test("copied output joins wrapped lines and drops trailing blanks", () => {
  const rows = [["um ", false], ["dois", false], ["mais", true], ["", false]] as const;
  const buffer: any = {
    getLine: (y: number) => rows[y] && { isWrapped: rows[y][1], translateToString: (trim: boolean) => (trim ? rows[y][0].trimEnd() : rows[y][0]) },
  };
  expect(textOf(buffer, 0, 4)).toBe("um\ndoismais");
  expect(textOf(buffer, 0, 2)).toBe("um\ndois");
});
