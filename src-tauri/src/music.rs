//! The beat of what Spotify plays, for the eclipse to move with it. Only Spotify is heard, not the
//! rest of the Mac. No sound is kept: from each instant only two numbers go to the interface.
use serde::Serialize;
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::ipc::Channel;

#[derive(Serialize, Clone, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Pulse {
    /// The beat and how full the music is, each from 0 to 1.
    Now(f32, f32),
    /// Spotify plays but nothing is heard: the permission was denied, or it plays somewhere else.
    Silent,
    /// This version of macOS cannot do it.
    Unsupported,
}

/// Turns the loudness of each instant into movement, whatever the volume of the song.
#[derive(Default)]
struct Beat {
    top_low: f32,
    top_all: f32,
    average: f32,
    beat: f32,
    loud: f32,
}

impl Beat {
    /// `low` is the bass and `all` everything, as measured over the last `dt` seconds.
    fn hear(&mut self, low: f32, all: f32, dt: f32) -> (f32, f32) {
        // Forgets the loudest moment slowly, so a quiet song moves as much as a loud one
        let forget = (-dt / 8.0).exp();
        self.top_low = (self.top_low * forget).max(low).max(0.002);
        self.top_all = (self.top_all * forget).max(all).max(0.004);
        let (low, all) = (low / self.top_low, all / self.top_all);
        // A beat is bass that rises above what it has been; a held note is not
        let hit = ((low - self.average) * 2.2 - 0.25).clamp(0.0, 1.0);
        self.average += (low - self.average) * (1.0 - (-dt / 0.35).exp());
        self.beat = (self.beat * (-dt / 0.2).exp()).max(hit);
        self.loud += (all - self.loud) * (1.0 - (-dt / 0.25).exp());
        (self.beat, self.loud)
    }
}

/// Who is listening now. A new one, or none, ends the thread of the last.
static TURN: AtomicU64 = AtomicU64::new(0);

#[cfg(target_os = "macos")]
mod tap {
    use super::{Beat, Pulse, TURN};
    use objc2::{available, rc::Retained, AllocAnyThread};
    use objc2_core_audio::*;
    use objc2_core_audio_types::{kAudioFormatFlagIsFloat, AudioBufferList, AudioStreamBasicDescription, AudioTimeStamp};
    use objc2_core_foundation::{CFDictionary, CFRetained, CFString};
    use objc2_foundation::{NSArray, NSDictionary, NSNumber, NSObject, NSString};
    use std::{
        ffi::{c_void, CStr},
        mem::size_of,
        ptr::{null, null_mut, NonNull},
        sync::atomic::{AtomicU32, Ordering::Relaxed},
        thread::sleep,
        time::{Duration, Instant},
    };
    use tauri::ipc::Channel;

    // Written by the audio thread, which cannot wait for a lock, and taken by the one below. A sum
    // that slips between the two only makes one instant a little quieter.
    struct F(AtomicU32);
    impl F {
        const fn new() -> Self {
            F(AtomicU32::new(0))
        }
        fn get(&self) -> f32 {
            f32::from_bits(self.0.load(Relaxed))
        }
        fn set(&self, v: f32) {
            self.0.store(v.to_bits(), Relaxed)
        }
        fn take(&self) -> f32 {
            f32::from_bits(self.0.swap(0, Relaxed))
        }
    }
    static LOW: F = F::new();
    static ALL: F = F::new();
    static COUNT: F = F::new();
    static SMOOTH: [F; 2] = [F::new(), F::new()];
    static KEEP: F = F::new();

    unsafe extern "C-unwind" fn heard(_: AudioObjectID, _: NonNull<AudioTimeStamp>, input: NonNull<AudioBufferList>, _: NonNull<AudioTimeStamp>, _: NonNull<AudioBufferList>, _: NonNull<AudioTimeStamp>, _: *mut c_void) -> i32 {
        let list = input.as_ref();
        let buffer = &list.mBuffers[0];
        if list.mNumberBuffers == 0 || buffer.mData.is_null() || buffer.mNumberChannels == 0 {
            return 0;
        }
        let samples = std::slice::from_raw_parts(buffer.mData as *const f32, buffer.mDataByteSize as usize / 4);
        let channels = buffer.mNumberChannels as usize;
        let (mut a, mut b, keep) = (SMOOTH[0].get(), SMOOTH[1].get(), KEEP.get());
        let (mut low, mut all) = (0.0, 0.0);
        for frame in samples.chunks_exact(channels) {
            let s = frame.iter().sum::<f32>() / channels as f32;
            // What is left after smoothing twice is the bass
            a = s + (a - s) * keep;
            b = a + (b - a) * keep;
            low += b * b;
            all += s * s;
        }
        if (a + b).is_finite() {
            SMOOTH[0].set(a);
            SMOOTH[1].set(b);
            LOW.set(LOW.get() + low);
            ALL.set(ALL.get() + all);
        }
        COUNT.set(COUNT.get() + (samples.len() / channels) as f32);
        0
    }

