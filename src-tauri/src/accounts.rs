//! Other Claude logins, kept side by side. Claude Code ties a login to its configuration folder, so each
//! one gets a folder of its own, and everything in it that is not the login leads back to the user's:
//! the same conversations, skills, plugins and settings, whoever is signed in. Cais never reads the
//! login itself; Claude keeps it, in the Keychain on macOS.
use crate::{
    claude, git,
    system::{self, Env, Tree},
};
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::{
    fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    process::{ChildStdin, Stdio},
    sync::{Arc, Mutex},
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{ipc::Channel, AppHandle, Manager, State};

/// What is the same for every account, besides the instructions in Markdown.
const SHARED: [&str; 20] = [
    "projects", "file-history", "plans", "todos", "tasks", "plugins", "skills", "agents", "commands", "rules", "hooks",
    "output-styles", "workflows", "themes", "chrome", "paste-cache", "history.jsonl", "settings.json", "settings.local.json",
    "keybindings.json",
];
/// The same, inside `.claude.json`, which also says whose the login is and so cannot be shared whole.
/// The migrations are there because a new one would run them again over the shared settings.
const KNOWN: [&str; 14] = [
    "hasCompletedOnboarding", "lastOnboardingVersion", "mcpServers", "claudeInChromeDefaultEnabled",
    "hasCompletedClaudeInChromeOnboarding", "installMethod", "autoUpdates", "autoUpdatesProtectedForNative",
    "officialMarketplaceAutoInstalled", "officialMarketplaceAutoInstallAttempted", "migrationVersion",
    "opusProMigrationComplete", "sonnet1m45MigrationComplete", "sonnet46PickMoveDone",
];
const KNOWN_OF_PROJECT: [&str; 8] = [
    "allowedTools", "mcpContextUris", "mcpServers", "enabledMcpjsonServers", "disabledMcpjsonServers", "hasTrustDialogAccepted",
    "hasClaudeMdExternalIncludesApproved", "hasClaudeMdExternalIncludesWarningShown",
];
/// Claude prefers any of these to the login it was given.
const OTHER_WAYS_IN: [&str; 6] = [
    "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX",
    "CLAUDE_CODE_USE_FOUNDRY",
];

fn home() -> PathBuf {
    system::home().join(".cais").join("accounts")
}

/// Ids are folder names.
fn folder(id: &str) -> Result<PathBuf, String> {
    let dir = home().join(id);
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric()) || !dir.is_dir() {
        return Err("Esta conta não está mais salva no Cais. Escolha outra.".into());
    }
    Ok(dir)
}

fn is_link(path: &Path) -> bool {
    path.symlink_metadata().is_ok_and(|m| m.file_type().is_symlink())
}

/// Only the link, never what is on the other side.
fn unlink(path: &Path) -> io::Result<()> {
    // Windows tells links to folders from links to files
    fs::remove_file(path).or_else(|e| if cfg!(windows) { fs::remove_dir(path) } else { Err(e) })
}

fn share(main: &Path, dir: &Path) -> io::Result<()> {
    for name in ["projects", "file-history"] {
        fs::create_dir_all(main.join(name))?;
    }
    for entry in fs::read_dir(dir)?.flatten() {
        if is_link(&entry.path()) && !entry.path().exists() {
            unlink(&entry.path())?;
        }
    }
    let notes = fs::read_dir(main)?.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| n.ends_with(".md"));
    for name in SHARED.iter().map(|n| n.to_string()).chain(notes) {
        let (target, link) = (main.join(&name), dir.join(&name));
        if !target.exists() {
            continue;
        }
        if is_link(&link) {
            if fs::read_link(&link).map(system::plain).is_ok_and(|to| to == target) {
                continue;
            }
            unlink(&link)?;
        } else if link.is_dir() {
            // Something is in it that exists nowhere else
            if fs::remove_dir(&link).is_err() {
                continue;
            }
        } else if link.exists() && !cfg!(windows) {
            fs::rename(&link, dir.join(format!("{name}.old")))?;
        }
        system::link(&target, &link)?;
    }
    Ok(())
}

