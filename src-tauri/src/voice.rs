//! Dictation with the Mac's own speech recognition. It only runs on the device: without a model for
//! Portuguese on this Mac it refuses, instead of sending the voice to Apple.
use serde::Serialize;
use tauri::ipc::Channel;

#[derive(Serialize, Clone)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Heard {
    /// All that was understood since the last `end`. `last` when nothing else will come.
    Text { text: String, end: bool, last: bool },
    /// How loud the voice is, from 0 to 1.
    Level { value: f32 },
    Error { text: String },
}

/// Loudness as ears tell it: 0 at -50 dB, 1 at -12 dB.
fn loudness(samples: &[f32]) -> f32 {
    let power = samples.iter().map(|s| s * s).sum::<f32>() / samples.len().max(1) as f32;
    ((10.0 * power.max(1e-10).log10() + 50.0) / 38.0).clamp(0.0, 1.0)
}

#[cfg(target_os = "macos")]
mod mac {
    use super::{loudness, Heard};
    use block2::RcBlock;
    use objc2::{available, exception, rc::Retained, runtime::Bool, AllocAnyThread};
    use objc2_avf_audio::{AVAudioApplication, AVAudioApplicationRecordPermission, AVAudioEngine, AVAudioPCMBuffer, AVAudioTime};
    use objc2_foundation::{NSError, NSLocale, NSOperationQueue, NSString};
    use objc2_speech::{SFSpeechAudioBufferRecognitionRequest, SFSpeechRecognitionResult, SFSpeechRecognitionTask, SFSpeechRecognizer, SFSpeechRecognizerAuthorizationStatus};
    use std::{
        panic::AssertUnwindSafe,
        ptr::NonNull,
        sync::{mpsc, Mutex},
        time::Duration,
    };
    use tauri::ipc::Channel;

    struct Live {
        engine: Retained<AVAudioEngine>,
        request: Retained<SFSpeechAudioBufferRecognitionRequest>,
        task: Retained<SFSpeechRecognitionTask>,
        /// Has to outlive the task.
        _recognizer: Retained<SFSpeechRecognizer>,
        open: bool,
    }
    // Only touched under the lock below, and none of these classes belongs to the main thread
    unsafe impl Send for Live {}
    static LIVE: Mutex<Option<Live>> = Mutex::new(None);

    const WAIT: Duration = Duration::from_secs(120);

    fn microphone(ask: bool) -> Option<bool> {
        // Before macOS 14 the question comes up by itself when the microphone opens
        if !available!(macos = 14.0) {
            return Some(true);
        }
        let status = || unsafe { AVAudioApplication::sharedInstance().recordPermission() };
        if ask && status() == AVAudioApplicationRecordPermission::Undetermined {
            let (send, receive) = mpsc::channel();
            let answer = RcBlock::new(move |_: Bool| { let _ = send.send(()); });
            unsafe { AVAudioApplication::requestRecordPermissionWithCompletionHandler(&answer) };
            let _ = receive.recv_timeout(WAIT);
        }
        match status() {
            AVAudioApplicationRecordPermission::Granted => Some(true),
            AVAudioApplicationRecordPermission::Undetermined => None,
            _ => Some(false),
        }
    }

    fn speech(ask: bool) -> Option<bool> {
        let status = || unsafe { SFSpeechRecognizer::authorizationStatus() };
        if ask && status() == SFSpeechRecognizerAuthorizationStatus::NotDetermined {
            let (send, receive) = mpsc::channel();
            let answer = RcBlock::new(move |_: SFSpeechRecognizerAuthorizationStatus| { let _ = send.send(()); });
            unsafe { SFSpeechRecognizer::requestAuthorization(&answer) };
            let _ = receive.recv_timeout(WAIT);
        }
        match status() {
            SFSpeechRecognizerAuthorizationStatus::Authorized => Some(true),
            SFSpeechRecognizerAuthorizationStatus::NotDetermined => None,
            _ => Some(false),
        }
    }

