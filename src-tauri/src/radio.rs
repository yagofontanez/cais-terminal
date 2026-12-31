//! The agents' radio: says out loud who finished or needs an answer, with the system's own voices, and
//! notices the right ⌥ held to answer, even while another app is in front.
#[cfg(windows)]
#[path = "radio/windows.rs"]
mod voice;

#[cfg(target_os = "macos")]
use std::{
    io::Write,
    process::{Child, Command, Stdio},
    sync::Mutex,
};
use std::{
    sync::atomic::{AtomicU64, Ordering},
    thread,
    time::{Duration, Instant},
};
use tauri::{async_runtime::spawn_blocking, ipc::Channel};
#[cfg(windows)]
use voice::{in_a_call, say, stop};

/// The same wait as in the message field, in voice.ts.
const HOLD: Duration = Duration::from_millis(220);
#[cfg(target_os = "macos")]
static SPEAKING: Mutex<Option<Child>> = Mutex::new(None);
/// Goes up whenever the key does not have to be looked at anymore.
static TURN: AtomicU64 = AtomicU64::new(0);

/// The best Brazilian voice in the list `say` gives. Downloaded ones sound better than those that come with the Mac.
#[cfg(target_os = "macos")]
fn pick_voice(list: &str, wanted: &[&str]) -> Option<String> {
    let voices: Vec<&str> = list.lines().filter_map(|l| Some(l.split_once(" pt_BR ")?.0.trim())).collect();
    let quality = |v: &&&str| ["Premium", "Enhanced", "Aprimorada"].iter().any(|q| v.contains(q));
    if let Some(voice) = wanted.iter().find_map(|w| voices.iter().find(|v| v.starts_with(w))) {
        return Some(voice.to_string());
    }
    voices.iter().find(quality).or_else(|| voices.iter().find(|v| v.starts_with("Luciana"))).or(voices.first()).map(|v| v.to_string())
}

/// How someone talks: the voices that suit them best, in order, and how fast, from -10 to 10.
#[derive(Clone, Copy, Default)]
pub struct Manner {
    /// Only macOS has more than one voice in Portuguese to choose from.
    #[cfg_attr(windows, allow(dead_code))]
    pub voices: &'static [&'static str],
    pub speed: i32,
}

/// `say` obeys orders written as [[...]] inside the text.
#[cfg(target_os = "macos")]
fn plain(text: &str) -> String {
    text.chars().map(|c| if matches!(c, '[' | ']') || c.is_control() { ' ' } else { c }).collect()
}

#[cfg(target_os = "macos")]
fn stop() {
    if let Some(mut child) = SPEAKING.lock().unwrap().take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

/// Someone is using the microphone, as in a call: not the time to talk.
#[cfg(target_os = "macos")]
fn in_a_call() -> bool {
    use objc2_core_audio::*;
    use std::ptr::{null, NonNull};
    let read = |object: AudioObjectID, selector: u32| -> Option<u32> {
        let mut at = AudioObjectPropertyAddress { mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain };
        let (mut value, mut size) = (0u32, 4u32);
        let status = unsafe { AudioObjectGetPropertyData(object, NonNull::from(&mut at), 0, null(), NonNull::from(&mut size), NonNull::from(&mut value).cast()) };
        (status == 0).then_some(value)
    };
    read(kAudioObjectSystemObject as AudioObjectID, kAudioHardwarePropertyDefaultInputDevice)
        .and_then(|device| read(device, kAudioDevicePropertyDeviceIsRunningSomewhere))
        .is_some_and(|running| running != 0)
}

/// Whether it can talk now.
#[tauri::command(async)]
pub fn radio_free() -> bool {
    !in_a_call()
}

#[cfg(target_os = "macos")]
fn say(text: &str, manner: Manner) -> Result<bool, String> {
    static VOICES: Mutex<Option<String>> = Mutex::new(None);
    let voice = {
        let mut kept = VOICES.lock().unwrap();
        let list = kept.get_or_insert_with(|| {
            let list = Command::new("/usr/bin/say").args(["-v", "?"]).output();
            list.map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default()
        });
        pick_voice(list, manner.voices).ok_or("Este Mac não tem uma voz em português. Baixe uma em Ajustes, Acessibilidade, Conteúdo Falado.")?
    };
    // Words per minute. Without it, the pace chosen in the system's settings
    let pace = (manner.speed != 0).then(|| (180 + manner.speed * 10).to_string());
    stop();
    let mut child = Command::new("/usr/bin/say").args(["-v", &voice, "-f", "-"]).args(pace.iter().flat_map(|p| ["-r", p])).stdin(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())?;
    let id = child.id();
    if let Some(mut input) = child.stdin.take() {
        let _ = input.write_all(plain(text).as_bytes());
    }
    *SPEAKING.lock().unwrap() = Some(child);
    loop {
        {
            let mut now = SPEAKING.lock().unwrap();
            // Stopped, or already saying something else
            let Some(child) = now.as_mut().filter(|c| c.id() == id) else { return Ok(false) };
            if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
                *now = None;
                return Ok(status.success());
            }
        }
        thread::sleep(Duration::from_millis(40));
    }
}

