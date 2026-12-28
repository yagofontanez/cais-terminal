//! The free services Cais asks for things: LRCLIB for lyrics and Open-Meteo for the weather, only after the user
//! turned them on, and Spotify's public pages for the links the user adds. None takes a login or a key.
use crate::system;
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::HashMap,
    process::Command,
    sync::{Mutex, OnceLock},
};

/// None when the service says there is nothing there.
fn get(url: &str, query: &[(&str, &str)]) -> Result<Option<Value>, String> {
    page(url, query)?.map(|body| serde_json::from_str(&body).map_err(|e| e.to_string())).transpose()
}

/// For a value inside an address.
pub fn encode(text: &str) -> String {
    text.bytes().map(|b| if b.is_ascii_alphanumeric() { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

pub fn page(url: &str, query: &[(&str, &str)]) -> Result<Option<String>, String> {
    let mut cmd = Command::new(if cfg!(windows) { "curl.exe" } else { "/usr/bin/curl" });
    system::detach(&mut cmd);
    cmd.args(["-sS", "--proto", "=https", "-m", "10", "-A", "Cais", "-w", "\n%{http_code}"]);
    let query: Vec<String> = query.iter().map(|(key, value)| format!("{key}={}", encode(value))).collect();
    let url = if query.is_empty() { url.into() } else { format!("{url}?{}", query.join("&")) };
    let output = cmd.arg(url).output().map_err(|e| e.to_string())?;
    if !output.status.success() {
        return Err("Sem conexão com a internet.".into());
    }
    let text = String::from_utf8_lossy(&output.stdout);
    match text.rsplit_once('\n') {
        Some((body, "200")) => Ok(Some(body.to_string())),
        Some((_, "404")) => Ok(None),
        _ => Err("O serviço não respondeu.".into()),
    }
}

/// "Song - Remastered 2011" and "Song (feat. X)" are "Song" for who wrote down the lyrics.
fn bare(title: &str) -> &str {
    let end = [" - ", " (", " ["].iter().filter_map(|mark| title.find(mark)).filter(|at| *at > 0).min();
    title[..end.unwrap_or(title.len())].trim()
}

/// Lines with their times, in the LRC format, or null when nobody timed them.
#[tauri::command(async)]
pub fn lyrics(title: String, artist: String, duration_ms: u64) -> Result<Option<String>, String> {
    static KNOWN: OnceLock<Mutex<HashMap<(String, String, u64), Option<String>>>> = OnceLock::new();
    let known = KNOWN.get_or_init(Mutex::default);
    let key = (title.clone(), artist.clone(), duration_ms);
    if let Some(found) = known.lock().unwrap().get(&key) {
        return Ok(found.clone());
    }
    let seconds = (duration_ms / 1000).to_string();
    let mut found = None;
    for (name, exact) in [(title.as_str(), true), (bare(&title), false)] {
        let mut query = vec![("artist_name", artist.as_str()), ("track_name", name)];
        // Another recording has other times
        query.extend(exact.then_some(("duration", seconds.as_str())));
        let Some(song) = get("https://lrclib.net/api/get", &query)? else { continue };
        let close = song["duration"].as_f64().is_some_and(|d| (d - duration_ms as f64 / 1000.0).abs() < 4.0);
        found = song["syncedLyrics"].as_str().filter(|l| close && !l.is_empty()).map(str::to_string);
        if found.is_some() {
            break;
        }
    }
    known.lock().unwrap().insert(key, found.clone());
    Ok(found)
}

#[derive(Serialize)]
pub struct City {
    name: String,
    /// State and country, to tell cities with the same name apart.
    region: String,
    latitude: f64,
    longitude: f64,
}

#[tauri::command(async)]
pub fn cities(name: String) -> Result<Vec<City>, String> {
    let query = [("name", name.as_str()), ("count", "6"), ("language", "pt"), ("format", "json")];
    let found = get("https://geocoding-api.open-meteo.com/v1/search", &query)?.unwrap_or_default();
    // Enough for the weather, and not an address
    let near = |v: &Value| v.as_f64().map(|n| (n * 100.0).round() / 100.0);
    Ok(found["results"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|c| {
            let region: Vec<&str> = ["admin1", "country"].iter().filter_map(|k| c[k].as_str()).collect();
            Some(City { name: c["name"].as_str()?.into(), region: region.join(", "), latitude: near(&c["latitude"])?, longitude: near(&c["longitude"])? })
        })
        .collect())
}

#[derive(Serialize)]
pub struct Weather {
    temperature: f64,
    /// Millimeters in the last 15 minutes.
    rain: f64,
    /// 0 to 1.
    clouds: f64,
    /// WMO weather code.
    code: u64,
    /// Seconds since 1970.
    sunrise: u64,
    sunset: u64,
}

#[tauri::command(async)]
pub fn weather(latitude: f64, longitude: f64) -> Result<Weather, String> {
    let (latitude, longitude) = (latitude.to_string(), longitude.to_string());
    let query = [
        ("latitude", latitude.as_str()),
        ("longitude", &longitude),
        ("current", "temperature_2m,precipitation,cloud_cover,weather_code"),
        ("daily", "sunrise,sunset"),
        ("timezone", "auto"),
        ("forecast_days", "1"),
        ("timeformat", "unixtime"),
    ];
    let found = get("https://api.open-meteo.com/v1/forecast", &query)?.ok_or("O serviço não respondeu.")?;
    let now = |key: &str| found["current"][key].as_f64();
    Ok(Weather {
        temperature: now("temperature_2m").ok_or("O serviço não respondeu.")?,
        rain: now("precipitation").unwrap_or(0.0),
        clouds: now("cloud_cover").unwrap_or(0.0) / 100.0,
        code: found["current"]["weather_code"].as_u64().unwrap_or(0),
        sunrise: found["daily"]["sunrise"][0].as_u64().unwrap_or(0),
        sunset: found["daily"]["sunset"][0].as_u64().unwrap_or(0),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_of_a_song_are_the_same_song() {
        assert_eq!(bare("Hey Jude - Remastered 2015"), "Hey Jude");
        assert_eq!(bare("Closer (feat. Halsey)"), "Closer");
        assert_eq!(bare("(I Can't Get No) Satisfaction"), "(I Can't Get No) Satisfaction");
        assert_eq!(bare("Construção"), "Construção");
    }
}
