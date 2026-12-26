use crate::{chat::Chats, claude};
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{
        mpsc::{self, Sender},
        Arc, Condvar, Mutex,
    },
    thread,
    time::Duration,
};
use tauri::{
    ipc::{Channel, InvokeResponseBody},
    AppHandle, Emitter, Manager, State,
};
use tauri_plugin_notification::NotificationExt;

/// Output the interface has not drawn yet. Past this, reading pauses, so
/// something like `yes` slows down instead of freezing the window.
const MAX_IN_FLIGHT: usize = 1024 * 1024;

/// Marks where each command begins and ends. See the file for how.
const ZSHENV: &str = include_str!("../shell/zshenv");

/// Quiet details and visible names for `eza`, in the terminal's own palette.
const EZA_COLORS: &str = "ur=90:uw=90:ux=90:ue=90:gr=90:gw=90:gx=90:tr=90:tw=90:tx=90:su=90:sf=90:xa=90:xx=90:\
uu=90:un=90:gu=90:gn=90:da=90:hd=90:lc=90:in=90:bl=90:\
sn=37:nb=90:nk=37:nm=33:ng=31:nt=31:sb=90:ub=90:uk=90:um=33:ug=31:ut=31:\
di=34:ex=32:ln=36:lp=90:bu=0:do=0:co=0:tm=90:cm=90:sc=0:im=35:vi=35:mu=35:lo=35:cr=33";

#[derive(Default)]
struct Flow {
    state: Mutex<(usize, bool)>, // bytes in flight, closed
    changed: Condvar,
}

struct Pane {
    master: Box<dyn MasterPty + Send>,
    child: Box<dyn Child + Send + Sync>,
    input: Sender<Vec<u8>>,
    flow: Arc<Flow>,
    status: Option<PathBuf>,
    project: String,
}

impl Pane {
    fn close(&mut self) {
        let mut state = self.flow.state.lock().unwrap();
        state.1 = true;
        self.flow.changed.notify_all();
        drop(state);
        #[cfg(unix)]
        if let Some(group) = self.master.process_group_leader() {
            unsafe { libc::killpg(group, libc::SIGHUP) };
        }
        let _ = self.child.kill();
        if let Some(status) = &self.status {
            let _ = fs::remove_file(status);
            let _ = fs::remove_file(session_file(status));
        }
    }
}

fn session_file(status: &Path) -> PathBuf {
    status.with_extension("session")
}

pub struct Ptys {
    panes: Mutex<HashMap<String, Pane>>,
    status_dir: PathBuf,
    settings: PathBuf,
    /// Folder zsh reads `ZSHENV` from.
    zsh: PathBuf,
}

