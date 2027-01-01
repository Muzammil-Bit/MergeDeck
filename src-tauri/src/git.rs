use crate::{signin, task};
use serde::Serialize;
use std::{
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

pub type R<T = ()> = Result<T, String>;

/// Errors the interface answers with more than their text. They travel as "[code]" in front of it.
#[derive(Clone, Copy)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename = "ErrorCode", rename_all = "lowercase"))]
pub enum Code {
    /// The remote did not accept the sign-in.
    Auth,
    /// The remote has commits that are missing here.
    Behind,
    Cancelled,
    /// A worktree with changes that are not committed.
    Dirty,
    /// Files that are too large for most remotes.
    Heavy,
    Hook,
    /// Larger than the preview shows without asking.
    Large,
    /// A folder without a Git repository.
    Plain,
    /// The website needs a token.
    SignIn,
    Trash,
}

impl Code {
    pub const ALL: [Code; 10] = [
        Code::Auth,
        Code::Behind,
        Code::Cancelled,
        Code::Dirty,
        Code::Heavy,
        Code::Hook,
        Code::Large,
        Code::Plain,
        Code::SignIn,
        Code::Trash,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Code::Auth => "auth",
            Code::Behind => "behind",
            Code::Cancelled => "cancelled",
            Code::Dirty => "dirty",
            Code::Heavy => "heavy",
            Code::Hook => "hook",
            Code::Large => "large",
            Code::Plain => "plain",
            Code::SignIn => "signin",
            Code::Trash => "trash",
        }
    }

    pub fn with(self, text: &str) -> String {
        format!("[{}] {text}", self.name())
    }

    pub fn is(self, error: &str) -> bool {
        let rest = error.strip_prefix('[');
        rest.and_then(|e| e.strip_prefix(self.name()))
            .is_some_and(|e| e.starts_with("] "))
    }

    pub fn any(error: &str) -> bool {
        Self::ALL.iter().any(|code| code.is(error))
    }
}

#[derive(Serialize, Default, Clone)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Change {
    pub name: String,
    /// The old name of a renamed file.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub from: Option<String>,
    pub code: String,
    pub staged: bool,
    pub unstaged: bool,
    /// A submodule instead of a file.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(test, ts(optional, as = "Option<_>"))]
    pub sub: bool,
    /// Places that are still undecided in a file with conflicts. Missing when only a person can tell.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub conflicts: Option<usize>,
    /// The side of a conflict that does not have the file.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub lacking: Option<crate::conflict::Side>,
    /// Mode and content in the last commit and in the index, or the modes of both sides of a conflict.
    #[serde(skip)]
    pub modes: [String; 2],
    #[serde(skip)]
    pub blobs: [String; 2],
}

#[derive(Serialize, Default)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Snapshot {
    pub head: String,
    pub branch: String,
    pub detached: bool,
    pub files: Vec<Change>,
    pub unborn: bool,
    pub upstream: Option<String>,
    pub ahead: usize,
    pub behind: usize,
}

pub const LIMIT: u64 = 2 * 1024 * 1024;

#[cfg(test)]
thread_local! {
    /// Git processes started by this test, because their number says more than a slow machine's clock.
    pub static STARTED: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// How to run one Git command. The defaults suit a quick local read.
pub struct Options<'a> {
    pub input: Option<&'a [u8]>,
    pub env: Vec<(&'a str, String)>,
    pub limit: u64,
    /// Exit codes that are an answer and not a failure.
    pub accept: &'a [i32],
    /// Give Git the user's shell PATH and a way to ask for credentials.
    pub login: Login,
}

#[derive(Clone, Copy, PartialEq)]
pub enum Login {
    No,
    Ask,
    /// Background work never interrupts with a question.
    Silent,
}

impl Default for Options<'_> {
    fn default() -> Self {
        Self {
            input: None,
            env: vec![],
            limit: LIMIT,
            accept: &[],
            login: Login::No,
        }
    }
}

