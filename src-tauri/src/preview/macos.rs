use super::{Area, Page, IN_PLACE, POINT, UNPOINT, WRONG};
use objc2::{rc::Retained, runtime::AnyObject, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage, NSView};
use objc2_foundation::{NSDictionary, NSError, NSPoint, NSRect, NSSize, NSString, NSURLRequest, NSURL};
use objc2_web_kit::{WKContentWorld, WKUserScript, WKUserScriptInjectionTime, WKWebView, WKWebViewConfiguration};
use std::{cell::RefCell, sync::mpsc, time::Duration};
use tauri::{AppHandle, Manager};

impl From<Area> for NSRect {
    fn from(a: Area) -> Self {
        NSRect::new(NSPoint::new(a.x, a.y), NSSize::new(a.w.max(1.0), a.h.max(1.0)))
    }
}

thread_local! {
    /// Lives on the main thread, like every view.
    static VIEW: RefCell<Option<Retained<WKWebView>>> = const { RefCell::new(None) };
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

fn with_view<T: Send + Default + 'static>(app: &AppHandle, run: impl FnOnce(&WKWebView) -> T + Send + 'static) -> Result<T, String> {
    on_main(app, |_| VIEW.with_borrow(|v| v.as_deref().map(run).unwrap_or_default()))
}

fn request(url: &str) -> Result<Retained<NSURLRequest>, String> {
    Ok(NSURLRequest::requestWithURL(&*NSURL::URLWithString(&NSString::from_str(url)).ok_or(WRONG)?))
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

pub fn open(app: &AppHandle, url: String, area: Area) -> Result<(), String> {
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

pub fn place(app: &AppHandle, area: Option<Area>) -> Result<(), String> {
    with_view(app, move |view| {
        if let Some(area) = area {
            view.setFrame(area.into());
        }
        view.setHidden(area.is_none());
    })
}

pub fn go(app: &AppHandle, to: String) -> Result<(), String> {
    with_view(app, move |view| unsafe {
        match to.as_str() {
            "back" => drop(view.goBack()),
            "forward" => drop(view.goForward()),
            _ => drop(view.reloadFromOrigin()),
        }
    })
}

pub fn page(app: &AppHandle) -> Result<Page, String> {
    with_view(app, |view| unsafe {
        Page {
            url: view.URL().and_then(|u| u.absoluteString()).map(|s| s.to_string()).unwrap_or_default(),
            title: view.title().map(|s| s.to_string()).unwrap_or_default(),
            loading: view.isLoading(),
            back: view.canGoBack(),
            forward: view.canGoForward(),
        }
    })
}

pub fn close(app: &AppHandle) -> Result<(), String> {
    on_main(app, |_| {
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

/// What the page is showing, as a PNG.
pub fn capture(app: &AppHandle) -> Result<Vec<u8>, String> {
    let (tx, rx) = mpsc::channel();
    let open = with_view(app, move |view| {
        let done = block2::RcBlock::new(move |image: *mut NSImage, _: *mut NSError| {
            let _ = tx.send(unsafe { image.as_ref() }.and_then(png));
        });
        unsafe { view.takeSnapshotWithConfiguration_completionHandler(None, &done) };
        true
    })?;
    if !open {
        return Err("A prévia não está aberta.".into());
    }
    rx.recv_timeout(Duration::from_secs(10)).ok().flatten().ok_or("Não foi possível capturar a página.".into())
}

pub async fn point(app: &AppHandle, color: String) -> Result<Option<String>, String> {
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    let open = on_main(app, move |mtm| {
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
        with_view(app, |view| {
            if let (Some(window), Some(ours)) = (view.window(), unsafe { view.superview() }) {
                window.makeFirstResponder(Some(&ours));
            }
        })?;
    }
    Ok(found)
}

pub fn unpoint(app: &AppHandle) -> Result<(), String> {
    with_view(app, |view| unsafe { view.evaluateJavaScript_completionHandler(&NSString::from_str(UNPOINT), None) })
}
