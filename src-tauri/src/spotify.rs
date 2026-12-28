//! Controls the Spotify app through AppleScript: no login, API key or Premium needed.
use serde::Serialize;
use serde_json::Value;
use std::{process::Command, thread, time::Duration};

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
    uri: String,
    /// From 0 to 100.
    volume: u8,
    shuffling: bool,
    repeating: bool,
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
    return s & sep & (name of t) & sep & (artist of t) & sep & (artwork url of t) & sep & d & sep & p & sep & (id of t) & sep & (sound volume as integer) & sep & shuffling & sep & repeating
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
        uri: next(),
        volume: next().parse().unwrap_or(0),
        shuffling: next() == "true",
        repeating: next() == "true",
    }
}

/// The player is driven by AppleScript, so there is none outside macOS.
#[cfg(not(target_os = "macos"))]
fn script(_: &str) -> Result<String, &'static str> {
    Err("not-installed")
}

#[cfg(target_os = "macos")]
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
pub fn spotify_send(command: String, value: Option<f64>) -> Result<(), String> {
    let value = value.filter(|v| v.is_finite()).unwrap_or(0.0).max(0.0);
    let verb = match command.as_str() {
        "open" => {
            let opened = Command::new("/usr/bin/open").args(["-b", APP]).status();
            return opened.map(|_| ()).map_err(|e| e.to_string());
        }
        "playpause" => "playpause".into(),
        "next" => "next track".into(),
        "previous" => "previous track".into(),
        "volume" => format!("set sound volume to {}", value.min(100.0).round()),
        // Whole seconds, because a decimal point is a comma in some languages of macOS
        "seek" => format!("set player position to {}", (value / 1000.0).round()),
        "shuffle" => format!("set shuffling to {}", value > 0.0),
        "repeat" => format!("set repeating to {}", value > 0.0),
        _ => return Err("comando desconhecido".into()),
    };
    script(&format!(
        "if application id \"{APP}\" is running then\nwith timeout of 3 seconds\ntell application id \"{APP}\" to {verb}\nend timeout\nend if"
    ))
    .map(|_| ())
    .map_err(Into::into)
}

/// What Spotify can play, like spotify:playlist:37i9dQZF1DX4sWSpwq3LiO. Anything else could change the script.
fn split(uri: &str) -> Option<(&str, &str)> {
    let (kind, id) = uri.strip_prefix("spotify:")?.split_once(':')?;
    let known = ["playlist", "album", "artist", "track", "show", "episode"].contains(&kind);
    (known && !id.is_empty() && id.bytes().all(|b| b.is_ascii_alphanumeric())).then_some((kind, id))
}

/// Plays a playlist, album or artist, or one song inside it. Opens Spotify behind Cais when it is closed.
#[tauri::command(async)]
pub fn spotify_play(uri: String, context: Option<String>) -> Result<(), String> {
    if split(&uri).is_none() || context.as_deref().is_some_and(|c| split(c).is_none()) {
        return Err("O Spotify não reconhece esse link.".into());
    }
    let place = context.map(|c| format!(" in context \"{c}\"")).unwrap_or_default();
    let running = || script(&format!("application id \"{APP}\" is running")).is_ok_and(|s| s.trim() == "true");
    if !running() {
        let opened = Command::new("/usr/bin/open").args(["-g", "-b", APP]).status();
        if !opened.is_ok_and(|s| s.success()) {
            return Err("Não consegui abrir o Spotify.".into());
        }
        // It answers scripts before it is ready to play
        for _ in 0..30 {
            thread::sleep(Duration::from_millis(500));
            if running() {
                break;
            }
        }
        thread::sleep(Duration::from_secs(3));
    }
    script(&format!(
        "with timeout of 10 seconds\ntell application id \"{APP}\" to play track \"{uri}\"{place}\nend timeout"
    ))
    .map(|_| ())
    .map_err(|status| match status {
        "permission" => "Libere o Spotify para o Cais em Ajustes, Privacidade, Automação.".into(),
        "not-installed" => "O Spotify não está instalado.".into(),
        _ => "O Spotify não respondeu.".into(),
    })
}

