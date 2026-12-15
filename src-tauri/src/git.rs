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
}

#[derive(Serialize, Debug)]
pub struct Snapshot {
    branch: String,
    files: Vec<Change>,
}

const LIMIT: u64 = 2 * 1024 * 1024;

fn run(root: &Path, args: &[&str]) -> Result<String, String> {
    let mut command = Command::new("git");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command
        .current_dir(root)
        .args(["--no-optional-locks", "--literal-pathspecs"])
        .args(args)
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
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
        return Err(format!("Git {} failed in {}", args[0], root.display()));
    }
    String::from_utf8(bytes).map_err(|_| "Git returned non-UTF-8 data.".into())
}

pub fn root(folder: &Path) -> Result<PathBuf, String> {
    let path = run(folder, &["rev-parse", "--show-toplevel"])?;
    Ok(PathBuf::from(path.trim_end_matches(['\r', '\n'])))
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
    let branch = header
        .trim_start_matches("No commits yet on ")
        .split("...")
        .next()
        .unwrap()
        .to_string();
    let mut files = Vec::new();
    for record in records {
        if files.len() == 20000 {
            return Err("More than 20,000 changes. Narrow the working set to view changes.".into());
        }
        let status = record
            .get(..2)
            .ok_or("Invalid Git status")?
            .trim()
            .to_string();
        let name = record.get(3..).ok_or("Invalid Git path")?.to_string();
        files.push(Change { name, status });
    }
    Ok(Snapshot { branch, files })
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

pub fn preview(root: &Path, file: Option<String>, hash: Option<String>) -> Result<String, String> {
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
            if entry.strip_prefix("?? ").and_then(|s| s.strip_suffix('\0')) == Some(&name) {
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
            let base = match run(root, &["rev-parse", "--verify", "HEAD"]) {
                Ok(head) => head,
                Err(_) => run(root, &["hash-object", "-t", "tree", "--stdin"])?,
            };
            run(
                root,
                &[
                    "diff",
                    "--no-color",
                    "--no-ext-diff",
                    "--no-textconv",
                    "--no-renames",
                    base.trim(),
                    "--",
                    &name,
                ],
            )
        }
        _ => Err("Choose a file or commit".into()),
    }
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
        let patch = || preview(dir, Some(name.into()), None).unwrap();
        assert!(patch().contains("+hello"));
        run(dir, &["add", "--", name]).unwrap();
        assert_eq!(status(dir).unwrap().files[0].status, "A");
        assert!(patch().contains("+hello"));
        fs::write(dir.join(name), "x".repeat(LIMIT as usize)).unwrap();
        assert!(
            preview(dir, Some(name.into()), None)
                .unwrap_err()
                .contains("limit")
        );
    }

    #[test]
    fn rejects_invalid_selections() {
        let dir = Path::new(".");
        assert!(preview(dir, Some("../file".into()), None).is_err());
        assert!(preview(dir, None, Some("--all".into())).is_err());
        assert!(preview(dir, None, None).is_err());
    }
}
