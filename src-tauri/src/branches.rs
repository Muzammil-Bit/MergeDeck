//! Branches, remotes and worktrees.
use crate::changes;
use crate::check::valid_hash;
use crate::conflict::settle;
use crate::git::{Code, Login, Options, R, Snapshot, native, run, run_login, run_with, status};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Branch {
    pub name: String,
    /// The remote it lives on. Local branches have none.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub remote: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub upstream: Option<String>,
    pub time: u64,
    /// The folder that has it checked out.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub folder: Option<String>,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Branches {
    pub main: Option<String>,
    pub list: Vec<Branch>,
}

pub fn branches(root: &Path) -> R<Branches> {
    let (list, names, fallback) = std::thread::scope(|s| {
        let names = s.spawn(|| remotes(root));
        let fallback = s.spawn(|| run(root, &["config", "init.defaultBranch"]));
        let list = run(
            root,
            &[
                "for-each-ref",
                "--sort=-committerdate",
                "--format=%(refname)%00%(upstream:short)%00%(committerdate:unix)%00%(worktreepath)%00%(symref)",
                "refs/heads/",
                "refs/remotes/",
            ],
        );
        (list, names.join().unwrap(), fallback.join().unwrap())
    });
    let (list, names) = (list?, names?);
    let mut main = None;
    let mut result = vec![];
    for line in list.lines() {
        let fields: Vec<_> = line.split('\0').collect();
        let [name, upstream, time, folder, link] = fields[..] else {
            continue;
        };
        let some = |text: &str| (!text.is_empty()).then(|| text.to_owned());
        let (name, remote) = if let Some(name) = name.strip_prefix("refs/heads/") {
            (name, None)
        } else {
            let name = name.trim_start_matches("refs/remotes/");
            // A remote's name can contain a slash, so look for the longest one that fits.
            let Some(remote) = names
                .iter()
                .filter(|r| name.strip_prefix(*r).is_some_and(|n| n.starts_with('/')))
                .max_by_key(|r| r.len())
            else {
                continue;
            };
            (&name[remote.len() + 1..], Some(remote.clone()))
        };
        if !link.is_empty() {
            if name == "HEAD" && (main.is_none() || remote.as_deref() == Some("origin")) {
                let prefix = format!("refs/remotes/{}/", remote.unwrap());
                main = link.strip_prefix(&prefix).map(str::to_owned);
            }
            continue;
        }
        result.push(Branch {
            name: name.into(),
            remote,
            upstream: some(upstream),
            time: time.parse().unwrap_or(0),
            folder: some(folder),
        });
    }
    let has = |name: &str| result.iter().any(|b| b.name == name);
    let main = main.or_else(|| {
        let own = fallback.unwrap_or_default();
        ["main", "master", own.trim()]
            .into_iter()
            .find(|name| has(name))
            .map(str::to_owned)
    });
    Ok(Branches { main, list: result })
}

pub fn check_name(root: &Path, name: &str) -> R {
    if name.starts_with('-') || run(root, &["check-ref-format", "--branch", name]).is_err() {
        return Err("Git does not allow this branch name.".into());
    }
    Ok(())
}

/// A name that Git resolves to a commit, such as a branch with its full path.
pub fn commit_of(root: &Path, name: &str) -> R<String> {
    let spec = format!("{name}^{{commit}}");
    run(
        root,
        &["rev-parse", "-q", "--verify", "--end-of-options", &spec],
    )
    .map(|id| id.trim_end().to_owned())
    .map_err(|_| format!("Cannot find {name}."))
}

#[derive(Deserialize, Default)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(default)]
pub struct Switch {
    pub branch: String,
    #[cfg_attr(test, ts(optional, as = "Option<_>"))]
    pub create: bool,
    /// Where a new branch starts. Without it, at the current commit.
    #[cfg_attr(test, ts(optional = nullable))]
    pub base: Option<String>,
    /// Put local changes aside first.
    #[cfg_attr(test, ts(optional, as = "Option<_>"))]
    pub stash: bool,
}