/// Shows the results in Spotify, which does not let other apps search without a login.
#[tauri::command(async)]
pub fn spotify_search(text: String) -> Result<(), String> {
    let text: String = crate::web::encode(&text);
    Command::new("/usr/bin/open").args(["-b", APP, &format!("spotify:search:{text}")]).status().map(|_| ()).map_err(|e| e.to_string())
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Song {
    uri: String,
    title: String,
    artist: String,
    duration_ms: u64,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Collection {
    uri: String,
    name: String,
    by: String,
    artwork: String,
    /// The first 100 at most: Spotify shows no more than that.
    songs: Vec<Song>,
}

/// The page Spotify makes for other sites carries what it shows as JSON.
fn read(uri: &str, html: &str) -> Option<Collection> {
    let data = html.split_once("id=\"__NEXT_DATA__\"")?.1.split_once('>')?.1.split_once("</script>")?.0;
    let data: Value = serde_json::from_str(data).ok()?;
    let entity = &data["props"]["pageProps"]["state"]["data"]["entity"];
    let text = |v: &Value| v.as_str().unwrap_or_default().replace('\u{a0}', " ");
    let images = entity["visualIdentity"]["image"].as_array().into_iter().flatten();
    let artwork = images
        .min_by_key(|i| i["maxWidth"].as_i64().unwrap_or(0).abs_diff(300))
        .map(|i| &i["url"])
        .unwrap_or(&entity["coverArt"]["sources"][0]["url"]);
    let by = match entity["artists"].as_array() {
        Some(artists) => artists.iter().map(|a| text(&a["name"])).collect::<Vec<_>>().join(", "),
        None => text(&entity["subtitle"]),
    };
    Some(Collection {
        uri: uri.into(),
        name: entity["name"].as_str().filter(|n| !n.is_empty())?.into(),
        by: if entity["type"] == "artist" { "Artista".into() } else { by },
        artwork: Some(text(artwork)).filter(|u| u.starts_with("https://")).unwrap_or_default(),
        songs: entity["trackList"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|t| split(t["uri"].as_str().unwrap_or_default()).is_some())
            .map(|t| Song {
                uri: text(&t["uri"]),
                title: text(&t["title"]),
                artist: text(&t["subtitle"]),
                duration_ms: t["duration"].as_u64().unwrap_or(0),
            })
            .collect(),
    })
}

/// Name, cover and songs of a link, or null when it is private or does not exist.
#[tauri::command(async)]
pub fn spotify_look(uri: String) -> Result<Option<Collection>, String> {
    let (kind, id) = split(&uri).ok_or("O Spotify não reconhece esse link.")?;
    let html = crate::web::page(&format!("https://open.spotify.com/embed/{kind}/{id}"), &[])?;
    Ok(html.and_then(|html| read(&uri, &html)))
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
        let p = parse("paused\u{1f}A\u{1f}B\u{1f}\u{1f}1\u{1f}2\u{1f}spotify:track:x\u{1f}65\u{1f}true\u{1f}false\n");
        assert_eq!((p.uri.as_str(), p.volume, p.shuffling, p.repeating), ("spotify:track:x", 65, true, false));
    }

    #[test]
    fn only_plays_what_is_really_from_spotify() {
        assert_eq!(split("spotify:playlist:37i9dQ"), Some(("playlist", "37i9dQ")));
        for bad in ["spotify:playlist:", "spotify:playlist:a\" & quit", "spotify:user:x", "https://x.com", "spotify:track:a:b"] {
            assert_eq!(split(bad), None);
        }
    }

    #[test]
    fn reads_the_public_page() {
        let page = |entity: &str| format!(r#"<script id="__NEXT_DATA__" type="application/json">{{"props":{{"pageProps":{{"state":{{"data":{{"entity":{entity}}}}}}}}}}}</script>"#);
        let found = read("spotify:playlist:p", &page(r#"{"type":"playlist","name":"Foco","subtitle":"Ana","coverArt":{"sources":[{"url":"https://c/x"}]},
            "trackList":[{"uri":"spotify:track:a","title":"Um","subtitle":"X,\u00a0Y","duration":1000},{"uri":"spotify:local:b"}]}"#)).unwrap();
        assert_eq!((found.name.as_str(), found.by.as_str(), found.artwork.as_str()), ("Foco", "Ana", "https://c/x"));
        assert_eq!(found.songs, [Song { uri: "spotify:track:a".into(), title: "Um".into(), artist: "X, Y".into(), duration_ms: 1000 }]);
        let sizes = r#"{"name":"S","artists":[{"name":"Z"}],"visualIdentity":{"image":[{"url":"https://c/64","maxWidth":64},{"url":"https://c/300","maxWidth":300},{"url":"https://c/640","maxWidth":640}]}}"#;
        let song = read("spotify:track:t", &page(sizes)).unwrap();
        assert_eq!((song.by.as_str(), song.artwork.as_str()), ("Z", "https://c/300"));
        assert_eq!(read("spotify:playlist:p", &page("null")), None);
        assert_eq!(read("spotify:playlist:p", "<html>"), None);
    }

    #[test]
    fn recognizes_a_denied_permission() {
        assert_eq!(failure("execution error: Not authorized (-1743)"), "permission");
    }
}
