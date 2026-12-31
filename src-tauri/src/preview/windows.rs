use super::{Area, Page, CLEAN, CLOSED, ERRORS, IN_PLACE, LEAD, TOGETHER};
use serde_json::{json, Value};
use std::{
    cell::{Cell, RefCell},
    rc::Rc,
    sync::mpsc::{self, Sender},
    time::Duration,
};
use tauri::{AppHandle, Manager};
use webview2_com::{
    take_pwstr, CallDevToolsProtocolMethodCompletedHandler, CapturePreviewCompletedHandler, CreateCoreWebView2ControllerCompletedHandler, NavigationCompletedEventHandler,
    NavigationStartingEventHandler,
    Microsoft::Web::WebView2::Win32::{
        ICoreWebView2, ICoreWebView2Controller, ICoreWebView2Environment, COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
        COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC,
    },
};
use windows::{
    core::{w, HSTRING, PCWSTR, PWSTR},
    Win32::{
        Foundation::{HWND, RECT},
        Graphics::Gdi::{CreateRoundRectRgn, SetWindowRgn},
        System::Com::{IStream, STREAM_SEEK_SET},
        UI::{
            Shell::SHCreateMemStream,
            WindowsAndMessaging::{
                CreateWindowExW, DestroyWindow, GetClientRect, SetWindowPos, HWND_TOP, SWP_HIDEWINDOW, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
                SWP_SHOWWINDOW, WINDOW_EX_STYLE, WS_CHILD, WS_CLIPCHILDREN, WS_CLIPSIBLINGS,
            },
        },
    },
};

/// A window inside Cais's own, above the interface, and the page in it.
struct View {
    host: HWND,
    /// What to open as soon as the page exists.
    url: String,
    zoom: Cell<f64>,
    loading: Rc<Cell<bool>>,
    /// None while Windows creates it.
    page: Option<(ICoreWebView2Controller, ICoreWebView2)>,
}

thread_local! {
    /// Lives on the main thread, like every view.
    static VIEWS: RefCell<Vec<View>> = const { RefCell::new(Vec::new()) };
}

fn text(e: windows::core::Error) -> String {
    e.message()
}

impl View {
    fn place(&self, area: Option<&Area>, scale: f64) {
        let Some(area) = area else {
            let _ = unsafe { SetWindowPos(self.host, None, 0, 0, 0, 0, SWP_HIDEWINDOW | SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE) };
            return;
        };
        let pixels = |v: f64| (v * scale).round() as i32;
        let (w, h) = (pixels(area.w).max(1), pixels(area.h).max(1));
        unsafe {
            let _ = SetWindowPos(self.host, Some(HWND_TOP), pixels(area.x), pixels(area.y), w, h, SWP_SHOWWINDOW | SWP_NOACTIVATE);
            let round = pixels(24.0);
            SetWindowRgn(self.host, Some(CreateRoundRectRgn(0, 0, w + 1, h + 1, round, round)), true);
        }
        self.zoom.set(area.zoom);
        self.fill();
    }

    fn fill(&self) {
        let Some((controller, _)) = &self.page else { return };
        let mut bounds = RECT::default();
        unsafe {
            let _ = GetClientRect(self.host, &mut bounds);
            let _ = controller.SetBounds(bounds);
            let _ = controller.SetZoomFactor(self.zoom.get());
        }
    }

    fn navigate(&self) -> Result<(), String> {
        let Some((_, web)) = &self.page else { return Ok(()) };
        unsafe { web.Navigate(&HSTRING::from(self.url.as_str())) }.map_err(text)
    }

    fn run(&self, script: &str) {
        let Some((_, web)) = &self.page else { return };
        let _ = unsafe { web.ExecuteScript(&HSTRING::from(script), None) };
    }
}

impl Drop for View {
    fn drop(&mut self) {
        unsafe {
            if let Some((controller, _)) = &self.page {
                let _ = controller.Close();
            }
            let _ = DestroyWindow(self.host);
        }
    }
}

/// Runs on the main thread and brings the answer back. Commands that use it must not be on that thread.
fn with_views<T: Send + 'static>(app: &AppHandle, run: impl FnOnce(&[View]) -> T + Send + 'static) -> Result<T, String> {
    let (tx, rx) = mpsc::channel();
    app.run_on_main_thread(move || {
        let _ = tx.send(VIEWS.with_borrow(|v| run(v)));
    })
    .map_err(|e| e.to_string())?;
    rx.recv().map_err(|e| e.to_string())
}