/// A program that opens no console window on Windows.
pub fn quiet(program: impl AsRef<std::ffi::OsStr>) -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    command
}

pub fn command(root: &Path, args: &[&str], login: Login) -> Command {
    #[cfg(test)]
    STARTED.set(STARTED.get() + 1);
    let mut command = quiet("git");
    command
        .current_dir(root)
        .arg("--no-optional-locks")
        // Stash passes patterns to other Git commands, and check-ignore refuses the option.
        .args((!matches!(args[0], "stash" | "check-ignore")).then_some("--literal-pathspecs"))
        .args(["-c", "core.quotePath=false"])
        // Zero means one worker per core. Git writes the files one by one otherwise.
        .args(
            ["-c", "checkout.workers=0"]
                .iter()
                .filter(|_| args[0] == "switch"),
        )
        .args(args)
        .env("LC_ALL", "C")
        .env("GIT_TERMINAL_PROMPT", "0");
    match login {
        // Reads never wait for the shell, but use its PATH as soon as it is known.
        Login::No => crate::shell::known_path(&mut command),
        _ => {
            crate::shell::own_path(&mut command);
            let ask = match login {
                Login::Ask => signin::Ask::Window,
                _ => signin::Ask::Silent,
            };
            signin::prepare(&mut command, ask);
        }
    }
    command
}

pub fn bytes(root: &Path, args: &[&str], options: Options) -> R<Vec<u8>> {
    if options.login == Login::No {
        return once(root, args, &options, None);
    }
    let attempt = signin::Attempt::new(options.login == Login::Silent);
    // The server refuses before anything changes, so these can start over.
    let repeats = || match args[0] {
        "fetch" | "pull" | "push" => true,
        // With the repository in place, only a submodule was refused.
        "clone" => !Path::new(args[args.len() - 1]).join(".git").exists(),
        _ => false,
    };
    loop {
        match once(root, args, &options, Some(&attempt)) {
            Err(e) if attempt.refused(&e) && repeats() => {}
            Err(e) if !Code::any(&e) => {
                return Err(match attempt.dismissed() {
                    Some(place) => format!("You cancelled the sign-in to {place}."),
                    None => e,
                });
            }
            result => return result,
        }
    }
}

fn once(
    root: &Path,
    args: &[&str],
    options: &Options,
    attempt: Option<&signin::Attempt>,
) -> R<Vec<u8>> {
    use std::io::{Seek, Write};
    // Files instead of pipes, so neither side can block the other.
    let mut errors = tempfile::tempfile().map_err(|e| e.to_string())?;
    let input = match options.input {
        None => Stdio::null(),
        Some(text) => {
            let mut file = tempfile::tempfile().map_err(|e| e.to_string())?;
            file.write_all(text)
                .and_then(|_| file.rewind())
                .map_err(|e| e.to_string())?;
            file.into()
        }
    };
    let task = (options.login != Login::No).then(task::current).flatten();
    let mut command = command(root, args, options.login);
    if let Some(attempt) = attempt {
        attempt.prepare(&mut command);
        let urls = match args[0] {
            "clone" => args.iter().rev().nth(1).map(|url| vec![(*url).into()]),
            "fetch" | "pull" | "push" => crate::setup::remotes(root)
                .ok()
                .map(|remotes| remotes.into_iter().map(|r| r.url).collect()),
            _ => None,
        };
        crate::hosting::lend(&mut command, &urls.unwrap_or_default());
    }
    let mut child = command
        .envs(options.env.iter().map(|(key, value)| (key, value)))
        .stdin(input)
        .stdout(Stdio::piped())
        .stderr(match task {
            Some(_) => Stdio::piped(),
            None => errors.try_clone().map_err(|e| e.to_string())?.into(),
        })
        .spawn()
        .map_err(|e| format!("Cannot start Git in {} ({e})", root.display()))?;
    let follow = task.as_ref().map(|task| {
        task.started(child.id());
        let (task, pipe, copy) = (task.clone(), child.stderr.take(), errors.try_clone());
        std::thread::spawn(move || task.follow(pipe.unwrap(), copy.ok()))
    });
    let mut output = Vec::new();
    let read = child
        .stdout
        .take()
        .unwrap()
        .take(options.limit + 1)
        .read_to_end(&mut output);
    let full = read.is_err() || output.len() as u64 > options.limit;
    if full {
        let _ = child.kill();
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    if let (Some(task), Some(follow)) = (&task, follow) {
        task.finished();
        // Something Git left running may keep the pipe open, so do not wait for its end.
        for _ in 0..40 {
            if follow.is_finished() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(3));
        }
        if task.cancelled() {
            return Err(cancelled());
        }
    }
    if full {
        return Err(too_large());
    }
    if status.success() || status.code().is_some_and(|c| options.accept.contains(&c)) {
        return Ok(output);
    }
    let mut message = Vec::new();
    let _ = errors.rewind();
    let _ = errors.take(65536).read_to_end(&mut message);
    // Some commands, such as merge and commit, explain themselves on standard output.
    if message.trim_ascii().is_empty() {
        message = output;
        message.truncate(65536);
    }
    Err(match explain(&String::from_utf8_lossy(&message)) {
        text if text.is_empty() => format!("Git {} failed in {}", args[0], root.display()),
        text => text,
    })
}