fn blank(value: &Value) -> bool {
    match value {
        Value::Null | Value::Bool(false) => true,
        Value::Array(list) => list.is_empty(),
        Value::Object(map) => map.is_empty(),
        _ => false,
    }
}

/// What was added while in the other account stays; for the rest the user's own file is right.
fn merge(from: &Value, into: &mut Value) {
    match (from, into) {
        (from, into) if blank(from) && !into.is_null() => {}
        (Value::Object(from), Value::Object(into)) => {
            for (key, value) in from {
                merge(value, into.entry(key).or_insert(Value::Null));
            }
        }
        (from, into) => *into = from.clone(),
    }
}

fn merge_keys(keys: &[&str], from: &Value, into: &mut Map<String, Value>) {
    for key in keys {
        if let Some(value) = from.get(*key) {
            merge(value, into.entry(*key).or_insert(Value::Null));
        }
    }
}

fn inform(main: &Value, own: &mut Map<String, Value>) {
    merge_keys(&KNOWN, main, own);
    let Some(from) = main["projects"].as_object() else { return };
    let Some(into) = own.entry("projects").or_insert_with(|| json!({})).as_object_mut() else { return };
    for (path, project) in from {
        if let Some(known) = into.entry(path).or_insert_with(|| json!({})).as_object_mut() {
            merge_keys(&KNOWN_OF_PROJECT, project, known);
        }
    }
}

