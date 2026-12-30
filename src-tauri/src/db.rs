//! The project's database, only to look at. The address comes from the project's own `.env` and never
//! leaves this file: the interface knows which key was found and where, not what is in it.
//!
//! Nothing here can write. On Supabase the questions go to the endpoint that runs as a user allowed only
//! to read; on Postgres they run in a read-only transaction that is always undone. `check` comes before
//! both, for functions that act outside of the transaction.
use crate::{git, system};
use postgres::{config::SslMode, types::Type, Client, Config};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    net::{Ipv4Addr, SocketAddr, TcpStream},
    path::{Path, PathBuf},
    process::Command,
    sync::{Arc, Mutex},
    thread,
    time::Duration,
};

const TOKEN: &str = "SUPABASE_ACCESS_TOKEN";
/// The first ones win: what is on this computer before what is in production.
const FILES: [&str; 5] = [".env.local", ".env.development.local", ".env.development", ".env", ".env.production"];
const ROWS: usize = 200;
const BYTES: usize = 3_000_000;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Source {
    /// Says which one it is without saying how to get in.
    id: String,
    supabase: bool,
    name: String,
    host: String,
    /// Where it was found, from the project's folder.
    file: String,
    key: String,
}

#[derive(Clone)]
enum Access {
    Supabase { project: String, token: String },
    Postgres(String),
}

#[derive(Serialize, Default)]
pub struct Sources {
    found: Vec<Source>,
    /// A Supabase project whose key is not here.
    keyless: Option<String>,
}

// Finding it

fn parse_env(text: &str) -> Vec<(String, String)> {
    let mut found: Vec<(String, String)> = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        let line = line.strip_prefix("export ").unwrap_or(line);
        let Some((key, value)) = line.split_once('=') else { continue };
        let (key, value) = (key.trim(), value.trim());
        if key.starts_with('#') || key.is_empty() {
            continue;
        }
        let quoted = ['"', '\''].iter().find_map(|q| value.strip_prefix(*q)?.split_once(*q).map(|(v, _)| v));
        let mut value = quoted.unwrap_or_else(|| value.split(" #").next().unwrap_or("").trim()).to_string();
        for (name, known) in &found {
            value = value.replace(&format!("${{{name}}}"), known);
        }
        found.push((key.into(), value));
    }
    found
}

/// The folders of the project that can have an `.env`, the outer ones first.
fn folders(root: &Path) -> Vec<PathBuf> {
    let mut found = vec![root.to_path_buf()];
    let mut level = found.clone();
    for _ in 0..2 {
        let mut next: Vec<PathBuf> = level
            .iter()
            .filter_map(|dir| fs::read_dir(dir).ok())
            .flat_map(|entries| entries.flatten())
            // Links are not followed, so nothing outside the project is read
            .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
            .filter(|e| {
                let name = e.file_name();
                let name = name.to_string_lossy();
                !name.starts_with('.') && !["node_modules", "target", "dist", "build", "vendor", "venv"].contains(&&*name)
            })
            .map(|e| e.path())
            .collect();
        next.sort();
        next.truncate(200);
        found.extend(next.iter().cloned());
        level = next;
    }
    found
}

fn is_ref(text: &str) -> bool {
    text.len() == 20 && text.bytes().all(|b| b.is_ascii_lowercase())
}

/// The project in `https://<ref>.supabase.co`, in `db.<ref>.supabase.co` or in the user of the pooler.
fn ref_in(text: &str) -> Option<String> {
    let host = text.split("://").nth(1)?;
    let (user, host) = host.rsplit_once('@').unwrap_or(("", host));
    let host = host.split(['/', ':', '?']).next()?;
    let named = host.strip_suffix(".supabase.co").map(|h| h.strip_prefix("db.").unwrap_or(h));
    let pooled = || host.ends_with(".pooler.supabase.com").then(|| user.split(':').next()?.rsplit('.').next()).flatten();
    named.or_else(pooled).filter(|r| is_ref(r)).map(str::to_string)
}

/// Only what the driver knows: Prisma and others keep notes of their own in the address.
fn config(url: &str) -> Result<(Config, bool), String> {
    const WRONG: &str = "O endereço do banco no .env não está completo.";
    let (base, query) = url.split_once('?').unwrap_or((url, ""));
    let mut strict = false;
    let mut mode = None;
    for (key, value) in query.split('&').filter_map(|p| p.split_once('=')) {
        if key == "sslmode" {
            strict = value.starts_with("verify");
            mode = Some(if value == "disable" { SslMode::Disable } else if value == "require" || strict { SslMode::Require } else { SslMode::Prefer });
        }
    }
    let mut config: Config = base.parse().map_err(|_| WRONG)?;
    if config.get_hosts().is_empty() || ["[YOUR", "<", "${"].iter().any(|p| base.contains(p)) {
        return Err(WRONG.into());
    }
    config.ssl_mode(mode.unwrap_or(SslMode::Prefer)).connect_timeout(Duration::from_secs(8)).application_name("cais");
    Ok((config, strict))
}