    fn address(selector: u32) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress { mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain }
    }

    /// Fills `out` and says how much of it, in bytes.
    unsafe fn read<T>(object: AudioObjectID, selector: u32, out: &mut [T]) -> Option<usize> {
        let (mut at, mut size) = (address(selector), std::mem::size_of_val(out) as u32);
        let status = AudioObjectGetPropertyData(object, NonNull::from(&mut at), 0, null(), NonNull::from(&mut size), NonNull::new(out.as_mut_ptr())?.cast());
        (status == 0).then_some(size as usize)
    }

    /// Spotify and its helpers, as far as they have sound to play.
    fn spotify() -> Vec<AudioObjectID> {
        let mut all = [0 as AudioObjectID; 512];
        let size = unsafe { read(kAudioObjectSystemObject as u32, kAudioHardwarePropertyProcessObjectList, &mut all) }.unwrap_or(0);
        let mine = |id: &AudioObjectID| {
            let mut name = [null_mut::<CFString>()];
            unsafe { read(*id, kAudioProcessPropertyBundleID, &mut name) };
            let name = NonNull::new(name[0]).map(|n| unsafe { CFRetained::from_raw(n) }.to_string()).unwrap_or_default();
            name == "com.spotify.client" || name.starts_with("com.spotify.client.")
        };
        all[..size / size_of::<AudioObjectID>()].iter().copied().filter(mine).collect()
    }

    // Looked up at run time: macOS before 14.2 does not have them, and Cais would not open there
    type Create = unsafe extern "C-unwind" fn(*const CATapDescription, *mut AudioObjectID) -> i32;
    type Destroy = unsafe extern "C-unwind" fn(AudioObjectID) -> i32;
    unsafe fn symbol(name: &CStr) -> Option<NonNull<c_void>> {
        NonNull::new(libc::dlsym(libc::RTLD_DEFAULT, name.as_ptr()))
    }

    #[derive(Default)]
    struct Tap {
        tap: AudioObjectID,
        device: AudioObjectID,
        run: AudioDeviceIOProcID,
        of: Vec<AudioObjectID>,
    }

    impl Tap {
        /// Whatever was made before a failure is undone by `drop`.
        unsafe fn open(of: Vec<AudioObjectID>) -> Result<Tap, &'static str> {
            let mut made = Tap { of, ..Default::default() };
            let create: Create = std::mem::transmute(symbol(c"AudioHardwareCreateProcessTap").ok_or("symbol")?);
            let ids: Vec<Retained<NSNumber>> = made.of.iter().map(|id| NSNumber::new_u32(*id)).collect();
            let what = CATapDescription::initStereoMixdownOfProcesses(CATapDescription::alloc(), &NSArray::from_retained_slice(&ids));
            what.setName(&NSString::from_str("Cais"));
            what.setPrivate(true);
            if create(&*what, &mut made.tap) != 0 {
                return Err("tap");
            }
            let mut format = [std::mem::zeroed::<AudioStreamBasicDescription>()];
            read(made.tap, kAudioTapPropertyFormat, &mut format).ok_or("format")?;
            let [f] = format;
            if f.mFormatFlags & kAudioFormatFlagIsFloat == 0 || f.mBitsPerChannel != 32 || f.mSampleRate <= 0.0 {
                return Err("format");
            }
            KEEP.set((-2.0 * std::f32::consts::PI * 130.0 / f.mSampleRate as f32).exp());

            // A device only Cais sees, with nothing but the tap: no microphone comes along
            let key = |k: &CStr| NSString::from_str(k.to_str().unwrap());
            let object = |o: Retained<NSString>| -> Retained<NSObject> { Retained::into_super(o) };
            let yes = || -> Retained<NSObject> { Retained::into_super(Retained::into_super(NSNumber::new_bool(true))) };
            let uid = what.UUID().UUIDString();
            let part = NSDictionary::from_retained_objects(
                &[&*key(kAudioSubTapUIDKey), &*key(kAudioSubTapDriftCompensationKey)],
                &[object(uid.clone()), yes()],
            );
            let parts: Retained<NSObject> = Retained::into_super(NSArray::from_retained_slice(&[part]));
            let device = NSDictionary::from_retained_objects(
                &[&*key(kAudioAggregateDeviceNameKey), &*key(kAudioAggregateDeviceUIDKey), &*key(kAudioAggregateDeviceIsPrivateKey), &*key(kAudioAggregateDeviceTapAutoStartKey), &*key(kAudioAggregateDeviceTapListKey)],
                &[object(NSString::from_str("Cais")), object(NSString::from_str(&format!("dev.cais.pulse.{uid}"))), yes(), yes(), parts],
            );
            // NSDictionary and CFDictionary are the same object
            let device = &*(Retained::as_ptr(&device) as *const CFDictionary);
            if AudioHardwareCreateAggregateDevice(device, NonNull::from(&mut made.device)) != 0 {
                return Err("device");
            }
            if AudioDeviceCreateIOProcID(made.device, Some(heard), null_mut(), NonNull::from(&mut made.run)) != 0 {
                return Err("proc");
            }
            if AudioDeviceStart(made.device, made.run) != 0 {
                return Err("start");
            }
            Ok(made)
        }
    }

    impl Drop for Tap {
        fn drop(&mut self) {
            unsafe {
                if self.run.is_some() {
                    AudioDeviceStop(self.device, self.run);
                    AudioDeviceDestroyIOProcID(self.device, self.run);
                }
                if self.device != 0 {
                    AudioHardwareDestroyAggregateDevice(self.device);
                }
                if self.tap != 0 {
                    if let Some(destroy) = symbol(c"AudioHardwareDestroyProcessTap") {
                        std::mem::transmute::<NonNull<c_void>, Destroy>(destroy)(self.tap);
                    }
                }
            }
        }
    }

    const TICK: Duration = Duration::from_millis(33);

    pub fn listen(turn: u64, on: Channel<Pulse>) {
        let mine = || TURN.load(std::sync::atomic::Ordering::SeqCst) == turn;
        if !available!(macos = 14.2) {
            let _ = on.send(Pulse::Unsupported);
            return;
        }
        let mut tap: Option<Tap> = None;
        let mut beat = Beat::default();
        let (mut looked, mut last, mut sound, mut alive) = (None::<Instant>, Instant::now(), Instant::now(), Instant::now());
        let mut told = false;
        while mine() {
            // Spotify can open, close or change helpers, and headphones come and go
            if looked.is_none_or(|t| t.elapsed() > Duration::from_secs(2)) {
                looked = Some(Instant::now());
                let now = spotify();
                let stuck = alive.elapsed() > Duration::from_secs(4);
                if stuck || tap.as_ref().is_none_or(|t| t.of != now) {
                    tap = None;
                    if !now.is_empty() {
                        tap = unsafe { Tap::open(now) }.map_err(|e| eprintln!("music: {e}")).ok();
                    }
                    alive = Instant::now();
                }
            }
            sleep(TICK);
            let dt = last.elapsed().as_secs_f32().min(0.2);
            last = Instant::now();
            let (count, low, all) = (COUNT.take(), LOW.take(), ALL.take());
            if count > 0.0 {
                alive = Instant::now();
            }
            let rms = |sum: f32| (sum / count.max(1.0)).sqrt();
            if all > 0.0 {
                sound = Instant::now();
                told = false;
            }
            // Audio comes in blocks that can be longer than a tick
            if count == 0.0 && alive.elapsed() < Duration::from_millis(150) {
                continue;
            }
            let (b, l) = beat.hear(rms(low), rms(all), dt);
            if on.send(Pulse::Now(b, l)).is_err() {
                return;
            }
            if !told && sound.elapsed() > Duration::from_secs(6) {
                told = true;
                let _ = on.send(Pulse::Silent);
            }
        }
    }

    /// Needs Spotify open. Says whether macOS accepts all the steps, permission aside.
    #[cfg(test)]
    #[test]
    #[ignore]
    fn the_mac_accepts_it() {
        let of = spotify();
        println!("spotify: {of:?}");
        assert!(!of.is_empty());
        let tap = unsafe { Tap::open(of) }.unwrap();
        sleep(Duration::from_millis(1500));
        println!("amostras: {} soma: {}", COUNT.take(), ALL.take());
        drop(tap);
        COUNT.take();
        sleep(Duration::from_millis(300));
        assert_eq!(COUNT.take(), 0.0);
    }
}

