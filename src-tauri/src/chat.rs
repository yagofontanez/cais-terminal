//! Conversations drawn by Cais itself. Claude Code or opencode runs without a terminal and talks
//! JSON, one message per line; the interface understands the messages, this file moves them and keeps
//! track of what each conversation is doing.
use crate::{
    accounts, claude,
    opencode::{Event, Requests},
    pty::Info,
    system::{self, Tree},
};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::{BufRead, BufReader, Read, Write},
    path::Path,
    process::{Child, Stdio},
    sync::{
        mpsc::{self, Sender},
        Arc, Mutex,
    },
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{
    ipc::{Channel, InvokeBody, Request, Response},
    AppHandle, Manager, State,
};

#[derive(Default)]
struct Progress {
    status: Option<&'static str>,
    session: Option<String>,
    /// Permission requests nobody answered yet.
    asking: HashSet<String>,
    /// Present when the other side is opencode.
    opencode: Option<Requests>,
}

impl Progress {
    /// Follows a line written by the agent. False when the interface has no use for it.
    fn read(&mut self, message: &Value) -> bool {
        if let Some(requests) = &mut self.opencode {
            let event = requests.read(message);
            self.follow(event);
            return true;
        }
        match message["type"].as_str() {
            Some("system") => match message["subtype"].as_str() {
                Some("init") => {
                    self.session = message["session_id"].as_str().map(str::to_string);
                    self.status = Some("working");
                }
                // What plugins feed to Claude: long, and not part of the conversation
                Some("hook_started" | "hook_response" | "thinking_tokens") => return false,
                _ => {}
            },
            Some("control_request") if message["request"]["subtype"] == "can_use_tool" => {
                self.asking.extend(message["request_id"].as_str().map(str::to_string));
                self.status = Some("waiting");
            }
            Some("control_cancel_request") => self.answered(&message["request_id"]),
            Some("result") => {
                self.asking.clear();
                self.status = Some("done");
            }
            _ => {}
        }
        true
    }

    /// Follows a line written by the interface.
    fn write(&mut self, message: &Value) {
        if let Some(requests) = &mut self.opencode {
            let event = requests.write(message);
            return self.follow(event);
        }
        match message["type"].as_str() {
            Some("user") if self.asking.is_empty() => self.status = Some("working"),
            Some("control_response") => self.answered(&message["response"]["request_id"]),
            _ => {}
        }
    }

    fn answered(&mut self, request: &Value) {
        self.settle(request.as_str().unwrap_or_default());
    }

    fn settle(&mut self, request: &str) {
        if self.asking.remove(request) && self.asking.is_empty() {
            self.status = Some("working");
        }
    }

    fn follow(&mut self, event: Option<Event>) {
        match event {
            Some(Event::Session(id)) => self.session = Some(id),
            Some(Event::Asked(id)) => {
                self.asking.insert(id);
                self.status = Some("waiting");
            }
            Some(Event::Answered(id)) => self.settle(&id),
            Some(Event::Working) if self.asking.is_empty() => self.status = Some("working"),
            Some(Event::Done) => {
                self.asking.clear();
                self.status = Some("done");
            }
            _ => {}
        }
    }
}

struct Chat {
    child: Child,
    tree: Tree,
    input: Sender<String>,
    progress: Arc<Mutex<Progress>>,
    project: String,
}

impl Chat {
    fn close(&mut self) {
        if !matches!(self.child.try_wait(), Ok(None)) {
            return;
        }
        // Closes the input, which is how the agents know there is nothing else to do
        self.input = mpsc::channel().0;
        self.tree.ask_to_stop();
        for _ in 0..40 {
            if !matches!(self.child.try_wait(), Ok(None)) {
                return;
            }
            thread::sleep(Duration::from_millis(50));
        }
        self.tree.stop();
        let _ = self.child.wait();
    }
}

#[derive(Default)]
pub struct Chats(Mutex<HashMap<String, Chat>>);

