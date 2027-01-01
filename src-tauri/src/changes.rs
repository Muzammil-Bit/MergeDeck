//! Staging, discarding, committing and stashing local work.
use crate::check::{inside, valid_hash};
use crate::git::{
    Code, Login, Options, R, cancelled, dirs, run, run_files, run_login, run_with, status,
    status_of,
};
use crate::task;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};

pub fn stage(root: &Path, files: &[String], staged: bool) -> R {
    let conflicts = run(root, &["ls-files", "--unmerged", "-z"])?;
    if conflicts
        .split_terminator('\0')
        .filter_map(|entry| entry.split_once('\t'))
        .any(|(_, name)| files.iter().any(|f| f == name))
    {
        return Err("Resolve the merge conflicts first.".into());
    }
    if staged {
        run_files(root, &["add", "--all"], files)?;
    } else {
        run_files(root, &["reset", "-q"], files)?;
    }
    Ok(())
}

pub fn stage_all(root: &Path, staged: bool) -> R {
    if !run(root, &["ls-files", "--unmerged"])?.is_empty() {
        return Err("Resolve the merge conflicts first.".into());
    }
    if staged {
        run_login(root, &["add", "--all"])?;
    } else {
        run(root, &["reset", "-q"])?;
    }
    Ok(())
}

// Move files to the Trash, so a wrong click can be taken back.
fn bin(paths: &[PathBuf], permanent: bool) -> R {
    if permanent {
        for path in paths {
            if path.is_dir() && !path.is_symlink() {
                std::fs::remove_dir_all(path)
            } else {
                std::fs::remove_file(path)
            }
            .map_err(|e| format!("Cannot delete {} ({e})", path.display()))?;
        }
        return Ok(());
    }
    #[allow(unused_mut)]
    let mut context = trash::TrashContext::default();
    #[cfg(target_os = "macos")]
    {
        use trash::macos::{DeleteMethod, TrashContextExtMacos};
        // The other method drives the Finder and asks for permission first.
        context.set_delete_method(DeleteMethod::NsFileManager);
    }
    let name = if cfg!(windows) { "Recycle Bin" } else { "Trash" };
    context
        .delete_all(paths)
        .map_err(|e| Code::Trash.with(&format!("Could not move the files to the {name} ({e})")))
}

pub fn trash_folder(path: &Path) -> R {
    bin(&[path.to_owned()], false)
}

/// Return files to the last commit. What was on disk goes to the Trash.
pub fn discard(root: &Path, files: &[String], permanent: bool) -> R {
    for file in files {
        inside(file)?;
    }
    let snapshot = status(root)?;
    let wanted: HashSet<_> = files.iter().collect();
    let (mut on_disk, mut known, mut added, mut subs) = (vec![], vec![], vec![], vec![]);
    for change in snapshot.files {
        if !wanted.contains(&change.name) {
            continue;
        }
        let path = root.join(&change.name);
        if change.sub {
            subs.push(change.name);
            continue;
        }
        // Deleting a file that is about to be written again keeps the current text safe.
        if path.symlink_metadata().is_ok() && change.code != "D" {
            on_disk.push(path);
        }
        let new = snapshot.unborn || change.from.is_some() || change.code == "A";
        known.extend(change.from);
        if change.code == "?" {
            continue;
        }
        if new || run(root, &["cat-file", "-e", &format!("HEAD:{}", change.name)]).is_err() {
            added.push(change.name);
        } else {
            known.push(change.name);
        }
    }
    bin(&on_disk, permanent)?;
    if !added.is_empty() {
        run_files(root, &["rm", "-q", "--cached", "--force"], &added)?;
    }
    if !known.is_empty() {
        let args = ["restore", "--source=HEAD", "--staged", "--worktree"];
        run_files(root, &args, &known)?;
    }
    for sub in subs {
        run(root, &["reset", "-q", "--", &sub])?;
        let args = ["submodule", "update", "--init", "--recursive", "--force"];
        run_login(root, &[&args[..], &["--", &sub]].concat())?;
    }
    Ok(())
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename = "IgnoreKind"))]
#[serde(rename_all = "camelCase")]
pub enum Ignore {
    File,
    Folder,
    Extension,
}

