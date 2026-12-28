//! Everything that is done one way on macOS and another on Windows: running the agents, stopping
//! what they started, and looking at other processes. Both files offer the same functions.
#[cfg(unix)]
#[path = "system/unix.rs"]
mod os;
#[cfg(windows)]
#[path = "system/windows.rs"]
mod os;

pub use os::*;

use std::{io, path::{Path, PathBuf}};

pub fn home() -> PathBuf {
    std::env::home_dir().unwrap_or_default()
}

/// The path with symlinks resolved, written the way other programs write it.
pub fn real(path: impl AsRef<Path>) -> io::Result<PathBuf> {
    path.as_ref().canonicalize().map(plain)
}
