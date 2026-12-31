# Third-party licenses

Cais is MIT licensed (see [LICENSE](LICENSE)). It is built on these projects, which keep their own licenses.

| Project | License |
| --- | --- |
| [Tauri](https://github.com/tauri-apps/tauri) and its dialog, notification and opener plugins | MIT or Apache-2.0 |
| [objc2, block2](https://github.com/madsmtm/objc2) and their AppKit, AVFAudio, Core Audio, Core Foundation, EventKit, Foundation, Speech and WebKit bindings | MIT |
| [portable-pty](https://github.com/wezterm/wezterm) | MIT |
| [serde](https://github.com/serde-rs/serde), [serde_json](https://github.com/serde-rs/json), [libc](https://github.com/rust-lang/libc) | MIT or Apache-2.0 |
| [xterm.js](https://github.com/xtermjs/xterm.js) and its addons | MIT |
| [marked](https://github.com/markedjs/marked) | MIT |
| [highlight.js](https://github.com/highlightjs/highlight.js) | BSD-3-Clause |
| [React](https://github.com/facebook/react) | MIT |
| [Geist and Geist Mono](https://github.com/vercel/geist-font) | [OFL-1.1](licenses/Geist-OFL.txt), [OFL-1.1](licenses/GeistMono-OFL.txt) |
| [Mona Sans](https://github.com/github/mona-sans), only in the landing page | [OFL-1.1](licenses/MonaSans-OFL.txt) |
| Moon maps in `src/moon.jpg` and `src/moon-disc.webp`: [CGI Moon Kit](https://science.nasa.gov/svs/cgi-moon-kit/), NASA's Scientific Visualization Studio | Public domain |
| `src/sounds/rain.m4a`: [Rain against the window](https://commons.wikimedia.org/wiki/File:Rain_against_the_window.ogg) by cori, PDSounds | Public domain |
| `src/sounds/cafe.m4a`: [Restaurant ambience](https://commons.wikimedia.org/wiki/File:Restaurant_ambience.ogg) by stephan, PDSounds | Public domain |

The fonts are embedded in the built app. If you distribute a build, include the notices of every dependency,
transitive ones too. To list them:

```sh
pnpm licenses list --prod
cargo metadata --manifest-path src-tauri/Cargo.toml --format-version 1
```

Lyrics come from [LRCLIB](https://lrclib.net). Weather data by [Open-Meteo.com](https://open-meteo.com), licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Neither is asked for anything until you turn it on.

Claude Code, opencode, Spotify and the Vercel CLI are not included. Cais only talks to the copies installed on your Mac, and is not affiliated
with Anthropic, opencode, Spotify or Vercel.