/// Returns when it finished talking. False when it was stopped halfway. `who` is one of the difficult
/// clients, when it is not the radio itself.
#[tauri::command]
pub async fn radio_say(text: String, who: Option<String>) -> Result<bool, String> {
    let manner = who.and_then(|w| crate::client::manner(&w)).unwrap_or_default();
    spawn_blocking(move || say(&text, manner)).await.map_err(|e| e.to_string())?
}

#[tauri::command(async)]
pub fn radio_stop() {
    stop();
}

#[cfg(target_os = "macos")]
fn answer_key() -> bool {
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventSourceKeyState(state: i32, key: u16) -> bool;
    }
    const SESSION: i32 = 0;
    const RIGHT_OPTION: u16 = 0x3D;
    unsafe { CGEventSourceKeyState(SESSION, RIGHT_OPTION) }
}
#[cfg(not(target_os = "macos"))]
fn answer_key() -> bool {
    false
}

/// Tells when the right ⌥ is being held and when it is let go, until `radio_unkey`. A quick press, as
/// for an accent, is not told, and no other key is looked at.
#[tauri::command]
pub fn radio_key(on: Channel<bool>) {
    let turn = TURN.fetch_add(1, Ordering::SeqCst) + 1;
    thread::spawn(move || {
        // Already down when it starts, it was pressed for something else
        let mut since = answer_key().then_some(None);
        while TURN.load(Ordering::SeqCst) == turn {
            thread::sleep(Duration::from_millis(25));
            let told = matches!(since, Some(None));
            let news = match (answer_key(), &since) {
                (true, None) => {
                    since = Some(Some(Instant::now()));
                    continue;
                }
                (true, Some(Some(start))) if start.elapsed() >= HOLD => {
                    since = Some(None);
                    true
                }
                (false, Some(_)) => {
                    since = None;
                    if !told {
                        continue;
                    }
                    false
                }
                _ => continue,
            };
            if on.send(news).is_err() {
                break;
            }
        }
    });
}

#[tauri::command]
pub fn radio_unkey() {
    TURN.fetch_add(1, Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    #[cfg(target_os = "macos")]
    use super::*;

    #[cfg(target_os = "macos")]
    #[test]
    fn prefers_a_downloaded_voice() {
        let list = "Alice               it_IT    # Ciao\nEddy (Português (Brasil)) pt_BR    # Olá\nLuciana             pt_BR    # Olá\n";
        assert_eq!(pick_voice(list, &[]).as_deref(), Some("Luciana"));
        assert_eq!(pick_voice(&format!("{list}Felipe (Enhanced)   pt_BR    # Olá\n"), &[]).as_deref(), Some("Felipe (Enhanced)"));
        assert_eq!(pick_voice("Alice               it_IT    # Ciao\n", &[]), None);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn each_client_has_a_voice_of_their_own_when_the_mac_has_it() {
        let list = "Grandma (Português (Brasil)) pt_BR    # Olá\nLuciana             pt_BR    # Olá\n";
        assert_eq!(pick_voice(list, &["Grandma"]).as_deref(), Some("Grandma (Português (Brasil))"));
        assert_eq!(pick_voice(list, &["Rocko"]).as_deref(), Some("Luciana"));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_name_cannot_give_orders_to_the_voice() {
        assert_eq!(plain("loja [[volm 1]]\nfim"), "loja   volm 1   fim");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_mac_answers() {
        let _ = in_a_call();
        assert!(!answer_key());
    }
}
