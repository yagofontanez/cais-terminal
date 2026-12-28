//! Deployments of a project linked to Vercel, asked through its own command line, which already
//! has the user's login. Only reads.
use crate::{
    git::{finish, login_env, run_for},
    system,
};
use serde::Serialize;
use serde_json::Value;
use std::{fs, path::Path, time::Duration};

#[derive(Serialize, Debug, PartialEq, Default)]
pub struct Deployment {
    id: String,
    /// "building", "ready", "error", "canceled" or "queued"
    state: &'static str,
    production: bool,
    url: String,
    /// Its page on Vercel.
    page: String,
    branch: String,
    message: String,
    /// Milliseconds.
    created: u64,
    /// How long the build took, once it ended.
    took: Option<u64>,
    /// What Vercel says about a failure, when it says something.
    error: String,
}

/// The project and the team it belongs to.
fn linked(path: &str) -> Option<(String, String)> {
    let link: Value = serde_json::from_str(&fs::read_to_string(Path::new(path).join(".vercel/project.json")).ok()?).ok()?;
    let id = |key: &str| link[key].as_str().filter(|s| s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')).map(str::to_string);
    Some((id("projectId")?, id("orgId")?))
}

fn ask(endpoint: &str) -> Result<Value, String> {
    let mut cmd = system::program("vercel");
    cmd.args(["api", endpoint, "--raw"]).current_dir("/").envs(login_env()).env("NO_COLOR", "1");
    let ran = run_for(cmd, None, Some(Duration::from_secs(20))).map_err(|e| if ["No such file", "program not found"].iter().any(|m| e.contains(m)) { "missing".into() } else { e })?;
    let said = finish(ran)?;
    serde_json::from_str(&said).map_err(|_| "A Vercel respondeu algo que o Cais não entende.".into())
}

fn deployment(d: &Value) -> Deployment {
    let text = |v: &Value| v.as_str().unwrap_or("").to_string();
    let web = |v: &Value| Some(text(v)).filter(|u| !u.is_empty()).map(|u| if u.starts_with("https://") { u } else { format!("https://{u}") }).unwrap_or_default();
    let meta = |key: &str| ["github", "gitlab", "bitbucket"].iter().find_map(|host| d["meta"][format!("{host}{key}")].as_str()).unwrap_or("").to_string();
    Deployment {
        id: text(&d["uid"]),
        state: match d["state"].as_str().or(d["readyState"].as_str()).unwrap_or("") {
            "READY" => "ready",
            "ERROR" | "BLOCKED" => "error",
            "CANCELED" | "DELETED" => "canceled",
            "BUILDING" => "building",
            _ => "queued",
        },
        production: d["target"] == "production",
        url: web(&d["url"]),
        page: web(&d["inspectorUrl"]),
        branch: meta("CommitRef"),
        message: meta("CommitMessage").lines().next().unwrap_or("").into(),
        created: d["created"].as_u64().unwrap_or(0),
        took: d["ready"].as_u64().and_then(|end| end.checked_sub(d["buildingAt"].as_u64()?)),
        error: text(&d["errorMessage"]),
    }
}

/// Null when the project is not linked to Vercel.
#[tauri::command(async)]
pub fn vercel_deployments(path: String) -> Result<Option<Vec<Deployment>>, String> {
    let Some((project, team)) = linked(&path) else { return Ok(None) };
    let found = ask(&format!("/v6/deployments?projectId={project}&teamId={team}&limit=8"))?;
    match found["deployments"].as_array() {
        Some(list) => Ok(Some(list.iter().map(deployment).collect())),
        None => Err(found["error"]["message"].as_str().unwrap_or("A Vercel não respondeu.").into()),
    }
}

/// Colors and cursor movements mean nothing to who reads the log.
fn plain(text: &str) -> String {
    let mut out = String::new();
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            if chars.next_if_eq(&'[').is_some() {
                while chars.next().is_some_and(|c| !c.is_ascii_alphabetic()) {}
            }
        } else if c == '\t' || !c.is_control() {
            out.push(c);
        }
    }
    out
}

const MAX_LOG: usize = 14_000;

/// The end of the log, which is where a build says why it failed. `events` come the newest first.
fn tail(events: &[Value]) -> String {
    let mut size = 0;
    let mut lines: Vec<String> = events
        .iter()
        .filter_map(|e| e["text"].as_str().or(e["payload"]["text"].as_str()))
        .map(plain)
        .take_while(|line| {
            size += line.len() + 1;
            size <= MAX_LOG
        })
        .collect();
    lines.reverse();
    lines.join("\n").trim().to_string()
}

#[tauri::command(async)]
pub fn vercel_log(path: String, id: String) -> Result<String, String> {
    let (_, team) = linked(&path).ok_or("Este projeto não está ligado à Vercel.")?;
    if !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
        return Err("deploy desconhecido".into());
    }
    let events = ask(&format!("/v3/deployments/{id}/events?teamId={team}&builds=1&limit=-1&direction=backward"))?;
    Ok(tail(events.as_array().map_or(&[], Vec::as_slice)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_a_deployment() {
        let d = deployment(&json!({
            "uid": "dpl_1", "state": "ERROR", "target": "production", "url": "x.vercel.app", "inspectorUrl": "https://vercel.com/x",
            "created": 5, "buildingAt": 10, "ready": 40, "errorMessage": "blocked",
            "meta": { "githubCommitRef": "main", "githubCommitMessage": "fix: a\n\nbody" },
        }));
        assert_eq!((d.state, d.production, d.url.as_str(), d.took), ("error", true, "https://x.vercel.app", Some(30)));
        assert_eq!((d.branch.as_str(), d.message.as_str(), d.error.as_str()), ("main", "fix: a", "blocked"));
        assert_eq!(deployment(&json!({ "state": "INITIALIZING" })).state, "queued");
    }

    #[test]
    fn the_log_is_its_end_in_order_and_without_colors() {
        let events = [json!({ "text": "\u{1b}[31mError: x\u{1b}[0m" }), json!({ "text": "Building" }), json!({ "type": "eof" })];
        assert_eq!(tail(&events), "Building\nError: x");
        let long: Vec<Value> = (0..2000).map(|i| json!({ "text": format!("line {i:04}") })).collect();
        let text = tail(&long);
        assert!(text.len() <= MAX_LOG && text.ends_with("line 0000"));
    }
}
