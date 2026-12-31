//! The project's site, shown next to the conversation. It runs in a web view of its own, on top of
//! the interface: a page there cannot talk to Cais, and pages that refuse to be framed still open.
//! Shown on several screens, it is one web view for each, the first being the one with the history.
#[cfg(target_os = "macos")]
#[path = "preview/macos.rs"]
mod view;
#[cfg(windows)]
#[path = "preview/windows.rs"]
mod view;

use crate::system;
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    io::{Read, Write},
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream},
    path::Path,
    process::Command,
    sync::Mutex,
    time::Duration,
};
use tauri::AppHandle;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Server {
    port: u16,
    /// The program listening, such as "node".
    process: String,
    /// It answers with a page, instead of data.
    page: bool,
}

/// Addresses and programs listening on this computer.
#[cfg(unix)]
fn listening() -> Vec<(u32, u16)> {
    let output = Command::new("/usr/sbin/lsof").args(["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpn"]).output();
    output.map(|o| parse_listening(&String::from_utf8_lossy(&o.stdout))).unwrap_or_default()
}

#[cfg(windows)]
fn listening() -> Vec<(u32, u16)> {
    let mut cmd = Command::new("netstat");
    system::detach(&mut cmd);
    let output = cmd.args(["-a", "-n", "-o"]).output();
    output.map(|o| parse_listening(&String::from_utf8_lossy(&o.stdout))).unwrap_or_default()
}

/// Reads `netstat -ano`. The name of the state is translated, but only who listens has nobody on
/// the other side.
#[cfg(windows)]
fn parse_listening(output: &str) -> Vec<(u32, u16)> {
    output
        .lines()
        .filter_map(|line| {
            let fields: Vec<&str> = line.split_whitespace().collect();
            let [protocol, local, remote, .., pid] = fields[..] else { return None };
            if protocol != "TCP" || !remote.ends_with(":0") {
                return None;
            }
            Some((pid.parse().ok()?, local.rsplit(':').next()?.parse().ok()?))
        })
        .collect()
}

/// Reads `lsof -F pcn`: a line per fact, each starting with a letter.
#[cfg(unix)]
fn parse_listening(output: &str) -> Vec<(u32, u16)> {
    let mut pid = 0;
    let mut found = Vec::new();
    for line in output.lines() {
        if let Some(p) = line.strip_prefix('p') {
            pid = p.parse().unwrap_or(0);
        } else if let Some(port) = line.strip_prefix('n').and_then(|n| n.rsplit(':').next()?.parse().ok()) {
            found.push((pid, port));
        }
    }
    found
}

/// Null when it does not speak HTTP.
fn answers_with_page(port: u16) -> Option<bool> {
    let ips = [IpAddr::V4(Ipv4Addr::LOCALHOST), IpAddr::V6(Ipv6Addr::LOCALHOST)];
    let mut stream = ips.iter().find_map(|ip| TcpStream::connect_timeout(&SocketAddr::new(*ip, port), Duration::from_millis(300)).ok())?;
    // A first request can make the server compile the page
    stream.set_read_timeout(Some(Duration::from_secs(4))).ok()?;
    write!(stream, "GET / HTTP/1.1\r\nHost: localhost:{port}\r\nAccept: text/html\r\nConnection: close\r\n\r\n").ok()?;
    let mut head = Vec::new();
    let mut buf = [0u8; 2048];
    while head.len() < 16 * 1024 && !head.windows(4).any(|w| w == b"\r\n\r\n") {
        match stream.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => head.extend(&buf[..n]),
        }
    }
    let head = String::from_utf8_lossy(&head).to_lowercase();
    let head = head.split("\r\n\r\n").next()?;
    head.starts_with("http/").then(|| head.contains("content-type: text/html") || head.contains("\r\nlocation:"))
}

/// Servers started from inside the project's folder, the ones with pages first.
#[tauri::command(async)]
pub fn preview_servers(path: String) -> Vec<Server> {
    // Asked once per server: each request shows up in its log
    static KNOWN: Mutex<Option<HashMap<(u32, u16), Option<bool>>>> = Mutex::new(None);
    let root = system::real(&path).unwrap_or_else(|_| path.into());
    let mut seen = HashSet::new();
    let mut found: Vec<Server> = listening()
        .into_iter()
        .filter(|(pid, port)| *pid != std::process::id() && seen.insert((*pid, *port)))
        .filter_map(|(pid, port)| {
            let (process, cwd) = system::process_info(pid);
            if !Path::new(&cwd?).starts_with(&root) {
                return None;
            }
            let known = KNOWN.lock().unwrap().get_or_insert_default().get(&(pid, port)).copied();
            let page = known.unwrap_or_else(|| {
                let page = answers_with_page(port);
                KNOWN.lock().unwrap().get_or_insert_default().insert((pid, port), page);
                page
            })?;
            Some(Server { port, process: process.unwrap_or_default(), page })
        })
        .collect();
    found.sort_by_key(|s| (!s.page, s.port));
    found.dedup_by_key(|s| s.port);
    found
}

#[derive(Deserialize, Clone, Copy)]
pub struct Area {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    /// Below 1, the page believes to be in a bigger window than the area it gets.
    #[serde(default = "whole")]
    zoom: f64,
}

fn whole() -> f64 {
    1.0
}

#[derive(Serialize, Default)]
pub struct Page {
    url: String,
    title: String,
    loading: bool,
    back: bool,
    forward: bool,
    /// Why the last address did not open, for people.
    failed: Option<String>,
}

