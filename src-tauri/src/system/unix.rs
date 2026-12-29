use super::Env;
use portable_pty::{CommandBuilder, MasterPty};
use std::{
    os::unix::process::CommandExt,
    path::{Path, PathBuf},
    process::{Child, Command},
};

/// Marks where each command begins and ends. See the file for how.
const ZSHENV: &str = include_str!("../../shell/zshenv");

pub fn plain(path: PathBuf) -> PathBuf {
    path
}

pub fn native(path: String) -> String {
    path
}

pub fn shell() -> String {
    std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into())
}

fn quoted(text: &str) -> String {
    format!("'{}'", text.replace('\'', "'\\''"))
}

impl Env {
    /// Goes before a command in a shell, whichever shell it is.
    fn prefix(&self) -> String {
        if self.set.is_empty() && self.unset.is_empty() {
            return String::new();
        }
        let unset = self.unset.iter().map(|key| format!("-u {key} "));
        let set = self.set.iter().map(|(key, value)| format!("{} ", quoted(&format!("{key}={value}"))));
        format!("/usr/bin/env {}", unset.chain(set).collect::<String>())
    }
}

pub fn link(target: &Path, link: &Path) -> std::io::Result<()> {
    std::os::unix::fs::symlink(target, link)
}

/// Runs through a login shell, because apps opened from the Finder don't get the user's PATH.
pub fn agent(name: &str, args: &[&str], env: &Env) -> Command {
    let args: Vec<String> = args.iter().map(|a| quoted(a)).collect();
    let mut cmd = Command::new(shell());
    cmd.args(["-i", "-l", "-c", &format!("exec {}{name} {}", env.prefix(), args.join(" "))]);
    detach(&mut cmd);
    cmd
}

pub fn program(name: &str) -> Command {
    Command::new(name)
}

/// Its own session, so it cannot take over the terminal Cais came from. Without a terminal to ask
/// in, a missing password is an error instead of a wait.
pub fn detach(cmd: &mut Command) {
    unsafe {
        cmd.pre_exec(|| {
            libc::setsid();
            Ok(())
        });
    }
}

/// A detached process and everything it started.
pub struct Tree(i32);

impl Tree {
    pub fn of(child: &Child) -> Self {
        Self(child.id() as i32)
    }

    pub fn ask_to_stop(&self) {
        unsafe { libc::killpg(self.0, libc::SIGTERM) };
    }

    pub fn stop(&self) {
        unsafe { libc::killpg(self.0, libc::SIGKILL) };
    }
}

/// The user's shell in a terminal. Returns whether it reports its commands.
pub fn open_shell(cmd: &mut CommandBuilder, integration: &std::path::Path) -> std::io::Result<bool> {
    if !shell().ends_with("/zsh") {
        return Ok(false);
    }
    std::fs::write(integration.join(".zshenv"), ZSHENV)?;
    if let Some(own) = std::env::var_os("ZDOTDIR") {
        cmd.env("CAIS_ZDOTDIR", own);
    }
    cmd.env("ZDOTDIR", integration);
    Ok(true)
}

pub fn shell_command() -> CommandBuilder {
    let mut cmd = CommandBuilder::new(shell());
    cmd.args(["-i", "-l"]);
    if std::env::var_os("LANG").is_none() && std::env::var_os("LC_ALL").is_none() {
        cmd.env("LANG", "en_US.UTF-8");
    }
    cmd
}

/// Runs an agent in a terminal, and leaving it drops into a normal shell instead of closing the pane.
/// Values go by environment, so the text never goes through shell parsing.
pub fn open_agent(cmd: &mut CommandBuilder, name: &str, args: &[(&str, Option<(&str, &str)>)], env: &Env) {
    let mut run = env.prefix() + name;
    for (flag, value) in args {
        run += &format!(" {flag}");
        if let Some((key, value)) = value {
            cmd.env(key, value);
            run += &format!(" \"${key}\"");
        }
    }
    cmd.args(["-c", &format!("{run}; exec \"$SHELL\" -i -l")]);
}

/// What is running in the terminals right now.
pub struct Processes;

impl Processes {
    pub fn now() -> Self {
        Self
    }

    pub fn foreground(&self, master: &dyn MasterPty, _shell: Option<u32>) -> Option<u32> {
        master.process_group_leader().map(|pid| pid as u32)
    }
}

/// Name and working folder.
#[cfg(target_os = "macos")]
pub fn process_info(pid: u32) -> (Option<String>, Option<String>) {
    use std::{ffi::CStr, mem};
    let pid = pid as i32;
    unsafe {
        let mut name = [0u8; 256];
        let n = libc::proc_name(pid, name.as_mut_ptr().cast(), name.len() as u32);
        let name = (n > 0).then(|| String::from_utf8_lossy(&name[..n as usize]).into_owned());
        let mut info: libc::proc_vnodepathinfo = mem::zeroed();
        let size = mem::size_of_val(&info) as i32;
        let got = libc::proc_pidinfo(
            pid,
            libc::PROC_PIDVNODEPATHINFO,
            0,
            (&mut info as *mut libc::proc_vnodepathinfo).cast(),
            size,
        );
        let cwd = (got == size).then(|| {
            CStr::from_ptr(info.pvi_cdir.vip_path.as_ptr().cast())
                .to_string_lossy()
                .into_owned()
        });
        (name, cwd)
    }
}

#[cfg(not(target_os = "macos"))]
pub fn process_info(pid: u32) -> (Option<String>, Option<String>) {
    let name = std::fs::read_to_string(format!("/proc/{pid}/comm")).ok();
    let cwd = std::fs::read_link(format!("/proc/{pid}/cwd")).ok();
    (
        name.map(|n| n.trim().to_string()),
        cwd.map(|c| c.to_string_lossy().into_owned()),
    )
}

pub fn accept_interrupts() {}

/// macOS itself never opens an app twice.
pub fn alone(_: &str) -> bool {
    true
}
