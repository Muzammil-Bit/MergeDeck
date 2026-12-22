use serde::Serialize;
use std::{
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

#[derive(Serialize, Debug)]
pub struct Change {
    name: String,
    status: String,
    staged: bool,
}

#[derive(Serialize, Debug)]
pub struct Snapshot {
    branch: String,
    files: Vec<Change>,
    count: usize,
    unborn: bool,
    upstream: Option<String>,
    ahead: usize,
    behind: usize,
}

/// Why one repository cannot take part in a branch change.
#[derive(Serialize, Debug)]
pub struct Blocked {
    pub id: usize,
    pub reason: String,
}

const LIMIT: u64 = 2 * 1024 * 1024;

fn run(root: &Path, args: &[&str]) -> Result<String, String> {
    run_input(root, args, Stdio::null())
}

fn run_input(root: &Path, args: &[&str], input: Stdio) -> Result<String, String> {
    let mut command = Command::new("git");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let writing = matches!(
        args[0],
        "add" | "reset" | "commit" | "switch" | "fetch" | "pull" | "push" | "apply" | "branch"
    );
    let errors = writing
        .then(tempfile::tempfile)
        .transpose()
        .map_err(|e| e.to_string())?;
    let stderr = match &errors {
        Some(file) => Stdio::from(file.try_clone().map_err(|e| e.to_string())?),
        None => Stdio::null(),
    };
    let mut child = command
        .current_dir(root)
        .args(["--no-optional-locks", "--literal-pathspecs"])
        .args(args)
        .env("LC_ALL", "C")
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(input)
        .stdout(Stdio::piped())
        .stderr(stderr)
        .spawn()
        .map_err(|e| format!("Cannot start Git in {} ({e})", root.display()))?;
    let mut bytes = Vec::new();
    let read = child
        .stdout
        .take()
        .unwrap()
        .take(LIMIT + 1)
        .read_to_end(&mut bytes);
    if read.is_err() || bytes.len() as u64 > LIMIT {
        let _ = child.kill();
        let _ = child.wait();
        return Err("Cannot read Git output within the 2 MiB preview limit.".into());
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    if !(status.success() || args.get(1) == Some(&"--no-index") && status.code() == Some(1)) {
        if let Some(mut file) = errors {
            use std::io::Seek;
            let mut message = String::new();
            let _ = file.rewind();
            let _ = file.take(4096).read_to_string(&mut message);
            if !message.trim().is_empty() {
                return Err(message.trim().into());
            }
        }
        return Err(format!("Git {} failed in {}", args[0], root.display()));
    }
    String::from_utf8(bytes).map_err(|_| "Git returned non-UTF-8 data.".into())
}

pub fn root(folder: &Path) -> Result<PathBuf, String> {
    let path = run(folder, &["rev-parse", "--show-toplevel"])?;
    Ok(PathBuf::from(path.trim_end_matches(['\r', '\n'])))
}

pub fn git_dir(root: &Path) -> Result<PathBuf, String> {
    Ok(PathBuf::from(
        run(root, &["rev-parse", "--absolute-git-dir"])?.trim_end(),
    ))
}

pub fn status(root: &Path) -> Result<Snapshot, String> {
    let output = run(
        root,
        &[
            "status",
            "--porcelain=v1",
            "-z",
            "--branch",
            "--no-renames",
            "-uall",
        ],
    )?;
    let mut records = output.split_terminator('\0');
    let header = records
        .next()
        .and_then(|h| h.strip_prefix("## "))
        .ok_or("Missing Git branch")?;
    // For example "main...origin/main [ahead 1, behind 2]".
    let (branch, tracking) = header
        .trim_start_matches("No commits yet on ")
        .split_once("...")
        .unwrap_or((header.trim_start_matches("No commits yet on "), ""));
    let branch = branch.to_string();
    let (upstream, counts) = tracking.split_once(" [").unwrap_or((tracking, ""));
    let gone = counts == "gone]";
    let distance = |label: &str| {
        counts
            .trim_end_matches(']')
            .split(", ")
            .find_map(|part| part.strip_prefix(label)?.trim().parse().ok())
            .unwrap_or(0)
    };
    let (ahead, behind) = (distance("ahead"), distance("behind"));
    let upstream = (!upstream.is_empty() && !gone).then(|| upstream.to_string());
    let mut files = Vec::new();
    let mut count = 0;
    for record in records {
        count += 1;
        if count > 20000 {
            return Err("More than 20,000 changes. Narrow the working set to view changes.".into());
        }
        let xy = record.get(..2).ok_or("Invalid Git status")?;
        let name = record.get(3..).ok_or("Invalid Git path")?;
        if matches!(xy, "DD" | "AU" | "UD" | "UA" | "DU" | "AA" | "UU") {
            files.push(Change {
                name: name.into(),
                status: "Conflict".into(),
                staged: false,
            });
            continue;
        }
        for (i, code) in xy.chars().enumerate() {
            if code != ' ' && !(i == 0 && code == '?') {
                files.push(Change {
                    name: name.into(),
                    status: code.to_string(),
                    staged: i == 0,
                });
            }
        }
    }
    Ok(Snapshot {
        branch,
        files,
        count,
        unborn: header.starts_with("No commits yet on "),
        upstream,
        ahead,
        behind,
    })
}

pub fn branches(root: &Path) -> Result<Vec<String>, String> {
    Ok(run(
        root,
        &[
            "for-each-ref",
            "--sort=-committerdate",
            "--format=%(refname:strip=2)",
            "refs/heads/",
        ],
    )?
    .lines()
    .map(str::to_owned)
    .collect())
}

fn head(root: &Path) -> Option<String> {
    let name = run(root, &["symbolic-ref", "-q", "--short", "HEAD"]).ok()?;
    Some(name.trim_end().to_owned())
}

fn switch(root: &Path, branch: &str) -> Result<(), String> {
    run(
        root,
        &[
            "switch",
            "--no-guess",
            "--no-overwrite-ignore",
            "--",
            branch,
        ],
    )?;
    Ok(())
}

// A dry run of the checkout, so a group of repositories can be checked before any of them moves.
fn can_switch(root: &Path, branch: &str, create: bool) -> Result<(), String> {
    let exists = branches(root)?.iter().any(|name| name == branch);
    if create {
        if exists {
            return Err("This branch already exists.".into());
        }
        if branch.starts_with('-') || run(root, &["check-ref-format", "--branch", branch]).is_err()
        {
            return Err("Git does not allow this branch name.".into());
        }
        return Ok(());
    }
    if !exists {
        return Err("That local branch no longer exists.".into());
    }
    let snapshot = status(root)?;
    if snapshot.branch == branch || snapshot.unborn {
        return Ok(());
    }
    if snapshot.files.iter().any(|f| f.status == "Conflict") {
        return Err("Resolve the merge conflicts first.".into());
    }
    // Timestamps alone must not make a clean file look changed. This fails when files did change.
    let _ = run(root, &["update-index", "-q", "--refresh"]);
    let target = format!("refs/heads/{branch}");
    run(root, &["read-tree", "-n", "-m", "-u", "HEAD", &target])
        .map(|_| ())
        .map_err(|_| "Uncommitted changes would be overwritten. Commit them first.".into())
}

/// Moves every repository to the branch, or none of them.
pub fn switch_branches(
    repos: &[(usize, PathBuf)],
    branch: &str,
    create: bool,
) -> Result<(), Vec<Blocked>> {
    let blocked: Vec<_> = repos
        .iter()
        .filter_map(|(id, root)| {
            let reason = can_switch(root, branch, create).err()?;
            Some(Blocked { id: *id, reason })
        })
        .collect();
    if !blocked.is_empty() {
        return Err(blocked);
    }
    let mut moved: Vec<(&PathBuf, Option<String>, String)> = vec![];
    for (id, root) in repos {
        let before = head(root);
        if before.as_deref() == Some(branch) {
            continue;
        }
        let commit = run(root, &["rev-parse", "-q", "--verify", "HEAD"]).unwrap_or_default();
        let result = if create {
            run(root, &["switch", "--no-track", "-c", branch]).map(|_| ())
        } else {
            switch(root, branch)
        };
        let Err(reason) = result else {
            moved.push((root, before, commit.trim_end().into()));
            continue;
        };
        let mut blocked = vec![Blocked { id: *id, reason }];
        for (root, before, commit) in moved.into_iter().rev() {
            let back = match &before {
                Some(name) => switch(root, name),
                None => run(root, &["switch", "--detach", &commit]).map(|_| ()),
            };
            // The new branch has no commits of its own yet.
            let back = back.and_then(|_| match create && !commit.is_empty() {
                true => run(root, &["branch", "-q", "-D", "--", branch]).map(|_| ()),
                false => Ok(()),
            });
            if let Err(reason) = back {
                let id = repos.iter().find(|(_, r)| r == root).unwrap().0;
                let reason = format!("Could not return to the previous branch: {reason}");
                blocked.push(Blocked { id, reason });
            }
        }
        return Err(blocked);
    }
    Ok(())
}

pub fn stage_all(root: &Path, staged: bool) -> Result<(), String> {
    if status(root)?.files.iter().any(|f| f.status == "Conflict") {
        return Err("Resolve the merge conflicts first.".into());
    }
    if staged {
        run(root, &["add", "--all"])?;
    } else {
        run(root, &["reset", "-q"])?;
    }
    Ok(())
}

pub fn remotes(root: &Path) -> Result<Vec<String>, String> {
    Ok(run(root, &["remote"])?.lines().map(str::to_owned).collect())
}

pub fn sync_remote(root: &Path, action: &str, remote: &str, branch: &str) -> Result<(), String> {
    if remote.starts_with('-') || !remotes(root)?.iter().any(|name| name == remote) {
        return Err("Select a configured remote.".into());
    }
    if action == "fetch" {
        run(root, &["fetch", "--no-recurse-submodules", "--", remote])?;
        return Ok(());
    }
    let local = format!("refs/heads/{branch}");
    if !run(root, &["symbolic-ref", "-q", "HEAD"]).is_ok_and(|head| head.trim_end() == local) {
        return Err("The active branch changed. Review the destination and try again.".into());
    }
    match action {
        "pull" => run(
            root,
            &[
                "pull",
                "--ff-only",
                "--no-rebase",
                "--no-autostash",
                "--no-recurse-submodules",
                "--",
                remote,
                &local,
            ],
        )?,
        // Publishing also makes the branch track its new remote copy.
        "push" | "publish" => run(
            root,
            &[
                "push",
                if action == "publish" {
                    "--set-upstream"
                } else {
                    "--no-follow-tags"
                },
                "--no-follow-tags",
                "--recurse-submodules=no",
                "--",
                remote,
                &format!("{local}:{local}"),
            ],
        )?,
        _ => return Err("Unknown remote operation.".into()),
    };
    Ok(())
}

pub fn stage(root: &Path, file: &str, staged: bool) -> Result<(), String> {
    let snapshot = status(root)?;
    if !snapshot
        .files
        .iter()
        .any(|f| f.name == file && f.staged != staged && f.status != "Conflict")
    {
        return Err("File status changed or conflicted. Refresh and review the changes.".into());
    }
    if staged {
        run(root, &["add", "--", file])?;
    } else {
        run(root, &["reset", "-q", "--", file])?;
    }
    Ok(())
}

pub fn commit(root: &Path, message: &str, expected: &[String]) -> Result<(), String> {
    if message.trim().is_empty() || expected.is_empty() {
        return Err("Stage a file and enter a summary.".into());
    }
    let current = status(root)?;
    if current.files.iter().any(|f| f.status == "Conflict")
        || !current
            .files
            .iter()
            .filter(|f| f.staged)
            .map(|f| &f.name)
            .eq(expected)
    {
        return Err("Staged files changed or conflicted. Review the index and try again.".into());
    }
    run(root, &["commit", "-q", "-m", message.trim()])?;
    Ok(())
}

#[derive(Serialize)]
pub struct Commit {
    hash: String,
    title: String,
    time: String,
}

pub fn history(root: &Path) -> Result<Vec<Commit>, String> {
    let log = run(
        root,
        &[
            "log",
            "-60",
            "--no-show-signature",
            "--format=%H%x00%ar%x00%s",
        ],
    )?;
    log.lines()
        .map(|line| {
            let mut fields = line.splitn(3, '\0');
            Ok(Commit {
                hash: fields.next().ok_or("Missing commit")?.into(),
                time: fields.next().ok_or("Missing date")?.into(),
                title: fields.next().ok_or("Missing subject")?.into(),
            })
        })
        .collect()
}

pub fn preview(
    root: &Path,
    file: Option<String>,
    hash: Option<String>,
    staged: bool,
) -> Result<String, String> {
    match (file, hash) {
        (None, Some(id))
            if matches!(id.len(), 40 | 64) && id.bytes().all(|b| b.is_ascii_hexdigit()) =>
        {
            run(
                root,
                &[
                    "show",
                    "--format=",
                    "--no-color",
                    "--no-ext-diff",
                    "--no-textconv",
                    &id,
                    "--",
                ],
            )
        }
        (Some(name), None) => {
            if name.is_empty()
                || !Path::new(&name)
                    .components()
                    .all(|c| matches!(c, std::path::Component::Normal(_)))
            {
                return Err("Invalid file path".into());
            }
            let entry = run(
                root,
                &[
                    "status",
                    "--porcelain=v1",
                    "-z",
                    "--no-renames",
                    "-uall",
                    "--",
                    &name,
                ],
            )?;
            if !staged
                && entry.strip_prefix("?? ").and_then(|s| s.strip_suffix('\0')) == Some(&name)
            {
                return run(
                    root,
                    &[
                        "diff",
                        "--no-index",
                        "--no-color",
                        "--no-ext-diff",
                        "--no-textconv",
                        "--",
                        "/dev/null",
                        &name,
                    ],
                );
            }
            if entry.is_empty() {
                return Err("File changed. Refresh the repository.".into());
            }
            let mut args = vec![
                "diff",
                "--src-prefix=a/",
                "--dst-prefix=b/",
                "--unified=3",
                "--no-color",
                "--no-ext-diff",
                "--no-textconv",
                "--no-renames",
            ];
            if staged {
                args.push("--cached");
            }
            args.extend(["--", &name]);
            run(root, &args)
        }
        _ => Err("Choose a file or commit".into()),
    }
}

// Rebuild the patch from Git. The renderer only identifies a displayed hunk.
pub fn apply_hunk(root: &Path, file: &str, staged: bool, expected: &str) -> Result<(), String> {
    use std::io::{Seek, Write};
    let current = status(root)?;
    if !current
        .files
        .iter()
        .any(|f| f.name == file && f.staged == staged && f.status == "M")
    {
        return Err("This file changed. Review its current diff.".into());
    }
    let patch = preview(root, Some(file.into()), None, staged)?;
    let stale = "This hunk changed. Review its current diff.";
    if patch.contains("\ndiff --git ") {
        return Err(stale.into());
    }
    let first = patch.find("\n@@ ").ok_or(stale)? + 1;
    let header = &patch[..first];
    let names = header.find("\n--- ").ok_or(stale)? + 1;
    if !header[names..].contains("\n+++ ") {
        return Err(stale.into());
    }
    let start = patch[first..]
        .match_indices("@@ ")
        .map(|(i, _)| first + i)
        .filter(|&i| patch.as_bytes()[i - 1] == b'\n')
        .find(|&i| {
            let rest = &patch[i..];
            let end = rest.find("\n@@ ").map_or(rest.len(), |j| j + 1);
            &rest[..end] == expected
        })
        .ok_or(stale)?;
    // Omit index and mode headers so a mode change remains independent.
    let mut input = tempfile::tempfile().map_err(|e| e.to_string())?;
    input
        .write_all(&header.as_bytes()[names..])
        .and_then(|_| input.write_all(&patch.as_bytes()[start..start + expected.len()]))
        .and_then(|_| input.rewind())
        .map_err(|e| e.to_string())?;
    let mut args = vec!["apply", "--cached", "--whitespace=nowarn"];
    if staged {
        args.push("--reverse");
    }
    args.push("-");
    run_input(root, &args, input.into())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn reads_untracked_and_staged_files_before_first_commit() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        run(dir, &["init", "-q"]).unwrap();
        let name = "file [1] with spaces.txt";
        fs::write(dir.join(name), "hello\n").unwrap();
        assert_eq!(
            root(dir).unwrap().canonicalize().unwrap(),
            dir.canonicalize().unwrap()
        );
        assert_eq!(status(dir).unwrap().files[0].name, name);
        let patch = |staged| preview(dir, Some(name.into()), None, staged).unwrap();
        assert!(patch(false).contains("+hello"));
        run(dir, &["add", "--", name]).unwrap();
        assert_eq!(status(dir).unwrap().files[0].status, "A");
        assert!(patch(true).contains("+hello"));
        fs::write(dir.join(name), "x".repeat(LIMIT as usize)).unwrap();
        assert!(
            preview(dir, Some(name.into()), None, false)
                .unwrap_err()
                .contains("limit")
        );
    }

    fn fixture() -> tempfile::TempDir {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        run(dir, &["init", "-q"]).unwrap();
        for (key, value) in [
            ("user.name", "Test"),
            ("user.email", "test@example.invalid"),
            ("commit.gpgsign", "false"),
            ("core.hooksPath", "disabled-hooks"),
        ] {
            run(dir, &["config", key, value]).unwrap();
        }
        temp
    }

    #[test]
    fn switches_only_to_existing_local_branches() {
        let temp = fixture();
        let dir = temp.path();
        run(dir, &["commit", "--allow-empty", "-qm", "base"]).unwrap();
        let name = branches(dir).unwrap().remove(0);
        run(dir, &["switch", "--detach", "-q"]).unwrap();
        let only = [(0, dir.to_owned())];
        assert!(switch_branches(&only, "--force", false).is_err());
        assert!(switch_branches(&only, "--force", true).is_err());
        assert!(switch_branches(&only, "missing", false).is_err());
        assert!(switch_branches(&only, "bad..name", true).is_err());
        assert!(switch_branches(&only, &name, true).is_err());
        switch_branches(&only, &name, false).unwrap();
        assert_eq!(status(dir).unwrap().branch, name);
    }

    #[test]
    fn switches_a_group_together_or_not_at_all() {
        let (one, two) = (fixture(), fixture());
        let repos = [(4, one.path().to_owned()), (7, two.path().to_owned())];
        for (_, dir) in &repos {
            fs::write(dir.join("file"), "main\n").unwrap();
            run(dir, &["add", "file"]).unwrap();
            run(dir, &["commit", "-qm", "base"]).unwrap();
            run(dir, &["branch", "-M", "main"]).unwrap();
        }
        let on = || repos.each_ref().map(|(_, dir)| status(dir).unwrap().branch);
        switch_branches(&repos, "topic", true).unwrap();
        assert_eq!(on(), ["topic", "topic"]);
        for (_, dir) in &repos {
            fs::write(dir.join("file"), "topic\n").unwrap();
            run(dir, &["commit", "-qam", "topic"]).unwrap();
        }
        // Unrelated local work travels along. Work that would be lost blocks everyone.
        fs::write(one.path().join("notes"), "keep\n").unwrap();
        switch_branches(&repos, "main", false).unwrap();
        assert_eq!(on(), ["main", "main"]);
        fs::write(two.path().join("file"), "unsaved\n").unwrap();
        let blocked = switch_branches(&repos, "topic", false).unwrap_err();
        assert_eq!(blocked.iter().map(|b| b.id).collect::<Vec<_>>(), [7]);
        assert_eq!(on(), ["main", "main"]);
        assert_eq!(
            fs::read_to_string(two.path().join("file")).unwrap(),
            "unsaved\n"
        );
        run(two.path(), &["reset", "-q", "--hard"]).unwrap();

        // The dry run cannot foresee a lock, so the first repository has to move back.
        let lock = two.path().join(".git/HEAD.lock");
        fs::write(&lock, "").unwrap();
        assert_eq!(
            switch_branches(&repos, "topic", false).unwrap_err()[0].id,
            7
        );
        assert_eq!(on(), ["main", "main"]);
        assert!(switch_branches(&repos, "fresh", true).is_err());
        assert_eq!(on(), ["main", "main"]);
        assert!(!branches(one.path()).unwrap().contains(&"fresh".into()));
        assert!(one.path().join("notes").exists());
    }

    #[test]
    fn stages_everything_and_reports_distance_to_upstream() {
        let temp = fixture();
        let dir = temp.path();
        for name in ["a", "b"] {
            fs::write(dir.join(name), "x\n").unwrap();
        }
        stage_all(dir, true).unwrap();
        assert!(status(dir).unwrap().files.iter().all(|f| f.staged));
        stage_all(dir, false).unwrap();
        assert!(status(dir).unwrap().files.iter().all(|f| !f.staged));
        stage_all(dir, true).unwrap();
        commit(dir, "base", &["a".into(), "b".into()]).unwrap();
        let name = status(dir).unwrap().branch;
        assert_eq!(status(dir).unwrap().upstream, None);
        let remote = tempfile::tempdir().unwrap();
        let origin = remote.path().to_str().unwrap();
        run(dir, &["clone", "--bare", "-q", ".", origin]).unwrap();
        run(dir, &["remote", "add", "origin", origin]).unwrap();
        sync_remote(dir, "publish", "origin", &name).unwrap();
        let tracking = || {
            let s = status(dir).unwrap();
            (s.upstream, s.ahead, s.behind)
        };
        let upstream = Some(format!("origin/{name}"));
        assert_eq!(tracking(), (upstream.clone(), 0, 0));
        run(dir, &["commit", "--allow-empty", "-qm", "one"]).unwrap();
        assert_eq!(tracking(), (upstream.clone(), 1, 0));
        sync_remote(dir, "push", "origin", &name).unwrap();
        run(dir, &["reset", "-q", "--hard", "HEAD~1"]).unwrap();
        run(dir, &["commit", "--allow-empty", "-qm", "two"]).unwrap();
        assert_eq!(tracking(), (upstream, 1, 1));
    }

    #[test]
    fn stages_and_commits_only_the_reviewed_index() {
        let temp = fixture();
        let dir = temp.path();
        let path = "-file [1]";
        fs::write(dir.join(path), "first\n").unwrap();
        stage(dir, path, true).unwrap();
        stage(dir, path, false).unwrap();
        assert!(!status(dir).unwrap().files[0].staged);
        stage(dir, path, true).unwrap();
        fs::write(dir.join(path), "second\n").unwrap();
        assert_eq!(status(dir).unwrap().files.len(), 2);
        assert!(
            preview(dir, Some(path.into()), None, true)
                .unwrap()
                .contains("+first")
        );
        assert!(
            preview(dir, Some(path.into()), None, false)
                .unwrap()
                .contains("+second")
        );
        assert!(commit(dir, "wrong", &["other".into()]).is_err());
        commit(dir, "initial", &[path.into()]).unwrap();
        assert_eq!(history(dir).unwrap()[0].title, "initial");
        assert_eq!(run(dir, &["show", "HEAD:-file [1]"]).unwrap(), "first\n");
        assert!(!status(dir).unwrap().files[0].staged);
        fs::remove_file(dir.join(path)).unwrap();
        stage(dir, path, true).unwrap();
        stage(dir, path, false).unwrap();
        assert!(!dir.join(path).exists());
    }

    #[test]
    fn syncs_with_local_remote_and_rejects_divergence() {
        let temp = fixture();
        let repo = temp.path();
        run(repo, &["commit", "--allow-empty", "-qm", "initial"]).unwrap();
        let name = status(repo).unwrap().branch;
        let remote = tempfile::tempdir().unwrap();
        let origin = remote.path().to_str().unwrap();
        run(repo, &["clone", "--bare", "-q", ".", origin]).unwrap();
        run(repo, &["remote", "add", "test", origin]).unwrap();
        assert!(sync_remote(repo, "push", "unknown", &name).is_err());
        assert!(sync_remote(repo, "push", "test", "other").is_err());
        run(repo, &["commit", "--allow-empty", "-qm", "local"]).unwrap();
        sync_remote(repo, "push", "test", &name).unwrap();
        assert_eq!(history(remote.path()).unwrap()[0].title, "local");
        let advance = |title: &str| {
            let next = run(
                remote.path(),
                &[
                    "-c",
                    "user.name=Test",
                    "-c",
                    "user.email=test@example.invalid",
                    "commit-tree",
                    "HEAD^{tree}",
                    "-p",
                    "HEAD",
                    "-m",
                    title,
                ],
            )
            .unwrap();
            run(remote.path(), &["update-ref", "HEAD", next.trim()]).unwrap();
        };
        advance("incoming");
        sync_remote(repo, "fetch", "test", &name).unwrap();
        assert_eq!(history(repo).unwrap()[0].title, "local");
        sync_remote(repo, "pull", "test", &name).unwrap();
        assert_eq!(history(repo).unwrap()[0].title, "incoming");
        advance("upstream");
        run(repo, &["commit", "--allow-empty", "-qm", "diverged"]).unwrap();
        assert!(sync_remote(repo, "pull", "test", &name).is_err());
        assert!(sync_remote(repo, "push", "test", &name).is_err());
        assert_eq!(history(repo).unwrap()[0].title, "diverged");
        assert_eq!(history(remote.path()).unwrap()[0].title, "upstream");
    }

    #[test]
    fn applies_only_the_selected_hunk_and_rejects_outdated_text() {
        let temp = fixture();
        let root = temp.path();
        let file = "two changes.txt";
        let original = (0..30).map(|i| format!("row {i}\n")).collect::<String>();
        fs::write(root.join(file), &original).unwrap();
        stage(root, file, true).unwrap();
        commit(root, "base", &[file.into()]).unwrap();
        let modified = original
            .replace("row 1\n", "first\n")
            .replace("row 27\n", "last\n");
        fs::write(root.join(file), &modified).unwrap();
        let diff = |staged| preview(root, Some(file.into()), None, staged).unwrap();
        let patch = diff(false);
        let second = &patch[patch.rfind("\n@@ ").unwrap() + 1..];
        assert!(apply_hunk(root, file, false, &second.replace("+last", "+changed")).is_err());
        apply_hunk(root, file, false, second).unwrap();
        assert!(diff(true).contains("+last"));
        assert!(!diff(true).contains("+first"));
        assert!(diff(false).contains("+first"));
        assert!(apply_hunk(root, file, false, second).is_err());
        let staged = diff(true);
        apply_hunk(
            root,
            file,
            true,
            &staged[staged.find("\n@@ ").unwrap() + 1..],
        )
        .unwrap();
        assert!(diff(true).is_empty());
        assert_eq!(fs::read_to_string(root.join(file)).unwrap(), modified);
    }

    #[test]
    fn rejects_invalid_selections() {
        let dir = Path::new(".");
        assert!(preview(dir, Some("../file".into()), None, false).is_err());
        assert!(preview(dir, None, Some("--all".into()), false).is_err());
        assert!(preview(dir, None, None, false).is_err());
    }
}
