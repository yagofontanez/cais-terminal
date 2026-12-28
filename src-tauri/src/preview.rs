//! The project's site, shown next to the conversation. It runs in a web view of its own, on top of
//! the interface: a page there cannot talk to Cais, and pages that refuse to be framed still open.
use crate::pty;
use objc2::{rc::Retained, runtime::AnyObject, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage, NSView};
use objc2_foundation::{NSDictionary, NSError, NSPoint, NSRect, NSSize, NSString, NSURLRequest, NSURL};
use objc2_web_kit::{WKContentWorld, WKUserScript, WKUserScriptInjectionTime, WKWebView, WKWebViewConfiguration};
use serde::{Deserialize, Serialize};
use std::{
    cell::RefCell,
    collections::{HashMap, HashSet},
    fs,
    io::{Read, Write},
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream},
    path::Path,
    process::Command,
    sync::{mpsc, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Manager};

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Server {
    port: u16,
    /// The program listening, such as "node".
    process: String,
    /// It answers with a page, instead of data.
    page: bool,
}

/// Reads `lsof -F pcn`: a line per fact, each starting with a letter.
fn parse_listening(output: &str) -> Vec<(i32, u16)> {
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
    static KNOWN: Mutex<Option<HashMap<(i32, u16), Option<bool>>>> = Mutex::new(None);
    let Ok(output) = Command::new("/usr/sbin/lsof").args(["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpn"]).output() else { return Vec::new() };
    let root = fs::canonicalize(&path).unwrap_or_else(|_| path.into());
    let mut seen = HashSet::new();
    let mut found: Vec<Server> = parse_listening(&String::from_utf8_lossy(&output.stdout))
        .into_iter()
        .filter(|(pid, port)| *pid != std::process::id() as i32 && seen.insert((*pid, *port)))
        .filter_map(|(pid, port)| {
            let (process, cwd) = pty::process_info(pid);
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
}

impl From<Area> for NSRect {
    fn from(a: Area) -> Self {
        NSRect::new(NSPoint::new(a.x, a.y), NSSize::new(a.w.max(1.0), a.h.max(1.0)))
    }
}

#[derive(Serialize, Default)]
pub struct Page {
    url: String,
    title: String,
    loading: bool,
    back: bool,
    forward: bool,
}

thread_local! {
    /// Lives on the main thread, like every view.
    static VIEW: RefCell<Option<Retained<WKWebView>>> = const { RefCell::new(None) };
}

/// There are no tabs here, so links that ask for one open in place.
const IN_PLACE: &str = "addEventListener('click', e => { const a = e.target.closest && e.target.closest('a[target]'); if (a) a.target = '_self'; }, true); window.open = url => { if (url) location.href = url; return null; };";

/// Runs on the main thread and brings the answer back. Commands that use it must not be on that thread.
fn on_main<T: Send + 'static>(app: &AppHandle, run: impl FnOnce(MainThreadMarker) -> T + Send + 'static) -> Result<T, String> {
    let (tx, rx) = mpsc::channel();
    app.run_on_main_thread(move || {
        if let Some(mtm) = MainThreadMarker::new() {
            let _ = tx.send(run(mtm));
        }
    })
    .map_err(|e| e.to_string())?;
    rx.recv().map_err(|e| e.to_string())
}

fn with_view<T: Send + Default + 'static>(app: &AppHandle, run: impl FnOnce(&WKWebView) -> T + Send + 'static) -> Result<T, String> {
    on_main(app, |_| VIEW.with_borrow(|v| v.as_deref().map(run).unwrap_or_default()))
}

fn request(url: &str) -> Result<Retained<NSURLRequest>, String> {
    let wrong = || "Esse endereço não abre aqui. Use um que comece com http:// ou https://.".to_string();
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err(wrong());
    }
    Ok(NSURLRequest::requestWithURL(&*NSURL::URLWithString(&NSString::from_str(url)).ok_or_else(wrong)?))
}

fn create(mtm: MainThreadMarker, parent: &NSView, area: Area) -> Retained<WKWebView> {
    unsafe {
        let config = WKWebViewConfiguration::new(mtm);
        let script = WKUserScript::initWithSource_injectionTime_forMainFrameOnly(
            WKUserScript::alloc(mtm),
            &NSString::from_str(IN_PLACE),
            WKUserScriptInjectionTime::AtDocumentStart,
            false,
        );
        config.userContentController().addUserScript(&script);
        let view = WKWebView::initWithFrame_configuration(WKWebView::alloc(mtm), area.into(), &config);
        // Safari's inspector opens on it, as in any browser used for development
        view.setInspectable(true);
        view.setWantsLayer(true);
        let layer: *mut AnyObject = objc2::msg_send![&view, layer];
        if !layer.is_null() {
            let _: () = objc2::msg_send![layer, setCornerRadius: 12.0f64];
            let _: () = objc2::msg_send![layer, setMasksToBounds: true];
        }
        parent.addSubview(&view);
        view
    }
}

