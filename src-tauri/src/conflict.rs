//! Merges, rebases and other operations that can stop halfway.
use crate::branches::commit_of;
use crate::check::inside;
use crate::diff::{content, tag};
use crate::git::{
    Change, Code, LIMIT, Login, Options, R, dirs, run, run_files, run_login, run_with, status,
};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "kebab-case")]
pub enum OperationKind {
    Merge,
    Squash,
    Rebase,
    CherryPick,
    Revert,
}

impl OperationKind {
    /// The Git command that goes on with it or gives it up.
    fn command(self) -> &'static str {
        match self {
            OperationKind::Merge | OperationKind::Squash => "merge",
            OperationKind::Rebase => "rebase",
            OperationKind::CherryPick => "cherry-pick",
            OperationKind::Revert => "revert",
        }
    }
}

/// An operation that waits for the user.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Operation {
    pub kind: OperationKind,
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
            kind: OperationKind::Rebase,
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
        return made(OperationKind::Merge, subject());
    }
    if dir.join("CHERRY_PICK_HEAD").exists() {
        return made(OperationKind::CherryPick, subject());
    }
    if dir.join("REVERT_HEAD").exists() {
        return made(OperationKind::Revert, subject());
    }
    if let Some(todo) = read("sequencer/todo") {
        let kind = if todo.starts_with("revert") {
            OperationKind::Revert
        } else {
            OperationKind::CherryPick
        };
        return made(kind, None);
    }
    if dir.join("SQUASH_MSG").exists() && dir.join("MERGE_MSG").exists() {
        return made(OperationKind::Squash, None);
    }
    None
}

/// Stopping for a conflict is a normal result. The interface then shows what to resolve.
/// Local changes in the way get a code of their own, because putting them aside helps.
pub fn settle(root: &Path, result: R<String>) -> R {
    match result {
        Err(e) if !Code::any(&e) && in_the_way(&e) && operation(root).is_none() => {
            Err(Code::Dirty.with(&e))
        }
        Err(e) if !Code::any(&e) && operation(root).is_some() => {
            let stopped = status(root)?.files.iter().any(|f| f.code == "Conflict");
            if stopped { Ok(()) } else { Err(e) }
        }
        other => other.map(drop),
    }
}

pub fn in_the_way(error: &str) -> bool {
    [
        "would be overwritten by",
        "contains uncommitted changes",
        "You have unstaged changes",
    ]
    .iter()
    .any(|words| error.contains(words))
}

/// Count what is left to decide in each file, so one that was edited elsewhere counts as resolved.
/// Without markers from the start, such as a picture or a deleted file, nobody can tell.
pub fn count(root: &Path, files: &mut [Change]) {
    let marked = |file: &Change| {
        if file.code != "Conflict" {
            return None;
        }
        let path = root.join(&file.name);
        let found = std::fs::symlink_metadata(&path).ok()?;
        if !found.is_file() || found.len() > 8 * LIMIT {
            return None;
        }
        let raw = std::fs::read(path).ok()?;
        if raw.contains(&0) {
            return None;
        }
        let (mut starts, mut others) = (0, false);
        for line in raw.split(|&b| b == b'\n') {
            starts += usize::from(line.starts_with(b"<<<<<<<"));
            others |= line.starts_with(b">>>>>>>")
                || line.starts_with(b"|||||||")
                || line.trim_ascii_end() == b"=======";
        }
        let left = starts.max(usize::from(others));
        // Both sides have to be there, and nothing but the text can be in question.
        let regular = file.modes[0] == file.modes[1] && file.modes[0].starts_with("100");
        (left > 0 || regular).then_some(left)
    };
    for file in files.iter_mut() {
        file.conflicts = marked(file);
        if file.code == "Conflict" {
            let missing = |at: usize| file.modes[at] == "000000";
            file.lacking = match (missing(0), missing(1)) {
                (true, false) => Some(Side::Ours),
                (false, true) => Some(Side::Theirs),
                _ => None,
            };
        }
    }
    // Git only writes markers when no attribute asks for another way to merge.
    let clear = files.iter().filter(|f| f.conflicts == Some(0));
    let names: Vec<_> = clear.map(|f| f.name.as_str()).collect();
    if names.is_empty() {
        return;
    }
    let input = names.join("\0");
    let options = Options {
        input: Some(input.as_bytes()),
        ..Options::default()
    };
    let answer = run_with(root, &["check-attr", "-z", "--stdin", "merge"], options);
    let answer = answer.unwrap_or_default();
    let fields: Vec<_> = answer.split_terminator('\0').collect();
    let usual = |name: &str| {
        fields
            .chunks_exact(3)
            .any(|f| f[0] == name && matches!(f[2], "unspecified" | "set"))
    };
    for file in files.iter_mut().filter(|f| f.conflicts == Some(0)) {
        if !usual(&file.name) {
            file.conflicts = None;
        }
    }
}

