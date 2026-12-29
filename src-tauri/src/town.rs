//! The files of a project, which the city draws as buildings.
use crate::{git, system};
use serde::Serialize;
use std::{
    fs,
    path::Path,
    process::{Command, Stdio},
};

/// More buildings than this and nobody can tell them apart. The largest stay.
const MAX: usize = 3000;
/// Without git nothing says what to ignore, so looking stops here.
const LOOK: usize = 40_000;
const SKIP: &[&str] = &["node_modules", "target", "dist", "build", "vendor", "venv", "__pycache__"];

#[derive(Serialize, Debug, PartialEq)]
pub struct Building {
    /// From the project's folder, with "/" on every system.
    path: String,
    size: u64,
}

#[derive(Serialize)]
pub struct Town {
    files: Vec<Building>,
    /// How many there are, shown or not.
    total: usize,
}

fn walk(root: &Path, inside: &str, found: &mut Vec<Building>) {
    for entry in fs::read_dir(root.join(inside)).into_iter().flatten().flatten() {
        if found.len() >= LOOK {
            return;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        // A link to a folder could go around in circles
        let Ok(kind) = entry.file_type() else { continue };
        if name.starts_with('.') || kind.is_symlink() {
            continue;
        }
        let path = if inside.is_empty() { name.clone() } else { format!("{inside}/{name}") };
        if kind.is_dir() {
            if !SKIP.contains(&name.as_str()) {
                walk(root, &path, found);
            }
        } else if let Ok(info) = entry.metadata() {
            found.push(Building { path, size: info.len() });
        }
    }
}

fn files(root: &Path) -> Vec<Building> {
    // What git ignores was not written by anyone
    if let Ok(list) = git::look(&root.to_string_lossy(), &["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--deduplicate"]) {
        return list
            .split('\0')
            .filter(|p| !p.is_empty())
            .filter_map(|p| {
                let info = fs::symlink_metadata(root.join(p)).ok().filter(|i| i.is_file())?;
                Some(Building { path: p.into(), size: info.len() })
            })
            .collect();
    }
    let mut found = Vec::new();
    walk(root, "", &mut found);
    found
}

#[tauri::command(async)]
pub fn town(path: String) -> Town {
    let mut files = files(Path::new(&path));
    let total = files.len();
    if total > MAX {
        files.sort_by(|a, b| b.size.cmp(&a.size).then_with(|| a.path.cmp(&b.path)));
        files.truncate(MAX);
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Town { files, total }
}

fn started(mut cmd: Command) -> bool {
    cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    system::detach(&mut cmd);
    cmd.status().is_ok_and(|s| s.success())
}

/// Opens in a code editor, or else in the one for plain text. Never by what the system does with the
/// type, which for a script would be to run it.
#[cfg(target_os = "macos")]
#[tauri::command(async)]
pub fn file_edit(path: String) -> Result<(), String> {
    const EDITORS: &[&str] = &["com.microsoft.VSCode", "com.todesktop.230313mzl4w4u92", "dev.zed.Zed", "com.sublimetext.4"];
    let open = |args: &[&str]| {
        let mut cmd = Command::new("/usr/bin/open");
        cmd.args(args).arg(&path);
        started(cmd)
    };
    if !Path::new(&path).is_file() {
        return Err("Este arquivo não existe mais.".into());
    }
    if EDITORS.iter().any(|id| open(&["-b", id])) || open(&["-t"]) { Ok(()) } else { Err("Nenhum editor abriu este arquivo.".into()) }
}

#[cfg(not(target_os = "macos"))]
#[tauri::command(async)]
pub fn file_edit(path: String) -> Result<(), String> {
    if !Path::new(&path).is_file() {
        return Err("Este arquivo não existe mais.".into());
    }
    let mut code = system::program("code");
    code.arg(&path);
    if started(code) {
        return Ok(());
    }
    Command::new("notepad").arg(&path).spawn().map(drop).map_err(|_| "Nenhum editor abriu este arquivo.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::tests::Repo;

    fn paths(town: &Town) -> Vec<&str> {
        town.files.iter().map(|f| f.path.as_str()).collect()
    }

    #[test]
    fn shows_what_git_does_not_ignore() {
        let repo = Repo::new("town");
        fs::create_dir_all(repo.0.join("src/deep")).unwrap();
        fs::write(repo.0.join(".gitignore"), "secret\n").unwrap();
        fs::write(repo.0.join("secret"), "x").unwrap();
        fs::write(repo.0.join("src/deep/ação.ts"), "12345").unwrap();
        let town = town(repo.0.to_string_lossy().into_owned());
        assert!(paths(&town).contains(&"src/deep/ação.ts"));
        assert!(!paths(&town).contains(&"secret"));
        assert_eq!(town.files.iter().find(|f| f.path.ends_with("ação.ts")).unwrap().size, 5);
    }

    #[test]
    fn looks_by_itself_without_git() {
        let dir = std::env::temp_dir().join(format!("cais-town-{}", std::process::id()));
        fs::create_dir_all(dir.join("node_modules/x")).unwrap();
        fs::create_dir_all(dir.join("app")).unwrap();
        fs::write(dir.join("node_modules/x/a.js"), "a").unwrap();
        fs::write(dir.join("app/b.js"), "b").unwrap();
        fs::write(dir.join(".env"), "c").unwrap();
        let mut found = Vec::new();
        walk(&dir, "", &mut found);
        fs::remove_dir_all(&dir).unwrap();
        assert_eq!(found, [Building { path: "app/b.js".into(), size: 1 }]);
    }
}
