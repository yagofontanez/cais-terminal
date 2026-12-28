//! Replaces the installed app with the latest one built in the project folder it came from. The app is
//! a folder on macOS and a single file on Windows.
use crate::system;
use std::{
    collections::hash_map::DefaultHasher,
    fs,
    hash::Hasher,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::Mutex,
    time::{Duration, SystemTime},
};
use tauri::{AppHandle, State};

#[cfg(not(windows))]
const BUILDS: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/target/release/bundle/macos");
#[cfg(windows)]
const BUILDS: &str = concat!(env!("CARGO_MANIFEST_DIR"), "\\target\\release");

pub struct Updater {
    installed: PathBuf,
    build: PathBuf,
    /// What this process is running, even if the file on disk is replaced meanwhile.
    running: u64,
    /// The last build looked at, so its contents are read only once.
    seen: Mutex<Option<(SystemTime, bool)>>,
}

fn executable(app: &Path) -> PathBuf {
    if cfg!(windows) { app.into() } else { app.join("Contents/MacOS/cais") }
}

fn discard(app: &Path) {
    let _ = if app.is_dir() { fs::remove_dir_all(app) } else { fs::remove_file(app) };
}

fn beside(app: &Path, suffix: &str) -> PathBuf {
    app.with_file_name(format!(".{}.{suffix}", app.file_name().unwrap_or_default().to_string_lossy()))
}

#[cfg(unix)]
fn copy(from: &Path, to: &Path) -> Result<(), String> {
    let copied = Command::new("/usr/bin/ditto").args([from, to]).output().map_err(|e| e.to_string())?;
    if copied.status.success() { Ok(()) } else { Err(String::from_utf8_lossy(&copied.stderr).trim().into()) }
}

#[cfg(windows)]
fn copy(from: &Path, to: &Path) -> Result<(), String> {
    fs::copy(from, to).map(drop).map_err(|e| e.to_string())
}

fn fingerprint(file: &Path) -> Option<u64> {
    let mut bytes = fs::read(file).ok()?;
    // Tauri writes the kind of installer after this mark, only in the file that goes inside it
    let mark = b"__TAURI_BUNDLE_TYPE_VAR_";
    let kinds: Vec<usize> = bytes.windows(mark.len()).enumerate().filter(|(_, w)| w == mark).map(|(at, _)| at + mark.len()).collect();
    for at in kinds {
        bytes.iter_mut().skip(at).take(3).for_each(|b| *b = 0);
    }
    let mut hasher = DefaultHasher::new();
    hasher.write(&bytes);
    Some(hasher.finish())
}

impl Updater {
    /// None when not running from an installed app, such as in development.
    pub fn new() -> Option<Self> {
        let exe = std::env::current_exe().ok()?;
        let installed = exe.ancestors().nth(if cfg!(windows) { 0 } else { 3 })?.to_path_buf();
        // Without a bundle around it, a development build looks like any other
        if cfg!(windows) && Path::new(BUILDS).parent().is_some_and(|target| installed.starts_with(target)) {
            return None;
        }
        // Windows only lets go of the replaced file once it is no longer running
        discard(&beside(&installed, "old"));
        Self::between(installed, Path::new(BUILDS))
    }

    fn between(installed: PathBuf, builds: &Path) -> Option<Self> {
        let name = installed.file_name()?;
        if installed.extension()? != if cfg!(windows) { "exe" } else { "app" } || installed.starts_with(builds) {
            return None;
        }
        Some(Self {
            build: builds.join(name),
            running: fingerprint(&executable(&installed))?,
            installed,
            seen: Mutex::new(None),
        })
    }

    fn available(&self) -> bool {
        let Ok(modified) = fs::metadata(executable(&self.build)).and_then(|m| m.modified()) else {
            return false;
        };
        // A build may still be writing its files
        if modified.elapsed().unwrap_or_default() < Duration::from_secs(8) {
            return false;
        }
        let mut seen = self.seen.lock().unwrap();
        if let Some((when, answer)) = *seen {
            if when == modified {
                return answer;
            }
        }
        let answer = fingerprint(&executable(&self.build)).is_some_and(|f| f != self.running);
        *seen = Some((modified, answer));
        answer
    }