fn with_view<T: Send + Default + 'static>(app: &AppHandle, screen: usize, run: impl FnOnce(&View) -> T + Send + 'static) -> Result<T, String> {
    with_views(app, move |views| views.get(screen).map(run).unwrap_or_default())
}

fn scale(app: &AppHandle) -> f64 {
    app.get_webview_window("main").and_then(|w| w.scale_factor().ok()).unwrap_or(1.0)
}

fn prepare(controller: ICoreWebView2Controller, loading: Rc<Cell<bool>>) -> windows::core::Result<(ICoreWebView2Controller, ICoreWebView2)> {
    unsafe {
        let web = controller.CoreWebView2()?;
        for script in [IN_PLACE, TOGETHER, ERRORS] {
            web.AddScriptToExecuteOnDocumentCreated(&HSTRING::from(script), None)?;
        }
        let done = loading.clone();
        let starting = NavigationStartingEventHandler::create(Box::new(move |_, _| {
            loading.set(true);
            Ok(())
        }));
        let completed = NavigationCompletedEventHandler::create(Box::new(move |_, _| {
            done.set(false);
            Ok(())
        }));
        web.add_NavigationStarting(&starting, &mut 0)?;
        web.add_NavigationCompleted(&completed, &mut 0)?;
        Ok((controller, web))
    }
}

/// Windows answers later, on this same thread; `tx` is told then.
fn create(environment: &ICoreWebView2Environment, host: HWND, tx: Sender<Result<(), String>>) -> Result<(), String> {
    let handler = CreateCoreWebView2ControllerCompletedHandler::create(Box::new(move |result, controller| {
        let answer = VIEWS.with_borrow_mut(|views| {
            // Closed, or even opened again, while it was being created
            let Some(at) = views.iter().position(|v| v.host == host) else {
                if let Some(controller) = controller {
                    let _ = unsafe { controller.Close() };
                }
                return Ok(());
            };
            let view = &mut views[at];
            let made = result.and_then(|_| prepare(controller.ok_or_else(windows::core::Error::empty)?, view.loading.clone()));
            match made {
                Ok(page) => view.page = Some(page),
                Err(e) => {
                    views.remove(at);
                    return Err(text(e));
                }
            }
            view.fill();
            view.navigate()
        });
        let _ = tx.send(answer);
        Ok(())
    }));
    unsafe { environment.CreateCoreWebView2Controller(host, &handler) }.map_err(text)
}

pub fn open(app: &AppHandle, url: String, areas: Vec<Area>, fresh: bool) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or("sem janela")?;
    let parent = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
    let scale = scale(app);
    let screens = areas.len();
    let (tx, rx) = mpsc::channel();
    window
        .with_webview(move |webview| {
            let parent = HWND(parent as *mut _);
            VIEWS.with_borrow_mut(|views| {
                views.truncate(areas.len());
                for (i, area) in areas.iter().enumerate() {
                    if let Some(view) = views.get_mut(i) {
                        view.place(Some(area), scale);
                        let went = if fresh {
                            view.url = url.clone();
                            view.navigate()
                        } else {
                            Ok(())
                        };
                        let _ = tx.send(went);
                        continue;
                    }
                    let make = || -> Result<View, String> {
                        let style = WS_CHILD | WS_CLIPCHILDREN | WS_CLIPSIBLINGS;
                        let host = unsafe { CreateWindowExW(WINDOW_EX_STYLE(0), w!("STATIC"), PCWSTR::null(), style, 0, 0, 1, 1, Some(parent), None, None, None) }
                            .map_err(text)?;
                        let view = View { host, url: url.clone(), zoom: Cell::new(area.zoom), loading: Rc::new(Cell::new(true)), page: None };
                        view.place(Some(area), scale);
                        create(&webview.environment(), host, tx.clone())?;
                        Ok(view)
                    };
                    match make() {
                        Ok(view) => views.push(view),
                        Err(e) => {
                            let _ = tx.send(Err(e));
                            return;
                        }
                    }
                }
            });
        })
        .map_err(|e| e.to_string())?;
    // One answer for each screen
    for _ in 0..screens {
        rx.recv_timeout(Duration::from_secs(20)).map_err(|_| "A prévia não respondeu.")??;
    }
    Ok(())
}

pub fn place(app: &AppHandle, areas: Vec<Area>) -> Result<(), String> {
    let scale = scale(app);
    with_views(app, move |views| views.iter().enumerate().for_each(|(i, view)| view.place(areas.get(i), scale)))
}

