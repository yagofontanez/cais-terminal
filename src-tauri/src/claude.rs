use crate::system;
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    fs::{self, File},
    io::{BufRead, BufReader, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    process::Stdio,
    sync::mpsc,
    thread,
    time::{Duration, UNIX_EPOCH},
};

pub fn config_dir() -> PathBuf {
    std::env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from).unwrap_or_else(|| system::home().join(".claude"))
}

fn projects_dir() -> PathBuf {
    config_dir().join("projects")
}

/// Claude Code names each transcript folder after the working directory, with symlinks resolved.
fn encode(path: &str) -> String {
    let real = system::real(path).map_or_else(|_| path.to_string(), |p| p.to_string_lossy().into_owned());
    real.chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect()
}

pub fn transcript_path(cwd: &str, session: &str) -> PathBuf {
    projects_dir().join(encode(cwd)).join(format!("{session}.jsonl"))
}

/// Without a terminal Claude skips its "trust this folder?" question, so Cais asks it instead.
/// A folder inside a trusted one is trusted, as in Claude itself. It writes C:/a even on Windows.
#[tauri::command(async)]
pub fn claude_trusts(cwd: String) -> bool {
    trusts(&own_config(), &cwd)
}

/// What Claude remembers between conversations. Null when there is nothing to read.
pub fn own_config() -> Value {
    let dir = std::env::var_os("CLAUDE_CONFIG_DIR").map_or_else(system::home, PathBuf::from);
    fs::read(dir.join(".claude.json")).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
}

/// Claude in Chrome turned on for every conversation, in `/chrome`. Without a terminal Claude skips
/// that choice too, and only takes it from `--chrome`.
pub fn uses_chrome() -> bool {
    own_config()["claudeInChromeDefaultEnabled"] == true
}

fn trusts(config: &Value, cwd: &str) -> bool {
    Path::new(cwd)
        .ancestors()
        .any(|dir| config["projects"][dir.to_string_lossy().replace('\\', "/")]["hasTrustDialogAccepted"] == true)
}

/// Set by a running Claude session; Cais may have been started from inside one.
pub const LEAKED_ENV: [&str; 8] = [
    "CLAUDECODE",
    "CLAUDE_CODE_ENTRYPOINT",
    "CLAUDE_CODE_SESSION_ID",
    "CLAUDE_CODE_CHILD_SESSION",
    "CLAUDE_CODE_SSE_PORT",
    "CLAUDE_CODE_EXECPATH",
    "CLAUDE_EFFORT",
    "NO_COLOR",
];

/// Once a transcript has entries its id is taken: `--session-id` fails and `--resume` works,
/// even if all that ran was a slash command.
pub fn can_resume(cwd: &str, session: &str) -> bool {
    read_ends(&transcript_path(cwd, session)).is_some_and(|(head, tail)| has_entries(&head) || title(&head, &tail).is_some())
}

fn has_entries(head: &str) -> bool {
    head.contains("\"parentUuid\":")
}

#[derive(Serialize, Debug, PartialEq)]
pub struct SlashCommand {
    name: String,
    description: String,
    hint: String,
}

fn parse_commands(line: &str) -> Option<Vec<SlashCommand>> {
    let message: Value = serde_json::from_str(line).ok()?;
    let text = |v: &Value| v.as_str().unwrap_or("").to_string();
    Some(
        message["response"]["response"]["commands"]
            .as_array()?
            .iter()
            .map(|c| SlashCommand {
                name: text(&c["name"]),
                description: text(&c["description"]),
                hint: text(&c["argumentHint"]),
            })
            .filter(|c| !c.name.is_empty() && !c.name.starts_with("__"))
            .collect(),
    )
}

/// Asks Claude Code which commands, skills and plugins this folder has. No message is sent
/// to the model, and hooks and MCP servers stay off.
#[tauri::command(async)]
pub fn claude_commands(path: String) -> Result<Vec<SlashCommand>, String> {
    let mut cmd = system::agent(
        "claude",
        &[
            "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
            "--strict-mcp-config", "--no-session-persistence", "--settings", r#"{"disableAllHooks":true}"#,
        ],
        &system::Env::default(),
    );
    cmd.current_dir(path)
    .stdin(Stdio::piped())
    .stdout(Stdio::piped())
    .stderr(Stdio::null());
    for key in LEAKED_ENV {
        cmd.env_remove(key);
    }
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    let mut input = child.stdin.take().ok_or("sem entrada")?;
    let output = child.stdout.take().ok_or("sem saída")?;
    let (send, receive) = mpsc::channel();
    thread::spawn(move || {
        let found = BufReader::new(output)
            .lines()
            .map_while(Result::ok)
            .find_map(|line| parse_commands(&line));
        let _ = send.send(found);
    });
    let asked = input.write_all(
        b"{\"type\":\"control_request\",\"request_id\":\"1\",\"request\":{\"subtype\":\"initialize\"}}\n",
    );
    let found = receive.recv_timeout(Duration::from_secs(20));
    let _ = child.kill();
    let _ = child.wait();
    asked.map_err(|e| e.to_string())?;
    found.ok().flatten().ok_or_else(|| "O Claude não respondeu".into())
}