/// Why one repository cannot follow a branch switch.
#[derive(Serialize, Debug)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Blocked {
    pub id: usize,
    pub reason: String,
    /// Putting local changes aside would help.
    pub dirty: bool,
}

struct Plan {
    // Arguments for `git switch`.
    args: Vec<String>,
    dirty: Option<String>,
    /// The local changes are in the way, but fit onto the other branch.
    carry: bool,
}

// A dry run of the checkout, so a group of repositories can be checked before any of them moves.
fn plan(root: &Path, to: &Switch) -> R<Plan> {
    let list = branches(root)?.list;
    let local = list
        .iter()
        .find(|b| b.remote.is_none() && b.name == to.branch);
    let words = |list: &[&str]| list.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>();
    let snapshot = status(root)?;
    let mut target = None;
    let args = if to.create {
        if local.is_some() {
            return Err("This branch already exists.".into());
        }
        check_name(root, &to.branch)?;
        let mut args = words(&["--no-track", "-c", &to.branch]);
        if let Some(base) = to.base.as_ref().filter(|_| !snapshot.unborn) {
            let base = commit_of(root, base)?;
            args.push(base.clone());
            target = Some(base);
        }
        args
    } else if let Some(local) = local {
        if snapshot.branch != local.name
            && let Some(folder) = &local.folder
        {
            return Err(format!("This branch is checked out in {folder}."));
        }
        target = Some(format!("refs/heads/{}", to.branch));
        words(&["--no-guess", "--no-overwrite-ignore", "--", &to.branch])
    } else {
        // Start a local copy of a branch that only exists on a remote.
        let mut on = list.iter().filter(|b| b.name == to.branch);
        let found = on.next().ok_or("That branch no longer exists.")?;
        let remote = match on.next() {
            Some(_) if to.base.is_none() => "origin",
            _ => to.base.as_deref().unwrap_or(found.remote.as_ref().unwrap()),
        };
        let source = format!("refs/remotes/{remote}/{}", to.branch);
        target = Some(commit_of(root, &source)?);
        words(&[
            "--track",
            "-c",
            &to.branch,
            &format!("{remote}/{}", to.branch),
        ])
    };
    let (mut dirty, mut carry) = (None, false);
    if let Some(target) = target
        && !snapshot.unborn
        && snapshot.branch != to.branch
    {
        if snapshot.files.iter().any(|f| f.code == "Conflict") {
            return Err("Resolve the merge conflicts first.".into());
        }
        // Timestamps alone must not make a clean file look changed. This fails when files did change.
        let _ = run(root, &["update-index", "-q", "--refresh"]);
        if run(root, &["read-tree", "-n", "-m", "-u", "HEAD", &target]).is_err() {
            if !to.stash && fits(root, &snapshot, &target) {
                carry = true;
            } else {
                dirty = Some("Uncommitted changes would be overwritten.".into());
            }
        }
    }
    let changed = !snapshot.files.is_empty() && !snapshot.unborn;
    if to.stash && changed && snapshot.branch != to.branch {
        dirty = Some(format!("Changes on {}", snapshot.branch));
    }
    Ok(Plan { args, dirty, carry })
}

/// Whether the local changes can be put aside and brought back on the other commit without a conflict.
fn fits(root: &Path, now: &Snapshot, target: &str) -> bool {
    // Nobody can merge a new file with one that is already there.
    let new = now.files.iter().filter(|f| f.code == "?" || f.code == "A");
    let asked: String = new.map(|f| format!("{target}:{}\n", f.name)).collect();
    let options = Options {
        input: Some(asked.as_bytes()),
        ..Options::default()
    };
    let found = run_with(root, &["cat-file", "--batch-check"], options);
    if !found.is_ok_and(|all| all.lines().all(|line| line.ends_with(" missing"))) {
        return false;
    }
    // This only writes a commit that nothing points to.
    let Ok(changes) = run(root, &["stash", "create"]) else {
        return false;
    };
    let base = ["merge-tree", "--write-tree", "--merge-base=HEAD"];
    !changes.trim().is_empty()
        && run(root, &[&base[..], &[target, changes.trim()]].concat()).is_ok()
}