fn find(root: &Path) -> (Vec<(Source, Access)>, Option<String>) {
    let mut envs = Vec::new();
    let mut local = None;
    let mut linked = None;
    for dir in folders(root) {
        for name in FILES {
            if let Ok(text) = fs::read_to_string(dir.join(name)) {
                let file = dir.join(name);
                let file = file.strip_prefix(root).unwrap_or(&file).to_string_lossy().into_owned();
                envs.push((dir.clone(), file, parse_env(&text)));
            }
        }
        if let Ok(text) = fs::read_to_string(dir.join("supabase/config.toml")) {
            let port = text.split("\n[db]").nth(1).and_then(|t| t.split("\n[").next()).and_then(|t| {
                t.lines().find_map(|l| l.split_once('=').filter(|(k, _)| k.trim() == "port")?.1.trim().parse::<u16>().ok())
            });
            local = local.or(port);
        }
        // Left by `supabase link`
        linked = linked.or_else(|| fs::read_to_string(dir.join("supabase/.temp/project-ref")).ok().map(|r| r.trim().to_string()).filter(|r| is_ref(r)));
    }

    let token = |vars: &[(String, String)]| vars.iter().find(|(k, v)| k == TOKEN && !v.is_empty()).map(|(_, v)| v.clone());
    let token_near = |dir: &Path| {
        let near = envs.iter().filter(|e| e.0 == dir).chain(envs.iter());
        near.filter_map(|(_, file, vars)| Some((file.clone(), token(vars)?))).next()
    };
    let mut refs: Vec<(PathBuf, String)> = Vec::new();
    for (dir, _, vars) in &envs {
        for (key, value) in vars.iter().filter(|(k, _)| k.contains("SUPABASE")) {
            let named = key.ends_with("PROJECT_ID") || key.ends_with("PROJECT_REF") || key.ends_with("_REF");
            if let Some(found) = ref_in(value).or_else(|| (named && is_ref(value)).then(|| value.clone())) {
                refs.push((dir.clone(), found));
            }
        }
    }
    refs.extend(linked.map(|r| (root.to_path_buf(), r)));

    let mut found: Vec<(Source, Access)> = Vec::new();
    let mut keyless = None;
    for (dir, project) in refs {
        let id = format!("supabase:{project}");
        if found.iter().any(|(s, _)| s.id == id) {
            continue;
        }
        let Some((file, token)) = token_near(&dir) else {
            keyless.get_or_insert(project);
            continue;
        };
        let source = Source { id, supabase: true, name: format!("Supabase {project}"), host: format!("{project}.supabase.co"), file, key: TOKEN.into() };
        found.push((source, Access::Supabase { project, token }));
    }
    let postgres = |url: &str, file: String, key: String| -> Option<(Source, Access)> {
        let (config, _) = config(url).ok()?;
        let host = match config.get_hosts().first()? {
            postgres::config::Host::Tcp(host) => host.clone(),
            #[cfg(unix)]
            postgres::config::Host::Unix(_) => "localhost".into(),
        };
        let port = config.get_ports().first().copied().unwrap_or(5432);
        let base = config.get_dbname().or(config.get_user()).unwrap_or("postgres").to_string();
        let name = ref_in(url).map(|r| format!("Supabase {r}")).unwrap_or(base.clone());
        // The poolers of one database are the same database
        let id = ref_in(url).map(|r| format!("postgres:{r}")).unwrap_or(format!("postgres:{host}:{port}/{base}"));
        Some((Source { id, supabase: false, name, host, file, key }, Access::Postgres(url.into())))
    };
    for (_, file, vars) in &envs {
        for (key, value) in vars.iter().filter(|(_, v)| v.starts_with("postgres://") || v.starts_with("postgresql://")) {
            let Some(new) = postgres(value, file.clone(), key.clone()) else { continue };
            // Supabase's own endpoint is the safer way into the same place
            let same = ref_in(value).map(|r| format!("supabase:{r}"));
            if !found.iter().any(|(s, _)| s.id == new.0.id || Some(&s.id) == same.as_ref()) {
                found.push(new);
            }
        }
    }
    if let Some(port) = local.filter(|p| TcpStream::connect_timeout(&SocketAddr::new(Ipv4Addr::LOCALHOST.into(), *p), Duration::from_millis(200)).is_ok()) {
        let url = format!("postgres://postgres:postgres@127.0.0.1:{port}/postgres");
        if let Some((mut source, access)) = postgres(&url, "supabase/config.toml".into(), "port".into()) {
            source.name = "Supabase neste computador".into();
            if !found.iter().any(|(s, _)| s.id == source.id || s.id == format!("postgres:localhost:{port}/postgres")) {
                found.push((source, access));
            }
        }
    }
    let keyless = keyless.filter(|r| !found.iter().any(|(s, _)| s.id == format!("postgres:{r}")));
    (found, keyless)
}

fn access(path: &str, source: &str) -> Result<Access, String> {
    let root = system::real(path).map_err(|e| e.to_string())?;
    let found = find(&root).0.into_iter().find(|(s, _)| s.id == source);
    found.map(|(_, access)| access).ok_or("Esse banco não está mais no .env do projeto.".into())
}

// Only reading

#[derive(Debug, PartialEq)]
enum Token {
    Word(String),
    Sign(char),
}