    pub fn access(ask: bool) -> &'static str {
        match microphone(ask) {
            Some(false) => return "microphone",
            None => return "unasked",
            _ => {}
        }
        match speech(ask) {
            Some(true) => "granted",
            Some(false) => "speech",
            None => "unasked",
        }
    }

    fn explain(error: &NSError) -> Option<String> {
        match error.code() {
            // Nothing was said, or it was cancelled
            1110 | 216 | 301 | 203 => None,
            201 => Some("Ligue o Ditado em Ajustes do Sistema, Teclado.".into()),
            _ => Some(format!("O Mac não conseguiu ouvir: {}", error.localizedDescription())),
        }
    }

    pub fn start(on: Channel<Heard>) -> Result<(), String> {
        let mut live = LIVE.lock().unwrap();
        close(&mut live, true);
        // Audio units throw when there is no microphone to open
        let made = exception::catch(AssertUnwindSafe(|| unsafe { open(on) }));
        *live = Some(made.map_err(|_| "Nenhum microfone respondeu.".to_string())??);
        Ok(())
    }

    unsafe fn open(on: Channel<Heard>) -> Result<Live, String> {
        let locale = NSLocale::localeWithLocaleIdentifier(&NSString::from_str("pt-BR"));
        let recognizer = SFSpeechRecognizer::initWithLocale(SFSpeechRecognizer::alloc(), &locale)
            .filter(|r| r.supportsOnDeviceRecognition())
            .ok_or("Este Mac não tem o reconhecimento de voz em português sem internet.")?;
        // Answers would come on the main thread otherwise
        recognizer.setQueue(&NSOperationQueue::new());
        let request = SFSpeechAudioBufferRecognitionRequest::new();
        request.setRequiresOnDeviceRecognition(true);
        request.setShouldReportPartialResults(true);
        if available!(macos = 13.0) {
            request.setAddsPunctuation(true);
        }

        let engine = AVAudioEngine::new();
        let input = engine.inputNode();
        let format = input.outputFormatForBus(0);
        if format.sampleRate() <= 0.0 || format.channelCount() == 0 {
            return Err("Nenhum microfone encontrado.".into());
        }
        let (to, level) = (request.clone(), on.clone());
        let tap = RcBlock::new(move |buffer: NonNull<AVAudioPCMBuffer>, _: NonNull<AVAudioTime>| {
            let buffer = buffer.as_ref();
            to.appendAudioPCMBuffer(buffer);
            let data = buffer.floatChannelData();
            if !data.is_null() {
                let samples = std::slice::from_raw_parts((*data).as_ptr(), buffer.frameLength() as usize);
                let _ = level.send(Heard::Level { value: loudness(samples) });
            }
        });
        input.installTapOnBus_bufferSize_format_block(0, 2048, Some(&format), RcBlock::as_ptr(&tap));
        engine.prepare();
        if let Err(error) = engine.startAndReturnError() {
            input.removeTapOnBus(0);
            return Err(format!("O microfone não abriu: {}", error.localizedDescription()));
        }
        let answer = RcBlock::new(move |result: *mut SFSpeechRecognitionResult, error: *mut NSError| {
            let _ = on.send(match (result.as_ref(), error.as_ref()) {
                (Some(result), _) => Heard::Text {
                    text: result.bestTranscription().formattedString().to_string(),
                    end: result.speechRecognitionMetadata().is_some(),
                    last: result.isFinal(),
                },
                (_, Some(error)) => match explain(error) {
                    Some(text) => Heard::Error { text },
                    None => Heard::Text { text: String::new(), end: true, last: true },
                },
                _ => return,
            });
        });
        let task = recognizer.recognitionTaskWithRequest_resultHandler(&request, &answer);
        Ok(Live { engine, request, task, _recognizer: recognizer, open: true })
    }

    /// Lets go of the microphone. What was said until now is still understood, unless `cancel`.
    fn close(live: &mut Option<Live>, cancel: bool) {
        let Some(l) = live else { return };
        let was_open = std::mem::replace(&mut l.open, false);
        let _ = exception::catch(AssertUnwindSafe(|| unsafe {
            if was_open {
                l.engine.inputNode().removeTapOnBus(0);
                l.engine.stop();
                l.request.endAudio();
            }
            if cancel {
                l.task.cancel();
            }
        }));
        if cancel {
            *live = None;
        }
    }

    pub fn stop(cancel: bool) {
        close(&mut LIVE.lock().unwrap(), cancel);
    }
}

#[cfg(not(target_os = "macos"))]
mod mac {
    pub fn access(_: bool) -> &'static str {
        "speech"
    }
    pub fn start(_: tauri::ipc::Channel<super::Heard>) -> Result<(), String> {
        Err("Só funciona no macOS.".into())
    }
    pub fn stop(_: bool) {}
}

/// "granted", "unasked", or which one was denied: "microphone" or "speech".
#[tauri::command(async)]
pub fn voice_access(ask: bool) -> &'static str {
    mac::access(ask)
}

#[tauri::command(async)]
pub fn voice_start(on: Channel<Heard>) -> Result<(), String> {
    mac::start(on)
}

#[tauri::command(async)]
pub fn voice_stop(cancel: bool) {
    mac::stop(cancel);
}

#[cfg(test)]
mod tests {
    use super::loudness;

    #[test]
    fn loudness_follows_the_voice() {
        assert_eq!(loudness(&[]), 0.0);
        assert_eq!(loudness(&[0.0; 64]), 0.0);
        assert_eq!(loudness(&[0.9; 64]), 1.0);
        let (low, high) = (loudness(&[0.01; 64]), loudness(&[0.05; 64]));
        assert!(0.1 < low && low < high && high < 0.9, "{low} {high}");
    }
}