/// Opens an address in the given area of the window, in CSS pixels.
#[tauri::command(async)]
pub fn preview_open(app: AppHandle, url: String, area: Area) -> Result<(), String> {
    request(&url)?;
    let window = app.get_webview_window("main").ok_or("sem janela")?;
    let (tx, rx) = mpsc::channel();
    window
        .with_webview(move |webview| {
            let run = || -> Result<(), String> {
                let mtm = MainThreadMarker::new().ok_or("fora da thread principal")?;
                // The interface is itself a view with the origin at the top, so its pixels are ours
                let parent = unsafe { &*(webview.inner() as *const NSView) };
                VIEW.with_borrow_mut(|slot| {
                    let view = slot.get_or_insert_with(|| create(mtm, parent, area));
                    view.setFrame(area.into());
                    view.setHidden(false);
                    unsafe { view.loadRequest(&*request(&url)?) };
                    Ok(())
                })
            };
            let _ = tx.send(run());
        })
        .map_err(|e| e.to_string())?;
    rx.recv().map_err(|e| e.to_string())?
}

/// Moves it along with the interface. Without an area it hides, since nothing can be drawn over it.
#[tauri::command(async)]
pub fn preview_place(app: AppHandle, area: Option<Area>) -> Result<(), String> {
    with_view(&app, move |view| {
        if let Some(area) = area {
            view.setFrame(area.into());
        }
        view.setHidden(area.is_none());
    })
}

#[tauri::command(async)]
pub fn preview_go(app: AppHandle, to: String) -> Result<(), String> {
    with_view(&app, move |view| unsafe {
        match to.as_str() {
            "back" => drop(view.goBack()),
            "forward" => drop(view.goForward()),
            _ => drop(view.reloadFromOrigin()),
        }
    })
}

#[tauri::command(async)]
pub fn preview_page(app: AppHandle) -> Result<Page, String> {
    with_view(&app, |view| unsafe {
        Page {
            url: view.URL().and_then(|u| u.absoluteString()).map(|s| s.to_string()).unwrap_or_default(),
            title: view.title().map(|s| s.to_string()).unwrap_or_default(),
            loading: view.isLoading(),
            back: view.canGoBack(),
            forward: view.canGoForward(),
        }
    })
}

#[tauri::command(async)]
pub fn preview_close(app: AppHandle) -> Result<(), String> {
    on_main(&app, |_| {
        if let Some(view) = VIEW.take() {
            view.removeFromSuperview();
        }
    })
}

fn png(image: &NSImage) -> Option<Vec<u8>> {
    let rep = NSBitmapImageRep::imageRepWithData(&*image.TIFFRepresentation()?)?;
    let data = unsafe { rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) }?;
    Some(data.to_vec())
}

/// Saves what the page is showing. Returns the path of the picture.
#[tauri::command(async)]
pub fn preview_capture(app: AppHandle, name: String) -> Result<String, String> {
    let (tx, rx) = mpsc::channel();
    let open = with_view(&app, move |view| {
        let done = block2::RcBlock::new(move |image: *mut NSImage, _: *mut NSError| {
            let _ = tx.send(unsafe { image.as_ref() }.and_then(png));
        });
        unsafe { view.takeSnapshotWithConfiguration_completionHandler(None, &done) };
        true
    })?;
    if !open {
        return Err("A prévia não está aberta.".into());
    }
    let bytes = rx.recv_timeout(Duration::from_secs(10)).ok().flatten().ok_or("Não foi possível capturar a página.")?;
    crate::chat::save_attachment(&app, &name, &bytes)
}

/// Lets the user click something in the page. Returns what it is, as JSON, or None when they give up.
/// It is all the page's own word: only ever text for the agent to read.
#[tauri::command]
pub async fn preview_point(app: AppHandle, color: String) -> Result<Option<String>, String> {
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    let open = on_main(&app, move |mtm| {
        VIEW.with_borrow(|slot| {
            let Some(view) = slot.as_deref() else { return false };
            let done = block2::RcBlock::new(move |answer: *mut AnyObject, _: *mut NSError| {
                let text = unsafe { answer.as_ref() }.and_then(|a| a.downcast_ref::<NSString>()).map(|s| s.to_string());
                let _ = tx.try_send(text);
            });
            let color = NSString::from_str(&color);
            let arguments = NSDictionary::<NSString, AnyObject>::from_slices(&[&*NSString::from_str("color")], &[&**color]);
            unsafe {
                // The frameworks leave their notes about each element where only the page's own scripts see them
                view.callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(&NSString::from_str(include_str!("point.js")), Some(&arguments), None, &WKContentWorld::pageWorld(mtm), Some(&done));
            }
            true
        })
    })?;
    if !open {
        return Err("A prévia não está aberta.".into());
    }
    // Nothing comes when the page goes away in the middle
    let found = rx.recv().await.flatten();
    if found.is_some() {
        // The click left the keyboard with the page, and now comes the writing
        with_view(&app, |view| {
            if let (Some(window), Some(ours)) = (view.window(), unsafe { view.superview() }) {
                window.makeFirstResponder(Some(&ours));
            }
        })?;
    }
    Ok(found)
}

/// Takes the mark off the page, and gives up pointing if it was still going on.
#[tauri::command(async)]
pub fn preview_unpoint(app: AppHandle) -> Result<(), String> {
    with_view(&app, |view| unsafe { view.evaluateJavaScript_completionHandler(&NSString::from_str("window.__caisPoint?.()"), None) })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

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