/// The words outside of texts and comments, which can say anything.
fn tokens(sql: &str) -> Result<Vec<Token>, String> {
    const OPEN: &str = "A consulta tem um texto ou comentário que não fecha.";
    let chars: Vec<char> = sql.chars().collect();
    let at = |i: usize| chars.get(i).copied().unwrap_or('\0');
    let is_word = |c: char| c.is_alphanumeric() || c == '_' || c == '$';
    let mut found = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c.is_whitespace() {
            i += 1;
        } else if c == '-' && at(i + 1) == '-' {
            while i < chars.len() && chars[i] != '\n' {
                i += 1;
            }
        } else if c == '/' && at(i + 1) == '*' {
            let mut depth = 1;
            i += 2;
            while depth > 0 {
                match (at(i), at(i + 1)) {
                    _ if i >= chars.len() => return Err(OPEN.into()),
                    ('/', '*') => (depth, i) = (depth + 1, i + 2),
                    ('*', '/') => (depth, i) = (depth - 1, i + 2),
                    _ => i += 1,
                }
            }
        } else if c == '\'' || c == '"' {
            // E'...' is the one where a backslash means something
            let escapes = c == '\'' && i > 0 && matches!(at(i - 1), 'e' | 'E') && (i < 2 || !is_word(at(i - 2)));
            let mut text = String::new();
            i += 1;
            loop {
                if i >= chars.len() {
                    return Err(OPEN.into());
                }
                if escapes && chars[i] == '\\' {
                    i += 2;
                } else if chars[i] == c && at(i + 1) == c {
                    text.push(c);
                    i += 2;
                } else if chars[i] == c {
                    i += 1;
                    break;
                } else {
                    text.push(chars[i]);
                    i += 1;
                }
            }
            if c == '"' {
                found.push(Token::Word(text.to_lowercase()));
            }
        } else if c == '$' && !at(i + 1).is_ascii_digit() {
            let end = (i + 1..chars.len()).find(|n| !is_word(chars[*n]) || chars[*n] == '$').filter(|n| chars[*n] == '$').ok_or(OPEN)?;
            let tag = &chars[i..=end];
            let close = (end + 1..chars.len()).find(|n| chars[*n..].starts_with(tag)).ok_or(OPEN)?;
            i = close + tag.len();
        } else if is_word(c) {
            let start = i;
            while i < chars.len() && is_word(chars[i]) {
                i += 1;
            }
            found.push(Token::Word(chars[start..i].iter().collect::<String>().to_lowercase()));
        } else {
            found.push(Token::Sign(c));
            i += 1;
        }
    }
    Ok(found)
}

/// Functions that reach outside of the transaction: other servers, files, other people's connections.
const OUTSIDE: [&str; 22] = [
    "dblink", "lo_", "http", "pg_read_", "pg_ls_", "pg_stat_file", "pg_terminate", "pg_cancel", "pg_reload", "pg_rotate", "pg_sleep", "pg_advisory", "pg_try_advisory",
    "pg_notify", "pg_switch", "pg_create", "pg_drop", "pg_logical", "pg_replication", "pg_promote", "set_config", "query_to_xml",
];

/// What can be asked: a single SELECT. Returns it as it goes to the database.
fn check(sql: &str) -> Result<String, String> {
    const ONLY: &str = "Aqui só dá para consultar: uma única busca, que comece com SELECT ou WITH.";
    let sql = sql.trim().trim_end_matches(|c: char| c == ';' || c.is_whitespace());
    let words = tokens(sql)?;
    let first = words.iter().find(|t| **t != Token::Sign('('));
    if !matches!(first, Some(Token::Word(w)) if w == "select" || w == "with") {
        return Err(ONLY.into());
    }
    let mut depth = 0;
    for (i, token) in words.iter().enumerate() {
        match token {
            Token::Sign(';') => return Err(ONLY.into()),
            Token::Sign('(') => depth += 1,
            Token::Sign(')') => depth -= 1,
            Token::Sign('&') if matches!((i.checked_sub(1).map(|p| &words[p]), words.get(i + 1)), (Some(Token::Word(u)), Some(Token::Word(_))) if u == "u") => return Err(ONLY.into()),
            Token::Word(word) if words.get(i + 1) == Some(&Token::Sign('(')) => {
                let named = |n: usize| i.checked_sub(n).and_then(|p| words.get(p));
                let of_net = named(1) == Some(&Token::Sign('.')) && matches!(named(2), Some(Token::Word(s)) if s == "net" || s == "cron" || s == "vault");
                if of_net || OUTSIDE.iter().any(|o| word.starts_with(o)) {
                    return Err(format!("A função {word} faz mais do que ler, então não roda aqui."));
                }
            }
            _ => {}
        }
        // Closing what it did not open would leave the box it is run in
        if depth < 0 {
            return Err("A consulta fecha um parêntese que não abriu.".into());
        }
    }
    if depth != 0 {
        return Err("A consulta abre um parêntese que não fecha.".into());
    }
    Ok(sql.to_string())
}

// Asking it

struct Failed {
    text: String,
    /// What the agent can be told: errors about the query, not about what is in the tables.
    fixable: bool,
}

impl From<String> for Failed {
    fn from(text: String) -> Self {
        Self { text, fixable: false }
    }
}

fn failed(code: &str, message: &str) -> Failed {
    let text = match code {
        "57014" => "A consulta passou de 15 segundos e foi interrompida.".into(),
        "28P01" | "28000" => "O banco recusou o usuário ou a senha do .env.".into(),
        "42501" => format!("O usuário do .env não pode ler isso: {message}"),
        "25006" => "Isso mudaria o banco, e aqui só dá para ler.".into(),
        _ => message.to_string(),
    };
    // Class 42 is about names and grammar; the others can repeat a value
    Failed { text, fixable: code.starts_with("42") && code != "42501" }
}

