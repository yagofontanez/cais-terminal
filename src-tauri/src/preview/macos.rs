use super::{Area, Page, CLEAN, CLOSED, ERRORS, IN_PLACE, LEAD, TOGETHER, WRONG};
use block2::DynBlock;
use objc2::{
    define_class, msg_send,
    rc::Retained,
    runtime::{AnyObject, Bool, ProtocolObject},
    MainThreadMarker, MainThreadOnly,
};
use objc2_app_kit::{
    NSAlert, NSAlertFirstButtonReturn, NSBitmapImageFileType, NSBitmapImageRep, NSEvent, NSEventMask, NSEventModifierFlags, NSImage, NSModalResponse,
    NSModalResponseOK, NSOpenPanel, NSTextField, NSView,
};
use objc2_foundation::{NSArray, NSDictionary, NSError, NSNumber, NSObject, NSObjectProtocol, NSPoint, NSRect, NSSize, NSString, NSURLRequest, NSURL};
use objc2_web_kit::{
    WKContentWorld, WKFrameInfo, WKNavigation, WKNavigationDelegate, WKOpenPanelParameters, WKSnapshotConfiguration, WKUIDelegate, WKUserScript,
    WKUserScriptInjectionTime, WKWebView, WKWebViewConfiguration,
};
use std::{
    cell::{OnceCell, RefCell},
    ptr::{null_mut, NonNull},
    sync::mpsc,
    time::Duration,
};
use tauri::{AppHandle, Manager};

impl From<Area> for NSRect {
    fn from(a: Area) -> Self {
        NSRect::new(NSPoint::new(a.x, a.y), NSSize::new(a.w.max(1.0), a.h.max(1.0)))
    }
}

thread_local! {
    /// Lives on the main thread, like every view.
    static VIEWS: RefCell<Vec<Retained<WKWebView>>> = const { RefCell::new(Vec::new()) };
    /// The views do not keep it alive themselves.
    static ATTENDANT: OnceCell<Retained<Attendant>> = const { OnceCell::new() };
    static FAILED: RefCell<Option<String>> = const { RefCell::new(None) };
}

/// Who is asking, as a browser says it.
fn asker(view: &WKWebView) -> Retained<NSString> {
    let url = unsafe { view.URL() };
    let host = url.as_ref().and_then(|u| u.host()).map(|h| h.to_string()).unwrap_or_default();
    let port = url.as_ref().and_then(|u| u.port()).map(|p| format!(":{p}")).unwrap_or_default();
    NSString::from_str(&if host.is_empty() { "A página diz".into() } else { format!("{host}{port} diz") })
}

/// Asks over the window, without stopping the rest of Cais. The first button is the one that agrees.
fn dialog(view: &WKWebView, message: &NSString, buttons: &[&str], field: Option<&NSTextField>, done: impl Fn(bool) + 'static) {
    let Some(window) = view.window() else { return done(false) };
    let alert = NSAlert::new(view.mtm());
    alert.setMessageText(&asker(view));
    alert.setInformativeText(message);
    for title in buttons {
        alert.addButtonWithTitle(&NSString::from_str(title));
    }
    if let Some(field) = field {
        alert.setAccessoryView(Some(field));
        alert.window().setInitialFirstResponder(Some(field));
    }
    let answered = block2::RcBlock::new(move |answer: NSModalResponse| done(answer == NSAlertFirstButtonReturn));
    alert.beginSheetModalForWindow_completionHandler(&window, Some(&answered));
}

/// The system says it in the language of the app's bundle, which is not always the user's.
fn reason(error: &NSError) -> String {
    match error.code() {
        -1001 => "o servidor demorou demais para responder.".into(),
        -1003 | -1006 => "esse endereço não existe.".into(),
        -1004 => "nenhum servidor respondeu nesse endereço.".into(),
        -1005 => "a conexão caiu no meio.".into(),
        -1009 => "você está sem internet.".into(),
        -1206..=-1200 => "a conexão segura desse endereço não é confiável.".into(),
        _ => error.localizedDescription().to_string(),
    }
}

