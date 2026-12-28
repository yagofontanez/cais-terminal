//! A copy of the project for one conversation: a git worktree on a branch of its own, so two agents
//! never touch the same files. Copies live outside the project, and one with work that was not
//! joined yet is only removed when the user says so.
use crate::{
    claude,
    git::{between, change, command, finish, full, look, run, File},
    system,
};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
};

const PREFIX: &str = "cais/";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Work {
    /// The project's folder inside the copy.
    path: String,
    branch: String,
}

fn home() -> PathBuf {
    system::home().join(".cais").join("worktrees")
}

/// "Arrume o login, por favor" becomes "arrume-o-login-por-favor".
fn slug(text: &str) -> String {
    let mut out = String::new();
    for c in text.chars() {
        let plain = match c.to_lowercase().next().unwrap_or(c) {
            'á' | 'à' | 'â' | 'ã' | 'ä' => 'a',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'í' | 'ì' | 'î' | 'ï' => 'i',
            'ó' | 'ò' | 'ô' | 'õ' | 'ö' => 'o',
            'ú' | 'ù' | 'û' | 'ü' => 'u',
            'ç' => 'c',
            'ñ' => 'n',
            c if c.is_ascii_alphanumeric() => c,
            _ => '-',
        };
        if plain != '-' {
            out.push(plain);
        } else if !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
        if out.len() >= 40 {
            // Ends at a whole word when there is one
            out.truncate(out.rfind('-').filter(|at| *at > 12).unwrap_or(40));
            break;
        }
    }
    let out = out.trim_matches('-');
    if out.is_empty() { "tarefa".into() } else { out.into() }
}

fn top(path: &str) -> Result<String, String> {
    look(path, &["rev-parse", "--show-toplevel"]).map(|s| s.trim_end().to_string())
}

/// Where the project is inside its repository; empty when it is the whole of it.
fn inside(path: &str) -> Result<String, String> {
    look(path, &["rev-parse", "--show-prefix"]).map(|s| s.trim_end().trim_end_matches('/').to_string())
}

fn join(root: &str, prefix: &str) -> String {
    system::native(if prefix.is_empty() { root.into() } else { format!("{root}/{prefix}") })
}

#[cfg(unix)]
fn copy_tree(from: &Path, to: &Path) {
    let raw = |p: &Path| std::ffi::CString::new(p.to_string_lossy().as_bytes());
    if let (Ok(from), Ok(to)) = (raw(from), raw(to)) {
        // Shares the blocks on disk, so even a big folder is quick and takes no space
        unsafe { libc::clonefile(from.as_ptr(), to.as_ptr(), 0) };
    }
}

/// Only files. The folder of dependencies is left for the project's own install: with pnpm it is made
/// of links to the original, and an install in the copy would change the project's.
#[cfg(windows)]
fn copy_tree(from: &Path, to: &Path) {
    if from.is_file() {
        let _ = fs::copy(from, to);
    }
}

/// What git leaves out but the project needs to run. All of it is a convenience: failing is fine.
fn bring(from: &str, to: &str) {
    let ignored = look(from, &["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"]).unwrap_or_default();
    let extra = [".claude/settings.local.json", "CLAUDE.local.md"];
    let wanted = ignored.split('\0').filter(|p| {
        let name = p.trim_end_matches('/').rsplit('/').next().unwrap_or("");
        // One inside another folder that is ignored, as a build, is not listed on its own
        name == "node_modules" || (name.starts_with(".env") && !p.ends_with('/'))
    });
    for name in wanted.chain(extra).take(200) {
        let (source, target) = (Path::new(from).join(name.trim_end_matches('/')), Path::new(to).join(name.trim_end_matches('/')));
        if !source.exists() || target.exists() {
            continue;
        }
        if let Some(parent) = target.parent() {
            let _ = fs::create_dir_all(parent);
        }
        copy_tree(&source, &target);
    }
}

fn create(base: &Path, path: &str, name: &str) -> Result<Work, String> {
    let root = top(path)?;
    if look(&root, &["rev-parse", "--verify", "-q", "HEAD"]).is_err() {
        return Err("O projeto ainda não tem nenhum commit. Faça o primeiro para poder criar cópias.".into());
    }
    let prefix = inside(path)?;
    let folder = base.join(slug(&Path::new(&root).file_name().unwrap_or_default().to_string_lossy()));
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let folder = system::real(folder).map_err(|e| e.to_string())?;
    let name = slug(name);
    let taken = |n: &str| folder.join(n).exists() || look(&root, &["rev-parse", "--verify", "-q", &format!("refs/heads/{PREFIX}{n}")]).is_ok();
    let name = (1..).map(|i| if i == 1 { name.clone() } else { format!("{name}-{i}") }).find(|n| !taken(n)).unwrap();
    let branch = format!("{PREFIX}{name}");
    let copy = folder.join(&name).to_string_lossy().into_owned();
    full(&root, &["worktree", "add", "-q", "--no-track", "-b", &branch, &copy, "HEAD"], None)?;
    bring(&root, &copy);
    let path = join(&copy, &prefix);
    // A project folder that was never committed is missing in the copy
    let _ = fs::create_dir_all(&path);
    Ok(Work { path, branch })
}