/// What `git submodule status` says about each one: the sign in front, and its folder.
fn submodules(root: &Path) -> HashSet<(char, String)> {
    if !root.join(".gitmodules").exists() {
        return HashSet::new();
    }
    let list = run(root, &["submodule", "status"]).unwrap_or_default();
    let read = |line: &str| {
        let (_, rest) = line.get(1..)?.split_once(' ')?;
        // The description of the commit follows, unless the submodule is not there yet.
        let name = match rest.rsplit_once(" (") {
            Some((name, end)) if end.ends_with(')') => name,
            _ => rest,
        };
        Some((line.chars().next()?, name.to_owned()))
    };
    list.lines().filter_map(read).collect()
}

/// Runs something that moves the branch, and then brings the submodules to the commits it wants.
/// Those that were somewhere else before stay there, because that can be work of its own.
fn with_submodules<T, E>(root: &Path, work: impl FnOnce() -> Result<T, E>) -> Result<T, E> {
    let before = submodules(root);
    let result = work()?;
    follow(root, &before);
    Ok(result)
}

fn follow(root: &Path, before: &HashSet<(char, String)>) {
    let moved = submodules(root);
    let behind: Vec<_> = moved
        .iter()
        .filter(|(sign, _)| matches!(sign, '+' | '-'))
        .filter(|(_, name)| !before.iter().any(|(sign, old)| old == name && *sign != ' '))
        .map(|(_, name)| name.as_str())
        .collect();
    if !behind.is_empty() {
        let args = ["submodule", "update", "--init", "--recursive", "--"];
        // The branch has moved already. A submodule that fails shows up as a change.
        let _ = run_login(root, &[&args[..], &behind].concat());
    }
}

/// Whether the remote only has commits that an amend or a rebase replaced on this branch.
pub fn rewritten(root: &Path, now: &Snapshot) -> bool {
    let Some(upstream) = now
        .upstream
        .as_ref()
        .filter(|_| now.ahead > 0 && now.behind > 0)
    else {
        return false;
    };
    let name = format!("refs/heads/{}", now.branch);
    let args = ["reflog", "show", "-200", "--format=%H %gs", &name, "--"];
    let log = run(root, &args).unwrap_or_default();
    let steps: Vec<_> = log
        .lines()
        .filter_map(|line| line.split_once(' '))
        .collect();
    // After a reset, the missing commits may have been left out for another reason.
    let replaced = steps
        .windows(2)
        .take_while(|pair| !pair[0].1.starts_with("reset:"))
        .filter(|pair| {
            let what = pair[0].1;
            what.starts_with("rebase") || what.starts_with("commit (amend)")
        })
        .map(|pair| pair[1].0);
    let upstream = format!("refs/remotes/{upstream}");
    let mut args = vec!["rev-list", "-1", &upstream, "--not"];
    let fixed = args.len();
    args.extend(replaced);
    args.len() > fixed && run(root, &args).is_ok_and(|left| left.trim().is_empty())
}

fn head(root: &Path) -> Option<String> {
    let name = run(root, &["symbolic-ref", "-q", "--short", "HEAD"]).ok()?;
    Some(name.trim_end().to_owned())
}

/// Runs `git switch` and reports how far it is from the start, not only after two seconds.
fn checkout(root: &Path, args: &[&str]) -> R<String> {
    let mut all = vec!["switch", "--progress"];
    all.extend(args);
    let options = Options {
        env: vec![("GIT_PROGRESS_DELAY", "0".into())],
        login: Login::Ask,
        ..Options::default()
    };
    run_with(root, &all, options)
}

struct Moved<'a> {
    id: usize,
    root: &'a Path,
    branch: Option<String>,
    commit: String,
    stash: Option<String>,
    created: bool,
}