pub fn ignore(root: &Path, file: &str, kind: Ignore) -> R {
    inside(file)?;
    let escape = |text: &str| {
        text.chars().fold(String::new(), |mut all, c| {
            if matches!(c, '\\' | '*' | '?' | '[' | ']') {
                all.push('\\');
            }
            all.push(c);
            all
        })
    };
    let line = match kind {
        Ignore::File => format!("/{}", escape(file)),
        Ignore::Folder => {
            let folder = file.trim_end_matches('/').rsplit_once('/');
            format!(
                "/{}/",
                escape(folder.ok_or("This file is not in a folder.")?.0)
            )
        }
        Ignore::Extension => {
            let name = file.rsplit('/').next().unwrap_or(file);
            let end = name.rsplit_once('.').ok_or("This file has no extension.")?;
            format!("*.{}", escape(end.1))
        }
    };
    let path = root.join(".gitignore");
    let mut text = match std::fs::read_to_string(&path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(e.to_string()),
    };
    if text.lines().any(|l| l == line) {
        return Err(
            "This is already ignored. Git keeps tracking files that were committed before.".into(),
        );
    }
    let end = if text.contains("\r\n") { "\r\n" } else { "\n" };
    if !text.is_empty() && !text.ends_with('\n') {
        text += end;
    }
    text += &line;
    text += end;
    std::fs::write(path, text).map_err(|e| e.to_string())
}

#[derive(Deserialize, Default)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", default)]
pub struct CommitOptions {
    pub amend: bool,
    /// Allow a commit without changes.
    pub empty: bool,
    pub sign_off: bool,
    pub skip_hooks: bool,
    pub allow_large: bool,
    /// Nothing is staged yet, so stage the expected files first.
    pub stage: bool,
}

// GitHub refuses files over this size.
const HEAVY: u64 = 100 * 1024 * 1024;

fn has_hooks(root: &Path) -> bool {
    let folder = run(root, &["rev-parse", "--git-path", "hooks"]).unwrap_or_default();
    let folder = root.join(folder.trim_end());
    ["pre-commit", "prepare-commit-msg", "commit-msg"]
        .iter()
        .any(|name| folder.join(name).exists())
}

const CHANGED: &str = "Staged files changed or conflicted. Review the index and try again.";

pub fn commit(root: &Path, message: &str, expected: &[String], options: CommitOptions) -> R {
    if !options.stage {
        return record(root, message, expected, options);
    }
    if status(root)?.files.iter().any(|f| f.staged) {
        return Err(CHANGED.into());
    }
    let result = stage(root, expected, true).and_then(|()| {
        // Staging can turn a deleted and a new file into a renamed one.
        let known: HashSet<_> = expected.iter().collect();
        let files = status(root)?.files.into_iter().filter(|f| f.staged);
        let staged: Vec<_> = files.map(|f| f.name).collect();
        if !staged.iter().all(|name| known.contains(name)) {
            return Err(CHANGED.into());
        }
        record(root, message, &staged, options)
    });
    if result.is_err() {
        // Otherwise the next try would commit these versions without later fixes.
        // A cancelled task stops every command on its own thread.
        std::thread::scope(|s| {
            let _ = s.spawn(|| run(root, &["reset", "-q"])).join();
        });
    }
    result
}

fn record(root: &Path, message: &str, expected: &[String], options: CommitOptions) -> R {
    if message.trim().is_empty() {
        return Err("Enter a summary.".into());
    }
    if expected.is_empty() && !options.amend && !options.empty {
        return Err("Stage a file and enter a summary.".into());
    }
    let current = status(root)?;
    if current.files.iter().any(|f| f.code == "Conflict")
        || !current
            .files
            .iter()
            .filter(|f| f.staged)
            .map(|f| &f.name)
            .eq(expected)
    {
        return Err(CHANGED.into());
    }
    if !options.allow_large {
        let heavy: Vec<_> = current
            .files
            .iter()
            .filter(|f| f.staged && !f.sub && f.code != "D")
            .filter(|f| {
                std::fs::metadata(root.join(&f.name)).is_ok_and(|m| m.len() > HEAVY)
                    // Git LFS leaves only a small pointer in the index.
                    && run(root, &["cat-file", "-s", &f.blobs[1]])
                        .is_ok_and(|size| size.trim().parse().unwrap_or(0) > HEAVY)
            })
            .map(|f| f.name.as_str())
            .collect();
        if !heavy.is_empty() {
            return Err(Code::Heavy.with(&heavy.join("\n")));
        }
    }
    let mut args = vec!["commit", "-q", "-F", "-"];
    for (on, flag) in [
        (options.amend, "--amend"),
        (options.empty, "--allow-empty"),
        (options.sign_off, "--signoff"),
        (options.skip_hooks, "--no-verify"),
    ] {
        if on {
            args.push(flag);
        }
    }
    let input = Options {
        input: Some(message.trim().as_bytes()),
        login: Login::Ask,
        ..Options::default()
    };
    run_with(root, &args, input).map(drop).map_err(|e| {
        let own = ["tell me who you are", "index.lock", "gpg"];
        let known = Code::Cancelled.is(&e) || own.iter().any(|w| e.contains(w));
        if !options.skip_hooks && !known && has_hooks(root) {
            return Code::Hook.with(&e);
        }
        e
    })
}