    /// Copies next to the installed app and then swaps, so a failed copy changes nothing.
    fn install(&self) -> Result<(), String> {
        let (fresh, old) = (beside(&self.installed, "new"), beside(&self.installed, "old"));
        discard(&fresh);
        let copied = copy(&self.build, &fresh);
        if copied.is_err() || fingerprint(&executable(&fresh)) != fingerprint(&executable(&self.build)) {
            discard(&fresh);
            return Err(format!("Não consegui copiar a versão nova. {}", copied.err().unwrap_or_default()));
        }
        discard(&old);
        fs::rename(&self.installed, &old).map_err(|e| format!("Não consegui trocar o app: {e}"))?;
        if let Err(e) = fs::rename(&fresh, &self.installed) {
            let _ = fs::rename(&old, &self.installed);
            return Err(format!("Não consegui trocar o app: {e}"));
        }
        discard(&old);
        Ok(())
    }
}

#[cfg(unix)]
fn reopen(app: &Path) -> Command {
    let mut cmd = Command::new("/bin/sh");
    cmd.args(["-c", "while kill -0 \"$1\" 2>/dev/null; do sleep 0.1; done; exec /usr/bin/open \"$2\"", "sh"]).arg(std::process::id().to_string()).arg(app);
    cmd
}

#[cfg(windows)]
fn reopen(app: &Path) -> Command {
    let mut cmd = Command::new("powershell");
    let wait = format!("Wait-Process -Id {} -ErrorAction Ignore; Start-Process -LiteralPath $env:CAIS_APP", std::process::id());
    cmd.args(["-NoProfile", "-Command", &wait]).env("CAIS_APP", app);
    cmd
}

#[tauri::command(async)]
pub fn update_available(updater: State<'_, Option<Updater>>) -> bool {
    updater.as_ref().is_some_and(Updater::available)
}

#[tauri::command(async)]
pub fn update_install(app: AppHandle, updater: State<'_, Option<Updater>>) -> Result<(), String> {
    let updater = updater.as_ref().ok_or("Este app não foi instalado")?;
    updater.install()?;
    // Opens the new app once this one is gone; two at once would fight over the saved state
    let mut reopen = reopen(&updater.installed);
    system::detach(&mut reopen);
    reopen
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    reopen.spawn().map_err(|e| format!("Atualizado. Feche e abra o Cais para usar a versão nova: {e}"))?;
    app.exit(0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const NAME: &str = if cfg!(windows) { "cais.exe" } else { "Cais.app" };

    fn bundle(dir: &Path, contents: &str) -> PathBuf {
        let app = dir.join(NAME);
        fs::create_dir_all(executable(&app).parent().unwrap()).unwrap();
        fs::write(executable(&app), contents).unwrap();
        let past = SystemTime::now() - Duration::from_secs(60);
        fs::File::options().write(true).open(executable(&app)).unwrap().set_modified(past).unwrap();
        app
    }

    #[test]
    fn the_kind_of_installer_is_not_a_difference() {
        let file = std::env::temp_dir().join(format!("cais-mark-{}", std::process::id()));
        let of = |text: &str| {
            fs::write(&file, text).unwrap();
            fingerprint(&file)
        };
        assert_eq!(of("a__TAURI_BUNDLE_TYPE_VAR_UNKb"), of("a__TAURI_BUNDLE_TYPE_VAR_NSSb"));
        assert_ne!(of("a__TAURI_BUNDLE_TYPE_VAR_UNKb"), of("a__TAURI_BUNDLE_TYPE_VAR_UNKc"));
        fs::remove_file(&file).unwrap();
    }

    #[test]
    fn notices_and_installs_a_different_build() {
        let root = std::env::temp_dir().join(format!("cais-update-{}", std::process::id()));
        let (apps, builds) = (root.join("apps"), root.join("builds"));
        let installed = bundle(&apps, "1");
        bundle(&builds, "1");
        assert!(!Updater::between(installed.clone(), &builds).unwrap().available());

        bundle(&builds, "2");
        let updater = Updater::between(installed.clone(), &builds).unwrap();
        assert!(updater.available());
        updater.install().unwrap();
        assert_eq!(fs::read_to_string(executable(&installed)).unwrap(), "2");
        assert_eq!(fs::read_dir(&apps).unwrap().count(), 1, "nothing left behind");

        discard(&builds.join(NAME));
        assert!(updater.install().is_err());
        assert_eq!(fs::read_to_string(executable(&installed)).unwrap(), "2", "a failure keeps the app");
        assert!(Updater::between(builds.join(NAME), &builds).is_none());
        fs::remove_dir_all(root).unwrap();
    }
}
