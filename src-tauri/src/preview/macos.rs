use super::{Area, Page, IN_PLACE, LEAD, POINT, TOGETHER, UNPOINT, WRONG};
use objc2::{rc::Retained, runtime::AnyObject, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage, NSView};
use objc2_foundation::{NSDictionary, NSError, NSNumber, NSPoint, NSRect, NSSize, NSString, NSURLRequest, NSURL};
use objc2_web_kit::{WKContentWorld, WKSnapshotConfiguration, WKUserScript, WKUserScriptInjectionTime, WKWebView, WKWebViewConfiguration};
use std::{cell::RefCell, sync::mpsc, time::Duration};
use tauri::{AppHandle, Manager};

impl From<Area> for NSRect {
    fn from(a: Area) -> Self {
        NSRect::new(NSPoint::new(a.x, a.y), NSSize::new(a.w.max(1.0), a.h.max(1.0)))
    }
}

thread_local! {
    /// Lives on the main thread, like every view.
    static VIEWS: RefCell<Vec<Retained<WKWebView>>> = const { RefCell::new(Vec::new()) };
}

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

fn with_view<T: Send + Default + 'static>(app: &AppHandle, screen: usize, run: impl FnOnce(&WKWebView) -> T + Send + 'static) -> Result<T, String> {
    on_main(app, move |_| VIEWS.with_borrow(|v| v.get(screen).map(|v| run(v)).unwrap_or_default()))
}

fn with_views<T: Send + 'static>(app: &AppHandle, run: impl FnOnce(&[Retained<WKWebView>]) -> T + Send + 'static) -> Result<T, String> {
    on_main(app, |_| VIEWS.with_borrow(|v| run(v)))
}

fn put(view: &WKWebView, area: Option<&Area>) {
    if let Some(area) = area {
        view.setFrame((*area).into());
        unsafe { view.setPageZoom(area.zoom) };
    }
    view.setHidden(area.is_none());
}

fn run(view: &WKWebView, script: &str) {
    unsafe { view.evaluateJavaScript_completionHandler(&NSString::from_str(script), None) }
}

fn request(url: &str) -> Result<Retained<NSURLRequest>, String> {
    Ok(NSURLRequest::requestWithURL(&*NSURL::URLWithString(&NSString::from_str(url)).ok_or(WRONG)?))
}

