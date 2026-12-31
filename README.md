# Cais

[Português](README.pt-BR.md)

A macOS and Windows terminal for working on many projects in one window, with Claude Code and opencode built in.

![Cais start screen](docs/home.jpg)

- Every project keeps its own tabs, splits and conversations, and they come back when you reopen the app
- Start each conversation with Claude Code or opencode
- The sidebar shows which conversation is working, waiting for you or done
- Conversations are drawn by Cais: readable answers, diffs, and permissions and questions you answer with a click
- Attach images, PDFs and other files: drag them in, paste them or use the clip button
- Review what changed, accept or discard each part, then commit and push without leaving the app
- See your local site next to the conversation and send a picture of it to the agent
- The same site on a phone, a tablet and a computer, side by side and scrolling together
- Point at something on that site and say what to change: the agent gets the element, a picture and, when it can be found, the file
- Draw over that site, with arrows, boxes and notes such as "this goes here", and the agent turns the drawing into code
- Call a difficult client, in a hurry, a grandmother or a suspicious one, who reads the site and complains out loud
- The project's database next to the conversation, only to read: look at the tables, or ask "which orders failed today?" in plain words
- Each project has its own sky: Saturn, the Moon, Jupiter or a black hole, drawn live in its color
- Open conversations run along the rings, and each finished one leaves a star: every project draws its own constellation
- The galaxy: zoom out and every project is a planet, larger the more you use it; click one to fly to it
- The city of the code: land on the planet and the project is a city, with folders as districts and files as buildings, taller the bigger they are; lights show where an agent is working, and a click opens the file
- A report of what was done: your commits and conversations of a period become a text without technical terms, ready to send
- The agents' radio: a voice says who finished or needs you, and you answer by voice without looking
- Hold the right ⌥ key and speak: your words become the message, recognized on your Mac
- Line up the next messages while the agent works
- Keep several Claude accounts signed in, one for each project if you want, and move a conversation from one to another, with everything already said
- Let several agents work at once, each in its own copy of the project, then review and join or discard each copy
- Missions: leave a list of tasks and agents work through it on their own, overnight if you want, within a cost limit
- See the project's Vercel deployments, and send the log of a failed one to the agent
- The menu bar shows who is working or waiting, and lets you answer permissions from there
- See what each conversation and project cost
- Type `/` for the agent's commands, skills and plugins; `/usage` and `/context` answer with bars instead of loose text
- Eight themes, light and dark, and a color for each project
- Spotify player that works with free accounts: your playlists, their songs, shuffle, repeat, seek and volume
- Lyrics passing over the eclipse
- The eclipse can pulse to the beat of what Spotify is playing
- Rain, café or noise in the background, quieter while music plays
- The Moon in today's phase, in projects that have it, and your city's weather in the sky
- Your next meeting at the top, with a button to join the call

The interface is in Brazilian Portuguese for now.

## Build

