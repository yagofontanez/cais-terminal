//! What conversations cost. Both agents keep their own count, so nothing is estimated here: Claude
//! writes it in the transcript, opencode in its database. Prices are the list prices of the API.
use crate::{claude, system};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::HashMap,
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::Mutex,
};

#[derive(Serialize, Default, Debug, PartialEq)]
pub struct Usage {
    id: String,
    title: String,
    opencode: bool,
    modified: u64,
    /// In dollars.
    cost: f64,
    /// Read and written, without what came from the cache.
    tokens: u64,
    cached: u64,
    /// Model names, the most expensive first.
    models: Vec<String>,
}

const STEP: u64 = 1024 * 1024;
const MARK: &str = "\"type\":\"cost-state\"";

/// The last count in a transcript. It is near the end, and transcripts can be very long.
fn last_count(path: &Path) -> Option<Value> {
    let mut file = File::open(path).ok()?;
    let mut end = file.metadata().ok()?.len();
    let mut rest: Vec<u8> = Vec::new();
    while end > 0 {
        let start = end.saturating_sub(STEP);
        let mut chunk = vec![0; (end - start) as usize];
        file.seek(SeekFrom::Start(start)).ok()?;
        file.read_exact(&mut chunk).ok()?;
        chunk.extend(&rest);
        // The first line may have started before this chunk
        let whole = if start == 0 { 0 } else { chunk.iter().position(|b| *b == b'\n').map_or(chunk.len(), |i| i + 1) };
        let text = String::from_utf8_lossy(&chunk[whole..]);
        let found = text.lines().rev().filter(|l| l.contains(MARK)).find_map(|l| serde_json::from_str::<Value>(l).ok().filter(|v| v["type"] == "cost-state"));
        if found.is_some() {
            return found;
        }
        rest = chunk[..whole].to_vec();
        end = start;
    }
    None
}

fn from_count(count: &Value) -> Usage {
    let number = |v: &Value| v.as_u64().unwrap_or(0);
    let mut usage = Usage { cost: count["totalCostUSD"].as_f64().unwrap_or(0.0), ..Usage::default() };
    let mut models: Vec<(f64, String)> = Vec::new();
    for (name, used) in count["modelUsage"].as_object().into_iter().flatten() {
        usage.tokens += number(&used["inputTokens"]) + number(&used["outputTokens"]) + number(&used["cacheCreationInputTokens"]);
        usage.cached += number(&used["cacheReadInputTokens"]);
        models.push((used["costUSD"].as_f64().unwrap_or(0.0), name.clone()));
    }
    models.sort_by(|a, b| b.0.total_cmp(&a.0));
    usage.models = models.into_iter().map(|m| m.1).collect();
    usage
}

fn of_claude(path: &str) -> Vec<Usage> {
    claude::transcripts(path)
        .into_iter()
        .filter_map(|(modified, file)| {
            let usage = from_count(&last_count(&file)?);
            (usage.cost > 0.0).then(|| Usage {
                id: file.file_stem().unwrap_or_default().to_string_lossy().into_owned(),
                title: claude::title_of(&file).unwrap_or_else(|| "Conversa sem título".into()),
                modified,
                ..usage
            })
        })
        .collect()
}

/// A subagent's conversation counts for the one that started it.
const QUERY: &str = "select coalesce(s.parent_id, s.id) as id, p.title as title, max(s.time_updated) / 1000 as modified, \
     sum(s.cost) as cost, sum(s.tokens_input + s.tokens_output + s.tokens_reasoning + s.tokens_cache_write) as tokens, \
     sum(s.tokens_cache_read) as cached, group_concat(distinct json_extract(s.model, '$.id')) as models \
     from session s join session p on p.id = coalesce(s.parent_id, s.id) \
     where p.directory = '{}' group by 1 having tokens > 0";

