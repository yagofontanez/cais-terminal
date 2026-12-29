//! Everything that is done one way on macOS and another on Windows: running the agents, stopping
//! what they started, and looking at other processes. Both files offer the same functions.
#[cfg(unix)]
#[path = "system/unix.rs"]
mod os;
#[cfg(windows)]
#[path = "system/windows.rs"]
mod os;

pub use os::*;

use std::{fs::{File, OpenOptions}, io, path::{Path, PathBuf}, process::Command};

/// What only the agent sees. It is set right before it, because the user's shell may set the same things.
#[derive(Default, Debug)]
pub struct Env {
    pub set: Vec<(&'static str, String)>,
    pub unset: &'static [&'static str],
}

impl Env {
    /// For what runs without a shell in between.
    pub fn apply(&self, cmd: &mut Command) {
        for key in self.unset {
            cmd.env_remove(key);
        }
        cmd.envs(self.set.iter().map(|(key, value)| (key, value)));
    }
}

/// A new file nobody else on the computer can read.
pub fn private(path: &Path) -> io::Result<File> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(path)
}

pub fn home() -> PathBuf {
    std::env::home_dir().unwrap_or_default()
}

/// The path with symlinks resolved, written the way other programs write it.
pub fn real(path: impl AsRef<Path>) -> io::Result<PathBuf> {
    path.as_ref().canonicalize().map(plain)
}
