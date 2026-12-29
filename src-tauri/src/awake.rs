//! Keeps the computer from sleeping, and Cais from being slowed down, while missions run. The screen
//! can still turn off. Both commands below run on the main thread, which is the one that holds it.

#[cfg(target_os = "macos")]
fn hold(on: bool) {
    use objc2::{rc::Retained, runtime::{NSObjectProtocol, ProtocolObject}};
    use objc2_foundation::{ns_string, NSActivityOptions, NSProcessInfo};
    use std::cell::RefCell;
    thread_local! {
        static HELD: RefCell<Option<Retained<ProtocolObject<dyn NSObjectProtocol>>>> = const { RefCell::new(None) };
    }
    HELD.with_borrow_mut(|held| {
        let info = NSProcessInfo::processInfo();
        if on && held.is_none() {
            *held = Some(info.beginActivityWithOptions_reason(NSActivityOptions::UserInitiated, ns_string!("Missões em andamento")));
        } else if !on {
            if let Some(activity) = held.take() {
                unsafe { info.endActivity(&activity) };
            }
        }
    });
}

#[cfg(windows)]
fn hold(on: bool) {
    use windows::Win32::System::Power::{SetThreadExecutionState, ES_CONTINUOUS, ES_SYSTEM_REQUIRED};
    unsafe { SetThreadExecutionState(if on { ES_CONTINUOUS | ES_SYSTEM_REQUIRED } else { ES_CONTINUOUS }) };
}

#[tauri::command]
pub fn awake(on: bool) {
    hold(on);
}