fn config(dir: &Path) -> Value {
    fs::read(dir.join(".claude.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

fn update_config(dir: &Path, main: &Value) -> io::Result<()> {
    let file = dir.join(".claude.json");
    let before = config(dir);
    let mut own = match &before {
        Value::Object(own) => own.clone(),
        // Better without the news than without the login
        _ if file.exists() => return Ok(()),
        _ => Map::new(),
    };
    inform(main, &mut own);
    let own = Value::Object(own);
    if own == before {
        return Ok(());
    }
    // Servers can have keys in them. Replaced at once, because Claude may be reading it
    let draft = dir.join(format!(".claude.json.{}", stamp()));
    system::private(&draft)?.write_all(&serde_json::to_vec_pretty(&own)?)?;
    fs::rename(&draft, &file).inspect_err(|_| drop(fs::remove_file(&draft)))
}

fn stamp() -> String {
    format!("{:x}", SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos())
}

/// What makes Claude run as an account. Without one it runs as the user's terminal would run it.
pub fn env(account: Option<&str>) -> Result<Env, String> {
    let Some(id) = account.filter(|id| !id.is_empty()) else { return Ok(Env::default()) };
    // Two conversations may start together
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let dir = folder(id)?;
    share(&claude::config_dir(), &dir)
        .and_then(|_| update_config(&dir, &claude::own_config()))
        .map_err(|e| format!("A conta não pôde ser preparada: {e}"))?;
    Ok(Env { set: vec![("CLAUDE_CONFIG_DIR", dir.to_string_lossy().into_owned())], unset: &OTHER_WAYS_IN })
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Limit {
    /// From 0 to 100.
    used: f64,
    resets: Option<String>,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct Account {
    /// Empty for the login the user's terminal has.
    id: String,
    email: Option<String>,
    plan: Option<String>,
    organization: Option<String>,
    /// As Claude last saw them.
    session: Option<Limit>,
    week: Option<Limit>,
    #[serde(skip)]
    who: Option<(String, String)>,
}

fn read(id: &str, config: &Value) -> Account {
    let (login, usage) = (&config["oauthAccount"], &config["cachedUsageUtilization"]);
    let text = |v: &Value| v.as_str().filter(|s| !s.is_empty()).map(str::to_string);
    let limit = |v: &Value| Some(Limit { used: v["utilization"].as_f64()?, resets: text(&v["resets_at"]) });
    let mine = usage["accountUuid"].is_string() && usage["accountUuid"] == login["accountUuid"];
    let of = |name: &str| limit(&usage["utilization"][name]).filter(|_| mine);
    let plan = text(&login["planDisplayName"]).or_else(|| {
        let kind = text(&login["organizationType"])?;
        let kind = kind.strip_prefix("claude_").unwrap_or(&kind);
        let mut letters = kind.chars();
        Some(letters.next()?.to_uppercase().chain(letters).collect())
    });
    Account {
        id: id.into(),
        email: text(&login["emailAddress"]),
        plan,
        organization: text(&login["organizationName"]),
        session: of("five_hour"),
        week: of("seven_day"),
        who: text(&login["accountUuid"]).map(|a| (a, text(&login["organizationUuid"]).unwrap_or_default())),
    }
}

/// The user's own login first, then the others in the order they were added.
#[tauri::command(async)]
pub fn accounts() -> Vec<Account> {
    let mut ids: Vec<String> = fs::read_dir(home())
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|id| folder(id).is_ok())
        .collect();
    ids.sort();
    let mut all = vec![read("", &claude::own_config())];
    all.extend(ids.iter().map(|id| read(id, &config(&home().join(id)))));
    all
}

fn auth(args: &[&str], env: &Env) -> std::process::Command {
    let mut cmd = system::agent("claude", &[&["auth"], args].concat(), env);
    for key in claude::LEAKED_ENV {
        cmd.env_remove(key);
    }
    cmd
}

fn forget(dir: &Path) -> io::Result<()> {
    for entry in fs::read_dir(dir)?.flatten() {
        if is_link(&entry.path()) {
            unlink(&entry.path())?;
        }
    }
    fs::remove_dir_all(dir)
}

/// Signs out and deletes the folder. The conversations are the user's, so they stay.
#[tauri::command(async)]
pub fn account_remove(id: String) -> Result<(), String> {
    let dir = folder(&id)?;
    if config(&dir)["oauthAccount"].is_object() {
        let _ = git::run_for(auth(&["logout"], &env(Some(&id))?), None, Some(Duration::from_secs(30)));
    }
    forget(&dir).map_err(|e| format!("A conta não foi removida: {e}"))
}

/// The login that is waiting for the user in the browser.
#[derive(Default)]
pub struct Signing(Mutex<Option<(String, ChildStdin, Tree)>>);

/// The address to authorize, once it was printed whole.
fn address(said: &str) -> Option<&str> {
    said.match_indices("https://").find_map(|(at, _)| {
        let url = &said[at..];
        let url = &url[..url.find(char::is_whitespace)?];
        url.contains("/oauth/").then_some(url)
    })
}

/// Signs in to a new account, or again to one that is saved. The browser opens by itself. `output` gets
/// `url` for when it opened in the wrong place, and then `account` or `error`.
#[tauri::command(async)]
pub fn account_login(app: AppHandle, id: Option<String>, output: Channel<Value>) -> Result<(), String> {
    account_cancel(app.state());
    let new = id.is_none();
    let id = id.unwrap_or_else(stamp);
    if new {
        fs::create_dir_all(home().join(&id)).map_err(|e| e.to_string())?;
    }
    let undo = |id: &str| if new { drop(forget(&home().join(id))) };
    let env = env(Some(&id)).inspect_err(|_| undo(&id))?;
    let mut cmd = auth(&["login"], &env);
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| (undo(&id), e.to_string()).1)?;
    let turn = stamp();
    let (Some(input), Some(out), Some(err)) = (child.stdin.take(), child.stdout.take(), child.stderr.take()) else { return Err("sem saída".into()) };
    *app.state::<Signing>().0.lock().unwrap() = Some((turn.clone(), input, Tree::of(&child)));

    let said = Arc::new(Mutex::new((String::new(), false, 0)));
    let listen = |mut from: Box<dyn Read + Send>| {
        let (said, output) = (said.clone(), output.clone());
        thread::spawn(move || {
            let mut bytes = [0; 4096];
            while let Ok(n @ 1..) = from.read(&mut bytes) {
                let mut said = said.lock().unwrap();
                said.0 += &String::from_utf8_lossy(&bytes[..n]);
                if let Some(url) = address(&said.0).filter(|_| !said.1) {
                    let _ = output.send(json!({ "url": url }));
                    said.1 = true;
                }
                // It says so and goes on waiting for another code
                let refused = said.0.matches("look like the full code").count();
                if refused > said.2 {
                    let _ = output.send(json!({ "wrong": true }));
                    said.2 = refused;
                }
            }
        })
    };
    let ears = [listen(Box::new(out)), listen(Box::new(err))];
    thread::spawn(move || {
        let ok = child.wait().is_ok_and(|s| s.success());
        for ear in ears {
            let _ = ear.join();
        }
        let signing = app.state::<Signing>();
        let mut signing = signing.0.lock().unwrap();
        // When the user gave up, somebody else already took it out
        let canceled = signing.as_ref().is_none_or(|(t, ..)| *t != turn);
        if !canceled {
            *signing = None;
        }
        drop(signing);
        let all = accounts();
        let account = all.iter().find(|a| a.id == id).filter(|a| ok && a.who.is_some());
        let twin = account.and_then(|a| all.iter().find(|b| b.id != id && b.who == a.who));
        let result = match (account, twin) {
            (Some(_), Some(twin)) if new => {
                let _ = account_remove(id.clone());
                json!({ "same": twin.id })
            }
            (Some(account), _) => json!({ "account": account }),
            _ => {
                if new {
                    drop(forget(&home().join(&id)));
                }
                let said = said.lock().unwrap();
                json!({ "error": if canceled { None } else { Some(complaint(&said.0)) } })
            }
        };
        let _ = output.send(result);
    });
    Ok(())
}

/// What Claude said last, without what it always says.
fn complaint(said: &str) -> String {
    said.lines()
        .map(|l| l.trim().trim_start_matches("Paste code here if prompted >").trim())
        .rfind(|l| !l.is_empty() && !l.starts_with("https://") && !l.starts_with("Opening browser") && !l.starts_with("If the browser"))
        .unwrap_or("O Claude encerrou o login antes do fim.")
        .to_string()
}

/// For when the page shows a code instead of coming back by itself.
#[tauri::command(async)]
pub fn account_code(signing: State<'_, Signing>, code: String) -> Result<(), String> {
    let mut signing = signing.0.lock().unwrap();
    let (_, input, _) = signing.as_mut().ok_or("O login já terminou.")?;
    let code: String = code.chars().filter(|c| !c.is_whitespace()).collect();
    writeln!(input, "{code}").and_then(|_| input.flush()).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn account_cancel(signing: State<'_, Signing>) {
    if let Some((_, input, tree)) = signing.0.lock().unwrap().take() {
        drop(input);
        tree.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Folders(PathBuf);
    impl Folders {
        fn new(name: &str) -> (Self, PathBuf, PathBuf) {
            let root = std::env::temp_dir().join(format!("cais-accounts-{name}-{}", stamp()));
            let (main, own) = (root.join("main"), root.join("own"));
            fs::create_dir_all(&main).unwrap();
            fs::create_dir_all(&own).unwrap();
            (Self(root), main, own)
        }
    }
    impl Drop for Folders {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn everything_but_the_login_is_shared() {
        let (_all, main, own) = Folders::new("share");
        fs::write(main.join("settings.json"), "{}").unwrap();
        fs::write(main.join("RTK.md"), "x").unwrap();
        fs::write(main.join(".credentials.json"), "segredo").unwrap();
        fs::create_dir_all(main.join("skills/a")).unwrap();
        fs::create_dir_all(own.join("skills")).unwrap(); // made by Claude before there was one
        share(&main, &own).unwrap();
        share(&main, &own).unwrap();
        // A conversation written in one is in the other
        fs::write(own.join("projects/c.jsonl"), "oi").unwrap();
        assert_eq!(fs::read_to_string(main.join("projects/c.jsonl")).unwrap(), "oi");
        assert!(own.join("skills/a").is_dir() && own.join("RTK.md").exists() && own.join("settings.json").exists());
        assert!(!own.join(".credentials.json").exists());
        // What is gone does not leave a dead link behind
        fs::remove_file(main.join("RTK.md")).unwrap();
        share(&main, &own).unwrap();
        if !cfg!(windows) {
            assert!(!is_link(&own.join("RTK.md")));
        }
    }

    #[test]
    fn removing_an_account_keeps_the_conversations() {
        let (_all, main, own) = Folders::new("forget");
        fs::create_dir_all(main.join("projects/p")).unwrap();
        fs::write(main.join("projects/p/c.jsonl"), "oi").unwrap();
        fs::write(main.join("settings.json"), "{}").unwrap();
        share(&main, &own).unwrap();
        fs::write(own.join(".claude.json"), "{}").unwrap();
        forget(&own).unwrap();
        assert!(!own.exists());
        assert_eq!(fs::read_to_string(main.join("projects/p/c.jsonl")).unwrap(), "oi");
        assert!(main.join("settings.json").exists());
    }

    #[test]
    fn the_config_brings_what_is_known_and_never_who() {
        let (_all, _, own) = Folders::new("config");
        fs::write(own.join(".claude.json"), json!({
            "oauthAccount": { "accountUuid": "b" },
            "mcpServers": { "so-aqui": { "command": "x" } },
            "projects": { "/a": { "hasTrustDialogAccepted": true, "lastCost": 1 } },
        }).to_string()).unwrap();
        let main = json!({
            "oauthAccount": { "accountUuid": "a" }, "userID": "u", "autoUpdates": false,
            "mcpServers": { "banco": { "command": "y" } },
            "projects": { "/a": { "hasTrustDialogAccepted": false, "lastCost": 9 }, "/b": { "hasTrustDialogAccepted": true } },
        });
        update_config(&own, &main).unwrap();
        assert_eq!(config(&own), json!({
            "oauthAccount": { "accountUuid": "b" }, "autoUpdates": false,
            "mcpServers": { "so-aqui": { "command": "x" }, "banco": { "command": "y" } },
            "projects": { "/a": { "hasTrustDialogAccepted": true, "lastCost": 1 }, "/b": { "hasTrustDialogAccepted": true } },
        }));
        // One that cannot be read may still have the login
        fs::write(own.join(".claude.json"), "{\"oauth").unwrap();
        update_config(&own, &main).unwrap();
        assert_eq!(fs::read_to_string(own.join(".claude.json")).unwrap(), "{\"oauth");
    }

    #[test]
    fn says_who_and_how_much_is_left() {
        let mut config = json!({
            "oauthAccount": { "accountUuid": "a", "organizationUuid": "o", "emailAddress": "eu@x.com", "organizationType": "claude_max" },
            "cachedUsageUtilization": { "accountUuid": "a", "utilization": { "five_hour": null, "seven_day": { "utilization": 96, "resets_at": "2026-12-30T15:00:00Z" } } },
        });
        let account = read("x", &config);
        assert_eq!((account.email.as_deref(), account.plan.as_deref()), (Some("eu@x.com"), Some("Max")));
        assert_eq!(account.week, Some(Limit { used: 96.0, resets: Some("2026-12-30T15:00:00Z".into()) }));
        assert_eq!(account.session, None);
        // Left over from who was signed in before
        config["cachedUsageUtilization"]["accountUuid"] = "b".into();
        assert_eq!(read("x", &config).week, None);
        assert_eq!(read("", &Value::Null), Account::default());
    }

    #[test]
    fn the_address_is_taken_whole() {
        let said = "Opening browser to sign in…\nIf the browser didn't open, visit:\nhttps://claude.ai/oauth/authorize?a=1";
        assert_eq!(address(said), None);
        assert_eq!(address(&format!("https://zsh.example/dica \n{said}&b=2\nPaste")), Some("https://claude.ai/oauth/authorize?a=1&b=2"));
        assert_eq!(complaint(&format!("{said}\nPaste code here if prompted > Login failed: x\n")), "Login failed: x");
        assert_eq!(complaint(said), "O Claude encerrou o login antes do fim.");
    }

    #[test]
    fn ids_cannot_leave_their_folder() {
        for id in ["", "..", "a/b", "../../x"] {
            assert!(folder(id).is_err());
        }
    }
}
