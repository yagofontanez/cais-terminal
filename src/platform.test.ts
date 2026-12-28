import { expect, it } from "vitest";
import { fileUri, inside, keys, nameOf, shortPath } from "./platform";

it("shows Windows paths from the project", () => {
  expect(shortPath("C:\\dev\\p\\src\\a.ts", "C:\\dev\\p")).toBe("src/a.ts");
  expect(shortPath("C:/dev/p", "C:\\dev\\p")).toBe("");
  expect(shortPath("C:\\Users\\a\\x", "C:\\dev\\p")).toBe("~\\x");
  expect(inside("c:/Dev/p/src/a.ts", "C:\\dev\\p")).toBe("src/a.ts");
  expect(inside("/dev/P/a.ts", "/dev/p")).toBe(null);
  expect(nameOf("C:\\dev\\p\\")).toBe("p");
  expect(nameOf("/a/b\\c")).toBe("b\\c");
});

it("writes file addresses", () => {
  expect(fileUri("/a b/c")).toBe("file:///a%20b/c");
  expect(fileUri("C:\\a b\\c")).toBe("file:///C:/a%20b/c");
});

it("writes shortcuts for each system", () => {
  expect(keys("Novo (⌘T)", true)).toBe("Novo (⌘T)");
  expect(["⌘T", "⌘1", "⌘,", "⇧⌘D", "⌘↵"].map((k) => keys(k, false))).toEqual(["Ctrl+Shift+T", "Ctrl+1", "Ctrl+,", "Ctrl+Shift+S", "Ctrl+Enter"]);
});
