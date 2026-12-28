use crate::system;
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

#[derive(Serialize)]
pub struct Candidate {
    path: String,
    name: String,
    modified: u64,
}

const ROOTS: &[&str] = &[
    "projetos", "Projetos", "projects", "Projects", "dev", "code", "Code", "src", "Developer",
    "workspace", "repos",
];

/// Folders the user might want to open: children of the usual code folders,
/// plus siblings of the projects they already added.
#[tauri::command(async)]
pub fn list_candidates(known: Vec<String>) -> Vec<Candidate> {
    let home = system::home();
    let mut roots: Vec<PathBuf> = ROOTS.iter().map(|r| home.join(r)).collect();
    // On Windows code often lives next to the user's folder, as in C:\dev
    let drive = home.ancestors().last().filter(|_| cfg!(windows)).map(Path::to_path_buf);
    roots.extend(drive.iter().flat_map(|d| ROOTS.iter().map(|r| d.join(r))));
    roots.extend(
        known
            .iter()
            .filter_map(|p| Path::new(p).parent())
            .filter(|p| *p != home && p.parent().is_some() && (cfg!(windows) || p.starts_with(&home)))
            .map(Path::to_path_buf),
    );
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for root in roots {
        // canonicalize also folds "Projetos"/"projetos" on case-insensitive disks
        let Ok(root) = system::real(root) else { continue };
        if !seen.insert(root.clone()) {
            continue;
        }
        for entry in fs::read_dir(&root).into_iter().flatten().flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let path = entry.path();
            if name.starts_with('.') || !path.is_dir() {
                continue;
            }
            let modified = entry
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map_or(0, |d| d.as_secs());
            out.push(Candidate { path: path.to_string_lossy().into_owned(), name, modified });
        }
    }
    out.sort_by(|a, b| b.modified.cmp(&a.modified));
    out
}

fn branch(project: &Path) -> Option<String> {
    let dot_git = project.join(".git");
    let git_dir = if dot_git.is_file() {
        // worktree or submodule: ".git" is a pointer file
        let text = fs::read_to_string(&dot_git).ok()?;
        project.join(text.strip_prefix("gitdir:")?.trim())
    } else {
        dot_git
    };
    let head = fs::read_to_string(git_dir.join("HEAD")).ok()?;
    let head = head.trim();
    Some(match head.strip_prefix("ref: refs/heads/") {
        Some(name) => name.to_string(),
        None => head.chars().take(7).collect(),
    })
}

#[tauri::command(async)]
pub fn branches(paths: Vec<String>) -> HashMap<String, String> {
    paths
        .into_iter()
        .filter_map(|p| branch(Path::new(&p)).map(|b| (p, b)))
        .collect()
}