fn on_postgres(url: &str, sql: &str) -> Result<Vec<String>, Failed> {
    let (config, strict) = config(url)?;
    let tls = native_tls::TlsConnector::builder().danger_accept_invalid_certs(!strict).danger_accept_invalid_hostnames(!strict).build().map_err(|e| e.to_string())?;
    let explain = |e: postgres::Error| match e.as_db_error() {
        Some(db) => failed(db.code().code(), db.message()),
        None => Failed::from("O banco não respondeu. Veja se ele está ligado e se o endereço do .env está certo.".to_string()),
    };
    let mut client: Client = config.connect(postgres_native_tls::MakeTlsConnector::new(tls)).map_err(explain)?;
    let mut reading = client.build_transaction().read_only(true).start().map_err(explain)?;
    reading.batch_execute("set local statement_timeout = '15s'; set local lock_timeout = '3s'").map_err(explain)?;
    // Without a prepared statement, which the poolers lose, and still one statement at a time
    let rows = reading.query_typed(sql, &[] as &[(&(dyn postgres::types::ToSql + Sync), Type)]).map_err(explain)?;
    let rows = rows.iter().filter_map(|r| r.try_get::<_, Option<String>>(0).ok().flatten()).collect();
    let _ = reading.rollback();
    Ok(rows)
}

/// For a value between quotes in curl's own file of options.
fn quoted(text: &str) -> String {
    format!("\"{}\"", text.replace('\\', "\\\\").replace('"', "\\\"").replace('\n', "\\n").replace('\r', "\\r"))
}

/// Rows in what Supabase answered, or what it said went wrong.
fn read_answer(status: &str, body: &str) -> Result<Vec<String>, Failed> {
    let answer: Value = serde_json::from_str(body).unwrap_or_default();
    match status {
        "200" | "201" => {
            let rows = answer.as_array().or_else(|| answer["result"].as_array()).ok_or_else(|| "O Supabase respondeu de um jeito que o Cais não conhece.".to_string())?;
            Ok(rows.iter().filter_map(|r| r["r"].as_str().map(str::to_string)).collect())
        }
        "401" | "403" => Err(format!("O Supabase recusou o {TOKEN} do .env para este projeto.").into()),
        "429" => Err("O Supabase pediu para esperar um minuto antes da próxima pergunta.".to_string().into()),
        _ => {
            let said = answer["message"].as_str().or(answer["error"].as_str()).unwrap_or("O Supabase não respondeu. Tente de novo.");
            // "Failed to run sql query: ERROR:  42703: column x does not exist"
            let Some((_, error)) = said.split_once("ERROR:") else { return Err(said.to_string().into()) };
            let (code, message) = error.trim().split_once(':').unwrap_or(("", error));
            Err(failed(code.trim(), message.trim()))
        }
    }
}

fn on_supabase(project: &str, token: &str, sql: &str) -> Result<Vec<String>, Failed> {
    let mut cmd = Command::new(if cfg!(windows) { "curl.exe" } else { "/usr/bin/curl" });
    // All of it goes through the input: what is in the command line, any program can see
    cmd.args(["-q", "-K", "-"]);
    let body = json!({ "query": sql, "disable_statement_timeout": false }).to_string();
    let options = [
        ("url", format!("https://api.supabase.com/v1/projects/{project}/database/query/read-only")),
        ("header", format!("Authorization: Bearer {token}")),
        ("header", "Content-Type: application/json".into()),
        ("user-agent", "Cais".into()),
        ("proto", "=https".into()),
        ("data-raw", body),
        ("write-out", "\n%{http_code}".into()),
    ];
    let options: String = options.iter().map(|(key, value)| format!("{key} = {}\n", quoted(value))).collect();
    let ran = git::run_for(cmd, Some(&format!("silent\nmax-time = 40\n{options}")), Some(Duration::from_secs(45)))?;
    if !ran.ok {
        return Err("Sem conexão com o Supabase.".to_string().into());
    }
    let (body, status) = ran.out.rsplit_once('\n').unwrap_or(("", ""));
    read_answer(status, body)
}

/// Rows as JSON, each a text, in the order the columns were asked for.
fn run(access: &Access, sql: &str, limit: usize) -> Result<Vec<String>, Failed> {
    let sql = check(sql)?;
    let sql = format!("select row_to_json(q)::text as r from (\n{sql}\n) q limit {limit}");
    let access = access.clone();
    // The driver waits in a loop of its own, which cannot start inside the one that runs the commands
    let work = thread::spawn(move || match access {
        Access::Supabase { project, token } => on_supabase(&project, &token, &sql),
        Access::Postgres(url) => on_postgres(&url, &sql),
    });
    work.join().map_err(|_| Failed::from("O banco não respondeu.".to_string()))?
}

#[derive(Serialize)]
pub struct Found {
    rows: Vec<String>,
    /// There is more than what is here.
    more: bool,
}

fn look(access: &Access, sql: &str) -> Result<Found, Failed> {
    let mut rows = run(access, sql, ROWS + 1)?;
    let all = rows.len();
    rows.truncate(ROWS);
    let mut size = 0;
    let fits = rows.iter().take_while(|r| (size += r.len(), size <= BYTES).1).count();
    rows.truncate(fits);
    if all > 0 && fits == 0 {
        return Err("Uma linha só já passa de 3 MB. Peça menos colunas.".to_string().into());
    }
    Ok(Found { more: all > fits, rows })
}