/// Hooks that report what Claude is doing. They only write to the file named by
/// CAIS_STATUS, and `--settings` adds them on top of the user's own settings.
fn hook_settings() -> Value {
    let set = |status: &str| {
        json!([{ "hooks": [{ "type": "command", "command": format!("printf {status} > \"$CAIS_STATUS\"") }] }])
    };
    json!({ "hooks": {
        "SessionStart": [{ "hooks": [{
            "type": "command",
            "command": "cat > \"$CAIS_STATUS.session\"; printf idle > \"$CAIS_STATUS\""
        }] }],
        "UserPromptSubmit": set("working"),
        "PostToolUse": set("working"),
        "PermissionRequest": set("waiting"),
        "Notification": [
            { "matcher": "permission_prompt|elicitation_dialog", "hooks": [{ "type": "command", "command": "printf waiting > \"$CAIS_STATUS\"" }] },
            { "matcher": "idle_prompt", "hooks": [{ "type": "command", "command": "printf done > \"$CAIS_STATUS\"" }] }
        ],
        "Stop": set("done"),
        "SessionEnd": set("idle"),
    }})
}

/// Claude cannot tell what is behind it, so a theme for the wrong background is swapped for
/// its counterpart. The user's own settings file is only read.
pub fn settings(light: bool) -> Value {
    let mut settings = hook_settings();
    let chosen = fs::read_to_string(config_dir().join("settings.json"))
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| v["theme"].as_str().map(str::to_string));
    if let Some(theme) = matching_theme(chosen.as_deref(), light) {
        settings["theme"] = theme.into();
    }
    settings
}

/// None keeps whatever the user has.
fn matching_theme(chosen: Option<&str>, light: bool) -> Option<String> {
    let (wanted, other) = if light { ("light", "dark") } else { ("dark", "light") };
    match chosen {
        Some(theme) if theme.starts_with(wanted) => None,
        Some(theme) if theme.starts_with(other) => Some(theme.replacen(other, wanted, 1)),
        Some("auto") | None => Some(wanted.into()),
        Some(_) => None, // a custom theme
    }
}

#[derive(Serialize)]
pub struct Conversation {
    pub id: String,
    pub title: String,
    pub modified: u64,
}

impl Conversation {
    pub fn new(id: String, title: String, modified: u64) -> Self {
        Self { id, title, modified }
    }
}

const HEAD: u64 = 256 * 1024;
const TAIL: u64 = 128 * 1024;

/// Transcripts can be tens of megabytes; the title is always near one of the ends.
fn read_ends(path: &Path) -> Option<(String, String)> {
    let mut file = File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    let mut head = Vec::new();
    Read::by_ref(&mut file).take(HEAD).read_to_end(&mut head).ok()?;
    let mut tail = Vec::new();
    file.seek(SeekFrom::Start(len.saturating_sub(TAIL))).ok()?;
    file.take(TAIL).read_to_end(&mut tail).ok()?;
    Some((
        String::from_utf8_lossy(&head).into_owned(),
        String::from_utf8_lossy(&tail).into_owned(),
    ))
}

fn user_text(entry: &Value) -> Option<String> {
    if entry["type"] != "user" || entry["isMeta"] == true || entry["isSidechain"] == true {
        return None;
    }
    let content = &entry["message"]["content"];
    let text = content.as_str().or_else(|| {
        content
            .as_array()?
            .iter()
            .find(|part| part["type"] == "text")?["text"]
            .as_str()
    })?;
    let text = text.trim();
    // "<command-name>…" and similar are injected by the CLI
    (!text.is_empty() && !text.starts_with('<'))
        .then(|| text.lines().next().unwrap_or("").chars().take(120).collect())
}

fn title(head: &str, tail: &str) -> Option<String> {
    let parse = |line: &str| serde_json::from_str::<Value>(line).ok();
    let named = |key: &str| {
        tail.lines()
            .rev()
            .filter(|l| l.contains(key))
            .find_map(|l| parse(l)?[key].as_str().map(str::to_string))
    };
    named("customTitle")
        .or_else(|| named("aiTitle"))
        .or_else(|| head.lines().filter_map(parse).find_map(|e| user_text(&e)))
        .or_else(|| tail.lines().filter_map(parse).find_map(|e| user_text(&e)))
}

