use std::sync::atomic::{AtomicU64, Ordering};
use windows::{
    core::{w, Result, HSTRING, PCWSTR},
    Win32::{
        Foundation::WAIT_OBJECT_0,
        Media::{
            Audio::{eCapture, AudioSessionStateActive, IAudioSessionManager2, IMMDeviceEnumerator, MMDeviceEnumerator, DEVICE_STATE_ACTIVE},
            Speech::{
                ISpObjectToken, ISpObjectTokenCategory, ISpVoice, SpObjectTokenCategory, SpVoice, SPCAT_VOICES, SPF_ASYNC, SPF_IS_NOT_XML,
                SPF_PURGEBEFORESPEAK,
            },
        },
        System::{
            Com::{CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED},
            Threading::WaitForSingleObject,
        },
    },
};

/// Goes up whenever what is being said has to stop.
static TURN: AtomicU64 = AtomicU64::new(0);

const NO_VOICE: &str = "Este Windows não tem uma voz em português. Baixe uma em Configurações, Hora e idioma, Fala.";

/// Runs with the system's objects at hand in this thread, whichever it is.
fn with_com<T>(run: impl FnOnce() -> T) -> T {
    let ready = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok();
    let answer = run();
    if ready {
        unsafe { CoUninitialize() };
    }
    answer
}

/// A Brazilian voice. The newer ones are kept in a list of their own.
fn pick_voice() -> Option<ISpObjectToken> {
    [SPCAT_VOICES, w!("HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Speech_OneCore\\Voices")].into_iter().find_map(|list| unsafe {
        let voices: ISpObjectTokenCategory = CoCreateInstance(&SpObjectTokenCategory, None, CLSCTX_ALL).ok()?;
        voices.SetId(list, false).ok()?;
        let mut found = None;
        voices.EnumTokens(w!("Language=416"), PCWSTR::null()).ok()?.Next(1, &mut found, None).ok()?;
        found
    })
}

/// Returns when it finished talking. False when it was stopped halfway.
pub fn say(text: &str, manner: super::Manner) -> std::result::Result<bool, String> {
    let mine = TURN.fetch_add(1, Ordering::SeqCst) + 1;
    with_com(|| {
        let token = pick_voice().ok_or(NO_VOICE)?;
        let speak = || -> Result<bool> {
            unsafe {
                let voice: ISpVoice = CoCreateInstance(&SpVoice, None, CLSCTX_ALL)?;
                voice.SetVoice(&token)?;
                voice.SetRate(manner.speed)?;
                // As plain text, or a name could give orders to the voice
                voice.Speak(&HSTRING::from(text), (SPF_ASYNC.0 | SPF_IS_NOT_XML.0) as u32, None)?;
                let done = voice.SpeakCompleteEvent();
                while WaitForSingleObject(done, 40) != WAIT_OBJECT_0 {
                    if TURN.load(Ordering::SeqCst) != mine {
                        voice.Speak(PCWSTR::null(), SPF_PURGEBEFORESPEAK.0 as u32, None)?;
                        return Ok(false);
                    }
                }
                Ok(true)
            }
        };
        speak().map_err(|e| e.message())
    })
}

pub fn stop() {
    TURN.fetch_add(1, Ordering::SeqCst);
}

/// Someone is using a microphone, as in a call: not the time to talk.
pub fn in_a_call() -> bool {
    let listening = || -> Result<bool> {
        unsafe {
            let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let microphones = devices.EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE)?;
            for i in 0..microphones.GetCount()? {
                let sessions = microphones.Item(i)?.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None)?.GetSessionEnumerator()?;
                for j in 0..sessions.GetCount()? {
                    if sessions.GetSession(j)?.GetState()? == AudioSessionStateActive {
                        return Ok(true);
                    }
                }
            }
            Ok(false)
        }
    };
    with_com(|| listening().unwrap_or(false))
}
