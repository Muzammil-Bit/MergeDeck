//! Creating and cloning repositories, and their configuration.
use crate::git::{Login, Options, R, dirs, run, run_login, run_with};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

fn write(path: PathBuf, text: &str) -> R {
    std::fs::write(&path, text).map_err(|e| format!("Cannot write {} ({e})", path.display()))
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename = "NewRepository"))]
#[serde(rename_all = "camelCase")]
pub struct New {
    pub path: PathBuf,
    pub name: String,
    pub description: String,
    pub readme: bool,
    /// Finished texts. The interface has the templates.
    pub ignore: String,
    pub license: String,
    pub branch: String,
}

pub fn create(new: &New) -> R<PathBuf> {
    let path = &new.path;
    if !path.is_absolute() {
        return Err("Choose where to create the repository.".into());
    }
    std::fs::create_dir_all(path).map_err(|e| format!("Cannot create the folder ({e})"))?;
    if path.join(".git").exists() {
        return Err("This folder already is a Git repository. Open it instead.".into());
    }
    let branch = if new.branch.is_empty() {
        "main"
    } else {
        &new.branch
    };
    run(path, &["init", "-q", "-b", branch])?;
    let mut files = vec![];
    let mut add = |name: &str, text: String| {
        // Keep what is already in the folder.
        if !text.is_empty() && !path.join(name).exists() {
            write(path.join(name), &text)?;
            files.push(name.to_owned());
        }
        R::Ok(())
    };
    if new.readme {
        let text = format!("# {}\n\n{}", new.name, new.description);
        add("README.md", format!("{}\n", text.trim_end()))?;
    }
    add(".gitignore", new.ignore.clone())?;
    add("LICENSE", new.license.clone())?;
    add(
        ".gitattributes",
        "# Let Git choose the line endings of text files\n* text=auto\n".into(),
    )?;
    if !files.is_empty() {
        crate::git::run_files(path, &["add"], &files)?;
        // Without a name and email Git cannot commit. The files then simply wait as changes.
        let _ = run_login(path, &["commit", "-q", "-m", "Initial commit"]);
    }
    Ok(path.clone())
}

pub fn clone(url: &str, path: &Path) -> R<PathBuf> {
    if url.trim().is_empty() || url.starts_with('-') {
        return Err("Enter the address of a repository.".into());
    }
    if !path.is_absolute() {
        return Err("Choose a folder for the repository.".into());
    }
    if path.read_dir().is_ok_and(|mut d| d.next().is_some()) {
        return Err("This folder is not empty. Choose another one.".into());
    }
    let parent = path.parent().ok_or("Choose a folder for the repository.")?;
    std::fs::create_dir_all(parent).map_err(|e| format!("Cannot create the folder ({e})"))?;
    let place = path.to_string_lossy();
    let args = [
        "clone",
        "--progress",
        "--recurse-submodules",
        "--",
        url.trim(),
        &place,
    ];
    let options = Options {
        // Git otherwise says nothing about the first two seconds of a step.
        env: vec![("GIT_PROGRESS_DELAY", "0".into())],
        login: Login::Ask,
        ..Options::default()
    };
    run_with(parent, &args, options)?;
    crate::git::root(path)
}

#[derive(Serialize, Deserialize, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Remote {
    pub name: String,
    pub url: String,
}

