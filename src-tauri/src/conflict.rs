//! Merges, rebases and other operations that can stop halfway.
use crate::diff::inside;
use crate::git::{LIMIT, Login, Options, R, dirs, run, run_login, run_with, status};
use serde::{Deserialize, Serialize};
use std::path::Path;

/// An operation that waits for the user.
#[derive(Serialize)]
pub struct Operation {
    pub kind: &'static str,
    /// What is being merged, rebased or applied.
    pub name: String,
    /// The branch it changes, when Git has left that branch for the moment.
    pub branch: Option<String>,
    pub step: usize,
    pub total: usize,
}

pub fn operation(root: &Path) -> Option<Operation> {
    let dir = dirs(root).0;
    let read = |name: &str| {
        let text = std::fs::read_to_string(dir.join(name)).ok()?;
        Some(text.trim().to_owned())
    };
    let number = |name: &str| read(name).and_then(|n| n.parse().ok()).unwrap_or(0);
    let short = |id: String| id.get(..7).unwrap_or(&id).to_owned();
    // The first line of the prepared message says it best, such as "Merge branch 'x' into y".
    let subject = || read("MERGE_MSG").and_then(|m| Some(m.lines().next()?.to_owned()));
    for (folder, step, total) in [
        ("rebase-merge", "msgnum", "end"),
        ("rebase-apply", "next", "last"),
    ] {
        if !dir.join(folder).is_dir() {
            continue;
        }
        let branch = read(&format!("{folder}/head-name"))
            .and_then(|name| Some(name.strip_prefix("refs/heads/")?.to_owned()));
        let onto = read(&format!("{folder}/onto")).unwrap_or_default();
        let name = run(
            root,
            &["name-rev", "--name-only", "--exclude=tags/*", &onto],
        )
        .map(|n| n.trim().trim_start_matches("remotes/").to_owned())
        .ok()
        .filter(|n| n != "undefined" && !n.contains(['~', '^']))
        .unwrap_or_else(|| short(onto));
        return Some(Operation {
            kind: "rebase",
            name,
            branch,
            step: number(&format!("{folder}/{step}")),
            total: number(&format!("{folder}/{total}")),
        });
    }
    let made = |kind, name: Option<String>| {
        Some(Operation {
            kind,
            name: name.unwrap_or_default(),
            branch: None,
            step: 0,
            total: 0,
        })
    };
    if dir.join("MERGE_HEAD").exists() {
        return made("merge", subject());
    }
    if dir.join("CHERRY_PICK_HEAD").exists() {
        return made("cherry-pick", subject());
    }
    if dir.join("REVERT_HEAD").exists() {
        return made("revert", subject());
    }
    if let Some(todo) = read("sequencer/todo") {
        let kind = if todo.starts_with("revert") {
            "revert"
        } else {
            "cherry-pick"
        };
        return made(kind, None);
    }
    if dir.join("SQUASH_MSG").exists() && dir.join("MERGE_MSG").exists() {
        return made("squash", None);
    }
    None
}

/// Stopping for a conflict is a normal result. The interface then shows what to resolve.
pub fn settle(root: &Path, result: R<String>) -> R {
    match result {
        Err(e) if !e.starts_with('[') && operation(root).is_some() => {
            let stopped = status(root)?.files.iter().any(|f| f.code == "Conflict");
            if stopped { Ok(()) } else { Err(e) }
        }
        other => other.map(drop),
    }
}

#[derive(Deserialize, PartialEq, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum Side {
    Ours,
    Theirs,
    /// Take the file as it is on disk.
    Done,
}

pub fn resolve(root: &Path, files: &[String], side: Side) -> R {
    for file in files {
        inside(file)?;
        let entries = run(root, &["ls-files", "--unmerged", "-z", "--", file])?;
        let has = |stage: &str| {
            entries
                .split_terminator('\0')
                .filter_map(|e| e.split_once('\t')?.0.rsplit(' ').next())
                .any(|s| s == stage)
        };
        if entries.is_empty() {
            return Err("This conflict is already resolved.".into());
        }
        let (flag, stage) = match side {
            Side::Ours => ("--ours", "2"),
            Side::Theirs => ("--theirs", "3"),
            Side::Done => ("", ""),
        };
        if side == Side::Done || has(stage) {
            if side != Side::Done {
                run_login(root, &["checkout", "-q", flag, "--", file])?;
            }
            run_login(root, &["add", "--all", "--", file])?;
        } else {
            run(root, &["rm", "-q", "--force", "--", file])?;
        }
    }
    Ok(())
}

#[derive(Deserialize, PartialEq, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum Finish {
    Continue,
    Skip,
    Abort,
}

pub fn finish(root: &Path, action: Finish) -> R {
    let current = operation(root).ok_or("Nothing is in progress.")?;
    let kind = current.kind;
    let result = match (kind, action) {
        ("squash", Finish::Abort) => run_login(root, &["reset", "-q", "--merge"]),
        ("squash" | "merge", Finish::Continue) => run_login(root, &["commit", "-q", "--no-edit"]),
        ("squash" | "merge", Finish::Skip) => return Err("There is nothing to skip.".into()),
        (_, Finish::Abort) => run_login(root, &[kind, "--abort"]),
        (_, Finish::Skip) => run_login(root, &[kind, "--skip"]),
        (_, Finish::Continue) => {
            // Everything was resolved in favour of what is already there.
            let nothing = !status(root)?.files.iter().any(|f| f.staged);
            let next = if nothing { "--skip" } else { "--continue" };
            let options = Options {
                env: vec![("GIT_EDITOR", "true".into())],
                login: Login::Ask,
                limit: 8 * LIMIT,
                ..Options::default()
            };
            run_with(root, &[kind, next], options)
        }
    };
    settle(root, result)
}