impl Moved<'_> {
    fn back(&self, name: &str) -> R {
        match &self.branch {
            Some(name) => checkout(self.root, &["--no-guess", "--", name]),
            None => checkout(self.root, &["--detach", &self.commit]),
        }?;
        // The new branch has no commits of its own yet.
        if self.created && !self.commit.is_empty() {
            run(self.root, &["branch", "-q", "-D", "--", name])?;
        }
        match &self.stash {
            Some(hash) => changes::restore_stash(self.root, hash),
            None => Ok(()),
        }
    }
}

/// Moves every repository to the branch, or none of them.
pub fn switch(repos: &[(usize, PathBuf)], to: &Switch) -> Result<(), Vec<Blocked>> {
    let plans: Vec<_> = std::thread::scope(|s| {
        let running: Vec<_> = repos
            .iter()
            .map(|(_, root)| s.spawn(move || plan(root, to)))
            .collect();
        running.into_iter().map(|t| t.join().unwrap()).collect()
    });
    let mut blocked = vec![];
    let mut ready = vec![];
    for ((id, root), plan) in repos.iter().zip(plans) {
        match plan {
            Ok(plan) if plan.dirty.is_none() || to.stash => ready.push((*id, root, plan)),
            Ok(plan) => blocked.push(Blocked {
                id: *id,
                reason: plan.dirty.unwrap(),
                dirty: true,
            }),
            Err(reason) => blocked.push(Blocked {
                id: *id,
                reason,
                dirty: false,
            }),
        }
    }
    if !blocked.is_empty() {
        return Err(blocked);
    }
    let mut moved: Vec<Moved> = vec![];
    let mut subs = vec![];
    for (id, root, plan) in ready {
        let branch = head(root);
        if branch.as_deref() == Some(&to.branch) {
            continue;
        }
        let mut step = Moved {
            id,
            root,
            branch,
            commit: commit_of(root, "HEAD").unwrap_or_default(),
            stash: None,
            created: false,
        };
        subs.push((root, submodules(root)));
        let carried = format!(
            "Changes on {}",
            step.branch.as_deref().unwrap_or("no branch")
        );
        let mut arrived = false;
        let mut go = || {
            if let Some(title) = plan.dirty.as_ref().or(plan.carry.then_some(&carried)) {
                let newest = || R::Ok(changes::stashes(root)?.into_iter().next().map(|s| s.hash));
                let before = newest()?;
                let result = changes::stash(root, &[], title);
                // Git can fail right after it has put the changes aside.
                step.stash = newest()?.filter(|hash| Some(hash) != before.as_ref());
                result?;
            }
            let args: Vec<_> = plan.args.iter().map(String::as_str).collect();
            checkout(root, &args)?;
            arrived = true;
            match &step.stash {
                Some(hash) if plan.carry => changes::restore_stash(root, hash),
                _ => Ok(()),
            }
        };
        let result = go();
        step.created = arrived && plan.args.iter().any(|a| a == "-c");
        let Err(reason) = result else {
            if plan.carry {
                step.stash = None;
            }
            moved.push(step);
            continue;
        };
        let failed = |id, reason| Blocked {
            id,
            reason,
            dirty: false,
        };
        let mut blocked = vec![failed(id, reason)];
        // Arrived, but the changes did not fit after all. Going back brings them along.
        if arrived && let Err(e) = step.back(&to.branch) {
            blocked.push(failed(id, format!("Your changes are still stashed: {e}")));
        } else if !arrived
            && let Some(hash) = &step.stash
            && let Err(e) = changes::restore_stash(root, hash)
        {
            blocked.push(failed(id, format!("Your changes are still stashed: {e}")));
        }
        for step in moved.iter().rev() {
            if let Err(e) = step.back(&to.branch) {
                let reason = format!("Could not return to the previous branch: {e}");
                blocked.push(failed(step.id, reason));
            }
        }
        return Err(blocked);
    }
    for (root, before) in subs {
        follow(root, &before);
    }
    Ok(())
}

pub fn detach(root: &Path, hash: &str) -> R {
    valid_hash(hash)?;
    with_submodules(root, || checkout(root, &["--detach", hash]).map(drop))
}