/// Take back the last commit and keep its changes staged.
pub fn undo_commit(root: &Path, hash: &str) -> R {
    valid_hash(hash)?;
    if run(root, &["rev-parse", "HEAD"])?.trim_end() != hash {
        return Err("There is a newer commit now. Review the history first.".into());
    }
    if run(root, &["rev-parse", "-q", "--verify", "HEAD^"]).is_ok() {
        run(root, &["reset", "-q", "--soft", "HEAD^"])?;
    } else {
        run(root, &["update-ref", "-d", "HEAD", hash])?;
    }
    Ok(())
}

/// People who recently committed here, for co-author suggestions.
pub fn authors(root: &Path) -> R<Vec<String>> {
    let names = run(root, &["log", "-3000", "--format=%aN <%aE>"])?;
    let mut seen = HashSet::new();
    Ok(names
        .lines()
        .filter(|name| seen.insert(*name))
        .map(str::to_owned)
        .collect())
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Stash {
    pub hash: String,
    pub time: u64,
    pub title: String,
    /// The commit it was made on, and the commit with files that were new.
    pub base: String,
    pub new: Option<String>,
}

pub fn stashes(root: &Path) -> R<Vec<Stash>> {
    if !dirs(root).1.join("logs/refs/stash").exists() {
        return Ok(vec![]);
    }
    let list = run(root, &["stash", "list", "--format=%H%x00%ct%x00%P%x00%gs"])?;
    Ok(list
        .lines()
        .filter_map(|line| {
            let mut fields = line.split('\0');
            let hash = fields.next()?.into();
            let time = fields.next()?.parse().ok()?;
            let mut parents = fields.next()?.split(' ').map(str::to_owned);
            Some(Stash {
                hash,
                time,
                base: parents.next()?,
                new: parents.nth(1),
                title: fields.next()?.into(),
            })
        })
        .collect())
}

pub fn stash(root: &Path, files: &[String], message: &str) -> R {
    if status_of(root, &[])?.unborn {
        return Err("Make a first commit before you stash changes.".into());
    }
    let args = ["stash", "push", "--include-untracked", "-q", "-m", message];
    if files.is_empty() {
        run_login(root, &args)?;
    } else {
        let exact = |file: &String| format!(":(top,literal){file}");
        run_files(root, &args, &files.iter().map(exact).collect::<Vec<_>>())?;
    }
    Ok(())
}

// Stashes are numbered by age, so look the number up again right before using it.
fn stash_name(root: &Path, hash: &str) -> R<String> {
    let at = stashes(root)?
        .iter()
        .position(|s| s.hash == hash)
        .ok_or("This stash no longer exists.")?;
    Ok(format!("stash@{{{at}}}"))
}

pub fn restore_stash(root: &Path, hash: &str) -> R {
    let name = stash_name(root, hash)?;
    // Try to bring back what was staged, too. Without that, a restore succeeds more often.
    if run_login(root, &["stash", "pop", "-q", "--index", &name]).is_ok() {
        return Ok(());
    }
    if task::current().is_some_and(|t| t.cancelled()) {
        return Err(cancelled());
    }
    let result = run_login(root, &["stash", "pop", "-q", &name]).map(drop);
    if result.is_err() && status(root)?.files.iter().any(|f| f.code == "Conflict") {
        return Err(
            "The stash conflicts with the current files. Resolve the conflicts, then discard the stash."
                .into(),
        );
    }
    result
}

pub fn drop_stash(root: &Path, hash: &str) -> R {
    let name = stash_name(root, hash)?;
    run(root, &["stash", "drop", "-q", &name]).map(drop)
}
