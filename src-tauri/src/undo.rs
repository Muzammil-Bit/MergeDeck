//! Takes back what somebody discarded, dropped or reset by mistake.
use crate::changes;
use crate::check::{inside, valid_hash};
use crate::diff::store;
use crate::git::{Options, R, bytes, run, run_login, run_with, status};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, fs, path::Path};

/// One path on disk and in the index, each with its mode and content.
#[derive(Serialize, Deserialize, PartialEq, Debug)]
pub struct Saved {
    name: String,
    work: Place,
    index: Place,
}

/// How the files were before and right after they were discarded.
#[derive(Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(type = "object"))]
pub struct Undo {
    before: Vec<Saved>,
    after: Vec<Saved>,
}

// Copying more than this would make discarding slow. The Trash still has these files.
const LIMIT: u64 = 200 * 1024 * 1024;
const LINK: &str = "120000";

// Store the files as they are, without converting line endings. One Git process does all of them.
fn store_all(root: &Path, names: &[&str]) -> R<Vec<String>> {
    if names.is_empty() {
        return Ok(vec![]);
    }
    let input = names.join("\n");
    let options = Options {
        input: Some(input.as_bytes()),
        limit: LIMIT,
        ..Options::default()
    };
    let args = ["hash-object", "-w", "--no-filters", "--stdin-paths"];
    let ids = run_with(root, &args, options)?;
    let ids: Vec<_> = ids.lines().map(str::to_owned).collect();
    if ids.len() != names.len() {
        return Err("Cannot store these files".into());
    }
    Ok(ids)
}

type Place = Option<(String, String)>;

fn on_disk(root: &Path, names: &[String]) -> R<Option<Vec<Place>>> {
    let mut left = LIMIT;
    let mut places = vec![];
    let (mut files, mut at) = (vec![], vec![]);
    for name in names {
        let path = root.join(name);
        let Ok(about) = path.symlink_metadata() else {
            places.push(None);
            continue;
        };
        if about.is_symlink() {
            let target = fs::read_link(&path).map_err(|e| e.to_string())?;
            let id = store(root, target.to_string_lossy().as_bytes(), true)?;
            places.push(Some((LINK.into(), id)));
            continue;
        }
        if !about.is_file() || about.len() > left || name.contains('\n') {
            return Ok(None);
        }
        left -= about.len();
        #[cfg(unix)]
        let runs = std::os::unix::fs::PermissionsExt::mode(&about.permissions()) & 0o111 != 0;
        #[cfg(not(unix))]
        let runs = false;
        at.push(places.len());
        files.push(name.as_str());
        places.push(Some((
            if runs { "100755" } else { "100644" }.into(),
            String::new(),
        )));
    }
    for (at, id) in at.into_iter().zip(store_all(root, &files)?) {
        if let Some(place) = &mut places[at] {
            place.1 = id;
        }
    }
    Ok(Some(places))
}

/// The content of many blobs from one Git process.
fn contents(root: &Path, ids: &[&str]) -> R<HashMap<String, Vec<u8>>> {
    let mut found = HashMap::new();
    if ids.is_empty() {
        return Ok(found);
    }
    let input = ids.join("\n");
    let options = Options {
        input: Some(input.as_bytes()),
        // Leave room for the line in front of every blob.
        limit: 2 * LIMIT,
        ..Options::default()
    };
    let all = bytes(root, &["cat-file", "--batch"], options)?;
    let mut rest = &all[..];
    while let Some(end) = rest.iter().position(|&b| b == b'\n') {
        let head = String::from_utf8_lossy(&rest[..end]);
        let mut fields = head.split(' ');
        let (id, kind, size) = (fields.next(), fields.next(), fields.next());
        let size = size.and_then(|n| n.parse::<usize>().ok());
        let (Some(id), Some("blob"), Some(size)) = (id, kind, size) else {
            return Err("Git no longer has the old version.".into());
        };
        let from = end + 1;
        let content = rest
            .get(from..from + size)
            .ok_or("Cannot read the old version")?;
        found.insert(id.to_owned(), content.to_vec());
        rest = rest.get(from + size + 1..).unwrap_or_default();
    }
    Ok(found)
}

// Nothing means that these files cannot be brought back exactly, such as submodules.
fn snapshot(root: &Path, names: &[String]) -> R<Option<Vec<Saved>>> {
    let mut index = HashMap::new();
    for part in names.chunks(200) {
        let mut args = vec!["ls-files", "--stage", "-z", "--"];
        args.extend(part.iter().map(String::as_str));
        for entry in run(root, &args)?.split_terminator('\0') {
            let (about, name) = entry.split_once('\t').ok_or("Cannot read the index")?;
            let fields: Vec<_> = about.split(' ').collect();
            let [mode, id, stage] = fields[..] else {
                return Err("Cannot read the index".into());
            };
            if stage != "0" || mode == "160000" {
                return Ok(None);
            }
            index.insert(name.to_owned(), (mode.to_owned(), id.to_owned()));
        }
    }
    let Some(places) = on_disk(root, names)? else {
        return Ok(None);
    };
    let saved = names.iter().zip(places).map(|(name, work)| Saved {
        name: name.clone(),
        work,
        index: index.remove(name),
    });
    Ok(Some(saved.collect()))
}