fn parse_opencode(output: &str) -> Vec<Usage> {
    let rows: Vec<Value> = serde_json::from_str(output).unwrap_or_default();
    rows.iter()
        .map(|r| Usage {
            id: r["id"].as_str().unwrap_or("").into(),
            title: r["title"].as_str().unwrap_or("").into(),
            opencode: true,
            modified: r["modified"].as_u64().unwrap_or(0),
            cost: r["cost"].as_f64().unwrap_or(0.0),
            tokens: r["tokens"].as_u64().unwrap_or(0),
            cached: r["cached"].as_u64().unwrap_or(0),
            models: r["models"].as_str().map(|m| m.split(',').map(str::to_string).collect()).unwrap_or_default(),
        })
        .collect()
}

/// The rows, as JSON.
#[cfg(unix)]
fn ask(db: &Path, query: &str) -> Option<String> {
    let output = std::process::Command::new("/usr/bin/sqlite3").args(["-readonly", "-json"]).arg(db).arg(query).output().ok()?;
    Some(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// The rows, as JSON. Windows has no sqlite3 program, but it has the library.
#[cfg(windows)]
fn ask(db: &Path, query: &str) -> Option<String> {
    use std::{
        ffi::{c_char, c_int, c_void, CStr, CString},
        ptr::{null, null_mut},
    };
    #[link(name = "winsqlite3", kind = "raw-dylib")]
    extern "system" {
        fn sqlite3_open_v2(file: *const c_char, db: *mut *mut c_void, flags: c_int, vfs: *const c_char) -> c_int;
        fn sqlite3_close(db: *mut c_void) -> c_int;
        fn sqlite3_busy_timeout(db: *mut c_void, ms: c_int) -> c_int;
        fn sqlite3_prepare_v2(db: *mut c_void, sql: *const c_char, size: c_int, statement: *mut *mut c_void, tail: *mut *const c_char) -> c_int;
        fn sqlite3_step(statement: *mut c_void) -> c_int;
        fn sqlite3_finalize(statement: *mut c_void) -> c_int;
        fn sqlite3_column_count(statement: *mut c_void) -> c_int;
        fn sqlite3_column_name(statement: *mut c_void, column: c_int) -> *const c_char;
        fn sqlite3_column_type(statement: *mut c_void, column: c_int) -> c_int;
        fn sqlite3_column_int64(statement: *mut c_void, column: c_int) -> i64;
        fn sqlite3_column_double(statement: *mut c_void, column: c_int) -> f64;
        fn sqlite3_column_text(statement: *mut c_void, column: c_int) -> *const c_char;
    }
    const READ_ONLY: c_int = 1;
    const ROW: c_int = 100;
    let file = CString::new(db.to_string_lossy().as_bytes()).ok()?;
    let query = CString::new(query).ok()?;
    let mut rows: Vec<Value> = Vec::new();
    unsafe {
        let mut db = null_mut();
        if sqlite3_open_v2(file.as_ptr(), &mut db, READ_ONLY, null()) != 0 {
            sqlite3_close(db);
            return None;
        }
        sqlite3_busy_timeout(db, 1000);
        let mut statement = null_mut();
        if sqlite3_prepare_v2(db, query.as_ptr(), -1, &mut statement, null_mut()) == 0 {
            while sqlite3_step(statement) == ROW {
                let row = (0..sqlite3_column_count(statement)).map(|i| {
                    let value = match sqlite3_column_type(statement, i) {
                        1 => sqlite3_column_int64(statement, i).into(),
                        2 => sqlite3_column_double(statement, i).into(),
                        5 => Value::Null,
                        _ => CStr::from_ptr(sqlite3_column_text(statement, i)).to_string_lossy().into(),
                    };
                    (CStr::from_ptr(sqlite3_column_name(statement, i)).to_string_lossy().into_owned(), value)
                });
                rows.push(Value::Object(row.collect()));
            }
        }
        sqlite3_finalize(statement);
        sqlite3_close(db);
    }
    serde_json::to_string(&rows).ok()
}

/// Read straight from the database, because opencode only tells the total of everything.
fn of_opencode(path: &str) -> Vec<Usage> {
    let data = std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| system::home().join(".local/share"));
    let db = data.join("opencode/opencode.db");
    if !db.exists() {
        return Vec::new();
    }
    let query = QUERY.replace("{}", &path.replace('\'', "''"));
    parse_opencode(&ask(&db, &query).unwrap_or_default())
}

/// Every conversation of a project that cost something, the most expensive first.
#[tauri::command(async)]
pub fn usage(path: String) -> Vec<Usage> {
    let mut list = of_claude(&path);
    list.extend(of_opencode(&path));
    list.sort_by(|a, b| b.cost.total_cmp(&a.cost).then(b.modified.cmp(&a.modified)));
    list
}

/// What one Claude conversation cost so far, before it says so itself.
#[tauri::command(async)]
pub fn usage_of(cwd: String, session: String) -> Option<Usage> {
    last_count(&claude::transcript_path(&cwd, &session)).map(|c| from_count(&c))
}

#[derive(Serialize, Default)]
pub struct Total {
    cost: f64,
    tokens: u64,
    conversations: usize,
    /// When the last one was touched.
    modified: u64,
}

/// How much a project was used. What was read once is kept, since most transcripts never change again.
#[tauri::command(async)]
pub fn usage_total(path: String) -> Total {
    static READ: Mutex<Option<HashMap<PathBuf, (u64, f64, u64)>>> = Mutex::new(None);
    let mut total = Total::default();
    let mut add = |modified: u64, cost: f64, tokens: u64| {
        total.cost += cost;
        total.tokens += tokens;
        total.conversations += 1;
        total.modified = total.modified.max(modified);
    };
    for (modified, file) in claude::transcripts(&path) {
        let known = READ.lock().unwrap().get_or_insert_default().get(&file).copied().filter(|k| k.0 == modified);
        let (_, cost, tokens) = known.unwrap_or_else(|| {
            let usage = last_count(&file).map(|c| from_count(&c)).unwrap_or_default();
            let read = (modified, usage.cost, usage.tokens);
            READ.lock().unwrap().get_or_insert_default().insert(file, read);
            read
        });
        add(modified, cost, tokens);
    }
    for usage in of_opencode(&path) {
        add(usage.modified, usage.cost, usage.tokens);
    }
    total
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn finds_the_last_count_in_a_long_transcript() {
        let path = std::env::temp_dir().join(format!("cais-usage-{}.jsonl", std::process::id()));
        let count = |cost: f64| format!("{{\"type\":\"cost-state\",\"totalCostUSD\":{cost},\"modelUsage\":{{\"a\":{{\"inputTokens\":1,\"outputTokens\":2,\"cacheReadInputTokens\":9,\"cacheCreationInputTokens\":3,\"costUSD\":0.1}},\"b\":{{\"costUSD\":0.4}}}}}}");
        let long = format!("{{\"type\":\"user\",\"text\":\"{}\"}}", "ç".repeat(1_300_000));
        // Quoted by someone, not written by Claude
        let quoted = r#"{"type":"user","text":"\"type\":\"cost-state\""}"#;
        fs::write(&path, [&count(0.2), &long, &count(0.5), &long, quoted, "{\"cut"].join("\n")).unwrap();
        let found = from_count(&last_count(&path).unwrap());
        fs::remove_file(&path).unwrap();
        assert_eq!((found.cost, found.tokens, found.cached), (0.5, 6, 9));
        assert_eq!(found.models, ["b", "a"]);
    }

    #[test]
    fn adds_subagents_to_their_conversation() {
        // Data in the query itself, since the database is only ever read
        let sql = format!(
            "with session (id, parent_id, directory, title, cost, tokens_input, tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write, model, time_updated) as (\
             values ('a', null, '/x''y', 'Login', 1.5, 1, 1, 1, 7, 1, '{{\"id\":\"big\"}}', 5000), ('b', 'a', '/x''y', 'sub', 0.5, 1, 1, 0, 0, 0, '{{\"id\":\"small\"}}', 9000), ('c', null, '/z', 'other', 1, 1, 1, 1, 1, 1, null, 1)) {}",
            QUERY.replace("{}", "/x''y")
        );
        let list = parse_opencode(&ask(Path::new(":memory:"), &sql).unwrap());
        assert_eq!(list.len(), 1);
        assert_eq!((list[0].id.as_str(), list[0].title.as_str(), list[0].cost, list[0].tokens, list[0].modified), ("a", "Login", 2.0, 6, 9));
        assert_eq!(list[0].models, ["big", "small"]);
    }
}