impl Ptys {
    pub fn new(data: &Path) -> std::io::Result<Self> {
        let status_dir = data.join("status");
        let _ = fs::remove_dir_all(&status_dir);
        fs::create_dir_all(&status_dir)?;
        let settings = data.to_path_buf();
        let zsh = data.join("zsh");
        fs::create_dir_all(&zsh)?;
        fs::write(zsh.join(".zshenv"), ZSHENV)?;
        Ok(Self { panes: Mutex::default(), status_dir, settings, zsh })
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpawnRequest {
    id: String,
    cwd: String,
    /// Project folder, used if `cwd` no longer exists.
    root: String,
    project: String,
    /// Runs opencode in place of a shell or Claude.
    #[serde(default)]
    opencode: bool,
    /// Conversation to open. Always present for Claude.
    session: Option<String>,
    /// Message the conversation starts with. Never saved, so it is sent once.
    prompt: Option<String>,
    /// The terminal has a light background.
    light: bool,
    cols: u16,
    rows: u16,
}

/// Returns whether the shell reports its commands.
#[tauri::command(async)]
pub fn spawn(
    app: AppHandle,
    ptys: State<'_, Ptys>,
    req: SpawnRequest,
    output: Channel<InvokeResponseBody>,
) -> Result<bool, String> {
    // Ids become file names below.
    if !req.id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("identificador inválido".into());
    }
    let cwd = if Path::new(&req.cwd).is_dir() { &req.cwd } else { &req.root };
    if !Path::new(cwd).is_dir() {
        return Err(format!("A pasta {cwd} não existe mais."));
    }
    let pair = native_pty_system()
        .openpty(PtySize { rows: req.rows, cols: req.cols, pixel_width: 0, pixel_height: 0 })
        .map_err(|e| e.to_string())?;

    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let mut cmd = CommandBuilder::new(&shell);
    cmd.args(["-i", "-l"]);
    cmd.cwd(cwd);
    // If Cais itself was started from inside a Claude session, don't leak it.
    for key in claude::LEAKED_ENV {
        cmd.env_remove(key);
    }
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    // Read by vim, less and others to choose readable colors
    cmd.env("COLORFGBG", if req.light { "0;15" } else { "15;0" });
    cmd.env("TERM_PROGRAM", "Cais");
    cmd.env("TERM_PROGRAM_VERSION", env!("CARGO_PKG_VERSION"));
    if std::env::var_os("LANG").is_none() && std::env::var_os("LC_ALL").is_none() {
        cmd.env("LANG", "en_US.UTF-8");
    }

    if std::env::var_os("EZA_COLORS").is_none() {
        cmd.env("EZA_COLORS", EZA_COLORS);
    }
    let marks = !req.opencode && req.session.is_none() && Path::new(&shell).file_name().is_some_and(|n| n == "zsh");
    if marks {
        if let Some(own) = std::env::var_os("ZDOTDIR") {
            cmd.env("CAIS_ZDOTDIR", own);
        }
        cmd.env("ZDOTDIR", &ptys.zsh);
    }

    let mut status = None;
    if req.opencode {
        // By environment, so nothing goes through shell parsing
        let mut run = String::from("opencode");
        if let Some(session) = &req.session {
            cmd.env("CAIS_SESSION", session);
            run += " --session \"$CAIS_SESSION\"";
        }
        if let Some(prompt) = req.prompt.as_deref().filter(|p| !p.trim().is_empty()) {
            cmd.env("CAIS_PROMPT", prompt);
            run += " --prompt \"$CAIS_PROMPT\"";
        }
        cmd.args(["-c", &format!("{run}; exec \"$SHELL\" -i -l")]);
    } else if let Some(session) = &req.session {
        let path = ptys.status_dir.join(&req.id);
        let resuming = claude::can_resume(cwd, session);
        let flag = if resuming { "--resume" } else { "--session-id" };
        // Passed by environment, so the text never goes through shell parsing.
        let message = match req.prompt.as_deref().filter(|p| !p.trim().is_empty()) {
            Some(prompt) => {
                cmd.env("CAIS_PROMPT", prompt);
                " -- \"$CAIS_PROMPT\""
            }
            None => "",
        };
        cmd.env("CAIS_STATUS", &path);
        cmd.env("CAIS_SESSION", session);
        // One file per background: Claude rereads it while running
        let settings = ptys.settings.join(if req.light { "claude-light.json" } else { "claude-dark.json" });
        fs::write(&settings, claude::settings(req.light).to_string()).map_err(|e| e.to_string())?;
        cmd.env("CAIS_SETTINGS", &settings);
        // Leaving Claude drops into a normal shell instead of closing the pane.
        cmd.args([
            "-c",
            &format!(
                "claude {flag} \"$CAIS_SESSION\" --settings \"$CAIS_SETTINGS\"{message}; exec \"$SHELL\" -i -l"
            ),
        ]);
        status = Some(path);
    }

    let child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let mut writer = pair.master.take_writer().map_err(|e| e.to_string())?;

    // A dedicated writer keeps keystrokes in order without ever blocking the UI.
    let (input, pending) = mpsc::channel::<Vec<u8>>();
    thread::spawn(move || {
        for data in pending {
            if writer.write_all(&data).and_then(|_| writer.flush()).is_err() {
                break;
            }
        }
    });

    let flow = Arc::new(Flow::default());
    let pane = Pane {
        master: pair.master,
        child,
        input,
        flow: flow.clone(),
        status,
        project: req.project,
    };
    if let Some(mut old) = ptys.panes.lock().unwrap().insert(req.id.clone(), pane) {
        old.close();
    }

    thread::spawn(move || {
        let mut buf = vec![0u8; 64 * 1024];
        loop {
            let n = match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => n,
            };
            let mut state = flow.state.lock().unwrap();
            while state.0 > MAX_IN_FLIGHT && !state.1 {
                state = flow.changed.wait(state).unwrap();
            }
            if state.1 {
                break;
            }
            state.0 += n;
            drop(state);
            if output.send(InvokeResponseBody::Raw(buf[..n].to_vec())).is_err() {
                break;
            }
        }
        // Closed from the interface: it already knows.
        if flow.state.lock().unwrap().1 {
            return;
        }
        let gone = app.state::<Ptys>().panes.lock().unwrap().remove(&req.id);
        if let Some(mut pane) = gone {
            pane.close();
            let _ = pane.child.wait();
        }
        let _ = app.emit("pane-exit", &req.id);
    });
    Ok(marks)
}