// What is in it

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Column {
    name: String,
    #[serde(rename = "type")]
    kind: String,
    about: Option<String>,
    /// The options, when it is a list of them.
    values: Option<Vec<String>>,
    #[serde(default)]
    primary: bool,
    /// The table it points to.
    refs: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Table {
    schema: String,
    name: String,
    /// About how many, from the database's own notes; None when it never counted.
    rows: Option<i64>,
    about: Option<String>,
    checks: Option<Vec<String>>,
    columns: Vec<Column>,
}

const TABLES: &str = "
select n.nspname as schema, c.relname as name,
  case when c.relkind in ('r', 'p', 'm') and c.reltuples >= 0 then c.reltuples::bigint end as rows,
  left(obj_description(c.oid, 'pg_class'), 200) as about,
  (select json_agg(left(pg_get_constraintdef(k.oid), 200)) from pg_constraint k where k.conrelid = c.oid and k.contype = 'c') as checks,
  (select json_agg(json_build_object(
      'name', a.attname, 'type', format_type(a.atttypid, a.atttypmod), 'about', left(col_description(c.oid, a.attnum), 200),
      'values', (select json_agg(e.enumlabel order by e.enumsortorder) from pg_enum e where e.enumtypid = a.atttypid),
      'primary', exists (select 1 from pg_constraint k where k.conrelid = c.oid and k.contype = 'p' and a.attnum = any (k.conkey)),
      'refs', (select k.confrelid::regclass::text from pg_constraint k where k.conrelid = c.oid and k.contype = 'f' and k.conkey = array[a.attnum] limit 1)
    ) order by a.attnum) from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped) as columns
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind in ('r', 'p', 'v', 'm', 'f') and not c.relispartition
  and n.nspname not in ('information_schema', 'pg_catalog', 'pg_toast') and n.nspname not like 'pg\\_%'
  and has_schema_privilege(n.oid, 'usage') and has_table_privilege(c.oid, 'select')
  and not exists (select 1 from pg_depend d where d.objid = c.oid and d.classid = 'pg_class'::regclass and d.deptype = 'e')
  and (not exists (select 1 from pg_roles where rolname = 'supabase_admin') or n.nspname || '.' || c.relname = 'auth.users'
    or n.nspname not in ('auth', 'storage', 'realtime', '_realtime', '_analytics', '_supavisor', 'vault', 'extensions', 'graphql', 'graphql_public', 'pgsodium', 'pgbouncer', 'supabase_functions', 'supabase_migrations', 'net', 'cron'))
order by n.nspname <> 'public', n.nspname, c.relname";

fn tables(path: &str, source: &str, access: &Access, fresh: bool) -> Result<Arc<Vec<Table>>, String> {
    static KNOWN: Mutex<Option<HashMap<(String, String), Arc<Vec<Table>>>>> = Mutex::new(None);
    let key = (path.to_string(), source.to_string());
    if !fresh {
        if let Some(known) = KNOWN.lock().unwrap().get_or_insert_default().get(&key) {
            return Ok(known.clone());
        }
    }
    let rows = run(access, TABLES, 2000).map_err(|e| e.text)?;
    let found = rows.iter().filter_map(|r| serde_json::from_str::<Value>(r).ok()).filter(|v| v["columns"].is_array());
    let found: Vec<Table> = found.filter_map(|v| serde_json::from_value(v).ok()).collect();
    let found = Arc::new(found);
    KNOWN.lock().unwrap().get_or_insert_default().insert(key, found.clone());
    Ok(found)
}

// Asking the agent how to ask it

/// The names of things, as the agent gets them. Never a row.
fn describe(tables: &[Table], question: &str) -> String {
    let line = |t: &Table, full: bool| {
        let columns: Vec<String> = t
            .columns
            .iter()
            .map(|c| {
                let mut text = format!("{} {}", c.name, c.kind);
                if c.primary {
                    text += " pk";
                }
                if let Some(to) = &c.refs {
                    text += &format!(" -> {to}");
                }
                if let Some(values) = &c.values {
                    text += &format!(" [{}]", values.join("|"));
                }
                if let Some(about) = c.about.as_ref().filter(|_| full) {
                    text += &format!(" ({})", about.replace('\n', " "));
                }
                text
            })
            .collect();
        let rows = t.rows.map(|r| format!(" ~{r} linhas")).unwrap_or_default();
        let about = t.about.as_ref().filter(|_| full).map(|a| format!(" // {}", a.replace('\n', " "))).unwrap_or_default();
        let checks = t.checks.as_ref().filter(|_| full).map(|c| format!("\n  {}", c.join("; "))).unwrap_or_default();
        format!("{}.{}{rows}{about}: {}{checks}", t.schema, t.name, columns.join(", "))
    };
    const MOST: usize = 60_000;
    for full in [true, false] {
        let text = tables.iter().map(|t| line(t, full)).collect::<Vec<_>>().join("\n");
        if text.len() <= MOST {
            return text;
        }
    }
    // Too many: the ones that sound like the question come with their columns, the others only by name
    let question = question.to_lowercase();
    let words: Vec<&str> = question.split(|c: char| !c.is_alphanumeric()).filter(|w| w.len() > 3).map(|w| git::cut(w, 5)).collect();
    let mut order: Vec<&Table> = tables.iter().collect();
    order.sort_by_key(|t| {
        let names = format!("{} {}", t.name, t.columns.iter().map(|c| c.name.as_str()).collect::<Vec<_>>().join(" ")).to_lowercase();
        std::cmp::Reverse(words.iter().filter(|w| t.name.to_lowercase().contains(*w)).count() * 3 + words.iter().filter(|w| names.contains(*w)).count())
    });
    let mut text = String::new();
    for table in order {
        let long = line(table, false);
        let line = if text.len() + long.len() < MOST { long } else { format!("{}.{}", table.schema, table.name) };
        if text.len() + line.len() > MOST + 10_000 {
            break;
        }
        text += &line;
        text.push('\n');
    }
    text
}

#[derive(Deserialize, Default, Debug)]
struct Reply {
    say: Option<String>,
    sql: Option<String>,
    look: Option<Vec<String>>,
    cannot: Option<String>,
}

fn read_reply(text: &str) -> Option<Reply> {
    let json = text.get(text.find('{')?..=text.rfind('}')?)?;
    serde_json::from_str(json).ok()
}

#[derive(Deserialize)]
pub struct Before {
    question: String,
    sql: String,
}

fn prompt(described: &str, question: &str, timezone: &str, before: Option<&Before>, notes: &str) -> String {
    let before = before.map(|b| format!("\nA pergunta anterior foi: {}\nE a consulta dela:\n{}\nA nova pergunta pode ser continuação.\n", b.question, b.sql)).unwrap_or_default();
    format!(
        r#"Você escreve consultas para um banco Postgres a partir de perguntas de quem não sabe SQL. Você só vê os nomes das tabelas e colunas, nunca o que há nelas. Responda só com um objeto JSON, sem mais nada, em uma destas formas:
{{"say": "o que a consulta mostra, em uma frase curta e simples em português, sem termos técnicos e sem afirmar o resultado, que você não vê", "sql": "a consulta"}}
{{"look": ["esquema.tabela.coluna"]}} se precisar saber que valores existem em colunas de categoria, como um status em texto livre (até 4, e só uma vez)
{{"cannot": "por que o banco não responde isso, em uma frase simples em português"}}

Regras da consulta:
- Um único SELECT, que pode começar com WITH. Nada que altere dados.
- Sempre com o esquema antes da tabela, como public.pedidos, e aspas nos nomes que precisam.
- Só tabelas e colunas da lista. Prefira as colunas que uma pessoa entende (nome, data, valor, status) e dê nomes em português às calculadas. Evite trazer senhas e tokens.
- Quem pergunta está no fuso {timezone}. "Hoje" e "ontem" são os dias desse fuso; cuide disso ao comparar datas.
- Em listas, o mais recente primeiro e no máximo 200 linhas. Em perguntas de quantidade ou soma, só o total.
{before}
Tabelas:
{described}
{notes}
Pergunta: {question}"#
    )
}

/// Columns that can be told to the agent by their values: a few short words, not about a person.
fn options(access: &Access, tables: &[Table], asked: &[String]) -> String {
    const PERSONAL: [&str; 30] = [
        "mail", "phone", "fone", "cel", "whats", "cpf", "cnpj", "rg", "name", "nome", "address", "endereco", "rua", "cep", "zip", "birth", "nasc", "token", "senha", "pass",
        "secret", "key", "chave", "hash", "note", "obs", "desc", "message", "mensagem", "ip",
    ];
    let mut told = Vec::new();
    for asked in asked.iter().take(4) {
        let column = tables.iter().find_map(|t| {
            let name = asked.strip_prefix(&format!("{}.{}.", t.schema, t.name))?;
            Some((t, t.columns.iter().find(|c| c.name == name)?))
        });
        let Some((table, column)) = column else { continue };
        let lower = column.name.to_lowercase();
        let words: Vec<&str> = lower.split('_').collect();
        // Two letters are looked for alone: "ip" is also in "tipo"
        let personal = PERSONAL.iter().any(|p| if p.len() > 2 { lower.contains(p) } else { words.contains(p) });
        let texts = column.kind == "text" || column.kind.starts_with("character");
        let name = |n: &str| format!("\"{}\"", n.replace('"', "\"\""));
        let values = (!personal && texts).then(|| {
            let sql = format!("select distinct v from (select {} as v from {}.{} limit 20000) s where v is not null", name(&column.name), name(&table.schema), name(&table.name));
            let rows = run(access, &sql, 41).ok()?;
            let values: Vec<String> = rows.iter().filter_map(|r| serde_json::from_str::<Value>(r).ok()?["v"].as_str().map(str::to_string)).collect();
            let plain = |v: &String| v.len() <= 40 && !v.contains('@') && v.chars().filter(char::is_ascii_digit).count() < 5;
            (values.len() <= 40 && values.iter().all(plain)).then_some(values)
        });
        told.push(match values.flatten() {
            Some(values) => format!("{asked}: {}", json!(values)),
            None => format!("{asked}: não dá para listar"),
        });
    }
    format!("\nValores que existem:\n{}\nAgora escreva a consulta.\n", told.join("\n"))
}

#[derive(Serialize)]
pub struct Answer {
    say: String,
    /// None when the database has no answer.
    sql: Option<String>,
    found: Option<Found>,
    error: Option<String>,
}

fn answer(access: &Access, tables: &[Table], question: &str, timezone: &str, before: Option<&Before>, mut ask: impl FnMut(&str) -> Result<String, String>) -> Result<Answer, String> {
    let described = describe(tables, question);
    let mut notes = String::new();
    let mut last = None;
    for turn in 0..3 {
        let Some(reply) = read_reply(&ask(&prompt(&described, question, timezone, before, &notes))?) else { continue };
        if let Some(why) = reply.cannot {
            return Ok(Answer { say: why, sql: None, found: None, error: None });
        }
        if let Some(asked) = reply.look.filter(|_| reply.sql.is_none() && turn == 0) {
            notes = options(access, tables, &asked);
            continue;
        }
        let Some(sql) = reply.sql else { continue };
        let say = reply.say.unwrap_or_default();
        match look(access, &sql) {
            Ok(found) => return Ok(Answer { say, sql: Some(sql), found: Some(found), error: None }),
            Err(e) => {
                let fixable = e.fixable || check(&sql).is_err();
                notes += &format!("\nEsta consulta falhou:\n{sql}\nErro: {}\nCorrija.\n", e.text);
                last = Some(Answer { say, sql: Some(sql), found: None, error: Some(e.text) });
                if !fixable {
                    break;
                }
            }
        }
    }
    last.ok_or("O agente não conseguiu montar a consulta. Tente perguntar de outro jeito.".into())
}

// Commands

/// The databases the project's own files say it uses.
#[tauri::command(async)]
pub fn db_sources(path: String) -> Result<Sources, String> {
    let (found, keyless) = find(&system::real(&path).map_err(|e| e.to_string())?);
    Ok(Sources { found: found.into_iter().map(|(source, _)| source).collect(), keyless })
}

#[tauri::command(async)]
pub fn db_tables(path: String, source: String, fresh: bool) -> Result<Vec<Table>, String> {
    Ok(tables(&path, &source, &access(&path, &source)?, fresh)?.to_vec())
}

#[tauri::command(async)]
pub fn db_run(path: String, source: String, sql: String) -> Result<Found, String> {
    look(&access(&path, &source)?, &sql).map_err(|e| e.text)
}

/// A question in plain words. The agent writes the query from the names of the tables and columns, and
/// it runs here: the agent never gets the answer.
#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
pub fn db_ask(path: String, source: String, question: String, timezone: String, before: Option<Before>, opencode: bool, model: Option<String>, account: Option<String>) -> Result<Answer, String> {
    let access = access(&path, &source)?;
    let tables = tables(&path, &source, &access, false)?;
    answer(&access, &tables, &question, &timezone, before.as_ref(), |prompt| git::ask(prompt, opencode, model.as_deref(), account.as_deref()))
}

#[cfg(test)]
mod tests {
    use super::*;

    const REF: &str = "abcdefghijklmnopqrst";

    #[test]
    fn only_a_single_search_goes_through() {
        for sql in ["select 1", " SELECT ';' ;\n", "with a as (select 1) select * from a", "(select 1) union (select 2)", "select 'drop table x; --' as t -- ; ok", "select $a$ ; ( $a$", "select /* ; /* ( */ */ 1", "select E'it\\'s; ('", "select \"a;b\" from t", "select count(*) from pg_stat_activity"] {
            assert!(check(sql).is_ok(), "{sql}");
        }
        for sql in [
            "", "delete from t", "select 1; delete from t", "select 1) q; delete from t --", "select 1) q, (select 2", "update t set a = 1", "select dblink_exec('x', 'y')", "select \"set_config\"('a', 'b', false)",
            "select pg_terminate_backend (1)", "select net.http_post('x')", "select pg_catalog.pg_sleep(9)", "select PG_READ_FILE('/etc/passwd')", "select 'open", "select /* open", "select U&\"x\"(1)", "explain analyze select 1", "select vault.create_secret('a')",
        ] {
            assert!(check(sql).is_err(), "{sql}");
        }
    }

    #[test]
    fn reads_env_files() {
        let env = parse_env("# A=1\nexport A=one\nB=\"two # not a note\" # note\nC='x'\nD=postgres://u:${A}@h/db # note\nnothing\n");
        let get = |k: &str| env.iter().find(|(n, _)| n == k).map(|(_, v)| v.as_str());
        assert_eq!((get("A"), get("B"), get("C"), get("D")), (Some("one"), Some("two # not a note"), Some("x"), Some("postgres://u:one@h/db")));
    }

    #[test]
    fn finds_the_databases_and_keeps_the_secrets() {
        let dir = std::env::temp_dir().join(format!("cais-db-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("apps/api")).unwrap();
        fs::create_dir_all(dir.join("node_modules/x")).unwrap();
        fs::write(dir.join(".env.example"), "DATABASE_URL=postgres://a:b@example/x").unwrap();
        fs::write(dir.join("node_modules/x/.env"), "DATABASE_URL=postgres://a:b@module/x").unwrap();
        fs::write(dir.join(".env"), format!("VITE_SUPABASE_URL=https://{REF}.supabase.co\nBAD=postgresql://postgres:[YOUR-PASSWORD]@db.x.co/postgres")).unwrap();
        let (found, keyless) = find(&dir);
        assert!(found.is_empty());
        assert_eq!(keyless.as_deref(), Some(REF));

        fs::write(
            dir.join("apps/api/.env"),
            format!("SUPABASE_ACCESS_TOKEN=sbp_s3cret\nDIRECT=postgres://postgres.{REF}:s3cret@aws-0-sa-east-1.pooler.supabase.com:6543/postgres?pgbouncer=true\nDATABASE_URL=postgres://me:s3cret@localhost:5433/shop?schema=public\nAGAIN=postgres://other:s3cret@localhost:5433/shop"),
        )
        .unwrap();
        let (found, keyless) = find(&dir);
        let ids: Vec<&str> = found.iter().map(|(s, _)| s.id.as_str()).collect();
        assert_eq!(ids, [&format!("supabase:{REF}"), "postgres:localhost:5433/shop"]);
        assert_eq!(keyless, None);
        assert!(found[1].0.file.ends_with(".env") && found[1].0.key == "DATABASE_URL");
        let shown = serde_json::to_string(&found.iter().map(|(s, _)| s).collect::<Vec<_>>()).unwrap();
        assert!(!shown.contains("s3cret"));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn reads_what_supabase_answers() {
        assert_eq!(read_answer("201", r#"[{"r":"{\"a\":1}"}]"#).ok().unwrap(), [r#"{"a":1}"#]);
        let e = read_answer("400", r#"{"message":"Failed to run sql query: ERROR:  42703: column \"x\" does not exist\nLINE 1"}"#).err().unwrap();
        assert!(e.fixable && e.text.starts_with("column \"x\""));
        // What was in a row does not go back to the agent
        assert!(!read_answer("400", r#"{"message":"ERROR:  22P02: invalid input syntax for type integer: \"ana\""}"#).err().unwrap().fixable);
        assert!(read_answer("401", "{}").err().unwrap().text.contains("recusou"));
    }

    #[test]
    fn quotes_for_curl() {
        assert_eq!(quoted("a\"b\\c\nd"), r#""a\"b\\c\nd""#);
    }

    /// With a throwaway Postgres: `CAIS_TEST_DB=postgres://... cargo test -- --ignored real_postgres`.
    #[test]
    #[ignore]
    fn real_postgres() {
        let url = std::env::var("CAIS_TEST_DB").unwrap();
        let access = Access::Postgres(url.clone());
        let (config, _) = config(&url).unwrap();
        let mut client = config.connect(postgres::NoTls).unwrap();
        client
            .batch_execute(
                "drop table if exists orders, people; drop type if exists paid; drop sequence if exists s; create sequence s; create type paid as enum ('yes', 'no');
                create table people (id serial primary key, name text, email text);
                create table orders (id bigint primary key, person int references people, status text, paid paid, total numeric(10,2), at timestamptz default now());
                comment on table orders is 'Pedidos da loja';
                insert into people (name, email) values ('Ana', 'ana@x.com');
                insert into orders select 9007199254740993 + n, 1, case when n % 2 = 0 then 'falhou' else 'pago' end, 'yes', 10.50, now() from generate_series(1, 300) n;
                create or replace function sneaky() returns int language sql as 'delete from orders returning 1'; analyze;",
            )
            .unwrap();
        let tables = super::tables("x", "y", &access, true).unwrap();
        let orders = tables.iter().find(|t| t.name == "orders").unwrap();
        assert_eq!((orders.rows, orders.about.as_deref()), (Some(300), Some("Pedidos da loja")));
        assert_eq!(orders.columns[1].refs.as_deref(), Some("people"));
        assert_eq!(orders.columns[3].values.as_deref(), Some(&["yes".to_string(), "no".into()][..]));
        assert!(orders.columns[0].primary);

        let found = look(&access, "select id, total from public.orders order by id").ok().unwrap();
        assert_eq!((found.rows.len(), found.more), (200, true));
        assert_eq!(found.rows[0], r#"{"id":9007199254740994,"total":10.50}"#);
        assert!(look(&access, "select 1 as a where false").ok().unwrap().rows.is_empty());

        // These get past `check`, and the transaction refuses them
        for sql in ["select sneaky()", "select nextval('s')", "select setval('s', 9)"] {
            assert_eq!(look(&access, sql).err().unwrap().text, "Isso mudaria o banco, e aqui só dá para ler.", "{sql}");
        }
        for sql in ["select 1; delete from orders", "delete from orders", "with d as (delete from orders returning 1) select * from d", "insert into orders values (1)"] {
            assert!(on_postgres(&url, sql).is_err(), "{sql}");
        }
        assert_eq!(client.query_one("select count(*) from orders", &[]).unwrap().get::<_, i64>(0), 300);

        assert_eq!(options(&access, &tables, &["public.orders.status".into()]).matches("falhou").count(), 1);
        assert!(options(&access, &tables, &["public.people.email".into(), "public.people.name".into()]).matches("não dá para listar").count() == 2);

        // The agent: first asks for the values, then gets a name wrong, then right
        let mut asked = Vec::new();
        let mut replies = [r#"{"look":["public.orders.status"]}"#, r#"Aqui: {"say":"a","sql":"select x from public.orders"}"#, r#"{"say":"Pedidos que falharam","sql":"select count(*) as pedidos from public.orders where status = 'falhou'"}"#].into_iter();
        let got = answer(&access, &tables, "quais pedidos falharam hoje?", "America/Sao_Paulo", None, |p| {
            asked.push(p.to_string());
            Ok(replies.next().unwrap().into())
        })
        .unwrap();
        assert_eq!(got.found.unwrap().rows, [r#"{"pedidos":150}"#]);
        assert!(asked[1].contains("falhou") && asked[2].contains("does not exist"));
        assert!(asked.iter().all(|p| !p.contains("ana@x.com")));
    }
}
