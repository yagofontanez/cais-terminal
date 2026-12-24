//! Controls the Spotify app through AppleScript: no login, API key or Premium needed.
use serde::Serialize;
use std::process::Command;

#[derive(Serialize, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Playback {
    /// playing, paused, stopped, closed, not-installed, permission or error
    status: String,
    title: String,
    artist: String,
    artwork: String,
    duration_ms: u64,
    position_ms: u64,
}

const APP: &str = "com.spotify.client";
const SEPARATOR: char = '\u{1f}';

// Checking "is running" first matters: a plain `tell` would launch Spotify on every poll.
const STATE: &str = r#"
if application id "com.spotify.client" is not running then return "closed"
set sep to character id 31
with timeout of 3 seconds
  tell application id "com.spotify.client"
    set s to player state as string
    if s is "stopped" then return s
    set t to current track
    set d to duration of t
    set p to (player position * 1000) as integer
    return s & sep & (name of t) & sep & (artist of t) & sep & (artwork url of t) & sep & d & sep & p
  end tell
end timeout"#;

fn failure(stderr: &str) -> &'static str {
    if stderr.contains("-1743") {
        "permission"
    } else if stderr.contains("-1728") || stderr.contains("-10814") {
        "not-installed"
    } else {
        "error"
    }
}

fn parse(output: &str) -> Playback {
    let mut parts = output.trim_end_matches('\n').split(SEPARATOR);
    let mut next = || parts.next().unwrap_or("").to_string();
    Playback {
        status: next(),
        title: next(),
        artist: next(),
        artwork: Some(next()).filter(|u| u.starts_with("https://")).unwrap_or_default(),
        duration_ms: next().parse().unwrap_or(0),
        position_ms: next().parse().unwrap_or(0),
    }
}

fn script(source: &str) -> Result<String, &'static str> {
    let out = Command::new("/usr/bin/osascript")
        .args(["-e", source])
        .output()
        .map_err(|_| "error")?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        Err(failure(&String::from_utf8_lossy(&out.stderr)))
    }
}

#[tauri::command(async)]
pub fn spotify_state() -> Playback {
    match script(STATE) {
        Ok(output) => parse(&output),
        Err(status) => Playback { status: status.into(), ..Default::default() },
    }
}

#[tauri::command(async)]
pub fn spotify_send(command: String) -> Result<(), String> {
    let verb = match command.as_str() {
        "open" => {
            let opened = Command::new("/usr/bin/open").args(["-b", APP]).status();
            return opened.map(|_| ()).map_err(|e| e.to_string());
        }
        "playpause" => "playpause",
        "next" => "next track",
        "previous" => "previous track",
        _ => return Err("comando desconhecido".into()),
    };
    script(&format!(
        "if application id \"{APP}\" is running then\nwith timeout of 3 seconds\ntell application id \"{APP}\" to {verb}\nend timeout\nend if"
    ))
    .map(|_| ())
    .map_err(Into::into)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_a_track() {
        let p = parse("playing\u{1f}Construção\u{1f}Chico Buarque\u{1f}https://i.scdn.co/image/x\u{1f}383000\u{1f}1500\n");
        assert_eq!((p.status.as_str(), p.title.as_str()), ("playing", "Construção"));
        assert_eq!((p.duration_ms, p.position_ms), (383000, 1500));
        assert_eq!(parse("closed\n").status, "closed");
    }

    #[test]
    fn recognizes_a_denied_permission() {
        assert_eq!(failure("execution error: Not authorized (-1743)"), "permission");
    }
}