// Git's own words, without the advice about commands to type and the progress counters.
fn explain(text: &str) -> String {
    let lines: Vec<_> = text
        .lines()
        .map(|line| line.rsplit('\r').next().unwrap_or(line).trim_end())
        .filter(|line| !line.starts_with("hint:") && !line.starts_with("Updating files:"))
        .map(|line| {
            line.strip_prefix("fatal: ")
                .or_else(|| line.strip_prefix("error: "))
                .unwrap_or(line)
        })
        .collect();
    lines.join("\n").trim().into()
}

pub fn too_large() -> String {
    Code::Large.with("This is larger than the preview limit.")
}

pub fn cancelled() -> String {
    Code::Cancelled.with("Cancelled")
}

pub fn run_with(root: &Path, args: &[&str], options: Options) -> R<String> {
    let output = bytes(root, args, options)?;
    Ok(match String::from_utf8(output) {
        Ok(text) => text,
        Err(e) => String::from_utf8_lossy(e.as_bytes()).into_owned(),
    })
}

pub fn run(root: &Path, args: &[&str]) -> R<String> {
    run_with(root, args, Options::default())
}

/// For commands that start hooks or filters, which expect the user's own PATH.
pub fn run_login(root: &Path, args: &[&str]) -> R<String> {
    let options = Options {
        login: Login::Ask,
        ..Options::default()
    };
    run_with(root, args, options)
}

/// Passes a list of files on standard input, so its length has no limit.
pub fn run_files(root: &Path, args: &[&str], files: &[String]) -> R<String> {
    let mut args = args.to_vec();
    args.extend(["--pathspec-from-file=-", "--pathspec-file-nul"]);
    let input = files.join("\0");
    let options = Options {
        input: Some(input.as_bytes()),
        login: Login::Ask,
        ..Options::default()
    };
    run_with(root, &args, options)
}

/// The way the system writes a path. Git uses forward slashes, also on Windows.
pub fn native(path: impl AsRef<Path>) -> PathBuf {
    path.as_ref().components().collect()
}

pub fn root(folder: &Path) -> R<PathBuf> {
    let path = run(folder, &["rev-parse", "--show-toplevel"]).map_err(|e| {
        if e.contains("not a git repository") {
            Code::Plain.with("Choose a folder inside an existing Git repository.")
        } else {
            e
        }
    })?;
    Ok(native(path.trim_end_matches(['\r', '\n'])))
}