impl Chats {
    /// Project, agent and state of each conversation, for the sidebar and notifications.
    pub fn inspect(&self) -> Vec<(String, String, &'static str, Info)> {
        let chats = self.0.lock().unwrap();
        chats
            .iter()
            .map(|(id, chat)| {
                let progress = chat.progress.lock().unwrap();
                let info = Info {
                    status: progress.status.map(str::to_string),
                    session: progress.session.clone(),
                    ..Info::default()
                };
                let agent = if progress.opencode.is_some() { "opencode" } else { "Claude" };
                (id.clone(), chat.project.clone(), agent, info)
            })
            .collect()
    }

    pub fn close_all(&self) {
        for (_, mut chat) in self.0.lock().unwrap().drain() {
            chat.close();
        }
    }
}

#[derive(serde::Deserialize)]
pub struct OpenRequest {
    id: String,
    cwd: String,
    project: String,
    opencode: bool,
    /// Claude takes the id it is given; opencode makes its own.
    session: Option<String>,
    /// In dollars. Claude itself stops when this process has spent it.
    budget: Option<f64>,
    /// Who Claude is signed in as.
    account: Option<String>,
    /// The user chose this account for a conversation that was in another.
    moved: bool,
}

/// Starts the agent. Its messages arrive on `output`; the last one is `{"type":"exit"}`.
#[tauri::command(async)]
pub fn chat_open(chats: State<'_, Chats>, req: OpenRequest, output: Channel<String>) -> Result<(), String> {
    if !Path::new(&req.cwd).is_dir() {
        return Err(format!("A pasta {} não existe mais.", req.cwd));
    }
    let session = req.session.unwrap_or_default();
    let mut cmd = if req.opencode {
        system::agent("opencode", &["acp"], &system::Env::default())
    } else {
        let flag = if claude::can_resume(&req.cwd, &session) { "--resume" } else { "--session-id" };
        let budget = req.budget.map(|b| format!("{b:.4}"));
        let mut args = vec![
            "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
            "--include-partial-messages", "--permission-prompt-tool", "stdio", flag, &session,
        ];
        if let Some(budget) = &budget {
            args.extend(["--max-budget-usd", budget]);
        }
        if claude::uses_chrome() {
            args.push("--chrome");
        }
        // Claude asks for this before it goes on with a conversation of somebody else
        if req.moved && flag == "--resume" {
            args.push("--allow-account-switch");
        }
        system::agent("claude", &args, &accounts::env(req.account.as_deref())?)
    };
    cmd.current_dir(&req.cwd).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    for key in claude::LEAKED_ENV {
        cmd.env_remove(key);
    }
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    let tree = Tree::of(&child);
    let mut stdin = child.stdin.take().ok_or("sem entrada")?;
    let stdout = child.stdout.take().ok_or("sem saída")?;
    let stderr = child.stderr.take().ok_or("sem saída")?;

    let (input, pending) = mpsc::channel::<String>();
    thread::spawn(move || {
        for line in pending {
            if writeln!(stdin, "{line}").and_then(|_| stdin.flush()).is_err() {
                break;
            }
        }
    });
    // Always drained, or a talkative process would stop; the end explains a failed start
    let complaints = thread::spawn(move || {
        let mut last: Vec<String> = Vec::new();
        for line in BufReader::new(stderr).lines().map_while(Result::ok) {
            if last.len() == 12 {
                last.remove(0);
            }
            last.push(line);
        }
        last.join("\n")
    });
    let progress = Arc::new(Mutex::new(Progress { opencode: req.opencode.then(Requests::default), ..Progress::default() }));
    let follow = progress.clone();
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            // The shell's own startup can print things first
            let Ok(message) = serde_json::from_str::<Value>(&line) else { continue };
            if follow.lock().unwrap().read(&message) && output.send(line).is_err() {
                break;
            }
        }
        {
            let mut progress = follow.lock().unwrap();
            let opencode = progress.opencode.take().map(|_| Requests::default());
            *progress = Progress { opencode, ..Progress::default() };
        }
        let error = complaints.join().unwrap_or_default();
        let _ = output.send(serde_json::json!({ "type": "exit", "error": error }).to_string());
    });

    let chat = Chat { child, tree, input, progress, project: req.project };
    let old = chats.0.lock().unwrap().insert(req.id, chat);
    if let Some(mut old) = old {
        old.close();
    }
    Ok(())
}

