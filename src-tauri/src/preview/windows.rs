use super::{Area, Page, IN_PLACE, POINT, UNPOINT};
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
    loading: Rc<Cell<bool>>,
    /// None while Windows creates it.
    page: Option<(ICoreWebView2Controller, ICoreWebView2)>,
}

thread_local! {
    /// Lives on the main thread, like every view.
    static VIEW: RefCell<Option<View>> = const { RefCell::new(None) };
}

fn text(e: windows::core::Error) -> String {
    e.message()
}

impl View {
    fn place(&self, area: Option<Area>, scale: f64) {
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
        self.fill();
    }

    fn fill(&self) {
        let Some((controller, _)) = &self.page else { return };
        let mut bounds = RECT::default();
        unsafe {
            let _ = GetClientRect(self.host, &mut bounds);
            let _ = controller.SetBounds(bounds);
        }
    }

    fn navigate(&self) -> Result<(), String> {
        let Some((_, web)) = &self.page else { return Ok(()) };
        unsafe { web.Navigate(&HSTRING::from(self.url.as_str())) }.map_err(text)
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
fn with_view<T: Send + Default + 'static>(app: &AppHandle, run: impl FnOnce(&View) -> T + Send + 'static) -> Result<T, String> {
    let (tx, rx) = mpsc::channel();
    app.run_on_main_thread(move || {
        let _ = tx.send(VIEW.with_borrow(|v| v.as_ref().map(run).unwrap_or_default()));
    })
    .map_err(|e| e.to_string())?;
    rx.recv().map_err(|e| e.to_string())
}

fn scale(app: &AppHandle) -> f64 {
    app.get_webview_window("main").and_then(|w| w.scale_factor().ok()).unwrap_or(1.0)
}

fn prepare(controller: ICoreWebView2Controller, loading: Rc<Cell<bool>>) -> windows::core::Result<(ICoreWebView2Controller, ICoreWebView2)> {
    unsafe {
        let web = controller.CoreWebView2()?;
        web.AddScriptToExecuteOnDocumentCreated(&HSTRING::from(IN_PLACE), None)?;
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
        let answer = VIEW.with_borrow_mut(|slot| {
            // Closed, or even opened again, while it was being created
            let Some(view) = slot.as_mut().filter(|v| v.host == host) else {
                if let Some(controller) = controller {
                    let _ = unsafe { controller.Close() };
                }
                return Ok(());
            };
            let made = result.and_then(|_| prepare(controller.ok_or_else(windows::core::Error::empty)?, view.loading.clone()));
            match made {
                Ok(page) => view.page = Some(page),
                Err(e) => {
                    *slot = None;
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

pub fn open(app: &AppHandle, url: String, area: Area) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or("sem janela")?;
    let parent = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
    let scale = scale(app);
    let (tx, rx) = mpsc::channel();
    window
        .with_webview(move |webview| {
            let run = |tx: Sender<Result<(), String>>| -> Result<bool, String> {
                VIEW.with_borrow_mut(|slot| {
                    if let Some(view) = slot {
                        view.url = url;
                        view.place(Some(area), scale);
                        return view.navigate().map(|_| true);
                    }
                    let style = WS_CHILD | WS_CLIPCHILDREN | WS_CLIPSIBLINGS;
                    let parent = HWND(parent as *mut _);
                    let host = unsafe { CreateWindowExW(WINDOW_EX_STYLE(0), w!("STATIC"), PCWSTR::null(), style, 0, 0, 1, 1, Some(parent), None, None, None) }
                        .map_err(text)?;
                    let view = View { host, url, loading: Rc::new(Cell::new(true)), page: None };
                    view.place(Some(area), scale);
                    create(&webview.environment(), host, tx)?;
                    *slot = Some(view);
                    Ok(false)
                })
            };
            match run(tx.clone()) {
                Ok(true) => drop(tx.send(Ok(()))),
                Ok(false) => {}
                Err(e) => drop(tx.send(Err(e))),
            }
        })
        .map_err(|e| e.to_string())?;
    rx.recv_timeout(Duration::from_secs(20)).map_err(|_| "A prévia não respondeu.")?
}

pub fn place(app: &AppHandle, area: Option<Area>) -> Result<(), String> {
    let scale = scale(app);
    with_view(app, move |view| view.place(area, scale))
}

pub fn go(app: &AppHandle, to: String) -> Result<(), String> {
    with_view(app, move |view| {
        let Some((_, web)) = &view.page else { return };
        let _ = unsafe {
            match to.as_str() {
                "back" => web.GoBack(),
                "forward" => web.GoForward(),
                _ => web.Reload(),
            }
        };
    })
}

pub fn page(app: &AppHandle) -> Result<Page, String> {
    with_view(app, |view| {
        let Some((_, web)) = &view.page else { return Page { url: view.url.clone(), loading: true, ..Page::default() } };
        let (mut url, mut title) = (PWSTR::null(), PWSTR::null());
        let (mut back, mut forward) = Default::default();
        unsafe {
            let _ = web.Source(&mut url);
            let _ = web.DocumentTitle(&mut title);
            let _ = web.CanGoBack(&mut back);
            let _ = web.CanGoForward(&mut forward);
        }
        Page { url: take_pwstr(url), title: take_pwstr(title), loading: view.loading.get(), back: back.as_bool(), forward: forward.as_bool() }
    })
}

pub fn close(app: &AppHandle) -> Result<(), String> {
    app.run_on_main_thread(|| drop(VIEW.take())).map_err(|e| e.to_string())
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
pub fn capture(app: &AppHandle) -> Result<Vec<u8>, String> {
    let (tx, rx) = mpsc::channel();
    let open = with_view(app, move |view| {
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
        return Err("A prévia não está aberta.".into());
    }
    rx.recv_timeout(Duration::from_secs(10)).ok().flatten().ok_or("Não foi possível capturar a página.".into())
}

/// What the script answered, out of what the developer tools say about it.
fn answered(result: &str) -> Option<String> {
    let result: Value = serde_json::from_str(result).ok()?;
    Some(result["result"]["value"].as_str()?.into())
}

pub async fn point(app: &AppHandle, color: String) -> Result<Option<String>, String> {
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    // Of the ways to run a script here, only this one waits for its answer
    let script = format!("(async (color) => {{\n{POINT}\n}})({})", json!(color));
    let asked = json!({ "expression": script, "awaitPromise": true, "returnByValue": true }).to_string();
    let open = with_view(app, move |view| {
        let Some((_, web)) = &view.page else { return false };
        let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |result, answer| {
            let _ = tx.try_send(result.ok().and_then(|_| answered(&answer)));
            Ok(())
        }));
        unsafe { web.CallDevToolsProtocolMethod(w!("Runtime.evaluate"), &HSTRING::from(asked), &done) }.is_ok()
    })?;
    if !open {
        return Err("A prévia não está aberta.".into());
    }
    // Nothing comes when the page goes away in the middle
    let found = rx.recv().await.flatten();
    if found.is_some() {
        // The click left the keyboard with the page, and now comes the writing
        let window = app.get_webview_window("main").ok_or("sem janela")?;
        window
            .with_webview(|webview| drop(unsafe { webview.controller().MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC) }))
            .map_err(|e| e.to_string())?;
    }
    Ok(found)
}

pub fn unpoint(app: &AppHandle) -> Result<(), String> {
    with_view(app, |view| {
        let Some((_, web)) = &view.page else { return };
        let _ = unsafe { web.ExecuteScript(&HSTRING::from(UNPOINT), None) };
    })
}
