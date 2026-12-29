use super::Env;
use portable_pty::{CommandBuilder, MasterPty};
use std::{
    ffi::c_void,
    fs, mem,
    os::windows::{io::AsRawHandle, process::CommandExt},
    path::{Path, PathBuf},
    process::{Child, Command},
};
use windows::{
    core::{Owned, HSTRING, PCWSTR, PWSTR},
    Wdk::System::Threading::{NtQueryInformationProcess, ProcessBasicInformation},
    Win32::{
        Foundation::{GetLastError, ERROR_ALREADY_EXISTS, HANDLE, UNICODE_STRING},
        System::{
            Console::SetConsoleCtrlHandler,
            Diagnostics::{
                Debug::ReadProcessMemory,
                ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS},
            },
            JobObjects::{AssignProcessToJobObject, CreateJobObjectW, TerminateJobObject},
            Threading::{
                CreateMutexW, OpenProcess, QueryFullProcessImageNameW, PROCESS_BASIC_INFORMATION, PROCESS_NAME_WIN32,
                PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_VM_READ,
            },
        },
        UI::WindowsAndMessaging::{FindWindowW, IsIconic, SetForegroundWindow, ShowWindow, SW_RESTORE},
    },
};

/// Marks where each command begins and ends. See the file for how.
const PROFILE: &str = include_str!("../../shell/profile.ps1");
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Without the `\\?\` that Windows puts before resolved paths, which most programs do not take.
pub fn plain(path: PathBuf) -> PathBuf {
    let text = path.to_string_lossy();
    if let Some(share) = text.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{share}"));
    }
    text.strip_prefix(r"\\?\").map(PathBuf::from).unwrap_or(path)
}

/// git answers with C:/a/b, and everything else with C:\a\b.
pub fn native(path: String) -> String {
    path.replace('/', r"\")
}

/// Where a program is. npm installs a .cmd that only calls the real one: calling that directly
/// keeps the arguments away from cmd.exe, which has rules of its own for them.
fn find(name: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    let found = std::env::split_paths(&path)
        .filter(|dir| dir.is_absolute())
        .flat_map(|dir| ["exe", "cmd"].map(|kind| dir.join(name).with_extension(kind)))
        .find(|file| file.is_file())?;
    Some(behind(&found).unwrap_or(found))
}

fn behind(shim: &Path) -> Option<PathBuf> {
    if shim.extension()? != "cmd" {
        return None;
    }
    let text = fs::read_to_string(shim).ok()?;
    let target = text.lines().find_map(|l| l.trim().strip_prefix(r#""%dp0%\"#)?.split_once('"').map(|(path, _)| path))?;
    let target = shim.parent()?.join(target);
    (target.extension()? == "exe" && target.is_file()).then_some(target)
}

pub fn shell() -> String {
    let found = find("pwsh").or_else(|| find("powershell"));
    found.map_or_else(|| "powershell.exe".into(), |p| p.to_string_lossy().into_owned())
}

/// Links to folders need no permission, unlike those to files. A file without a link is a copy, made
/// again each time.
pub fn link(target: &Path, link: &Path) -> std::io::Result<()> {
    if !target.is_dir() {
        return fs::copy(target, link).map(|_| ());
    }
    let mut cmd = Command::new("cmd");
    cmd.raw_arg(format!("/C mklink /J \"{}\" \"{}\"", link.display(), target.display()));
    detach(&mut cmd);
    let output = cmd.output()?;
    if output.status.success() { Ok(()) } else { Err(std::io::Error::other(String::from_utf8_lossy(&output.stderr).trim().to_string())) }
}

pub fn agent(name: &str, args: &[&str], env: &Env) -> Command {
    let mut cmd = program(name);
    cmd.args(args);
    env.apply(&mut cmd);
    detach(&mut cmd);
    cmd
}

pub fn program(name: &str) -> Command {
    find(name).map_or_else(|| Command::new(name), Command::new)
}

/// Without this a console window flashes for each command.
pub fn detach(cmd: &mut Command) {
    cmd.creation_flags(CREATE_NO_WINDOW);
}

/// A process and everything it started.
pub struct Tree(Option<Owned<HANDLE>>);

unsafe impl Send for Tree {}

impl Tree {
    pub fn of(child: &Child) -> Self {
        let job = unsafe {
            CreateJobObjectW(None, PCWSTR::null()).ok().and_then(|job| {
                let job = Owned::new(job);
                AssignProcessToJobObject(*job, HANDLE(child.as_raw_handle())).ok().map(|_| job)
            })
        };
        Self(job)
    }

    /// There is no signal for this; the agents leave when their input is closed.
    pub fn ask_to_stop(&self) {}

    pub fn stop(&self) {
        if let Some(job) = &self.0 {
            let _ = unsafe { TerminateJobObject(**job, 1) };
        }
    }
}

/// The user's shell in a terminal. Returns whether it reports its commands.
pub fn open_shell(cmd: &mut CommandBuilder, integration: &Path) -> std::io::Result<bool> {
    let file = integration.join("profile.ps1");
    fs::write(&file, PROFILE)?;
    cmd.env("CAIS_PROFILE", file);
    // Read as text, because the default policy of Windows does not run script files
    cmd.args(["-NoExit", "-Command", "Invoke-Expression ([IO.File]::ReadAllText($env:CAIS_PROFILE))"]);
    Ok(true)
}

pub fn shell_command() -> CommandBuilder {
    let mut cmd = CommandBuilder::new(shell());
    cmd.arg("-NoLogo");
    cmd
}

/// Runs an agent in a terminal, and leaving it drops into a normal shell instead of closing the pane.
/// Values go by environment, so the text never goes through shell parsing.
pub fn open_agent(cmd: &mut CommandBuilder, name: &str, args: &[(&str, Option<(&str, &str)>)], env: &Env) {
    for key in env.unset {
        cmd.env_remove(key);
    }
    for (key, value) in &env.set {
        cmd.env(key, value);
    }
    let file = find(name).unwrap_or_else(|| name.into());
    let script = file.extension().is_some_and(|e| e == "cmd");
    cmd.env("CAIS_AGENT", &file);
    // Before 7.3 PowerShell does not escape quotes for the programs it runs
    let mut run = String::from(
        "function CaisValue($v) { if ($PSVersionTable.PSVersion -lt [version]'7.3') { $v -replace '(\\\\*)\"', '$1$1\\\"' -replace '(\\\\+)$', '$1$1' } else { $v } }; & $env:CAIS_AGENT",
    );
    for (flag, value) in args {
        run += &format!(" '{flag}'");
        if let Some((key, value)) = value {
            // cmd.exe would read these as its own
            let value = if script { value.replace(['"', '%', '&', '|', '<', '>', '^', '\r', '\n'], " ") } else { value.to_string() };
            cmd.env(key, value);
            run += &format!(" (CaisValue $env:{key})");
        }
    }
    cmd.args(["-NoExit", "-Command", &run]);
}

/// What is running in the terminals right now.
pub struct Processes(Vec<(u32, u32, String)>);

impl Processes {
    pub fn now() -> Self {
        let mut all = Vec::new();
        unsafe {
            let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return Self(all) };
            let snapshot = Owned::new(snapshot);
            let mut entry = PROCESSENTRY32W { dwSize: mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
            let mut more = Process32FirstW(*snapshot, &mut entry).is_ok();
            while more {
                let end = entry.szExeFile.iter().position(|c| *c == 0).unwrap_or(entry.szExeFile.len());
                all.push((entry.th32ProcessID, entry.th32ParentProcessID, String::from_utf16_lossy(&entry.szExeFile[..end]).to_lowercase()));
                more = Process32NextW(*snapshot, &mut entry).is_ok();
            }
        }
        Self(all)
    }

    /// What the shell is running, or the shell itself. A .cmd is not interesting, what it calls is.
    pub fn foreground(&self, _master: &dyn MasterPty, shell: Option<u32>) -> Option<u32> {
        let child = |of: u32| self.0.iter().rev().find(|(pid, parent, name)| *parent == of && *pid != of && name != "conhost.exe");
        let shell = shell?;
        let mut current = child(shell);
        for _ in 0..8 {
            let Some((pid, _, name)) = current else { break };
            if name != "cmd.exe" {
                break;
            }
            let Some(next) = child(*pid) else { break };
            current = Some(next);
        }
        Some(current.map_or(shell, |c| c.0))
    }
}

unsafe fn read<T: Default>(process: HANDLE, address: usize) -> Option<T> {
    let mut value = T::default();
    ReadProcessMemory(process, address as *const c_void, (&mut value as *mut T).cast(), mem::size_of::<T>(), None).ok()?;
    Some(value)
}

/// Windows has no function for the working folder of another process, so it is read from where the
/// process itself keeps it. The offsets are those of 64-bit Windows.
#[cfg(target_pointer_width = "64")]
unsafe fn folder(process: HANDLE) -> Option<String> {
    let mut basic = PROCESS_BASIC_INFORMATION::default();
    let size = mem::size_of_val(&basic) as u32;
    NtQueryInformationProcess(process, ProcessBasicInformation, (&mut basic as *mut PROCESS_BASIC_INFORMATION).cast(), size, &mut 0).ok().ok()?;
    let parameters: usize = read(process, basic.PebBaseAddress as usize + 0x20)?;
    let path: UNICODE_STRING = read(process, parameters + 0x38)?;
    let mut text = vec![0u16; path.Length as usize / 2];
    ReadProcessMemory(process, path.Buffer.as_ptr() as *const c_void, text.as_mut_ptr().cast(), path.Length as usize, None).ok()?;
    let text = String::from_utf16_lossy(&text);
    let short = text.trim_end_matches('\\');
    Some(if short.ends_with(':') { text } else { short.to_string() })
}

/// Name and working folder.
pub fn process_info(pid: u32) -> (Option<String>, Option<String>) {
    unsafe {
        let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_VM_READ, false, pid) else { return (None, None) };
        let process = Owned::new(process);
        let mut name = [0u16; 1024];
        let mut size = name.len() as u32;
        let name = QueryFullProcessImageNameW(*process, PROCESS_NAME_WIN32, PWSTR(name.as_mut_ptr()), &mut size)
            .ok()
            .and_then(|_| Some(Path::new(&String::from_utf16_lossy(&name[..size as usize])).file_stem()?.to_string_lossy().into_owned()));
        (name, folder(*process))
    }
}

/// Whoever started Cais may have turned Ctrl+C off, and every terminal opened here would inherit that.
pub fn accept_interrupts() {
    let _ = unsafe { SetConsoleCtrlHandler(None, false) };
}

/// Two at once would fight over the saved state, so a second one only shows the first.
pub fn alone(identifier: &str) -> bool {
    unsafe {
        let mutex = CreateMutexW(None, false, &HSTRING::from(identifier));
        if mutex.is_ok() && GetLastError() != ERROR_ALREADY_EXISTS {
            return true;
        }
        if let Ok(window) = FindWindowW(PCWSTR::null(), &HSTRING::from("Cais")) {
            if IsIconic(window).as_bool() {
                let _ = ShowWindow(window, SW_RESTORE);
            }
            let _ = SetForegroundWindow(window);
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolved_paths_are_written_as_usual() {
        assert_eq!(plain(r"\\?\C:\a\b".into()), PathBuf::from(r"C:\a\b"));
        assert_eq!(plain(r"\\?\UNC\server\a".into()), PathBuf::from(r"\\server\a"));
    }

    #[test]
    fn knows_where_a_process_is() {
        let (name, folder) = process_info(std::process::id());
        assert!(name.unwrap().starts_with("cais"));
        assert_eq!(folder.map(PathBuf::from), std::env::current_dir().ok());
    }

    #[test]
    fn stops_what_a_process_started() {
        let mut cmd = Command::new("cmd");
        cmd.args(["/c", "ping -n 30 127.0.0.1 >nul"]);
        detach(&mut cmd);
        let mut child = cmd.spawn().unwrap();
        let tree = Tree::of(&child);
        std::thread::sleep(std::time::Duration::from_millis(500));
        let started = |all: &Processes| all.0.iter().any(|(_, parent, name)| *parent == child.id() && name == "ping.exe");
        assert!(started(&Processes::now()));
        tree.stop();
        std::thread::sleep(std::time::Duration::from_millis(300));
        assert!(!started(&Processes::now()));
        child.wait().unwrap();
    }
}