/// The folders with this worktree's state and with the shared repository, without starting Git.
pub fn dirs(root: &Path) -> (PathBuf, PathBuf) {
    let dot = root.join(".git");
    let own = std::fs::read_to_string(&dot)
        .ok()
        .and_then(|text| Some(root.join(text.strip_prefix("gitdir:")?.trim())))
        .unwrap_or(dot);
    let common = std::fs::read_to_string(own.join("commondir"))
        .map(|text| own.join(text.trim()))
        .unwrap_or_else(|_| own.clone());
    (own, common)
}

pub fn status(root: &Path) -> R<Snapshot> {
    read_status(root, &[])
}

/// The same reading for a few files only.
pub fn status_of(root: &Path, files: &[&str]) -> R<Snapshot> {
    read_status(root, files)
}

fn read_status(root: &Path, files: &[&str]) -> R<Snapshot> {
    let mut args = vec![
        "status",
        "--porcelain=v2",
        "-z",
        "--branch",
        "--renames",
        "-uall",
    ];
    if !files.is_empty() {
        args.extend(["--no-ahead-behind", "--"]);
        args.extend(files);
    }
    let options = Options {
        limit: 16 * LIMIT,
        ..Options::default()
    };
    let output = run_with(root, &args, options)?;
    let mut result = Snapshot::default();
    let mut records = output.split_terminator('\0');
    let mut gone = true;
    while let Some(record) = records.next() {
        let (kind, rest) = record.split_once(' ').ok_or("Invalid Git status")?;
        if kind == "#" {
            let (key, value) = rest.split_once(' ').ok_or("Invalid Git status")?;
            match key {
                "branch.oid" if value == "(initial)" => result.unborn = true,
                "branch.oid" => result.head = value.into(),
                "branch.head" if value == "(detached)" => {
                    result.detached = true;
                    result.branch = format!("Commit {}", &result.head[..7]);
                }
                "branch.head" => result.branch = value.into(),
                "branch.upstream" => result.upstream = Some(value.into()),
                "branch.ab" => {
                    gone = false;
                    let mut counts = value.split(' ').map(|n| n[1..].parse().unwrap_or_default());
                    result.ahead = counts.next().unwrap_or_default();
                    result.behind = counts.next().unwrap_or_default();
                }
                _ => {}
            }
            continue;
        }
        if result.files.len() == 20000 {
            return Err("More than 20,000 changes. Narrow the working set to view changes.".into());
        }
        let mut change = Change::default();
        // The number of fields before the path depends on the kind of record.
        let fields = match kind {
            "?" => {
                // Removed from the index while the file is still there.
                if let Some(old) = result.files.iter_mut().rev().find(|f| f.name == rest) {
                    old.unstaged = true;
                    continue;
                }
                change.name = rest.into();
                change.code = "?".into();
                change.unstaged = true;
                result.files.push(change);
                continue;
            }
            "1" => 8,
            "2" => 9,
            "u" => 10,
            _ => continue,
        };
        let parts: Vec<_> = rest.splitn(fields, ' ').collect();
        change.name = (*parts.last().ok_or("Invalid Git path")?).into();
        change.sub = parts[1].starts_with('S');
        if kind == "u" {
            change.code = "Conflict".into();
            change.unstaged = true;
            change.modes = [parts[3].into(), parts[4].into()];
            result.files.push(change);
            continue;
        }
        let (index, work) = parts[0].split_at_checked(1).ok_or("Invalid Git status")?;
        change.staged = index != ".";
        change.unstaged = work != ".";
        change.code = match (index, work) {
            (_, "D") | ("D", _) => "D",
            ("." | "M", "." | "M") => "M",
            ("." | "M", other) => other,
            (other, _) => other,
        }
        .into();
        change.modes = [parts[2].into(), parts[3].into()];
        change.blobs = [parts[5].into(), parts[6].into()];
        if kind == "2" {
            change.from = records.next().map(Into::into);
        }
        result.files.push(change);
    }
    if gone && files.is_empty() {
        result.upstream = None;
    }
    Ok(result)
}