fn create(mtm: MainThreadMarker, parent: &NSView, area: Area) -> Retained<WKWebView> {
    unsafe {
        let config = WKWebViewConfiguration::new(mtm);
        for (source, main_only) in [(IN_PLACE, false), (TOGETHER, true)] {
            let script = WKUserScript::initWithSource_injectionTime_forMainFrameOnly(
                WKUserScript::alloc(mtm),
                &NSString::from_str(source),
                WKUserScriptInjectionTime::AtDocumentStart,
                main_only,
            );
            config.userContentController().addUserScript(&script);
        }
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

pub fn open(app: &AppHandle, url: String, areas: Vec<Area>, fresh: bool) -> Result<(), String> {
    request(&url)?;
    let window = app.get_webview_window("main").ok_or("sem janela")?;
    let (tx, rx) = mpsc::channel();
    window
        .with_webview(move |webview| {
            let run = || -> Result<(), String> {
                let mtm = MainThreadMarker::new().ok_or("fora da thread principal")?;
                // The interface is itself a view with the origin at the top, so its pixels are ours
                let parent = unsafe { &*(webview.inner() as *const NSView) };
                VIEWS.with_borrow_mut(|views| {
                    for extra in views.drain(areas.len().min(views.len())..) {
                        extra.removeFromSuperview();
                    }
                    for (i, area) in areas.iter().enumerate() {
                        let new = i == views.len();
                        if new {
                            views.push(create(mtm, parent, *area));
                        }
                        put(&views[i], Some(area));
                        if new || fresh {
                            unsafe { views[i].loadRequest(&*request(&url)?) };
                        }
                    }
                    Ok(())
                })
            };
            let _ = tx.send(run());
        })
        .map_err(|e| e.to_string())?;
    rx.recv().map_err(|e| e.to_string())?
}

pub fn place(app: &AppHandle, areas: Vec<Area>) -> Result<(), String> {
    with_views(app, move |views| views.iter().enumerate().for_each(|(i, view)| put(view, areas.get(i))))
}

pub fn go(app: &AppHandle, to: String) -> Result<(), String> {
    with_views(app, move |views| {
        let Some(first) = views.first() else { return };
        unsafe {
            // Only the first one walks through the history: each has its own, and the others follow it
            match to.as_str() {
                "back" => {
                    run(first, LEAD);
                    first.goBack();
                }
                "forward" => {
                    run(first, LEAD);
                    first.goForward();
                }
                _ => views.iter().for_each(|view| drop(view.reloadFromOrigin())),
            }
        }
    })
}

pub fn page(app: &AppHandle) -> Result<Page, String> {
    with_views(app, |views| {
        let Some(first) = views.first() else { return Page::default() };
        unsafe {
            Page {
                url: first.URL().and_then(|u| u.absoluteString()).map(|s| s.to_string()).unwrap_or_default(),
                title: first.title().map(|s| s.to_string()).unwrap_or_default(),
                loading: views.iter().any(|v| v.isLoading()),
                back: first.canGoBack(),
                forward: first.canGoForward(),
            }
        }
    })
}

pub fn close(app: &AppHandle) -> Result<(), String> {
    on_main(app, |_| VIEWS.take().iter().for_each(|view| view.removeFromSuperview()))
}

fn png(image: &NSImage) -> Option<Vec<u8>> {
    let rep = NSBitmapImageRep::imageRepWithData(&*image.TIFFRepresentation()?)?;
    let data = unsafe { rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) }?;
    Some(data.to_vec())
}

/// What the page is showing, as a PNG.
pub fn capture(app: &AppHandle, screen: usize) -> Result<Vec<u8>, String> {
    let (tx, rx) = mpsc::channel();
    let open = with_view(app, screen, move |view| {
        let done = block2::RcBlock::new(move |image: *mut NSImage, _: *mut NSError| {
            let _ = tx.send(unsafe { image.as_ref() }.and_then(png));
        });
        unsafe {
            // A page shown smaller than it is comes out in its own size, or nobody could read it
            let config = MainThreadMarker::new().map(|mtm| WKSnapshotConfiguration::new(mtm));
            if let Some(config) = &config {
                config.setSnapshotWidth(Some(&NSNumber::new_f64((view.frame().size.width / view.pageZoom()).round())));
            }
            view.takeSnapshotWithConfiguration_completionHandler(config.as_deref(), &done);
        }
        true
    })?;
    if !open {
        return Err("A prévia não está aberta.".into());
    }
    rx.recv_timeout(Duration::from_secs(10)).ok().flatten().ok_or("Não foi possível capturar a página.".into())
}

pub async fn point(app: &AppHandle, color: String, screen: usize) -> Result<Option<String>, String> {
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    let open = on_main(app, move |mtm| {
        VIEWS.with_borrow(|views| {
            let Some(view) = views.get(screen) else { return false };
            let done = block2::RcBlock::new(move |answer: *mut AnyObject, _: *mut NSError| {
                let text = unsafe { answer.as_ref() }.and_then(|a| a.downcast_ref::<NSString>()).map(|s| s.to_string());
                let _ = tx.try_send(text);
            });
            let color = NSString::from_str(&color);
            let arguments = NSDictionary::<NSString, AnyObject>::from_slices(&[&*NSString::from_str("color")], &[&**color]);
            unsafe {
                // The frameworks leave their notes about each element where only the page's own scripts see them
                view.callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(&NSString::from_str(POINT), Some(&arguments), None, &WKContentWorld::pageWorld(mtm), Some(&done));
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
        with_view(app, screen, |view| {
            if let (Some(window), Some(ours)) = (view.window(), unsafe { view.superview() }) {
                window.makeFirstResponder(Some(&ours));
            }
        })?;
    }
    Ok(found)
}

pub fn unpoint(app: &AppHandle, except: Option<usize>) -> Result<(), String> {
    with_views(app, move |views| views.iter().enumerate().filter(|(i, _)| Some(*i) != except).for_each(|(_, view)| run(view, UNPOINT)))
}