pub fn rename(root: &Path, from: &str, to: &str) -> R {
    check_name(root, to)?;
    let result = run(root, &["branch", "-m", "--", from, to]);
    // Where file names ignore case, Git takes the branch for another one that is in the way.
    let same = from != to && from.to_lowercase() == to.to_lowercase();
    if same && result.is_err() {
        let names = run(
            root,
            &["for-each-ref", "--format=%(refname)", "refs/heads/"],
        )?;
        if !names.lines().any(|name| name == format!("refs/heads/{to}")) {
            return run(root, &["branch", "-M", "--", from, to]).map(drop);
        }
    }
    result.map(drop)
}

/// Answers with the commit the branch pointed to, so it can be brought back.
pub fn delete(root: &Path, branch: &str, local: bool, remote: Option<&str>) -> R<Option<String>> {
    let mut hash = None;
    if local {
        let full = format!("refs/heads/{branch}");
        hash = Some(commit_of(root, &full)?);
        // Git refuses to delete such a branch, and the remote must not lose its copy before that.
        let folder = run(root, &["for-each-ref", "--format=%(worktreepath)", &full])?;
        if !folder.trim().is_empty() {
            return Err(format!("This branch is checked out in {}.", folder.trim()));
        }
    }
    // The remote can fail for many reasons. Going first, it leaves the local commits alone then.
    if let Some(remote) = remote {
        check_remote(root, remote)?;
        let target = format!("refs/heads/{branch}");
        let result = run_login(root, &["push", "-q", "--delete", "--", remote, &target]);
        // Somebody else deleted it earlier. Then only our note of it is left.
        if let Err(e) = result {
            if !e.contains("remote ref does not exist") {
                return Err(e);
            }
            let note = format!("refs/remotes/{remote}/{branch}");
            run(root, &["update-ref", "-d", &note])?;
        }
    }
    if local {
        run(root, &["branch", "-q", "-D", "--", branch])?;
    }
    Ok(hash)
}

pub fn remotes(root: &Path) -> R<Vec<String>> {
    Ok(run(root, &["remote"])?.lines().map(str::to_owned).collect())
}

fn check_remote(root: &Path, remote: &str) -> R {
    if remote.starts_with('-') || !remotes(root)?.iter().any(|name| name == remote) {
        return Err("Select a configured remote.".into());
    }
    Ok(())
}

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename = "SyncAction"))]
#[serde(rename_all = "camelCase")]
pub enum Sync {
    Fetch,
    /// Combine both sides the way the user's Git settings say, otherwise with a merge.
    Pull,
    Merge,
    Rebase,
    Push,
    /// Push and make the branch track its new remote copy.
    Publish,
    /// Replace the remote branch, unless somebody else pushed since the last fetch.
    Force,
}

pub fn sync(root: &Path, action: Sync, remote: &str, branch: &str, silent: bool) -> R {
    check_remote(root, remote)?;
    let go = |args: &[&str]| {
        let login = if silent { Login::Silent } else { Login::Ask };
        let options = Options {
            login,
            ..Options::default()
        };
        run_with(root, args, options).map_err(|e| {
            let any = |words: &[&str]| words.iter().any(|w| e.contains(w));
            if any(&["non-fast-forward", "fetch first", "stale info"]) {
                Code::Behind.with(&e)
            } else if any(&[
                "Authentication failed",
                "Permission denied",
                "could not read Username",
                "could not read Password",
                "Host key verification failed",
            ]) {
                Code::Auth.with(&e)
            } else {
                e
            }
        })
    };
    if action == Sync::Fetch {
        let args = ["fetch", "--prune", "--progress", "--no-recurse-submodules"];
        go(&[&args[..], &["--", remote]].concat())?;
        forward_others(root);
        return Ok(());
    }
    let local = format!("refs/heads/{branch}");
    if !run(root, &["symbolic-ref", "-q", "HEAD"]).is_ok_and(|head| head.trim_end() == local) {
        return Err("The active branch changed. Review the destination and try again.".into());
    }
    let pull = |how: &[&str]| {
        let start = ["pull", "--progress", "--no-recurse-submodules"];
        go(&[&start[..], how, &["--", remote, &local]].concat())
    };
    let push = |how: &[&str]| {
        // New tags on these commits go along.
        let start = ["push", "--progress", "--follow-tags"];
        let end = ["--recurse-submodules=no", "--", remote];
        go(&[&start[..], how, &end, &[&format!("{local}:{local}")]].concat())
    };
    let result = match action {
        Sync::Fetch => unreachable!(),
        Sync::Pull => with_submodules(root, || {
            let how = pulling(root, branch);
            settle(
                root,
                pull(&how.iter().map(String::as_str).collect::<Vec<_>>()),
            )
        }),
        Sync::Merge => with_submodules(root, || {
            let result = pull(&["--no-rebase", "--ff", "--no-edit", "--no-autostash"]);
            settle(root, result)
        }),
        Sync::Rebase => with_submodules(root, || settle(root, pull(&["--rebase", "--autostash"]))),
        Sync::Push => push(&[]).map(drop),
        Sync::Publish => push(&["--set-upstream"]).map(drop),
        Sync::Force => push(&["--force-with-lease"]).map(drop),
    };
    if result.is_ok() {
        forward_others(root);
    }
    result
}