#[derive(Serialize, Deserialize, Default, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Person {
    pub name: String,
    pub email: String,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Config {
    remotes: Vec<Remote>,
    ignore: String,
    /// Only what this repository overrides.
    person: Person,
    global: Person,
    lfs: Lfs,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Lfs {
    installed: bool,
    /// The filters are set up for this user.
    ready: bool,
    patterns: Vec<String>,
}

fn setting(root: &Path, scope: &str, key: &str) -> String {
    let value = run(root, &["config", scope, "--get", key]).unwrap_or_default();
    value.trim_end_matches('\n').into()
}

fn person(root: &Path, scope: &str) -> Person {
    Person {
        name: setting(root, scope, "user.name"),
        email: setting(root, scope, "user.email"),
    }
}

fn save_setting(root: &Path, scope: &str, key: &str, value: &str) -> R {
    if value.trim().is_empty() {
        // Removing a setting that is not there is fine.
        let options = Options {
            accept: &[5],
            ..Options::default()
        };
        return run_with(root, &["config", scope, "--unset-all", key], options).map(drop);
    }
    run(root, &["config", scope, "--replace-all", key, value.trim()]).map(drop)
}

pub fn remotes(root: &Path) -> R<Vec<Remote>> {
    let options = Options {
        accept: &[1],
        ..Options::default()
    };
    let args = ["config", "-z", "--get-regexp", r"^remote\..*\.url$"];
    Ok(run_with(root, &args, options)?
        .split_terminator('\0')
        .filter_map(|entry| {
            let (key, url) = entry.split_once('\n')?;
            let name = key.strip_prefix("remote.")?.strip_suffix(".url")?;
            Some(Remote {
                name: name.into(),
                url: url.into(),
            })
        })
        .collect())
}

pub fn config(root: &Path) -> R<Config> {
    let attributes = std::fs::read_to_string(root.join(".gitattributes")).unwrap_or_default();
    std::thread::scope(|s| {
        let global = s.spawn(|| person(root, "--global"));
        let lfs = s.spawn(|| Lfs {
            installed: run_login(root, &["lfs", "version"]).is_ok(),
            ready: run(root, &["config", "filter.lfs.clean"]).is_ok(),
            patterns: attributes
                .lines()
                .filter(|l| l.contains("filter=lfs"))
                .filter_map(|l| l.split_whitespace().next())
                .map(str::to_owned)
                .collect(),
        });
        Ok(Config {
            remotes: remotes(root)?,
            ignore: std::fs::read_to_string(root.join(".gitignore")).unwrap_or_default(),
            person: person(root, "--local"),
            global: global.join().unwrap(),
            lfs: lfs.join().unwrap(),
        })
    })
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct NewConfig {
    remotes: Vec<Remote>,
    ignore: String,
    person: Person,
}

/// Whether this part has to be written. What changed elsewhere since it was opened stays.
fn edited<T: PartialEq>(what: &str, now: &T, opened: &T, new: &T) -> R<bool> {
    if new == opened || new == now {
        return Ok(false);
    }
    if now != opened {
        return Err(format!(
            "{what} changed in the meantime. Open the settings again to see the new version."
        ));
    }
    Ok(true)
}

/// Saves what is different from `opened`, which is what the settings showed at first.
pub fn save_config(root: &Path, opened: &NewConfig, new: &NewConfig) -> R {
    let old = remotes(root)?;
    let path = root.join(".gitignore");
    let ignore = match std::fs::read_to_string(&path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound && new.ignore != opened.ignore => {
            return Err(format!("Cannot read {} ({e})", path.display()));
        }
        text => text.unwrap_or_default(),
    };
    // Look at every part first, so nothing is written when one of them is refused.
    let remotes = edited("The remotes", &old, &opened.remotes, &new.remotes)?;
    let ignored = edited("The ignored files", &ignore, &opened.ignore, &new.ignore)?;
    let own = person(root, "--local");
    let named = edited("The name and email", &own, &opened.person, &new.person)?;
    if remotes {
        save_remotes(root, &old, new)?;
    }
    if ignored {
        // A text field turns every line ending into \n.
        let mut text = new.ignore.replace("\r\n", "\n");
        if ignore.contains("\r\n") {
            text = text.replace('\n', "\r\n");
        }
        write(path, &text)?;
    }
    if named {
        save_setting(root, "--local", "user.name", &new.person.name)?;
        save_setting(root, "--local", "user.email", &new.person.email)?;
    }
    Ok(())
}

fn save_remotes(root: &Path, old: &[Remote], new: &NewConfig) -> R {
    for remote in &new.remotes {
        if remote.url.trim().is_empty() || remote.name.starts_with('-') {
            return Err("Enter a name and an address for every remote.".into());
        }
    }
    for gone in old {
        if !new.remotes.iter().any(|r| r.name == gone.name) {
            run(root, &["remote", "remove", &gone.name])?;
        }
    }
    for remote in &new.remotes {
        let url = remote.url.trim();
        match old.iter().find(|r| r.name == remote.name) {
            Some(old) if old.url == url => continue,
            Some(_) => run(root, &["remote", "set-url", "--", &remote.name, url])?,
            None => run(root, &["remote", "add", "--", remote.name.trim(), url])?,
        };
    }
    Ok(())
}

#[derive(Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Identity {
    #[serde(flatten)]
    person: Person,
    default_branch: String,
}

// Global settings do not need a repository, but Git needs some folder to start in.
fn home() -> PathBuf {
    std::env::temp_dir()
}

pub fn identity() -> Identity {
    Identity {
        person: person(&home(), "--global"),
        default_branch: setting(&home(), "--global", "init.defaultBranch"),
    }
}

pub fn save_identity(new: &Identity) -> R {
    let home = home();
    if !new.default_branch.is_empty() {
        crate::branches::check_name(&home, &new.default_branch)?;
    }
    save_setting(&home, "--global", "user.name", &new.person.name)?;
    save_setting(&home, "--global", "user.email", &new.person.email)?;
    save_setting(&home, "--global", "init.defaultBranch", &new.default_branch)
}

/// Set up Git LFS for this repository and, when given, let it handle a file pattern.
pub fn lfs(root: &Path, pattern: &str) -> R {
    run_login(root, &["lfs", "install"]).map_err(|e| {
        if e.contains("not a git command") {
            "Git LFS is not installed on this computer. Install it from git-lfs.com first.".into()
        } else {
            e
        }
    })?;
    if !pattern.trim().is_empty() {
        run_login(root, &["lfs", "track", "--", pattern.trim()])?;
    }
    Ok(())
}

pub fn last_fetch(root: &Path) -> Option<u64> {
    let file = std::fs::metadata(dirs(root).0.join("FETCH_HEAD")).ok()?;
    let time = file.modified().ok()?;
    Some(time.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs())
}