pub fn go(app: &AppHandle, to: String) -> Result<(), String> {
    with_views(app, move |views| {
        let Some(first) = views.first() else { return };
        let Some((_, web)) = &first.page else { return };
        // Only the first one walks through the history: each has its own, and the others follow it
        match to.as_str() {
            "back" => {
                first.run(LEAD);
                let _ = unsafe { web.GoBack() };
            }
            "forward" => {
                first.run(LEAD);
                let _ = unsafe { web.GoForward() };
            }
            _ => views.iter().filter_map(|v| v.page.as_ref()).for_each(|(_, web)| drop(unsafe { web.Reload() })),
        }
    })
}

pub fn page(app: &AppHandle) -> Result<Page, String> {
    with_views(app, |views| {
        let Some(first) = views.first() else { return Page::default() };
        let mut page = Page {
            url: first.url.clone(),
            loading: views.iter().any(|v| v.page.is_none() || v.loading.get()),
            ..Page::default()
        };
        if let Some((_, web)) = &first.page {
            let (mut url, mut title) = (PWSTR::null(), PWSTR::null());
            let (mut back, mut forward) = Default::default();
            unsafe {
                let _ = web.Source(&mut url);
                let _ = web.DocumentTitle(&mut title);
                let _ = web.CanGoBack(&mut back);
                let _ = web.CanGoForward(&mut forward);
            }
            page.url = take_pwstr(url);
            page.title = take_pwstr(title);
            page.back = back.as_bool();
            page.forward = forward.as_bool();
        }
        page
    })
}

pub fn close(app: &AppHandle) -> Result<(), String> {
    app.run_on_main_thread(|| drop(VIEWS.take())).map_err(|e| e.to_string())
}

fn read(stream: &IStream) -> Option<Vec<u8>> {
    let mut bytes = Vec::new();
    let mut part = [0u8; 64 * 1024];
    unsafe {
        stream.Seek(0, STREAM_SEEK_SET, None).ok()?;
        loop {
            let mut n = 0;
            stream.Read(part.as_mut_ptr().cast(), part.len() as u32, Some(&mut n)).ok().ok()?;
            if n == 0 {
                break;
            }
            bytes.extend(&part[..n as usize]);
        }
    }
    (!bytes.is_empty()).then_some(bytes)
}

/// What the page is showing, as a PNG.
pub fn capture(app: &AppHandle, screen: usize) -> Result<Vec<u8>, String> {
    let (tx, rx) = mpsc::channel();
    let open = with_view(app, screen, move |view| {
        let Some((_, web)) = &view.page else { return false };
        let Some(stream) = (unsafe { SHCreateMemStream(None) }) else { return false };
        let picture = stream.clone();
        let done = CapturePreviewCompletedHandler::create(Box::new(move |result| {
            let _ = tx.send(result.ok().and_then(|_| read(&picture)));
            Ok(())
        }));
        unsafe { web.CapturePreview(COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG, &stream, &done) }.is_ok()
    })?;
    if !open {
        return Err(CLOSED.into());
    }
    rx.recv_timeout(Duration::from_secs(10)).ok().flatten().ok_or("Não foi possível capturar a página.".into())
}

/// What the script answered, out of what the developer tools say about it.
fn answered(result: &str) -> Option<String> {
    let result: Value = serde_json::from_str(result).ok()?;
    Some(result["result"]["value"].as_str()?.into())
}

/// Runs a script that answers, as the body of an async function that gets `input`.
pub async fn ask(app: &AppHandle, script: &'static str, input: String, screen: usize) -> Result<Option<String>, String> {
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    // Of the ways to run a script here, only this one waits for its answer
    let script = format!("(async (input) => {{\n{script}\n}})({})", json!(input));
    let asked = json!({ "expression": script, "awaitPromise": true, "returnByValue": true }).to_string();
    let open = with_view(app, screen, move |view| {
        let Some((_, web)) = &view.page else { return false };
        let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |result, answer| {
            let _ = tx.try_send(result.ok().and_then(|_| answered(&answer)));
            Ok(())
        }));
        unsafe { web.CallDevToolsProtocolMethod(w!("Runtime.evaluate"), &HSTRING::from(asked), &done) }.is_ok()
    })?;
    if !open {
        return Err(CLOSED.into());
    }
    // Nothing comes when the page goes away in the middle
    Ok(rx.recv().await.flatten())
}

/// Gives the keyboard back to the interface.
pub fn leave(app: &AppHandle) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or("sem janela")?;
    window
        .with_webview(|webview| drop(unsafe { webview.controller().MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC) }))
        .map_err(|e| e.to_string())
}

pub fn clean(app: &AppHandle, except: Option<usize>) -> Result<(), String> {
    with_views(app, move |views| views.iter().enumerate().filter(|(i, _)| Some(*i) != except).for_each(|(_, view)| view.run(CLEAN)))
}
