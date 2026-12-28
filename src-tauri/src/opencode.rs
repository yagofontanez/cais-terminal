//! opencode's past conversations. The conversations themselves go through `chat.rs`.
use crate::claude;
use serde::Deserialize;
use serde_json::Value;
use std::{
    os::unix::process::CommandExt,
    process::{Command, Stdio},
};

#[derive(Deserialize)]
struct Session {
    id: String,
    title: String,
    updated: u64,
    directory: String,
}

/// Sessions of the whole repository are listed; only those of this folder matter. The ones
/// nobody wrote in still have the name they were born with.
fn parse(output: &str, path: &str) -> Option<Vec<claude::Conversation>> {
    // The shell's own startup can print things first
    let start = output.lines().position(|l| l == "[")?;
    let json: String = output.lines().skip(start).collect::<Vec<_>>().join("\n");
    let list = serde_json::Deserializer::from_str(&json).into_iter::<Vec<Session>>().next()?.ok()?;
    Some(
        list.into_iter()
            .filter(|s| s.directory == path && !s.title.starts_with("New session - "))
            .take(150)
            .map(|s| claude::Conversation::new(s.id, s.title, s.updated / 1000))
            .collect(),
    )
}

/// Empty without opencode. It runs the folder's plugins as it starts, so the folder must be trusted.
#[tauri::command(async)]
pub fn opencode_history(path: String, trusted: bool) -> Vec<claude::Conversation> {
    if !trusted && !claude::claude_trusts(path.clone()) {
        return Vec::new();
    }
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let mut cmd = Command::new(shell);
    cmd.args(["-i", "-l", "-c", "exec opencode session list --format json -n 200"])
        .current_dir(&path)
        .stdin(Stdio::null())
        .stderr(Stdio::null());
    unsafe {
        cmd.pre_exec(|| {
            libc::setsid();
            Ok(())
        });
    }
    let Ok(output) = cmd.output() else { return Vec::new() };
    parse(&String::from_utf8_lossy(&output.stdout), &path).unwrap_or_default()
}

/// Follows the Agent Client Protocol, which is JSON-RPC in both directions.
#[derive(Default)]
pub struct Requests {
    /// Messages sent to opencode it has not finished answering.
    prompts: std::collections::HashSet<String>,
}

pub enum Event {
    Session(String),
    Asked(String),
    Answered(String),
    Working,
    Done,
}

impl Requests {
    pub fn read(&mut self, message: &Value) -> Option<Event> {
        let id = message["id"].to_string();
        if message["method"] == "session/request_permission" {
            return Some(Event::Asked(id));
        }
        if message["method"].is_string() {
            return None;
        }
        if self.prompts.remove(&id) {
            return self.prompts.is_empty().then_some(Event::Done);
        }
        message["result"]["sessionId"].as_str().map(|s| Event::Session(s.into()))
    }

    pub fn write(&mut self, message: &Value) -> Option<Event> {
        let id = message["id"].to_string();
        match message["method"].as_str() {
            Some("session/prompt") => {
                self.prompts.insert(id);
                Some(Event::Working)
            }
            Some(_) => None,
            None => Some(Event::Answered(id)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_what_was_said_in_this_folder() {
        let output = r#"Bem-vindo
[
  {"id":"a","title":"Arrumar login","updated":5000,"created":1,"directory":"/x"},
  {"id":"b","title":"New session - 2026-12-24T15:00:00.000Z","updated":4000,"directory":"/x"},
  {"id":"c","title":"Outra pasta","updated":3000,"directory":"/x/y"}
]"#;
        let list = parse(output, "/x").unwrap();
        assert_eq!(serde_json::to_value(&list).unwrap(), serde_json::json!([{ "id": "a", "title": "Arrumar login", "modified": 5 }]));
        assert!(parse("zsh: command not found: opencode", "/x").is_none());
    }
}
