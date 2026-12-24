# Third-party licenses

Cais is MIT licensed (see [LICENSE](LICENSE)). It is built on these projects, which keep their own licenses.

| Project | License |
| --- | --- |
| [Tauri](https://github.com/tauri-apps/tauri) and its dialog, notification and opener plugins | MIT or Apache-2.0 |
| [objc2, block2](https://github.com/madsmtm/objc2) and their AppKit, Foundation and WebKit bindings | MIT |
| [portable-pty](https://github.com/wezterm/wezterm) | MIT |
| [serde](https://github.com/serde-rs/serde), [serde_json](https://github.com/serde-rs/json), [libc](https://github.com/rust-lang/libc) | MIT or Apache-2.0 |
| [xterm.js](https://github.com/xtermjs/xterm.js) and its addons | MIT |
| [marked](https://github.com/markedjs/marked) | MIT |
| [highlight.js](https://github.com/highlightjs/highlight.js) | BSD-3-Clause |
| [React](https://github.com/facebook/react) | MIT |
| [Geist and Geist Mono](https://github.com/vercel/geist-font) | [OFL-1.1](licenses/Geist-OFL.txt), [OFL-1.1](licenses/GeistMono-OFL.txt) |
| Moon maps in `src/moon.jpg` and `src/moon-disc.webp`: [CGI Moon Kit](https://science.nasa.gov/svs/cgi-moon-kit/), NASA's Scientific Visualization Studio | Public domain |

The fonts are embedded in the built app. If you distribute a build, include the notices of every dependency,
transitive ones too. To list them:

```sh
pnpm licenses list --prod
cargo metadata --manifest-path src-tauri/Cargo.toml --format-version 1
```

Claude Code, opencode and Spotify are not included. Cais only talks to the copies installed on your Mac, and is not affiliated
with Anthropic, opencode or Spotify.