/// A conversation belongs to the folder it happened in. This gives a copy of it to another one.
pub fn adopt(from: &str, to: &str, session: &str) {
    if session.is_empty() || !session.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return;
    }
    let target = transcript_path(to, session);
    if let Some(folder) = target.parent().filter(|_| !target.exists()) {
        let _ = fs::create_dir_all(folder);
        let _ = fs::copy(transcript_path(from, session), &target);
    }
}

/// Transcripts of a folder and when they last changed, the newest first.
pub fn transcripts(path: &str) -> Vec<(u64, PathBuf)> {
    let mut files: Vec<(u64, PathBuf)> = fs::read_dir(projects_dir().join(encode(path)))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "jsonl"))
        .filter_map(|e| {
            let modified = e.metadata().ok()?.modified().ok()?;
            Some((modified.duration_since(UNIX_EPOCH).ok()?.as_secs(), e.path()))
        })
        .collect();
    files.sort_by(|a, b| b.0.cmp(&a.0));
    files
}

pub fn title_of(path: &Path) -> Option<String> {
    let (head, tail) = read_ends(path)?;
    title(&head, &tail)
}

#[tauri::command(async)]
pub fn claude_history(path: String) -> Vec<Conversation> {
    transcripts(&path)
        .into_iter()
        .take(150)
        .filter_map(|(modified, path)| {
            Some(Conversation { id: path.file_stem()?.to_string_lossy().into_owned(), title: title_of(&path)?, modified })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_like_claude() {
        assert_eq!(encode("/Users/a/meu_app.com"), "-Users-a-meu-app-com");
        #[cfg(target_os = "macos")]
        assert_eq!(encode("/tmp"), "-private-tmp");
        #[cfg(windows)]
        assert_eq!(encode(r"C:\Windows"), "C--Windows");
    }

    #[test]
    fn theme_follows_the_background() {
        assert_eq!(matching_theme(Some("dark-daltonized"), true).as_deref(), Some("light-daltonized"));
        assert_eq!(matching_theme(Some("dark-daltonized"), false), None);
        assert_eq!(matching_theme(None, true).as_deref(), Some("light"));
        assert_eq!(matching_theme(Some("custom:x"), true), None);
    }

    #[test]
    fn slash_only_sessions_can_be_resumed() {
        assert!(has_entries("{\"type\":\"mode\"}\n{\"parentUuid\":null,\"type\":\"system\"}"));
        assert!(!has_entries("{\"type\":\"mode\"}"));
    }

    #[test]
    fn reads_the_command_list() {
        assert_eq!(parse_commands("Bem-vindo ao zsh"), None);
        assert_eq!(parse_commands("{\"type\":\"system\"}"), None);
        let line = r#"{"type":"control_response","response":{"response":{"commands":[{"name":"model","description":"d","argumentHint":"[m]"},{"name":"__x"}]}}}"#;
        let expected = SlashCommand { name: "model".into(), description: "d".into(), hint: "[m]".into() };
        assert_eq!(parse_commands(line), Some(vec![expected]));
    }

    #[test]
    fn title_prefers_latest_generated_one() {
        let tail = "cut-off json}\n{\"type\":\"ai-title\",\"aiTitle\":\"velho\"}\n{\"type\":\"ai-title\",\"aiTitle\":\"novo\"}";
        assert_eq!(title("", tail).as_deref(), Some("novo"));
    }

    #[test]
    fn title_falls_back_to_first_real_message() {
        let head = "{\"type\":\"user\",\"message\":{\"content\":\"<command-name>/clear\"}}\n{\"type\":\"user\",\"message\":{\"content\":[{\"type\":\"text\",\"text\":\"arruma o login\\nagora\"}]}}";
        assert_eq!(title(head, head).as_deref(), Some("arruma o login"));
        assert_eq!(title("{\"type\":\"system\"}", ""), None);
    }

    #[test]
    fn trust_covers_what_is_inside_the_folder() {
        let config = json!({ "projects": {
            "/a/loja": { "hasTrustDialogAccepted": true },
            "/a/nova": { "hasTrustDialogAccepted": false },
        }});
        assert!(trusts(&config, "/a/loja"));
        assert!(trusts(&config, "/a/loja/src"));
        assert!(!trusts(&config, "/a/loja2"));
        assert!(!trusts(&config, "/a/nova"));
        assert!(!trusts(&json!({}), "/a"));
    }
}
