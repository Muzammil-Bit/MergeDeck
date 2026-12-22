//! Merges, rebases and other operations that can stop halfway.
use crate::diff::{content, inside, tag};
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

/// A part of a file with conflicts: text both sides agree on, or a place to decide.
#[derive(Serialize, Debug, PartialEq)]
#[serde(untagged)]
pub enum Piece {
    Same { text: String },
    Clash { ours: String, theirs: String },
}

#[derive(Serialize)]
pub struct Pieces {
    pub tag: String,
    pub pieces: Vec<Piece>,
}

const UNCLEAR: &str = "The conflict markers in this file are incomplete.";

pub fn split(text: &str) -> R<Vec<Piece>> {
    enum At {
        Same,
        Ours,
        Base,
        Theirs,
    }
    let mut pieces = vec![];
    let (mut same, mut ours, mut theirs) = (String::new(), String::new(), String::new());
    let mut at = At::Same;
    for line in text.split_inclusive('\n') {
        let bare = line.trim_end_matches(['\r', '\n']);
        let marks = |mark: &str| {
            bare.strip_prefix(mark)
                .is_some_and(|rest| rest.is_empty() || rest.starts_with(' '))
        };
        match at {
            At::Same if marks("<<<<<<<") => {
                if !same.is_empty() {
                    let text = std::mem::take(&mut same);
                    pieces.push(Piece::Same { text });
                }
                at = At::Ours;
            }
            At::Same => same += line,
            At::Ours if marks("|||||||") => at = At::Base,
            At::Ours | At::Base if bare == "=======" => at = At::Theirs,
            At::Theirs if marks(">>>>>>>") => {
                pieces.push(Piece::Clash {
                    ours: std::mem::take(&mut ours),
                    theirs: std::mem::take(&mut theirs),
                });
                at = At::Same;
            }
            // The text itself has a line like a marker, so nobody can tell the sides apart.
            _ if bare == "=======" || marks("<<<<<<<") || marks(">>>>>>>") => {
                return Err(UNCLEAR.into());
            }
            At::Ours => ours += line,
            At::Base => {}
            At::Theirs => theirs += line,
        }
    }
    if !matches!(at, At::Same) {
        return Err(UNCLEAR.into());
    }
    if !same.is_empty() {
        pieces.push(Piece::Same { text: same });
    }
    Ok(pieces)
}

pub fn pieces(root: &Path, file: &str) -> R<Pieces> {
    let raw = content(root, None, file)?;
    let text = std::str::from_utf8(&raw).map_err(|_| "This is not a text file.")?;
    Ok(Pieces {
        tag: tag(&raw),
        pieces: split(text)?,
    })
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum Choice {
    Ours,
    Theirs,
    /// Our lines first, then theirs.
    Both,
}

fn unmerged(root: &Path, file: &str) -> R<bool> {
    Ok(!run(root, &["ls-files", "--unmerged", "--", file])?.is_empty())
}

/// Write the file with one choice for every conflict, in order.
pub fn resolve_with(root: &Path, file: &str, expected: &str, choices: &[Choice]) -> R {
    let Pieces { tag, pieces } = self::pieces(root, file)?;
    let clashes = pieces
        .iter()
        .filter(|p| matches!(p, Piece::Clash { .. }))
        .count();
    if tag != expected || clashes != choices.len() {
        return Err("This file changed. Review its conflicts again.".into());
    }
    if !unmerged(root, file)? {
        return Err("This conflict is already resolved.".into());
    }
    let mut choices = choices.iter();
    let text: String = pieces
        .iter()
        .map(|piece| match piece {
            Piece::Same { text } => text.clone(),
            Piece::Clash { ours, theirs } => match choices.next() {
                Some(Choice::Theirs) => theirs.clone(),
                Some(Choice::Both) => format!("{ours}{theirs}"),
                _ => ours.clone(),
            },
        })
        .collect();
    std::fs::write(root.join(file), text).map_err(|e| e.to_string())?;
    run_login(root, &["add", "--", file]).map(drop)
}

/// Bring the conflicts of a file back after it was resolved.
pub fn reopen(root: &Path, file: &str) -> R {
    inside(file)?;
    // Git remembers conflicts even after the commit. Then, or without that record,
    // a checkout would overwrite the file with something else.
    if operation(root).is_none()
        || run(root, &["ls-files", "--resolve-undo", "--", file])?.is_empty()
    {
        return Err("This conflict can no longer be brought back.".into());
    }
    run_login(root, &["checkout", "-q", "--merge", "--", file]).map(drop)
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