define_class!(
    /// What a page needs from a browser and the system does not do by itself: its dialogs, choosing
    /// files to send, and knowing why an address did not open.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "CaisPreviewAttendant"]
    struct Attendant;

    unsafe impl NSObjectProtocol for Attendant {}

    unsafe impl WKNavigationDelegate for Attendant {
        #[unsafe(method(webView:didStartProvisionalNavigation:))]
        fn started(&self, _view: &WKWebView, _navigation: Option<&WKNavigation>) {
            FAILED.set(None);
        }

        #[unsafe(method(webView:didFailProvisionalNavigation:withError:))]
        fn failed(&self, _view: &WKWebView, _navigation: Option<&WKNavigation>, error: &NSError) {
            // Another address was asked for meanwhile, or it was a file to download
            const CANCELLED: isize = -999;
            const INTERRUPTED: isize = 102;
            if error.code() != CANCELLED && error.code() != INTERRUPTED {
                FAILED.set(Some(reason(error)));
            }
        }

        // The system closes pages when memory is short, and leaves them blank
        #[unsafe(method(webViewWebContentProcessDidTerminate:))]
        fn died(&self, view: &WKWebView) {
            unsafe { view.reload() };
        }
    }

    unsafe impl WKUIDelegate for Attendant {
        #[unsafe(method(webView:runJavaScriptAlertPanelWithMessage:initiatedByFrame:completionHandler:))]
        fn alert(&self, view: &WKWebView, message: &NSString, _frame: &WKFrameInfo, done: &DynBlock<dyn Fn()>) {
            let done = done.copy();
            dialog(view, message, &["OK"], None, move |_| done.call(()));
        }

        #[unsafe(method(webView:runJavaScriptConfirmPanelWithMessage:initiatedByFrame:completionHandler:))]
        fn confirm(&self, view: &WKWebView, message: &NSString, _frame: &WKFrameInfo, done: &DynBlock<dyn Fn(Bool)>) {
            let done = done.copy();
            dialog(view, message, &["OK", "Cancelar"], None, move |yes| done.call((Bool::new(yes),)));
        }

        #[unsafe(method(webView:runJavaScriptTextInputPanelWithPrompt:defaultText:initiatedByFrame:completionHandler:))]
        fn prompt(&self, view: &WKWebView, message: &NSString, text: Option<&NSString>, _frame: &WKFrameInfo, done: &DynBlock<dyn Fn(*mut NSString)>) {
            let done = done.copy();
            let field = NSTextField::textFieldWithString(text.unwrap_or(&NSString::new()), view.mtm());
            field.setFrame(NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(260.0, 24.0)));
            let typed = field.clone();
            dialog(view, message, &["OK", "Cancelar"], Some(&field), move |yes| {
                let text = typed.stringValue();
                done.call((if yes { Retained::as_ptr(&text).cast_mut() } else { null_mut() },));
            });
        }

        #[unsafe(method(webView:runOpenPanelWithParameters:initiatedByFrame:completionHandler:))]
        fn choose(&self, view: &WKWebView, wanted: &WKOpenPanelParameters, _frame: &WKFrameInfo, done: &DynBlock<dyn Fn(*mut NSArray<NSURL>)>) {
            let Some(window) = view.window() else { return done.call((null_mut(),)) };
            let done = done.copy();
            let panel = NSOpenPanel::openPanel(view.mtm());
            unsafe {
                panel.setAllowsMultipleSelection(wanted.allowsMultipleSelection());
                panel.setCanChooseDirectories(wanted.allowsDirectories());
                panel.setCanChooseFiles(!wanted.allowsDirectories());
            }
            let chosen = panel.clone();
            let answered = block2::RcBlock::new(move |answer: NSModalResponse| {
                let files = chosen.URLs();
                done.call((if answer == NSModalResponseOK { Retained::as_ptr(&files).cast_mut() } else { null_mut() },));
            });
            panel.beginSheetModalForWindow_completionHandler(&window, &answered);
        }
    }
);