/// Do something to these files and answer with a way back, if there is one.
pub fn keep(root: &Path, names: &[String], work: impl FnOnce() -> R) -> R<Option<Undo>> {
    names.iter().try_for_each(|name| inside(name))?;
    // A missing way back must not stop the work itself.
    let before = snapshot(root, names).ok().flatten();
    work()?;
    let after = before
        .as_ref()
        .and_then(|_| snapshot(root, names).ok().flatten());
    Ok(before
        .zip(after)
        .map(|(before, after)| Undo { before, after }))
}

pub fn discard(root: &Path, files: &[String], permanent: bool) -> R<Option<Undo>> {
    let mut names = files.to_vec();
    // Discarding a renamed file also brings back its old name.
    for change in status(root)?.files {
        if let Some(from) = change.from
            && files.contains(&change.name)
            && !names.contains(&from)
        {
            names.push(from);
        }
    }
    keep(root, &names, || changes::discard(root, files, permanent))
}

fn put_back(root: &Path, name: &str, work: Option<(&str, &[u8])>) -> R {
    let path = root.join(name);
    if path.symlink_metadata().is_ok() {
        fs::remove_file(&path).map_err(|e| e.to_string())?;
    }
    let Some((mode, content)) = work else {
        return Ok(());
    };
    let write = || {
        fs::create_dir_all(path.parent().unwrap_or(root))?;
        #[cfg(unix)]
        if mode == LINK {
            return std::os::unix::fs::symlink(&*String::from_utf8_lossy(content), &path);
        }
        fs::write(&path, content)?;
        #[cfg(unix)]
        if mode == "100755" {
            let runs = std::os::unix::fs::PermissionsExt::from_mode(0o755);
            fs::set_permissions(&path, runs)?;
        }
        #[cfg(not(unix))]
        let _ = mode;
        Ok(())
    };
    write().map_err(|e: std::io::Error| format!("Cannot write {name} ({e})"))
}

pub fn undo(root: &Path, undo: &Undo) -> R {
    let names: Vec<_> = undo.after.iter().map(|s| s.name.clone()).collect();
    for saved in undo.before.iter().chain(&undo.after) {
        inside(&saved.name)?;
        for (mode, id) in saved.work.iter().chain(&saved.index) {
            valid_hash(id)?;
            if mode.parse::<u32>().is_err() {
                return Err("Invalid file mode".into());
            }
        }
    }
    if !undo.before.iter().map(|s| &s.name).eq(&names) {
        return Err("Invalid file path".into());
    }
    if snapshot(root, &names)?.as_ref() != Some(&undo.after) {
        return Err("These files changed again in the meantime, so they were left alone.".into());
    }
    let ids = undo.before.iter().flat_map(|s| s.index.iter());
    let none = "0".repeat(ids.map(|(_, id)| id.len()).next().unwrap_or(40));
    let (kept, gone): (Vec<_>, Vec<_>) = undo.before.iter().partition(|s| s.index.is_some());
    // Read everything before anything changes, so a missing version cannot stop this halfway.
    let ids = undo.before.iter().flat_map(|s| s.work.iter());
    let old = contents(root, &ids.map(|(_, id)| id.as_str()).collect::<Vec<_>>())?;
    // First make room, because a file can stand where a folder was.
    for saved in undo.before.iter().filter(|s| s.work.is_none()) {
        put_back(root, &saved.name, None)?;
    }
    for saved in &undo.before {
        if let Some((mode, id)) = &saved.work {
            let content = old.get(id).ok_or("Git no longer has the old version.")?;
            put_back(root, &saved.name, Some((mode, content)))?;
        }
    }
    let mut entries = String::new();
    for saved in gone.iter().chain(&kept) {
        let (mode, id) = saved
            .index
            .as_ref()
            .map_or(("0", none.as_str()), |(mode, id)| (mode, id));
        entries += &format!("{mode} {id}\t{}\0", saved.name);
    }
    let options = Options {
        input: Some(entries.as_bytes()),
        ..Options::default()
    };
    run_with(root, &["update-index", "-z", "--index-info"], options).map(drop)
}

/// Put a dropped stash back on top of the list.
pub fn store_stash(root: &Path, hash: &str, title: &str) -> R {
    valid_hash(hash)?;
    run(root, &["stash", "store", "-q", "-m", title, hash]).map(drop)
}

#[derive(Deserialize, Clone, Copy)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum Back {
    /// Leaves the staged files and all others alone.
    Soft,
    /// Leaves all files alone.
    Mixed,
    /// Brings the files back as well. Git refuses when that would overwrite local changes.
    Files,
}

/// Move the branch back to where it was.
pub fn move_back(root: &Path, from: &str, to: &str, how: Back) -> R {
    valid_hash(from)?;
    valid_hash(to)?;
    if run(root, &["rev-parse", "HEAD"])?.trim_end() != from {
        return Err("The branch has moved on in the meantime, so it was left alone.".into());
    }
    let how = match how {
        Back::Soft => "--soft",
        Back::Mixed => "--mixed",
        Back::Files => "--keep",
    };
    run_login(root, &["reset", "-q", how, to]).map(drop)
}
