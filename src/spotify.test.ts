import { expect, test } from "vitest";
import { clock, linkOf, looksLikeLink } from "./spotify";

test("links of Spotify are recognized in every shape", () => {
  const id = "37i9dQZF1DX4sWSpwq3LiO";
  for (const link of [
    `https://open.spotify.com/playlist/${id}?si=abc123`,
    ` https://open.spotify.com/intl-pt/playlist/${id}\n`,
    `https://open.spotify.com/user/ana.b/playlist/${id}`,
    `https://open.spotify.com/embed/playlist/${id}/`,
    `spotify:playlist:${id}`,
    `spotify:user:ana:playlist:${id}`,
  ]) expect(linkOf(link)).toBe(`spotify:playlist:${id}`);
  expect(linkOf("https://open.spotify.com/intl-pt/album/4aawyAB9")).toBe("spotify:album:4aawyAB9");
  for (const other of ["", "chico buarque", "https://example.com/playlist/abc", "https://open.spotify.com/", `https://open.spotify.com.evil.com/playlist/${id}`, 'spotify:playlist:a"b'])
    expect(linkOf(other)).toBeNull();
  expect([looksLikeLink("https://spotify.link/x"), looksLikeLink("rock dos anos 80")]).toEqual([true, false]);
});

test("times read like in a player", () => {
  expect([0, 7999, 187000, 3729000].map(clock)).toEqual(["0:00", "0:07", "3:07", "1:02:09"]);
});