/// Cais's shortcuts that make sense while the site has the keyboard. The others are left to the
/// site, which can have its own, such as ⌘K and ⌘B.
fn is_ours(key: &str) -> bool {
    matches!(key, "e" | "p" | "t" | "w" | "n" | "g" | "j" | "o" | "y" | "d" | "l" | "," | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9")
}

/// The site keeps the keyboard after a click on it, and the interface would not hear anything.
fn listen_to_keys() {
    let hear = block2::RcBlock::new(|event: NonNull<NSEvent>| -> *mut NSEvent {
        let pass = event.as_ptr();
        let event = unsafe { event.as_ref() };
        let flags = event.modifierFlags() & NSEventModifierFlags::DeviceIndependentFlagsMask;
        let command = flags.contains(NSEventModifierFlags::Command) && !flags.intersects(NSEventModifierFlags::Control | NSEventModifierFlags::Option);
        if !command {
            return pass;
        }
        let Some(key) = event.charactersIgnoringModifiers().map(|k| k.to_string().to_lowercase()) else { return pass };
        let shift = flags.contains(NSEventModifierFlags::Shift);
        VIEWS.with(|views| {
            let Ok(views) = views.try_borrow() else { return pass };
            let focused = views.iter().find(|view| {
                let focus = view.window().and_then(|w| w.firstResponder());
                focus.is_some_and(|f| f.downcast_ref::<NSView>().is_some_and(|f| f.isDescendantOf(view)))
            });
            let Some(view) = focused else { return pass };
            match key.as_str() {
                // In a site these are the browser's
                "r" => walk(&views, "reload"),
                "[" if !shift => walk(&views, "back"),
                "]" if !shift => walk(&views, "forward"),
                k if is_ours(k) => {
                    if let (Some(window), Some(ours)) = (view.window(), unsafe { view.superview() }) {
                        window.makeFirstResponder(Some(&ours));
                    }
                    return pass;
                }
                _ => return pass,
            }
            null_mut()
        })
    });
    // For as long as Cais is open
    std::mem::forget(unsafe { NSEvent::addLocalMonitorForEventsMatchingMask_handler(NSEventMask::KeyDown, &hear) });
}

fn attendant(mtm: MainThreadMarker) -> Retained<Attendant> {
    ATTENDANT.with(|kept| {
        kept.get_or_init(|| {
            listen_to_keys();
            unsafe { msg_send![Attendant::alloc(mtm), init] }
        })
        .clone()
    })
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
        for (source, main_only) in [(IN_PLACE, false), (TOGETHER, true), (ERRORS, true)] {
            let script = WKUserScript::initWithSource_injectionTime_forMainFrameOnly(
                WKUserScript::alloc(mtm),
                &NSString::from_str(source),
                WKUserScriptInjectionTime::AtDocumentStart,
                main_only,
            );
            config.userContentController().addUserScript(&script);
        }
        let view = WKWebView::initWithFrame_configuration(WKWebView::alloc(mtm), area.into(), &config);
        let attendant = attendant(mtm);
        view.setNavigationDelegate(Some(ProtocolObject::from_ref(&*attendant)));
        view.setUIDelegate(Some(ProtocolObject::from_ref(&*attendant)));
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

fn walk(views: &[Retained<WKWebView>], to: &str) {
    let Some(first) = views.first() else { return };
    unsafe {
        // Only the first one walks through the history: each has its own, and the others follow it
        match to {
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
}

pub fn go(app: &AppHandle, to: String) -> Result<(), String> {
    with_views(app, move |views| walk(views, &to))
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
                failed: FAILED.with_borrow(Clone::clone),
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
        return Err(CLOSED.into());
    }
    rx.recv_timeout(Duration::from_secs(10)).ok().flatten().ok_or("Não foi possível capturar a página.".into())
}

/// Runs a script that answers, as the body of an async function that gets `input`.
pub async fn ask(app: &AppHandle, script: &'static str, input: String, screen: usize) -> Result<Option<String>, String> {
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    let open = on_main(app, move |mtm| {
        VIEWS.with_borrow(|views| {
            let Some(view) = views.get(screen) else { return false };
            let done = block2::RcBlock::new(move |answer: *mut AnyObject, _: *mut NSError| {
                let text = unsafe { answer.as_ref() }.and_then(|a| a.downcast_ref::<NSString>()).map(|s| s.to_string());
                let _ = tx.try_send(text);
            });
            let input = NSString::from_str(&input);
            let arguments = NSDictionary::<NSString, AnyObject>::from_slices(&[&*NSString::from_str("input")], &[&**input]);
            unsafe {
                // The frameworks leave their notes about each element where only the page's own scripts see them
                view.callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(&NSString::from_str(script), Some(&arguments), None, &WKContentWorld::pageWorld(mtm), Some(&done));
            }
            true
        })
    })?;
    if !open {
        return Err(CLOSED.into());
    }
    // Nothing comes when the page goes away in the middle
    Ok(rx.recv().await.flatten())
}

/// Gives the keyboard back to the interface.
pub fn leave(app: &AppHandle) -> Result<(), String> {
    with_view(app, 0, |view| {
        if let (Some(window), Some(ours)) = (view.window(), unsafe { view.superview() }) {
            window.makeFirstResponder(Some(&ours));
        }
    })
}

pub fn clean(app: &AppHandle, except: Option<usize>) -> Result<(), String> {
    with_views(app, move |views| views.iter().enumerate().filter(|(i, _)| Some(*i) != except).for_each(|(_, view)| run(view, CLEAN)))
}