// Runs on the main thread, which keeps messages in order.
#[tauri::command]
pub fn chat_send(chats: State<'_, Chats>, id: String, line: String) -> Result<(), String> {
    let chats = chats.0.lock().unwrap();
    let chat = chats.get(&id).ok_or("A conversa não está aberta.")?;
    if let Ok(message) = serde_json::from_str(&line) {
        chat.progress.lock().unwrap().write(&message);
    }
    chat.input.send(line).map_err(|_| "A conversa foi encerrada.".to_string())
}

#[tauri::command(async)]
pub fn chat_kill(chats: State<'_, Chats>, id: String) {
    let chat = chats.0.lock().unwrap().remove(&id);
    if let Some(mut chat) = chat {
        chat.close();
    }
}

/// Enough to read back; Claude itself still remembers everything.
const MAX_ENTRIES: usize = 800;

fn transcript(lines: impl Iterator<Item = String>) -> Vec<Value> {
    let mut entries: Vec<Value> = lines
        .filter(|l| l.contains("\"type\":\"user\"") || l.contains("\"type\":\"assistant\"") || l.contains("compact_boundary") || l.contains("\"local_command\""))
        .filter_map(|l| serde_json::from_str::<Value>(&l).ok())
        .map(|mut e| {
            // What a command like /usage printed. The ones from Claude's own interface only say how a screen was closed
            if e["subtype"] == "local_command" && e["entrypoint"] != "cli" {
                e = serde_json::json!({ "type": "user", "uuid": e["uuid"].take(), "message": { "content": e["content"].take() } });
            }
            e
        })
        .filter(|e| match e["type"].as_str() {
            Some("user" | "assistant") => e["isSidechain"] != true && e["isMeta"] != true,
            Some("system") => e["subtype"] == "compact_boundary",
            _ => false,
        })
        .map(|mut e| {
            let patch = e["toolUseResult"].get_mut("structuredPatch").map(Value::take);
            serde_json::json!({
                "type": e["type"].take(),
                "subtype": e["subtype"].take(),
                "uuid": e["uuid"].take(),
                "isCompactSummary": e["isCompactSummary"].take(),
                "message": e["message"].take(),
                "tool_use_result": { "structuredPatch": patch },
            })
        })
        .collect();
    entries.drain(..entries.len().saturating_sub(MAX_ENTRIES));
    entries
}

/// What was said before, in the same shape Claude streams it.
#[tauri::command(async)]
pub fn chat_transcript(cwd: String, session: String) -> Vec<Value> {
    match File::open(claude::transcript_path(&cwd, &session)) {
        Ok(file) => transcript(BufReader::new(file).lines().map_while(Result::ok)),
        Err(_) => Vec::new(),
    }
}

const MAX_ATTACHMENT: u64 = 30 * 1024 * 1024;

#[tauri::command(async)]
pub fn attachment_read(path: String) -> Result<Response, String> {
    let file = File::open(&path).map_err(|e| e.to_string())?;
    let info = file.metadata().map_err(|e| e.to_string())?;
    if !info.is_file() || info.len() > MAX_ATTACHMENT {
        return Err("não é um arquivo de até 30 MB".into());
    }
    let mut bytes = Vec::new();
    file.take(MAX_ATTACHMENT).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    Ok(Response::new(bytes))
}

fn safe_name(name: &str) -> String {
    let name: String = name.chars().map(|c| if matches!(c, '/' | '\\' | '"' | ':' | '*' | '?' | '<' | '>' | '|') || c.is_control() { '-' } else { c }).collect();
    let name = name.trim_start_matches('.').trim();
    if name.is_empty() { "anexo".into() } else { name.chars().take(120).collect() }
}

/// Something pasted has no path, and Claude needs one to open it. Returns the new path.
#[tauri::command(async)]
pub fn attachment_save(app: AppHandle, request: Request<'_>) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else { return Err("sem conteúdo".into()) };
    // Sent as UTF-8 bytes in hex, since headers only take ASCII
    let name = request.headers().get("x-name").and_then(|v| v.to_str().ok()).unwrap_or("");
    let name: Vec<u8> = (0..name.len() / 2).filter_map(|i| u8::from_str_radix(name.get(i * 2..i * 2 + 2)?, 16).ok()).collect();
    save_attachment(&app, &String::from_utf8_lossy(&name), bytes)
}

