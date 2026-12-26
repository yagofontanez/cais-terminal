import { expect, test, vi } from "vitest";
import { type Meeting, upcoming } from "./agenda";
import { complaint } from "./deploys";
import { lineAt, parseLyrics } from "./lyrics";
import { drawn, elongation, isSouth, phaseName, weatherName } from "./sky";
import { level, seamless } from "./sounds";
import { positionOf } from "./useSpotify";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null), Channel: class {} }));
vi.mock("./store", () => ({ useStore: () => ({}) }));

test("lyrics are read with their times, in order", () => {
  const lines = parseLyrics("[ar:X]\n[00:12.50]Amou <00:13.00> daquela vez\n[01:02.3][00:05]Refrão\n[00:20.00]\nsem tempo\r\n");
  expect(lines).toEqual([
    { at: 5000, text: "Refrão" },
    { at: 12500, text: "Amou daquela vez" },
    { at: 20000, text: "" },
    { at: 62300, text: "Refrão" },
  ]);
  expect([0, 5000, 12499, 12500, 99999].map((t) => lineAt(lines, t))).toEqual([-1, 0, 0, 1, 3]);
  expect(lineAt([], 10)).toBe(-1);
});

test("the song goes on between two answers of Spotify", () => {
  const song = { status: "playing", positionMs: 1000, durationMs: 5000, at: 100 } as any;
  expect(positionOf(song, 600)).toBe(1500);
  expect(positionOf(song, 90000)).toBe(5000);
  expect(positionOf({ ...song, status: "paused" }, 600)).toBe(1000);
});

test("the moon matches the almanac", () => {
  const off = (date: string, angle: number) => Math.abs(((elongation(new Date(date)) - angle + 540) % 360) - 180);
  // Eclipses happen exactly at new and full moon, so their times are certain
  expect(off("2024-04-08T18:21Z", 0)).toBeLessThan(0.6);
  expect(off("2026-08-12T17:37Z", 0)).toBeLessThan(0.6);
  expect(off("2025-03-14T06:55Z", 180)).toBeLessThan(0.6);
  expect(off("2026-08-28T04:18Z", 180)).toBeLessThan(0.6);
  expect([1, 45, 90, 130, 180, 220, 270, 330, 359].map(phaseName)).toEqual([
    "Lua nova", "Lua crescente", "Quarto crescente", "Crescente gibosa", "Lua cheia", "Minguante gibosa", "Quarto minguante", "Lua minguante", "Lua nova",
  ]);
  expect([isSouth(undefined, "America/Sao_Paulo"), isSouth(undefined, "Europe/Lisbon"), isSouth({ latitude: 40 } as any, "America/Sao_Paulo")]).toEqual([true, false, false]);
});

test("the sky draws the weather there is", () => {
  const w = { temperature: 20, rain: 0, clouds: 0, code: 0, sunrise: 1000000, sunset: 1043200 };
  expect(drawn(w, 1043200 * 1000)).toEqual({ rain: 0, clouds: 0, dusk: 1 });
  expect(drawn(w, 1020000 * 1000).dusk).toBe(0);
  expect(drawn({ ...w, code: 65 }, 0)).toMatchObject({ rain: 1, clouds: 0.7 });
  expect([0, 2, 3, 45, 53, 63, 82, 73, 95].map((code) => weatherName({ ...w, code }))).toEqual([
    "céu limpo", "algumas nuvens", "nublado", "neblina", "garoa", "chuva", "chuva forte", "neve", "tempestade",
  ]);
});

test("a sound repeats without a jump and gives way to music", () => {
  const samples = Float32Array.from({ length: 1000 }, (_, i) => i);
  const loop = seamless(samples, 100);
  expect(loop).toHaveLength(900);
  // What comes after the last sample is what came after it in the recording
  expect(Math.abs(loop[0] - 900)).toBeLessThan(2);
  expect(loop[500]).toBe(500);
  expect(level(0.5, true)).toBeLessThan(level(0.5, false) / 4);
  expect(level(0, false)).toBe(0);
});

test("the next meeting is the one about to start", () => {
  const at = (title: string, start: number, end = start + 1800): Meeting => ({ title, start, end, link: null });
  const now = 10000;
  expect(upcoming([], now)).toBeNull();
  expect(upcoming([at("Depois", now + 4000)], now)).toBeNull();
  expect(upcoming([at("Daily", now + 700)], now)).toMatchObject({ when: "em 12 min", near: false });
  expect(upcoming([at("Daily", now - 20)], now)).toMatchObject({ when: "agora", near: true });
  expect(upcoming([at("Daily", now - 200)], now)?.when).toBe("começou há 3 min");
  expect(upcoming([at("Longa", now - 700)], now)).toBeNull();
  // One that started is left for one that is about to
  expect(upcoming([at("Antes", now - 400), at("Agora", now + 120)], now)?.meeting.title).toBe("Agora");
});

test("a failed deployment is explained to the agent as data", () => {
  const text = complaint({ production: true, branch: "main", message: "fix", error: "" } as any, "a\n```\nb");
  expect(text).toContain('de produção do branch main (commit "fix")');
  expect(text).toContain("````\na\n```\nb\n````");
  expect(complaint({ error: "sem acesso" } as any, "")).toContain("A Vercel diz: sem acesso");
});