/// Only for while the eclipse is on screen and Spotify plays.
#[tauri::command]
pub fn music_listen(on: Channel<Pulse>) {
    let turn = TURN.fetch_add(1, Ordering::SeqCst) + 1;
    #[cfg(target_os = "macos")]
    std::thread::spawn(move || tap::listen(turn, on));
    #[cfg(not(target_os = "macos"))]
    let _ = (turn, on.send(Pulse::Unsupported));
}

#[tauri::command]
pub fn music_stop() {
    TURN.fetch_add(1, Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::Beat;

    /// Ten seconds with a drum twice a second over a held note, then counts how many times it moved.
    fn beats(volume: f32, drum: f32) -> usize {
        let (mut beat, mut up, mut count) = (Beat::default(), false, 0);
        for i in 0..300 {
            let t = i as f32 / 30.0;
            let kick = drum * (-(t % 0.5) / 0.08).exp();
            let (b, l) = beat.hear((0.2 + kick) * volume, (0.4 + kick) * volume, 1.0 / 30.0);
            assert!((0.0..=1.0).contains(&b) && (0.0..=1.0).contains(&l));
            if t > 2.0 {
                count += (b > 0.5 && !up) as usize;
                up = b > 0.3 && (up || b > 0.5);
            }
        }
        count
    }

    #[test]
    fn each_drum_is_one_beat_at_any_volume() {
        for volume in [0.02, 0.3, 1.0] {
            assert!((15..=17).contains(&beats(volume, 0.6)), "{volume}: {}", beats(volume, 0.6));
        }
    }

    #[test]
    fn a_held_note_and_silence_do_not_move_it() {
        assert_eq!(beats(0.5, 0.0), 0);
        assert_eq!(beats(0.0, 0.6), 0);
    }
}