/// How to pull, from the settings Git would use.
fn pulling(root: &Path, branch: &str) -> Vec<String> {
    let set = |name: &str| {
        let value = run(root, &["config", "--get", name]).ok()?;
        Some(value.trim().to_lowercase())
    };
    let rebase = set(&format!("branch.{branch}.rebase")).or_else(|| set("pull.rebase"));
    let words = |list: &[&str]| list.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>();
    match rebase.as_deref() {
        None | Some("false" | "no" | "off" | "0") => {
            let mut how = words(&["--no-edit", "--no-autostash"]);
            // Git wants to be told how to combine both sides when no setting does. Any option for it
            // would overrule a setting that only allows to move forward.
            if set("pull.ff").is_none() {
                how.extend(words(&["--no-rebase", "--ff"]));
            }
            how
        }
        Some("merges" | "m") => words(&["--rebase=merges", "--autostash"]),
        _ => words(&["--rebase=true", "--autostash"]),
    }
}

/// Moves the other local branches up to their remote copies where that loses nothing.
fn forward_others(root: &Path) {
    let format = "%(refname)%00%(upstream)%00%(upstream:track,nobracket)%00%(worktreepath)";
    let args = ["for-each-ref", &format!("--format={format}"), "refs/heads/"];
    let pairs: String = run(root, &args)
        .unwrap_or_default()
        .lines()
        .filter_map(|line| {
            let fields: Vec<_> = line.split('\0').collect();
            let [name, upstream, track, ""] = fields[..] else {
                return None;
            };
            let only_behind = track.starts_with("behind ");
            (only_behind && upstream.starts_with("refs/remotes/"))
                .then(|| format!("{upstream}:{name}\n"))
        })
        .collect();
    if pairs.is_empty() {
        return;
    }
    let options = Options {
        input: Some(pairs.as_bytes()),
        env: vec![("GIT_REFLOG_ACTION", "pull".into())],
        ..Options::default()
    };
    // The time of the last fetch is read from FETCH_HEAD, so this must not touch it.
    let args = [
        "fetch",
        "-q",
        "--no-write-fetch-head",
        "--no-prune",
        "--no-tags",
        "--no-recurse-submodules",
        "--no-auto-maintenance",
        "--stdin",
        ".",
    ];
    let _ = run_with(root, &args, options);
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Comparison {
    pub hash: String,
    pub ahead: usize,
    pub behind: usize,
    /// Files a merge would stop at.
    pub conflicts: Vec<String>,
}

pub fn compare(root: &Path, other: &str) -> R<Comparison> {
    let hash = commit_of(root, other)?;
    let range = format!("HEAD...{hash}");
    let options = Options {
        accept: &[1],
        ..Options::default()
    };
    let (counts, merge) = std::thread::scope(|s| {
        let merge = s.spawn(|| {
            let args = ["merge-tree", "--write-tree", "--name-only", "--no-messages"];
            run_with(root, &[&args[..], &["-z", "HEAD", &hash]].concat(), options)
        });
        let counts = run(root, &["rev-list", "--left-right", "--count", &range]);
        (counts, merge.join().unwrap())
    });
    let counts = counts?;
    let mut counts = counts.split_whitespace().map(|n| n.parse().unwrap_or(0));
    Ok(Comparison {
        hash,
        ahead: counts.next().unwrap_or(0),
        behind: counts.next().unwrap_or(0),
        // The first record is the merged tree. An old Git without this command shows no preview.
        conflicts: merge
            .unwrap_or_default()
            .split_terminator('\0')
            .skip(1)
            .filter(|name| !name.is_empty())
            .map(str::to_owned)
            .collect(),
    })
}

pub fn merge(root: &Path, other: &str, squash: bool) -> R {
    let hash = commit_of(root, other)?;
    let name = other
        .trim_start_matches("refs/heads/")
        .trim_start_matches("refs/remotes/");
    // Conflict markers show what Git was called with, and a name says more than a hash.
    let from = match commit_of(root, name) {
        Ok(found) if found == hash => name,
        _ => &hash,
    };
    if !squash {
        let branch = status(root)?.branch;
        let message = format!("Merge branch '{name}' into {branch}");
        return with_submodules(root, || {
            let args = ["merge", "--no-edit", "-m", &message, from];
            settle(root, run_login(root, &args))
        });
    }
    if status(root)?.files.iter().any(|f| f.staged) {
        return Err(Code::Dirty.with("Commit, unstage or stash your staged files first."));
    }
    settle(root, run_login(root, &["merge", "--squash", from]))?;
    let after = status(root)?;
    if after.files.iter().any(|f| f.code == "Conflict") {
        return Ok(());
    }
    if !after.files.iter().any(|f| f.staged) {
        return Err("This branch has nothing new.".into());
    }
    run_login(root, &["commit", "-q", "--no-edit"]).map(drop)
}

pub fn rebase(root: &Path, onto: &str) -> R {
    let hash = commit_of(root, onto)?;
    with_submodules(root, || {
        settle(root, run_login(root, &["rebase", "--autostash", &hash]))
    })
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Worktree {
    pub path: PathBuf,
    pub branch: Option<String>,
    pub head: String,
    /// The first folder holds the repository itself.
    pub main: bool,
    pub locked: bool,
    pub missing: bool,
}

pub fn worktrees(root: &Path) -> R<Vec<Worktree>> {
    let list = run(root, &["worktree", "list", "--porcelain", "-z"])?;
    Ok(list
        .split("\0\0")
        .filter(|entry| !entry.is_empty())
        .enumerate()
        .map(|(i, entry)| {
            let find = |key: &str| {
                entry
                    .split('\0')
                    .find_map(|l| l.strip_prefix(key))
                    .map(str::trim)
            };
            let path = native(find("worktree ").unwrap_or_default());
            Worktree {
                missing: !path.exists(),
                path,
                branch: find("branch refs/heads/").map(Into::into),
                head: find("HEAD ").unwrap_or_default().into(),
                main: i == 0,
                locked: find("locked").is_some(),
            }
        })
        .collect())
}

pub fn add_worktree(root: &Path, path: &str, branch: &str, create: bool) -> R {
    if create {
        check_name(root, branch)?;
        let args = ["worktree", "add", "--no-track", "-b", branch, "--", path];
        return run_login(root, &args).map(drop);
    }
    run_login(
        root,
        &["worktree", "add", "--guess-remote", "--", path, branch],
    )
    .map(drop)
}

pub fn move_worktree(root: &Path, path: &str, to: &str) -> R {
    run_login(root, &["worktree", "move", "--", path, to]).map(drop)
}

pub fn remove_worktree(root: &Path, path: &str, force: bool) -> R {
    let mut args = vec!["worktree", "remove"];
    if force {
        args.push("--force");
    }
    args.extend(["--", path]);
    run_login(root, &args).map(drop).map_err(|e| {
        if e.contains("use --force") {
            Code::Dirty.with(&e)
        } else {
            e
        }
    })
}
