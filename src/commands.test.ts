import { expect, test, vi } from "vitest";
import { COMMON, matching, merge } from "./commands";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const command = (name: string) => ({ name, description: "", hint: "" });

test("common commands come first and are not repeated", () => {
  const all = merge([command("model"), command("vercel:deploy")]);
  expect(all).toHaveLength(COMMON.length + 1);
  expect(all[0].name).toBe("resume");
  expect(all.at(-1)?.name).toBe("vercel:deploy");
});

test("finds by prefix, by plugin command and puts the exact name on top", () => {
  const all = merge([command("vercel:deploy"), command("usage-credits"), command("run"), command("run-skill")]);
  expect(matching(all, "res")[0].name).toBe("resume");
  expect(matching(all, "deploy")[0].name).toBe("vercel:deploy");
  expect(matching(all, "usage")[0].name).toBe("usage");
  expect(matching(all, "run")[0].name).toBe("run");
  expect(matching(all, "zzz")).toEqual([]);
});