/// There are no tabs here, so links that ask for one open in place.
const IN_PLACE: &str = "addEventListener('click', e => { const a = e.target.closest && e.target.closest('a[target]'); if (a) a.target = '_self'; }, true); window.open = url => { if (url) location.href = url; return null; };";

/// Keeps the screens on the same page and at the same height.
const TOGETHER: &str = include_str!("screens.js");
const LEAD: &str = "window.__caisLead?.()";

/// Keeps what breaks in the page's own scripts.
const ERRORS: &str = include_str!("errors.js");

const POINT: &str = concat!(include_str!("element.js"), include_str!("point.js"));
const DRAW: &str = concat!(include_str!("element.js"), include_str!("draw.js"));
const CLIENT: &str = concat!(include_str!("element.js"), include_str!("client.js"));
const TROUBLE: &str = "return JSON.stringify(window.__caisErrors ?? []);";
/// Takes off the page everything of ours that is on it.
const CLEAN: &str = "window.__caisPoint?.(); window.__caisDraw?.act('end'); window.__caisHush?.();";
const CLOSED: &str = "A prévia não está aberta.";

const WRONG: &str = "Esse endereço não abre aqui. Use um que comece com http:// ou https://.";

fn check(url: &str) -> Result<(), String> {
    if url.starts_with("http://") || url.starts_with("https://") {
        return Ok(());
    }
    Err(WRONG.into())
}

/// Opens an address in the given areas of the window, in CSS pixels, one for each screen. The screens
/// already open only change page when it is `fresh`.
#[tauri::command(async)]
pub fn preview_open(app: AppHandle, url: String, areas: Vec<Area>, fresh: bool) -> Result<(), String> {
    check(&url)?;
    view::open(&app, url, areas, fresh)
}

/// Moves them along with the interface. Without an area a screen hides, since nothing can be drawn over it.
#[tauri::command(async)]
pub fn preview_place(app: AppHandle, areas: Vec<Area>) -> Result<(), String> {
    view::place(&app, areas)
}

#[tauri::command(async)]
pub fn preview_go(app: AppHandle, to: String) -> Result<(), String> {
    view::go(&app, to)
}

#[tauri::command(async)]
pub fn preview_page(app: AppHandle) -> Result<Page, String> {
    view::page(&app)
}

#[tauri::command(async)]
pub fn preview_close(app: AppHandle) -> Result<(), String> {
    view::close(&app)
}

/// Saves what the page is showing. Returns the path of the picture.
#[tauri::command(async)]
pub fn preview_capture(app: AppHandle, name: String, screen: usize) -> Result<String, String> {
    let bytes = view::capture(&app, screen)?;
    crate::chat::save_attachment(&app, &name, &bytes)
}

/// Lets the user click something in the page. Returns what it is, as JSON, or None when they give up.
/// It is all the page's own word: only ever text for the agent to read.
#[tauri::command]
pub async fn preview_point(app: AppHandle, color: String, screen: usize) -> Result<Option<String>, String> {
    let found = view::ask(&app, POINT, color, screen).await?;
    if found.is_some() {
        // The click left the keyboard with the page, and now comes the writing
        view::leave(&app)?;
    }
    Ok(found)
}

/// Takes our marks off the screens, except one, and gives up pointing where it was still going on.
#[tauri::command(async)]
pub fn preview_clean(app: AppHandle, except: Option<usize>) -> Result<(), String> {
    view::clean(&app, except)
}

/// Starts, changes or reads the drawing over the page. None when there is no drawing there.
#[tauri::command]
pub async fn preview_draw(app: AppHandle, input: String, screen: usize) -> Result<Option<String>, String> {
    view::ask(&app, DRAW, input, screen).await
}

/// The difficult client's side of the page: reading it, and what they say written on it.
#[tauri::command]
pub async fn preview_client(app: AppHandle, input: String, screen: usize) -> Result<Option<String>, String> {
    view::ask(&app, CLIENT, input, screen).await
}

/// What broke in the page's scripts since it opened, as JSON.
#[tauri::command]
pub async fn preview_errors(app: AppHandle) -> Result<Option<String>, String> {
    view::ask(&app, TROUBLE, String::new(), 0).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[cfg(windows)]
    #[test]
    fn reads_what_is_listening() {
        let output = "  Proto  Endereço local  Endereço externo  Estado  PID\r\n  TCP    0.0.0.0:3000    0.0.0.0:0    LISTENING    10\r\n  TCP    [::1]:5432    [::]:0    LISTENING    22\r\n  TCP    127.0.0.1:50000    127.0.0.1:3000    ESTABLISHED    30\r\n  UDP    0.0.0.0:123    *:*    40\r\n";
        assert_eq!(parse_listening(output), [(10, 3000), (22, 5432)]);
    }

    #[cfg(unix)]
    #[test]
    fn reads_what_is_listening() {
        let output = "p10\nf12\nn*:3000\nf13\nn[::1]:3000\np22\nn127.0.0.1:5432\n";
        assert_eq!(parse_listening(output), [(10, 3000), (10, 3000), (22, 5432)]);
    }

    #[test]
    fn tells_pages_from_other_servers() {
        let serve = |answer: &'static str| {
            let server = TcpListener::bind("127.0.0.1:0").unwrap();
            let port = server.local_addr().unwrap().port();
            std::thread::spawn(move || {
                let (mut stream, _) = server.accept().unwrap();
                let _ = stream.read(&mut [0u8; 1024]);
                let _ = stream.write_all(answer.as_bytes());
            });
            answers_with_page(port)
        };
        assert_eq!(serve("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n\r\n<p>"), Some(true));
        assert_eq!(serve("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{}"), Some(false));
        assert_eq!(serve("-ERR unknown command\r\n"), None);
    }
}
