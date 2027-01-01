//! Reading and rewriting history.
use crate::branches::{Blocked, Switch, commit_of, switch};
use crate::check::{inside, valid_hash};
use crate::conflict::{in_the_way, operation, settle};
use crate::diff::empty_tree;
use crate::git::{Code, LIMIT, Login, Options, R, dirs, run, run_login, run_with, status};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Commit {
    pub hash: String,
    /// More than one parent means a merge.
    pub parents: usize,
    pub author: String,
    pub email: String,
    pub time: u64,
    pub tags: Vec<String>,
    pub title: String,
    /// The name a file had in this commit, when the history of that file is shown.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub file: Option<String>,
}

/// Narrows the history down to a text or to one file.
#[derive(Deserialize, Default)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(default)]
pub struct Only {
    pub search: Option<String>,
    pub file: Option<String>,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Page {
    pub commits: Vec<Commit>,
    /// Commits that no remote has. Only the first page reads them.
    pub local: Vec<String>,
    pub more: bool,
}

const PAGE: usize = 100;

// Commits whose message or author has the text, or whose hash starts with it.
fn matching(root: &Path, tip: &str, hidden: Option<&str>, text: &str) -> R<Vec<String>> {
    let list = |filter: String| {
        let mut args = vec!["rev-list", "-i", "--fixed-strings", &filter, tip];
        args.extend(hidden);
        args.push("--");
        let options = Options {
            limit: 32 * LIMIT,
            ..Options::default()
        };
        run_with(root, &args, options)
    };
    // Git only finds commits that match all of its filters, so ask for each one separately.
    let (by_text, by_author) = std::thread::scope(|s| {
        let by_text = s.spawn(|| list(format!("--grep={text}")));
        (by_text.join().unwrap(), list(format!("--author={text}")))
    });
    let mut found: Vec<_> = by_text?.lines().map(str::to_owned).collect();
    found.extend(by_author?.lines().map(str::to_owned));
    if text.len() >= 4
        && text.bytes().all(|b| b.is_ascii_hexdigit())
        && let Ok(hash) = commit_of(root, text)
        && run(root, &["merge-base", "--is-ancestor", &hash, tip]).is_ok()
    {
        found.push(hash);
    }
    Ok(found)
}

pub fn history(root: &Path, tip: &str, without: Option<&str>, skip: usize, only: &Only) -> R<Page> {
    let tip = commit_of(root, tip)?;
    let hidden = without.map(|name| commit_of(root, name)).transpose()?;
    let hidden = hidden.map(|id| format!("^{id}"));
    let search = only.search.as_deref().map(str::trim);
    let found = match search.filter(|text| !text.is_empty()) {
        Some(text) => Some(matching(root, &tip, hidden.as_deref(), text)?),
        None => None,
    };
    if found.as_ref().is_some_and(Vec::is_empty) {
        return Ok(Page {
            commits: vec![],
            local: vec![],
            more: false,
        });
    }
    if let Some(file) = &only.file {
        inside(file)?;
    }
    let (log, local) = std::thread::scope(|s| {
        let local = s.spawn(|| {
            if skip > 0 || run(root, &["remote"]).is_ok_and(|r| r.is_empty()) {
                return Ok(String::new());
            }
            run(
                root,
                &["rev-list", "-n", "2000", &tip, "--not", "--remotes"],
            )
        });
        let count = format!("-{}", PAGE + 1);
        let skip = format!("--skip={skip}");
        let mut args = vec![
            "log",
            &count,
            &skip,
            "--no-show-signature",
            "--decorate=full",
            "--decorate-refs=refs/tags/",
            "--format=%H%x00%P%x00%aN%x00%aE%x00%at%x00%D%x00%s",
        ];
        let input = found.map(|list| list.join("\n"));
        if input.is_some() {
            args.extend(["--no-walk=sorted", "--stdin"]);
        } else {
            args.push(&tip);
            args.extend(hidden.as_deref());
            if only.file.is_some() {
                args.extend(["--follow", "--name-only"]);
            }
            args.push("--");
            args.extend(only.file.as_deref());
        }
        let options = Options {
            input: input.as_deref().map(str::as_bytes),
            ..Options::default()
        };
        (run_with(root, &args, options), local.join().unwrap())
    });
    let log = log?;
    let mut lines = log.lines().filter(|line| !line.is_empty()).peekable();
    let mut commits = std::iter::from_fn(|| {
        let line = lines.next()?;
        // The file name follows its commit. Merges come without one.
        Some((line, lines.next_if(|next| !next.contains('\0'))))
    })
    .map(|(line, file)| {
        let fields: Vec<_> = line.splitn(7, '\0').collect();
        let [hash, parents, author, email, time, refs, title] = fields[..] else {
            return Err("Cannot read the history".to_owned());
        };
        Ok(Commit {
            hash: hash.into(),
            parents: parents.split_whitespace().count(),
            author: author.into(),
            email: email.into(),
            time: time.parse().unwrap_or(0),
            tags: refs
                .split(", ")
                .filter_map(|r| r.strip_prefix("tag: refs/tags/"))
                .map(str::to_owned)
                .collect(),
            title: title.into(),
            file: file.map(str::to_owned),
        })
    })
    .collect::<R<Vec<_>>>()?;
    let more = commits.len() > PAGE;
    commits.truncate(PAGE);
    Ok(Page {
        commits,
        local: local?.lines().map(str::to_owned).collect(),
        more,
    })
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Touched {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub from: Option<String>,
    pub code: String,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<_>"))]
    pub sub: bool,
    /// Binary files have no line counts.
    pub adds: Option<u32>,
    pub dels: Option<u32>,
    /// The two commits to compare for this file.
    pub base: String,
    pub to: String,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Details {
    pub files: Vec<Touched>,
    pub message: String,
    pub committer: String,
    pub email: String,
    pub time: u64,
}

fn touched(root: &Path, base: &str, to: &str) -> R<Vec<Touched>> {
    let args = [
        "diff",
        "--raw",
        "--numstat",
        "-z",
        "--find-renames",
        "--no-abbrev",
        "--no-ext-diff",
        base,
        to,
        "--",
    ];
    let options = Options {
        limit: 16 * LIMIT,
        ..Options::default()
    };
    let output = run_with(root, &args, options)?;
    let mut records = output.split_terminator('\0').peekable();
    let mut files = vec![];
    // First what happened to each file, then its line counts in the same order.
    while let Some(record) = records.next_if(|r| r.starts_with(':')) {
        let fields: Vec<_> = record.split(' ').collect();
        let code = fields.last().ok_or("Cannot read this commit")?;
        let first = records.next().ok_or("Cannot read this commit")?;
        let renamed = code.starts_with(['R', 'C']);
        let name = if renamed {
            records.next().ok_or("Cannot read this commit")?
        } else {
            first
        };
        files.push(Touched {
            name: name.into(),
            from: renamed.then(|| first.into()),
            code: code[..1].into(),
            sub: record.contains("160000"),
            adds: None,
            dels: None,
            base: base.into(),
            to: to.into(),
        });
    }
    for file in &mut files {
        let record = records.next().ok_or("Cannot read this commit")?;
        let mut fields = record.split('\t');
        file.adds = fields.next().and_then(|n| n.parse().ok());
        file.dels = fields.next().and_then(|n| n.parse().ok());
        if fields.next() == Some("") {
            records.next();
            records.next();
        }
    }
    Ok(files)
}

/// The files of one commit, or of everything from `from` up to `to`.
pub fn details(root: &Path, from: Option<&str>, to: &str) -> R<Details> {
    let from = from.unwrap_or(to);
    valid_hash(from)?;
    valid_hash(to)?;
    std::thread::scope(|s| {
        let about = s.spawn(|| {
            run(
                root,
                &[
                    "show",
                    "-s",
                    "--no-show-signature",
                    "--format=%cN%x00%cE%x00%ct%x00%B",
                    to,
                    "--",
                ],
            )
        });
        let base = match commit_of(root, &format!("{from}^")) {
            Ok(base) => base,
            Err(_) => empty_tree(root)?,
        };
        let files = touched(root, &base, to)?;
        let about = about.join().unwrap()?;
        let mut fields = about.splitn(4, '\0').map(str::to_owned);
        let mut next = || fields.next().unwrap_or_default();
        Ok(Details {
            files,
            committer: next(),
            email: next(),
            time: next().parse().unwrap_or(0),
            message: next().trim().into(),
        })
    })
}

/// The files of a stash. New files live in a commit of their own.
pub fn stash_files(root: &Path, base: &str, hash: &str, new: Option<&str>) -> R<Vec<Touched>> {
    let mut files = touched(root, base, hash)?;
    if let Some(new) = new {
        files.extend(touched(root, &empty_tree(root)?, new)?);
    }
    Ok(files)
}

fn valid_all(hashes: &[String]) -> R {
    if hashes.is_empty() {
        return Err("Choose a commit".into());
    }
    hashes.iter().try_for_each(|h| valid_hash(h))
}

pub fn revert(root: &Path, hash: &str) -> R {
    valid_hash(hash)?;
    let mut args = vec!["revert", "--no-edit"];
    if commit_of(root, &format!("{hash}^2")).is_ok() {
        args.extend(["-m", "1"]);
    }
    args.push(hash);
    settle(root, run_login(root, &args))
}

/// Move the branch to a commit. The changes since then stay in the files.
pub fn reset(root: &Path, hash: &str) -> R {
    valid_hash(hash)?;
    run(root, &["reset", "-q", "--mixed", hash]).map(drop)
}

/// Copy commits, oldest first, on top of a branch. Answers with the commit that branch was at before.
pub fn cherry_pick(root: &Path, hashes: &[String], branch: Option<&Switch>) -> R<String> {
    valid_all(hashes)?;
    if let Some(branch) = branch {
        switch(&[(0, root.into())], branch).map_err(|b| match &b[0] {
            Blocked {
                reason,
                dirty: true,
                ..
            } => Code::Dirty.with(reason),
            other => other.reason.clone(),
        })?;
    }
    let before = commit_of(root, "HEAD")?;
    let mut args = vec!["cherry-pick", "--keep-redundant-commits"];
    let mut merges = vec!["rev-list", "--no-walk", "--min-parents=2"];
    merges.extend(hashes.iter().map(String::as_str));
    // Of a merge, take what it brought into its branch. Git allows this for other commits as well.
    if !run(root, &merges)?.is_empty() {
        args.extend(["-m", "1"]);
    }
    args.extend(hashes.iter().map(String::as_str));
    let result = run_login(root, &args);
    // With several commits, Git stays halfway even when local changes stopped it. Nothing waits for an answer then.
    if result.as_ref().is_err_and(|e| in_the_way(e))
        && operation(root).is_some()
        && !status(root)?.files.iter().any(|f| f.code == "Conflict")
    {
        run_login(root, &["cherry-pick", "--abort"])?;
    }
    settle(root, result).map(|()| before)
}

/// Move commits so they sit right on top of `after`, or below everything without it.
/// With a message, `after` and the moved commits become one.
pub fn rewrite(root: &Path, moved: &[String], after: Option<&str>, message: Option<&str>) -> R {
    valid_all(moved)?;
    if let Some(after) = after {
        valid_hash(after)?;
        if moved.iter().any(|h| h == after) {
            return Err("Choose another place for these commits.".into());
        }
    }
    // Collect commits from the newest down to the oldest one that has to change.
    let mut missing: Vec<&str> = moved.iter().map(String::as_str).chain(after).collect();
    let everything = after.is_none();
    let log = run(root, &["log", "-3000", "--format=%H %P", "HEAD"])?;
    let mut range = vec![];
    let mut base = None;
    for line in log.lines() {
        if missing.is_empty() && !everything {
            break;
        }
        let mut ids = line.split(' ');
        let hash = ids.next().unwrap_or_default();
        base = ids.next().filter(|id| !id.is_empty());
        if ids.next().is_some() {
            return Err("Commits cannot be moved across a merge.".into());
        }
        missing.retain(|h| *h != hash);
        range.push(hash);
    }
    if !missing.is_empty() || (everything && base.is_some()) {
        return Err("These commits are too far back in the history.".into());
    }
    range.reverse();
    // Without a new message the anchor itself stays as it is, so start right after it.
    if message.is_none() && range.first().copied() == after && after.is_some() {
        base = after;
        range.remove(0);
    }
    let picked: Vec<_> = range
        .iter()
        .copied()
        .filter(|h| moved.iter().any(|m| m == h))
        .collect();
    let mut todo = String::new();
    let mut add = |verb: &str, hash: &str| todo += &format!("{verb} {hash}\n");
    let note = dirs(root).0.join("relay-message");
    let verb = if message.is_some() { "fixup" } else { "pick" };
    if after.is_none() || !range.iter().any(|h| Some(*h) == after) {
        picked.iter().for_each(|h| add(verb, h));
    }
    for hash in &range {
        if !picked.contains(hash) {
            add("pick", hash);
        }
        if Some(*hash) == after {
            picked.iter().for_each(|h| add(verb, h));
            if let Some(message) = message {
                std::fs::write(&note, message.trim()).map_err(|e| e.to_string())?;
                let path = note.to_string_lossy().replace('\\', "/");
                let path = path.replace('\'', "'\\''");
                add(
                    "exec",
                    &format!("git commit --amend --no-verify -q -F '{path}'"),
                );
            }
        }
    }
    // Git asks an "editor" to arrange the commits. Ours copies the finished list.
    let mut list = tempfile::NamedTempFile::new().map_err(|e| e.to_string())?;
    std::io::Write::write_all(&mut list, todo.as_bytes()).map_err(|e| e.to_string())?;
    let path = list.path().to_string_lossy().replace('\\', "/");
    let mut args = vec![
        "-c",
        "rebase.autoSquash=false",
        "-c",
        "rebase.updateRefs=false",
        "rebase",
        "-i",
        "--autostash",
        "--empty=keep",
    ];
    args.push(base.unwrap_or("--root"));
    let options = Options {
        env: vec![
            ("GIT_SEQUENCE_EDITOR", format!("cp '{path}'")),
            ("GIT_EDITOR", "true".into()),
        ],
        login: Login::Ask,
        limit: 8 * LIMIT,
        ..Options::default()
    };
    settle(root, run_with(root, &args, options))
}

pub fn tag(root: &Path, name: &str, hash: &str, message: &str, remote: Option<&str>) -> R {
    valid_hash(hash)?;
    let full = format!("refs/tags/{name}");
    if name.starts_with('-') || run(root, &["check-ref-format", &full]).is_err() {
        return Err("Git does not allow this tag name.".into());
    }
    let message = if message.trim().is_empty() {
        name
    } else {
        message
    };
    run(root, &["tag", "-a", "-m", message, "--", name, hash])?;
    let Some(remote) = remote else {
        return Ok(());
    };
    push_tag(root, remote, Some(name)).inspect_err(|_| {
        // Otherwise the next try would stop at the tag from this one.
        let _ = run(root, &["tag", "-d", "--", name]);
    })
}

pub fn push_tag(root: &Path, remote: &str, name: Option<&str>) -> R {
    let full = format!("refs/tags/{}", name.unwrap_or("*"));
    let spec = format!("{full}:{full}");
    run_login(root, &["push", "-q", "--", remote, &spec]).map(drop)
}

pub fn delete_tag(root: &Path, name: &str, remote: Option<&str>) -> R {
    if let Some(remote) = remote {
        let full = format!("refs/tags/{name}");
        let gone = run_login(root, &["push", "-q", "--delete", "--", remote, &full]);
        if let Err(e) = gone
            && !e.contains("remote ref does not exist")
        {
            return Err(e);
        }
    }
    run(root, &["tag", "-d", "--", name]).map(drop)
}

/// The last commit, if no remote has it yet and it can be undone.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Last {
    pub hash: String,
    pub title: String,
    pub time: u64,
    pub merge: bool,
}

pub fn last_local(root: &Path) -> Option<Last> {
    let line = run(
        root,
        &[
            "log",
            "-1",
            "--no-show-signature",
            "--format=%H%x00%P%x00%ct%x00%s",
            "HEAD",
            "--not",
            "--remotes",
        ],
    )
    .ok()?;
    let fields: Vec<_> = line.trim_end_matches('\n').splitn(4, '\0').collect();
    let [hash, parents, time, title] = fields[..] else {
        return None;
    };
    Some(Last {
        hash: hash.into(),
        title: title.into(),
        time: time.parse().unwrap_or(0),
        merge: parents.contains(' '),
    })
}