// write/resize/ack run on the main thread, which keeps them in call order.
#[tauri::command]
pub fn write(ptys: State<'_, Ptys>, id: String, data: String) {
    let panes = ptys.panes.lock().unwrap();
    let Some(pane) = panes.get(&id) else { return };
    // Interrupting Claude fires no hook, so notice the key itself.
    if data == "\x1b" || data == "\x03" {
        if let Some(status) = &pane.status {
            if fs::read_to_string(status).is_ok_and(|s| s != "done") {
                let _ = fs::write(status, "idle");
            }
        }
    }
    let _ = pane.input.send(data.into_bytes());
}

#[tauri::command]
pub fn resize(ptys: State<'_, Ptys>, id: String, cols: u16, rows: u16) {
    if let Some(pane) = ptys.panes.lock().unwrap().get(&id) {
        let _ = pane.master.resize(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 });
    }
}

#[tauri::command]
pub fn ack(ptys: State<'_, Ptys>, id: String, bytes: usize) {
    if let Some(pane) = ptys.panes.lock().unwrap().get(&id) {
        let mut state = pane.flow.state.lock().unwrap();
        state.0 = state.0.saturating_sub(bytes);
        pane.flow.changed.notify_all();
    }
}

#[tauri::command(async)]
pub fn kill(ptys: State<'_, Ptys>, id: String) {
    let pane = ptys.panes.lock().unwrap().remove(&id);
    if let Some(mut pane) = pane {
        pane.close();
        let _ = pane.child.wait();
    }
}

#[derive(Serialize, Clone, PartialEq, Default)]
pub struct Info {
    /// Name of the program in the foreground.
    pub process: Option<String>,
    /// The foreground program is something other than the shell itself.
    pub busy: bool,
    pub cwd: Option<String>,
    pub status: Option<String>,
    pub session: Option<String>,
}

#[cfg(target_os = "macos")]
pub fn process_info(pid: i32) -> (Option<String>, Option<String>) {
    use std::{ffi::CStr, mem};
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
pub fn process_info(pid: i32) -> (Option<String>, Option<String>) {
    let name = fs::read_to_string(format!("/proc/{pid}/comm")).ok();
    let cwd = fs::read_link(format!("/proc/{pid}/cwd")).ok();
    (
        name.map(|n| n.trim().to_string()),
        cwd.map(|c| c.to_string_lossy().into_owned()),
    )
}

fn inspect(pane: &Pane) -> Info {
    let mut info = Info::default();
    #[cfg(unix)]
    if let Some(pid) = pane.master.process_group_leader() {
        (info.process, info.cwd) = process_info(pid);
        info.busy = pane.child.process_id() != Some(pid as u32);
    }
    if let Some(path) = &pane.status {
        info.status = fs::read_to_string(path).ok().filter(|s| !s.is_empty());
        // /clear and /resume switch sessions inside the same pane; follow them.
        info.session = fs::read_to_string(session_file(path))
            .ok()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
            .and_then(|v| v["session_id"].as_str().map(str::to_string));
    }
    info
}

/// Reports what each pane is doing and alerts when Claude needs attention.
pub fn watch(app: AppHandle) {
    thread::spawn(move || {
        let mut last: HashMap<String, Info> = HashMap::new();
        loop {
            thread::sleep(Duration::from_millis(500));
            let ptys = app.state::<Ptys>();
            let mut projects = HashMap::new();
            let mut agents = HashMap::new();
            let mut now: HashMap<String, Info> = ptys
                .panes
                .lock()
                .unwrap()
                .iter()
                .map(|(id, pane)| {
                    projects.insert(id.clone(), pane.project.clone());
                    (id.clone(), inspect(pane))
                })
                .collect();
            for (id, project, agent, info) in app.state::<Chats>().inspect() {
                agents.insert(id.clone(), agent);
                projects.insert(id.clone(), project);
                now.insert(id, info);
            }
            if now == last {
                continue;
            }
            let _ = app.emit("panes", &now);

            let Some(window) = app.get_webview_window("main") else { continue };
            let waiting = now.values().filter(|i| i.status.as_deref() == Some("waiting")).count();
            let _ = window.set_badge_count((waiting > 0).then_some(waiting as i64));
            if !window.is_focused().unwrap_or(true) {
                let mut told = HashSet::new();
                for (id, info) in &now {
                    let before = last.get(id).and_then(|i| i.status.as_deref());
                    let agent = agents.get(id).unwrap_or(&"Claude");
                    let body = match info.status.as_deref() {
                        status if status == before => continue,
                        Some("waiting") => format!("{agent} precisa de você"),
                        Some("done") if before == Some("working") => format!("{agent} terminou"),
                        _ => continue,
                    };
                    if told.insert((&projects[id], body.clone())) {
                        let _ = app.notification().builder().title(&projects[id]).body(body).show();
                    }
                }
            }
            last = now;
        }
    });
}