You need macOS, [Rust](https://rustup.rs), Node.js and pnpm. [Claude Code](https://code.claude.com/docs) and
[opencode](https://opencode.ai) are optional.

```sh
git clone https://github.com/yagofontanez/cais-terminal.git
cd cais-terminal
pnpm install
pnpm app:build   # src-tauri/target/release/bundle/macos/Cais.app
```

On Windows you need Rust, Node.js, pnpm and the "Desktop development with C++" workload of Visual Studio. The last
command is another:

```sh
pnpm app:build:windows   # src-tauri/target/release/bundle/nsis/Cais_0.1.0_x64-setup.exe
```

On Windows terminals open in PowerShell, and Spotify, dictation, the eclipse following the music and the next meeting
are not available; the agents' radio speaks but takes no spoken answers. Separate copies of a project start without `node_modules`, so install the dependencies in them.

On macOS, drag `Cais.app` to Applications. There are no prebuilt downloads yet.

To update, run `git pull && pnpm app:build`. The installed app notices the new build and shows an Atualizar button
that swaps it in and reopens. If you move the repository, install by hand once.

## Shortcuts

On Windows, ⌘ with a letter is Ctrl+Shift, and with anything else it is Ctrl. Splitting down is Ctrl+Shift+S.

| Key | Action |
| --- | --- |
| ⌘P | Find a project or action |
| ⌘O | Open a folder |
| ⌘1 to ⌘9 | Go to a project |
| ⌘N | Project start screen: begin a conversation, or run a command with `!` |
| ⌘Y | Earlier conversations in the project |
| ⌘J | Go to the conversation that needs you |
| ⌘G | Review changes and commit |
| ⌘E | Site preview |
| ⌘I | Missions |
| ⌘R, or pinch on the start screen | Galaxy; Esc goes back |
| ⌘., or pinch in on the start screen | City of the code; Esc goes back |
| ⌘U | Usage and cost |
| ⌘↵ | Send now instead of queuing, while the agent works |
| Hold right ⌥ | Dictate the message, or answer the radio; Esc cancels |
| ⌘L | Music: playlists, songs and volume |
| ⌘T | New terminal |
| ⌘D, ⇧⌘D | Split right, down |
| ⌥⌘ arrows | Move between splits |
| ⌃Tab | Next tab |
| ⌘W | Close |
| ⌘F, ⌘K | Find, clear |
| ⌘↑, ⌘↓ | Previous, next command in the terminal |
| ⌘, | Appearance: theme and project color |
| ⌘B | Show or hide the sidebar |
| ⌘+, ⌘-, ⌘0 | Text size |

Right-click a project in the sidebar to rename, recolor, reorder or remove it.

## Themes

![The eight themes](docs/themes.png)

Eclipse, Abissal, Mata, Vinho and Breu are dark. Dia, Areia and Neblina are light. Automático follows macOS.
Claude opens with the light or dark theme that fits the background; a conversation that is already open keeps its own
until you reopen it.

Saturn, Jupiter and the black hole are computed in the shader, so they are sharp at any size. The Moon is real: NASA's photo and elevation maps on a sphere, lit in today's phase.

To add a theme, add an entry to `THEMES` in `src/theme.ts`. The tests check that its text is readable.

![Split terminals in a light theme](docs/terminal.jpg)

## How it works

Rust (Tauri 2, portable-pty) runs the processes. React and xterm.js draw the interface.

Each Claude tab runs `claude` in the project folder with its own conversation ID, resumed with `--resume` when the app
reopens. It runs without a terminal and exchanges JSON messages with Cais, which draws the conversation. The button in the header moves the same
conversation to Claude's own terminal interface and back; there, its status comes from hooks passed with `--settings`.
Cais never changes your Claude settings, and asks before running Claude in a folder it does not trust yet.

Each extra Claude account is a folder in `~/.cais/accounts` with a login of its own, used through `CLAUDE_CONFIG_DIR`; Claude
Code itself signs in and keeps the login. Conversations, skills, plugins and settings are links to the ones in `~/.claude`, so
every account sees the same. On Windows, single files such as `settings.json` are copied when a conversation starts. Nothing
switches by itself: each project remembers the account chosen on its start screen, the others use the default one, and you pick the account in the message box, in `⌘P`, or in the card that appears when the limit runs out. The
first message after a switch reads the whole conversation again, so it uses more of the new account's limit. claude.ai connectors and the
sign-ins of remote MCP servers belong to each account. Limits shown are the last ones Claude Code saved.

opencode tabs run `opencode acp`, which speaks the [Agent Client Protocol](https://agentclientprotocol.com). Models, agents
and permissions come from your opencode configuration; by default opencode edits files and runs commands without asking.
In its own terminal interface, opencode does not report whether it is working or waiting.

In zsh terminals, each command is drawn as a block with its result, how long it took and buttons to copy the output or type
the command again. Cais loads `src-tauri/shell/zshenv`, which runs your own configuration and then marks where commands begin
and end; no file of yours is changed. Your prompt stays on the line being typed and shrinks to `❯` once the command runs.
Cais also sets softer colors for `eza`, unless `EZA_COLORS` is already set.

Accepting a change in the review panel stages it in git, so it is the same as `git add -p`. With nothing accepted, the commit
takes everything. Commits made in the panel have you as the only author: `Co-authored-by` lines are removed. What you
discard can be brought back until you quit the app. The agent can write the commit message.

A separate copy is a [git worktree](https://git-scm.com/docs/git-worktree) in `~/.cais/worktrees`, on a branch of its own that
starts at your last commit. Ignored `node_modules` and `.env` files come along. Joining is a merge into the branch the
project is on; when both sides changed the same lines, the conflict is solved in the copy, never in your project. Closing a copy
that still has work keeps it on the start screen. Claude's conversation continues in the project once its copy is gone;
opencode's does not.

Each mission runs in a separate copy, and nothing is joined, pushed or deployed until you review it. The cost limit is shared
among the missions. Claude is stopped by its own `--max-budget-usd`; opencode is stopped by Cais when it reaches its part. The
last step can go slightly over. A mission that uses up its part goes back to the list and continues if there is money left. With
Automático, Claude decides which commands are safe to run; with Só edições, it only edits files and waits for you on the rest.
opencode follows its own permissions. If your plan's limit runs out, the missions wait for it to return, or stop if that takes
more than 12 hours. The computer stays awake while agents work, but closing the lid still puts it to sleep, and quitting Cais stops the missions.

Deployments are read with the [Vercel CLI](https://vercel.com/docs/cli) you are already signed in to, in projects linked with
`vercel link`. Cais only reads them.

The preview finds servers started from inside the project's folder. The page runs in a web view of its own, with no access
to Cais. When you point at an element, Cais reads it from the page, and looks for its source file in what React, Vue, Svelte and
Astro leave there in development. Without that, the agent gets the element and the picture.

A drawing goes to the agent as a picture, with the elements under each mark. After the first mark the page stays still.

The difficult client reads the page that is open and never clicks or fills in anything. Its text goes to your agent (with Claude, to
Haiku), without what was typed in the fields. On three screens they look at the phone. While the microphone is in use, they only write.

When a script of the page breaks, the preview shows the error and offers to ask for a fix. On a Mac, with the keyboard in the site, ⌘R reloads,
⌘[ and ⌘] go back and forward, and Cais's main shortcuts still work.

On three screens, each is the site in a window 390, 820 and 1280 wide, made smaller to fit. They follow the one you are using:
its scroll and its address, within the same site. Clicks and what you type are not repeated, so nothing is sent three times. They
show the layout for each size, not the browser of a real phone.

The database is found in the project's `.env` files: a `postgres://` address, or a Supabase project with a `SUPABASE_ACCESS_TOKEN`.
Cais connects only after you say so, and the key stays in the file. It cannot write: on Supabase the questions run as a user that
can only read, and on Postgres in a read-only transaction that is always undone, with a limit of 15 seconds. To turn a question into
a query, the agent gets the question and the names, types and notes of the tables and columns, and at times the options of a column, such
as the kinds of status. It does not get the rows, unless you attach them to the conversation.

The stars are the project's conversation history, up to 150 from each agent. Click one to open it again.

Costs come from the agents' own counts, at the API's list prices. With a subscription they are an estimate, not a charge.

Projects and tabs are saved in `~/Library/Application Support/dev.cais.terminal/state.json`.

The player controls the Spotify app through AppleScript, with no login or API key. macOS asks for the Automation
permission the first time. Spotify does not list your playlists without a login, so you paste their links once: name, cover
and up to 100 songs come from the public page of each link. Private playlists get a name from you.

Dictation uses the speech recognition built into macOS, in Brazilian Portuguese and only on your Mac: no audio is sent
anywhere. macOS asks for the Microphone and Speech Recognition permissions the first time.

The radio speaks with the voice of macOS and listens like dictation, all on your Mac. It is off until you turn it on in Ambiente,
stays silent while the microphone is in use, and lowers Spotify while it talks. Only short commands without danger and edits to
project files can be allowed by voice, with a clear yes; for the rest it asks you to look. Your message is read back before it is sent.

With the eclipse following the music, Cais listens to the sound of the Spotify app and nothing else, only while the start
screen is visible and music is playing. The sound becomes two numbers, beat and loudness, and is never recorded. It needs
macOS 14.2 and the System Audio Recording permission. It is off until you turn it on in Ambiente.

Meetings come from the Calendar app, with any account you added to macOS, and stay on your Mac. The phase of the Moon is
calculated. Lyrics and weather use the internet, only once you turn them on: lyrics send the name of the song to
[LRCLIB](https://lrclib.net), and the weather sends your search and the city you pick to [Open-Meteo](https://open-meteo.com).

| Path | What it does |
| --- | --- |
| `src-tauri/src/pty.rs` | Processes, output flow, status and notifications |
| `src-tauri/src/chat.rs`, `src/chat.ts` | Conversations: the agent process and Claude's messages |
| `src-tauri/src/opencode.rs`, `src/opencode.ts` | The same for opencode |
| `src/Conversation.tsx`, `src/Composer.tsx`, `src/attachments.ts` | How a conversation looks, writing, attachments |
| `src/output.ts`, `src/OutputCard.tsx` | What commands such as `/usage` answer |
| `src-tauri/src/claude.rs` | Hooks, history and slash commands |
| `src-tauri/src/accounts.rs`, `src/accounts.ts`, `src/AccountsDialog.tsx` | Several Claude accounts |
| `src-tauri/src/git.rs`, `src/ReviewPanel.tsx` | Review, commit and push |
| `src-tauri/src/work.rs` | Copies of the project: create, join, discard |
| `src/missions.ts`, `src/MissionsDialog.tsx`, `src-tauri/src/awake.rs` | Missions, and keeping the computer awake |
| `src-tauri/src/vercel.rs`, `src/deploys.ts`, `src/DeploysDialog.tsx` | Vercel deployments |
| `src-tauri/src/preview.rs`, `src/PreviewPanel.tsx` | Site preview |
| `src-tauri/src/screens.js` | Keeps the screens of the preview together |
| `src-tauri/src/draw.js`, `src/draw.ts`, `src/DrawBar.tsx` | Drawing over the site |
| `src-tauri/src/client.rs`, `src-tauri/src/client.js`, `src/client.ts`, `src/ClientBar.tsx` | The difficult client |
| `src-tauri/src/element.js`, `src-tauri/src/errors.js` | What the preview's scripts know about elements, and the page's errors |
| `src-tauri/src/db.rs`, `src/data.ts`, `src/DataPanel.tsx` | The project's database |
| `src-tauri/src/point.js`, `src/point.ts` | Pointing at an element of the site |
| `src/stars.ts`, `src/Heavens.tsx` | Conversations in orbit and constellations |
| `src/galaxy.ts`, `src/GalaxyView.tsx` | The galaxy: where each planet goes and its size |
| `src/town.ts`, `src/skyline.ts`, `src/TownView.tsx`, `src-tauri/src/town.rs` | The city of the code: its plan, how it is drawn, clicks and files |
| `src/report.ts`, `src/period.ts`, `src/ReportDialog.tsx`, `src-tauri/src/report.rs` | The report of what was done |
| `src-tauri/src/radio.rs`, `src/onair.ts`, `src/spoken.ts`, `src/RadioBar.tsx` | The agents' radio |
| `src-tauri/src/tray.rs`, `src/tray.ts` | Menu bar |
| `src-tauri/src/usage.rs`, `src/UsageDialog.tsx` | Usage and cost |
| `src-tauri/src/spotify.rs`, `src/useSpotify.ts`, `src/MusicDialog.tsx` | Spotify and the music window |
| `src-tauri/src/update.rs` | In-app update |
| `src-tauri/src/voice.rs`, `src/voice.ts`, `src/Dictation.tsx` | Dictation |
| `src-tauri/src/music.rs`, `src/pulse.ts` | The beat of the music, for the eclipse |
| `src-tauri/src/agenda.rs`, `src/agenda.ts` | Next meeting |
| `src-tauri/src/web.rs`, `src/sky.ts`, `src/lyrics.ts`, `src/Verse.tsx` | Weather, Moon and lyrics |
| `src/sounds.ts`, `src/Ambient.tsx` | Background sounds and the Ambiente window |
| `src/store.ts` | State and actions |
| `src/layout.ts`, `src/term.ts` | Splits, xterm sessions |
| `src/theme.ts`, `src/eclipse.ts`, `src/styles.css` | Themes, the live background, styles |
| `src-tauri/moon.py` | Prepares the Moon textures from NASA's maps |
| `site/` | The landing page, in Astro, with the sky and the city of `src/`. To open it: `cd site && pnpm install && pnpm dev` |

## Development

```sh
pnpm app         # development app, with its own data
pnpm test && (cd src-tauri && cargo test)
```

## Credits

The look is inspired by [T3 Code](https://github.com/pingdotgg/t3code). Cais is a separate project, not affiliated with it.

## License

[MIT](LICENSE). Dependencies and fonts are listed in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
