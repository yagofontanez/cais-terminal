//! Replaces the installed app with the latest one built in the project folder it came from.
use std::{
    collections::hash_map::DefaultHasher,
    fs,
    hash::Hasher,
    os::unix::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::Mutex,
    time::{Duration, SystemTime},
};
use tauri::{AppHandle, State};

const BUILDS: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/target/release/bundle/macos");

pub struct Updater {
    installed: PathBuf,
    build: PathBuf,
    /// What this process is running, even if the file on disk is replaced meanwhile.
    running: u64,
    /// The last build looked at, so its contents are read only once.
    seen: Mutex<Option<(SystemTime, bool)>>,
}

fn executable(bundle: &Path) -> PathBuf {
    bundle.join("Contents/MacOS/cais")
}

fn fingerprint(file: &Path) -> Option<u64> {
    let mut hasher = DefaultHasher::new();
    hasher.write(&fs::read(file).ok()?);
    Some(hasher.finish())
}

impl Updater {
    /// None when not running from an installed app, such as in development.
    pub fn new() -> Option<Self> {
        let exe = std::env::current_exe().ok()?;
        let installed = exe.ancestors().nth(3)?.to_path_buf();
        Self::between(installed, Path::new(BUILDS))
    }

    fn between(installed: PathBuf, builds: &Path) -> Option<Self> {
        let name = installed.file_name()?;
        if installed.extension()? != "app" || installed.starts_with(builds) {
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
        let hidden = |suffix: &str| {
            let name = self.installed.file_name().unwrap_or_default().to_string_lossy();
            self.installed.with_file_name(format!(".{name}.{suffix}"))
        };
        let (fresh, old) = (hidden("new"), hidden("old"));
        let _ = fs::remove_dir_all(&fresh);
        let copied = Command::new("/usr/bin/ditto")
            .args([&self.build, &fresh])
            .output()
            .map_err(|e| e.to_string())?;
        if !copied.status.success() || fingerprint(&executable(&fresh)) != fingerprint(&executable(&self.build)) {
            let _ = fs::remove_dir_all(&fresh);
            return Err(format!("Não consegui copiar a versão nova. {}", String::from_utf8_lossy(&copied.stderr).trim()));
        }
        let _ = fs::remove_dir_all(&old);
        fs::rename(&self.installed, &old).map_err(|e| format!("Não consegui trocar o app: {e}"))?;
        if let Err(e) = fs::rename(&fresh, &self.installed) {
            let _ = fs::rename(&old, &self.installed);
            return Err(format!("Não consegui trocar o app: {e}"));
        }
        let _ = fs::remove_dir_all(&old);
        Ok(())
    }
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
    let mut reopen = Command::new("/bin/sh");
    reopen
        .args(["-c", "while kill -0 \"$1\" 2>/dev/null; do sleep 0.1; done; exec /usr/bin/open \"$2\"", "sh"])
        .arg(std::process::id().to_string())
        .arg(&updater.installed)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    unsafe {
        reopen.pre_exec(|| {
            libc::setsid();
            Ok(())
        });
    }
    reopen.spawn().map_err(|e| format!("Atualizado. Feche e abra o Cais para usar a versão nova: {e}"))?;
    app.exit(0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bundle(dir: &Path, contents: &str) -> PathBuf {
        let app = dir.join("Cais.app");
        fs::create_dir_all(app.join("Contents/MacOS")).unwrap();
        fs::write(executable(&app), contents).unwrap();
        let past = SystemTime::now() - Duration::from_secs(60);
        fs::File::options().write(true).open(executable(&app)).unwrap().set_modified(past).unwrap();
        app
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

        fs::remove_dir_all(builds.join("Cais.app")).unwrap();
        assert!(updater.install().is_err());
        assert_eq!(fs::read_to_string(executable(&installed)).unwrap(), "2", "a failure keeps the app");
        assert!(Updater::between(builds.join("Cais.app"), &builds).is_none());
        fs::remove_dir_all(root).unwrap();
    }
}
