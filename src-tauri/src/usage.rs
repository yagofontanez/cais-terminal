//! What conversations cost. Both agents keep their own count, so nothing is estimated here: Claude
//! writes it in the transcript, opencode in its database. Prices are the list prices of the API.
use crate::claude;
use serde::Serialize;
use serde_json::Value;
use std::{
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    process::Command,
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

/// Read straight from the database, because opencode only tells the total of everything.
fn of_opencode(path: &str) -> Vec<Usage> {
    let data = std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join(".local/share"));
    let db = data.join("opencode/opencode.db");
    if !db.exists() {
        return Vec::new();
    }
    let query = QUERY.replace("{}", &path.replace('\'', "''"));
    let output = Command::new("/usr/bin/sqlite3").args(["-readonly", "-json"]).arg(db).arg(query).output();
    output.map(|o| parse_opencode(&String::from_utf8_lossy(&o.stdout))).unwrap_or_default()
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, process::Stdio};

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
        let sql = format!(
            "create table session (id text, parent_id text, directory text, title text, cost real, tokens_input int, tokens_output int, tokens_reasoning int, tokens_cache_read int, tokens_cache_write int, model text, time_updated int);\
             insert into session values ('a', null, '/x''y', 'Login', 1.5, 1, 1, 1, 7, 1, '{{\"id\":\"big\"}}', 5000), ('b', 'a', '/x''y', 'sub', 0.5, 1, 1, 0, 0, 0, '{{\"id\":\"small\"}}', 9000), ('c', null, '/z', 'other', 1, 1, 1, 1, 1, 1, null, 1);{}",
            QUERY.replace("{}", "/x''y")
        );
        let output = Command::new("/usr/bin/sqlite3").args(["-json", ":memory:", &sql]).stderr(Stdio::inherit()).output().unwrap();
        let list = parse_opencode(&String::from_utf8_lossy(&output.stdout));
        assert_eq!(list.len(), 1);
        assert_eq!((list[0].id.as_str(), list[0].title.as_str(), list[0].cost, list[0].tokens, list[0].modified), ("a", "Login", 2.0, 6, 9));
        assert_eq!(list[0].models, ["big", "small"]);
    }
}