pub fn save_attachment(app: &AppHandle, name: &str, bytes: &[u8]) -> Result<String, String> {
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|e| e.to_string())?.as_nanos();
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("attachments").join(stamp.to_string());
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(safe_name(name));
    fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn status_follows_the_conversation() {
        let mut p = Progress::default();
        p.write(&json!({ "type": "user" }));
        assert_eq!(p.status, Some("working"));
        p.read(&json!({ "type": "system", "subtype": "init", "session_id": "s" }));
        assert_eq!(p.session.as_deref(), Some("s"));
        for id in ["a", "b"] {
            p.read(&json!({ "type": "control_request", "request_id": id, "request": { "subtype": "can_use_tool" } }));
        }
        p.write(&json!({ "type": "control_response", "response": { "request_id": "a" } }));
        assert_eq!(p.status, Some("waiting")); // one is still open
        p.write(&json!({ "type": "control_response", "response": { "request_id": "b" } }));
        assert_eq!(p.status, Some("working"));
        p.read(&json!({ "type": "result" }));
        assert_eq!(p.status, Some("done"));
        // Changing the model is not work
        p.write(&json!({ "type": "control_request" }));
        assert_eq!(p.status, Some("done"));
        assert!(!p.read(&json!({ "type": "system", "subtype": "hook_response" })));
    }

    #[test]
    fn status_follows_opencode() {
        let mut p = Progress { opencode: Some(Requests::default()), ..Progress::default() };
        p.write(&json!({ "id": "1", "method": "session/new" }));
        p.read(&json!({ "id": "1", "result": { "sessionId": "ses_a" } }));
        assert_eq!((p.session.as_deref(), p.status), (Some("ses_a"), None));
        p.write(&json!({ "id": "2", "method": "session/prompt" }));
        p.write(&json!({ "id": "3", "method": "session/prompt" }));
        assert_eq!(p.status, Some("working"));
        // opencode numbers its own requests, starting at zero
        p.read(&json!({ "id": 0, "method": "session/request_permission" }));
        assert_eq!(p.status, Some("waiting"));
        p.write(&json!({ "id": 0, "result": {} }));
        p.read(&json!({ "id": "2", "result": {} }));
        assert_eq!(p.status, Some("working"));
        p.read(&json!({ "id": "3", "error": {} }));
        assert_eq!(p.status, Some("done"));
    }

    #[test]
    fn transcript_keeps_only_the_conversation() {
        let lines = [
            r#"{"type":"user","uuid":"1","message":{"content":"oi"}}"#,
            r#"{"type":"user","uuid":"2","isMeta":true,"message":{"content":"x"}}"#,
            r#"{"type":"assistant","uuid":"3","isSidechain":true,"message":{"content":[]}}"#,
            r#"{"type":"attachment","attachment":{"type":"user"}}"#,
            r#"{"type":"user","uuid":"4","message":{"content":[]},"toolUseResult":{"originalFile":"big","structuredPatch":[1]}}"#,
            r#"{"type":"user","uuid":"5","message":{"content":[]},"toolUseResult":"Error"}"#,
            r#"{"type":"system","subtype":"local_command","uuid":"6","entrypoint":"cli","content":"<local-command-stdout>Resume cancelled</local-command-stdout>"}"#,
            r#"{"type":"system","subtype":"local_command","uuid":"7","entrypoint":"sdk-cli","content":"<local-command-stdout>Uso</local-command-stdout>"}"#,
            "cut off {",
        ];
        let kept = transcript(lines.iter().map(|l| l.to_string()));
        assert_eq!(kept.iter().map(|e| e["uuid"].as_str().unwrap()).collect::<Vec<_>>(), ["1", "4", "5", "7"]);
        assert_eq!(kept[1]["tool_use_result"], json!({ "structuredPatch": [1] }));
        assert_eq!(kept[3]["message"]["content"], "<local-command-stdout>Uso</local-command-stdout>");
    }

    #[test]
    fn attachment_names_stay_in_their_folder() {
        assert_eq!(safe_name("../../a b.png"), "-..-a b.png");
        assert_eq!(safe_name(""), "anexo");
    }
}