/// Starts from the last commit of the project; what was not committed stays out.
#[tauri::command(async)]
pub fn work_create(path: String, name: String) -> Result<Work, String> {
    create(&home(), &path, &name)
}

fn count(root: &str, range: &str) -> usize {
    look(root, &["rev-list", "--count", range]).ok().and_then(|s| s.trim().parse().ok()).unwrap_or(0)
}

fn dirty(root: &str) -> Result<usize, String> {
    look(root, &["status", "--porcelain", "-z", "--no-renames"]).map(|s| s.split('\0').filter(|e| !e.is_empty()).count())
}

fn head(root: &str) -> Result<String, String> {
    look(root, &["rev-parse", "HEAD"]).map(|s| s.trim().to_string())
}

fn branch(root: &str) -> Option<String> {
    look(root, &["symbolic-ref", "--short", "-q", "HEAD"]).ok().map(|s| s.trim().to_string())
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Left {
    #[serde(flatten)]
    work: Work,
    /// Files not committed yet.
    changes: usize,
    /// Commits the project does not have.
    commits: usize,
}

fn list(base: &Path, path: &str) -> Result<Vec<Left>, String> {
    let root = top(path)?;
    let prefix = inside(path)?;
    let base = system::real(base).unwrap_or_else(|_| base.into());
    let mine = head(&root)?;
    let all = look(&root, &["worktree", "list", "--porcelain", "-z"])?;
    Ok(all
        .split("\0\0")
        .filter_map(|entry| {
            let field = |key: &str| entry.split('\0').find_map(|l| l.strip_prefix(key));
            let copy = field("worktree ")?;
            let on = field("branch refs/heads/").unwrap_or("").to_string();
            if !Path::new(copy).starts_with(&base) || !Path::new(copy).is_dir() {
                return None;
            }
            let commits = count(copy, &format!("{mine}..HEAD"));
            Some(Left { work: Work { path: join(copy, &prefix), branch: on }, changes: dirty(copy).unwrap_or(0), commits })
        })
        .collect())
}

/// Every copy of a project that still exists, whatever Cais remembers about it.
#[tauri::command(async)]
pub fn work_list(path: String) -> Vec<Left> {
    list(&home(), &path).unwrap_or_default()
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Joining {
    /// The branch the project is on, where the copy goes.
    target: Option<String>,
    commits: usize,
    /// What those commits changed.
    files: Vec<File>,
    /// Files both sides changed in the same place.
    conflicts: Vec<String>,
}

/// Tries the merge without touching any file.
fn conflicts(root: &str, ours: &str, theirs: &str) -> Result<Vec<String>, String> {
    let ran = run(command(root, &["merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", ours, theirs]), None)?;
    match ran.code {
        Some(0) => Ok(Vec::new()),
        // The first entry is the tree it made
        Some(1) => Ok(ran.out.split('\0').skip(1).filter(|n| !n.is_empty()).map(str::to_string).collect()),
        _ => finish(ran).map(|_| Vec::new()),
    }
}

#[tauri::command(async)]
pub fn work_review(path: String, work: String) -> Result<Joining, String> {
    let (root, copy) = (top(&path)?, top(&work)?);
    let (ours, theirs) = (head(&root)?, head(&copy)?);
    let commits = count(&copy, &format!("{ours}..{theirs}"));
    let target = branch(&root);
    if commits == 0 {
        return Ok(Joining { target, commits, files: Vec::new(), conflicts: Vec::new() });
    }
    let base = look(&copy, &["merge-base", &ours, &theirs])?.trim().to_string();
    Ok(Joining { target, commits, files: between(&copy, &base, &theirs)?, conflicts: conflicts(&root, &ours, &theirs)? })
}

/// Puts the commits of the copy in the project. When it cannot be done cleanly, nothing changes.
#[tauri::command(async)]
pub fn work_merge(path: String, work: String) -> Result<(), String> {
    let (root, copy) = (top(&path)?, top(&work)?);
    if branch(&root).is_none() {
        return Err("O projeto não está em nenhum branch. Volte para um antes de juntar.".into());
    }
    if dirty(&copy)? > 0 {
        return Err("A cópia ainda tem mudanças sem commit.".into());
    }
    let merging = |root: &str| look(root, &["rev-parse", "-q", "--verify", "MERGE_HEAD"]).is_ok();
    if merging(&root) {
        return Err("O projeto está no meio de outra junção. Termine aquela antes.".into());
    }
    let theirs = head(&copy)?;
    if !conflicts(&root, "HEAD", &theirs)?.is_empty() {
        return Err("Os dois lados mudaram o mesmo trecho.".into());
    }
    let name = branch(&copy).unwrap_or(theirs);
    let done = full(&root, &["merge", "--no-edit", &name], None);
    // A hook can still refuse it halfway
    if done.is_err() && merging(&root) {
        let _ = change(&root, &["merge", "--abort"], None);
    }
    done.map(drop)
}

/// Brings what the project has now into the copy. Conflicts, if any, stay in the copy to be solved there.
#[tauri::command(async)]
pub fn work_update(path: String, work: String) -> Result<Vec<String>, String> {
    let (root, copy) = (top(&path)?, top(&work)?);
    if dirty(&copy)? > 0 {
        return Err("Faça o commit do que está na cópia antes.".into());
    }
    let name = branch(&root).unwrap_or(head(&root)?);
    let done = full(&copy, &["merge", "--no-edit", &name], None);
    let left = look(&copy, &["diff", "--name-only", "--diff-filter=U", "-z"])?;
    let left: Vec<String> = left.split('\0').filter(|n| !n.is_empty()).map(str::to_string).collect();
    if left.is_empty() { done.map(|_| left) } else { Ok(left) }
}

fn remove(base: &Path, path: &str, work: &Work, force: bool) -> Result<(), String> {
    let root = top(path)?;
    let known = list(base, path)?;
    let Some(left) = known.iter().find(|l| l.work.path == work.path) else {
        // Someone deleted the folder already
        if Path::new(&work.path).exists() {
            return Err("Esta pasta não é uma cópia feita pelo Cais.".into());
        }
        change(&root, &["worktree", "prune"], None)?;
        return drop_branch(&root, &work.branch, force);
    };
    if !force && (left.changes > 0 || left.commits > 0) {
        return Err("A cópia tem trabalho que ainda não foi juntado.".into());
    }
    let copy = top(&work.path)?;
    let mut args = vec!["worktree", "remove"];
    args.extend(force.then_some("--force"));
    args.push(&copy);
    change(&root, &args, None)?;
    drop_branch(&root, &work.branch, force)
}

fn drop_branch(root: &str, name: &str, force: bool) -> Result<(), String> {
    let full = format!("refs/heads/{name}");
    if !name.starts_with(PREFIX) || look(root, &["rev-parse", "-q", "--verify", &full]).is_err() {
        return Ok(());
    }
    // The agent may have moved to another branch and left commits in this one
    if !force && look(root, &["merge-base", "--is-ancestor", &full, "HEAD"]).is_err() {
        return Ok(());
    }
    change(root, &["branch", "-q", "-D", name], None).map(drop)
}

/// Without `force`, only a copy with nothing left to join goes away. Its conversation moves to the
/// project, where it can be picked up again.
#[tauri::command(async)]
pub fn work_remove(path: String, work: Work, force: bool, session: Option<String>) -> Result<(), String> {
    remove(&home(), &path, &work, force)?;
    // The folder of the project's copies goes with the last one; this fails while it has any
    let _ = Path::new(&work.path).parent().map(fs::remove_dir);
    if let Some(session) = session.filter(|_| !force) {
        claude::adopt(&work.path, &path, &session);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::{git_commit, tests::Repo};

    /// A project with one commit, and a folder for its copies.
    fn project(name: &str) -> (Repo, PathBuf) {
        let repo = Repo::new(name);
        repo.write(".gitignore", "node_modules\n.env\ndist\n");
        repo.write("a", "1\n2\n3\n");
        git_commit(repo.root(), "first".into(), true).unwrap();
        let base = repo.0.with_extension("copies");
        let _ = fs::remove_dir_all(&base);
        (repo, base)
    }

    #[test]
    fn names_are_plain() {
        assert_eq!(slug("Arrume o login, por favor!"), "arrume-o-login-por-favor");
        assert_eq!(slug("/review Ação: çé"), "review-acao-ce");
        assert_eq!(slug("日本 …"), "tarefa");
        assert_eq!(slug("uma frase bem comprida que não cabe inteira no nome"), "uma-frase-bem-comprida-que-nao-cabe");
        assert_eq!(slug(&"x".repeat(90)).len(), 40);
    }

    #[test]
    fn a_copy_has_what_the_project_needs_and_joins_back() {
        let (repo, base) = project("work-join");
        fs::create_dir_all(repo.0.join("node_modules/x")).unwrap();
        repo.write("node_modules/x/i.js", "x");
        repo.write(".env", "KEY=1");
        repo.write("a", "not committed\n");
        let work = create(&base, &repo.root(), "Muda o A").unwrap();
        assert_eq!(work.branch, "cais/muda-o-a");
        let copy = Path::new(&work.path);
        assert_eq!(fs::read_to_string(copy.join("a")).unwrap(), "1\n2\n3\n");
        #[cfg(unix)]
        assert_eq!(fs::read_to_string(copy.join("node_modules/x/i.js")).unwrap(), "x");
        assert_eq!(fs::read_to_string(copy.join(".env")).unwrap(), "KEY=1");
        assert_eq!(create(&base, &repo.root(), "muda o a").unwrap().branch, "cais/muda-o-a-2");
        repo.write("a", "1\n2\n3\n");

        fs::write(copy.join("b"), "new\n").unwrap();
        assert!(work_merge(repo.root(), work.path.clone()).is_err());
        assert!(remove(&base, &repo.root(), &work, false).is_err());
        git_commit(work.path.clone(), "adds b".into(), true).unwrap();
        // Committed is not joined
        assert!(remove(&base, &repo.root(), &work, false).is_err());
        assert!(copy.exists());

        let review = work_review(repo.root(), work.path.clone()).unwrap();
        assert_eq!((review.target.as_deref(), review.commits, review.files.len(), review.conflicts.len()), (Some("main"), 1, 1, 0));
        work_merge(repo.root(), work.path.clone()).unwrap();
        assert_eq!(repo.read("b"), "new\n");
        remove(&base, &repo.root(), &work, false).unwrap();
        assert!(!copy.exists());
        assert!(look(&repo.root(), &["rev-parse", "--verify", "-q", &work.branch]).is_err());
        assert_eq!(list(&base, &repo.root()).unwrap().len(), 1);
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn a_conflict_never_reaches_the_project() {
        let (repo, base) = project("work-conflict");
        let work = create(&base, &repo.root(), "x").unwrap();
        fs::write(Path::new(&work.path).join("a"), "1\ncopy\n3\n").unwrap();
        git_commit(work.path.clone(), "copy".into(), true).unwrap();
        repo.write("a", "1\nproject\n3\n");
        git_commit(repo.root(), "project".into(), true).unwrap();

        assert_eq!(work_review(repo.root(), work.path.clone()).unwrap().conflicts, ["a"]);
        assert!(work_merge(repo.root(), work.path.clone()).is_err());
        assert_eq!((repo.read("a").as_str(), dirty(&repo.root())), ("1\nproject\n3\n", Ok(0)));

        // Solved in the copy, it joins
        assert_eq!(work_update(repo.root(), work.path.clone()).unwrap(), ["a"]);
        fs::write(Path::new(&work.path).join("a"), "1\nboth\n3\n").unwrap();
        git_commit(work.path.clone(), "solves".into(), true).unwrap();
        work_merge(repo.root(), work.path.clone()).unwrap();
        assert_eq!(repo.read("a"), "1\nboth\n3\n");
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn unsaved_files_of_the_project_are_not_overwritten() {
        let (repo, base) = project("work-local");
        let work = create(&base, &repo.root(), "x").unwrap();
        fs::write(Path::new(&work.path).join("a"), "copy\n").unwrap();
        git_commit(work.path.clone(), "copy".into(), true).unwrap();
        repo.write("a", "mine, not committed\n");
        assert!(work_merge(repo.root(), work.path.clone()).is_err());
        assert_eq!(repo.read("a"), "mine, not committed\n");
        // Discarding is the only way out for work that was not joined
        remove(&base, &repo.root(), &work, true).unwrap();
        assert!(!Path::new(&work.path).exists());
        assert_eq!(repo.read("a"), "mine, not committed\n");
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn only_copies_made_here_are_removed() {
        let (repo, base) = project("work-other");
        fs::create_dir_all(repo.0.join("sub")).unwrap();
        repo.write("sub/c", "c");
        git_commit(repo.root(), "sub".into(), true).unwrap();
        let main = Work { path: repo.root(), branch: "main".into() };
        assert!(remove(&base, &repo.root(), &main, true).is_err());
        assert_eq!(repo.read("a"), "1\n2\n3\n");
        // A project can be a folder of a bigger repository
        let sub = format!("{}/sub", repo.root());
        let work = create(&base, &sub, "y").unwrap();
        assert!(Path::new(&work.path).ends_with("y/sub") && Path::new(&work.path).join("c").exists());
        assert_eq!(list(&base, &sub).unwrap()[0].work, work);
        // The folder is gone, the branch is not
        fs::remove_dir_all(&base).unwrap();
        remove(&base, &sub, &work, false).unwrap();
        assert!(look(&repo.root(), &["rev-parse", "--verify", "-q", &work.branch]).is_err());
    }
}