/// Stage the files that were resolved in an editor. Changes nothing while any other is left.
fn take_edited(root: &Path) -> R {
    let mut files = status(root)?.files;
    files.retain(|f| f.code == "Conflict");
    if files.is_empty() {
        return Ok(());
    }
    count(root, &mut files);
    if files.iter().any(|f| f.conflicts != Some(0)) {
        return Err("Resolve the merge conflicts first.".into());
    }
    let names: Vec<_> = files.into_iter().map(|f| f.name).collect();
    run_files(root, &["add"], &names).map(drop)
}

#[derive(Serialize, Deserialize, PartialEq, Clone, Copy, Debug)]
#[cfg_attr(test, derive(ts_rs::TS))]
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
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(untagged)]
pub enum Piece {
    Same { text: String },
    Clash { ours: String, theirs: String },
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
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
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename = "Decision"))]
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
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum Finish {
    Continue,
    Skip,
    Abort,
}

/// Nothing is staged and no conflict is left.
fn unchanged(root: &Path) -> R<bool> {
    let files = status(root)?.files;
    Ok(!files.iter().any(|f| f.staged || f.code == "Conflict"))
}

/// Where the branch was before the operation started, so its result can be taken back.
fn before(root: &Path, kind: OperationKind) -> Option<String> {
    let dir = dirs(root).0;
    let noted = match kind {
        OperationKind::Rebase => ["rebase-merge/orig-head", "rebase-apply/orig-head"].as_slice(),
        OperationKind::CherryPick | OperationKind::Revert => &["sequencer/head"],
        _ => &[],
    };
    noted
        .iter()
        .find_map(|name| std::fs::read_to_string(dir.join(name)).ok())
        .map(|hash| hash.trim().to_owned())
        .or_else(|| (kind != OperationKind::Rebase).then(|| commit_of(root, "HEAD").ok())?)
}

/// Copy a commit that changes nothing any more. It stays in the history, as Git was asked to keep it.
fn keep_empty(root: &Path) -> R<String> {
    let args = [
        "commit",
        "-q",
        "--allow-empty",
        "--no-edit",
        "--cleanup=strip",
    ];
    run_login(root, &args)
}

/// Answers with the commit the branch was at before all of it.
pub fn finish(root: &Path, action: Finish) -> R<Option<String>> {
    let current = operation(root).ok_or("Nothing is in progress.")?;
    let kind = current.kind;
    let start = before(root, kind);
    let command = kind.command();
    if action == Finish::Continue {
        take_edited(root)?;
    }
    use OperationKind::{CherryPick, Merge, Squash};
    let result = match (kind, action) {
        (Squash, Finish::Abort) => run_login(root, &["reset", "-q", "--merge"]),
        // A squash leaves no trace when every conflict kept what was there, and Git refuses an empty commit.
        (Squash, Finish::Continue) if unchanged(root)? => run_login(root, &["reset", "-q"]),
        // Otherwise the list of conflicts that Git prepared as a comment ends up in the message.
        (Squash | Merge, Finish::Continue) => {
            let args = ["commit", "-q", "--no-edit", "--cleanup=strip"];
            run_login(root, &args)
        }
        (Squash | Merge, Finish::Skip) => return Err("There is nothing to skip.".into()),
        (_, Finish::Abort) => run_login(root, &[command, "--abort"]),
        (_, Finish::Skip) => run_login(root, &[command, "--skip"]),
        (_, Finish::Continue) => {
            // Everything was resolved in favour of what is already there.
            let nothing = !status(root)?.files.iter().any(|f| f.staged);
            if nothing && kind == CherryPick && dirs(root).0.join("CHERRY_PICK_HEAD").exists() {
                keep_empty(root)?;
                if operation(root).is_none() {
                    return Ok(start);
                }
            }
            let next = if nothing && kind != CherryPick {
                "--skip"
            } else {
                "--continue"
            };
            let options = Options {
                env: vec![("GIT_EDITOR", "true".into())],
                login: Login::Ask,
                limit: 8 * LIMIT,
                ..Options::default()
            };
            run_with(root, &[command, next], options)
        }
    };
    settle(root, result).map(|()| start)
}
