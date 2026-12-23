use crate::{
    git::{Options, dirs, run, run_with},
    repositories::Repositories,
};
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, mpsc},
    time::Duration,
};
use tauri::{State, ipc::Channel};

#[derive(Default)]
pub struct Watches(Mutex<HashMap<u32, RecommendedWatcher>>);

/// Changed paths since the last look, and folders that Git ignores.
#[derive(Default)]
struct Burst {
    paths: HashSet<PathBuf>,
    // Something changed that needs no closer look.
    sure: bool,
    ignored: HashSet<PathBuf>,
}

// Past this, asking Git about every path costs more than a refresh.
const MANY: usize = 200;

fn collect(event: &Event, root: &Path, git: &[PathBuf], burst: &mut Burst) -> bool {
    if event.need_rescan() {
        burst.sure = true;
        return true;
    }
    if matches!(event.kind, EventKind::Access(_)) {
        return false;
    }
    for path in &event.paths {
        if let Some(inside) = git.iter().find_map(|dir| path.strip_prefix(dir).ok()) {
            let state = matches!(
                inside.to_str(),
                Some(
                    "HEAD"
                        | "index"
                        | "packed-refs"
                        | "config"
                        | "FETCH_HEAD"
                        | "MERGE_HEAD"
                        | "CHERRY_PICK_HEAD"
                        | "REVERT_HEAD"
                )
            );
            burst.sure |= state
                || (inside.starts_with("refs") && inside.extension().is_none_or(|e| e != "lock"));
            continue;
        }
        let Ok(inside) = path.strip_prefix(root) else {
            burst.sure = true;
            continue;
        };
        if inside.as_os_str().is_empty() {
            continue;
        }
        if inside.ends_with(".gitignore") {
            burst.ignored.clear();
            burst.sure = true;
        } else if burst.paths.len() < MANY {
            if !inside.ancestors().any(|dir| burst.ignored.contains(dir)) {
                burst.paths.insert(inside.to_owned());
            }
        } else {
            burst.sure = true;
        }
    }
    burst.sure || !burst.paths.is_empty()
}

/// Builds write thousands of files that Git ignores. They must not cause a refresh each time.
fn matters(root: &Path, paths: &HashSet<PathBuf>) -> (bool, Vec<PathBuf>) {
    let mut asked: HashSet<&Path> = HashSet::new();
    for path in paths {
        asked.extend(path.ancestors().filter(|p| !p.as_os_str().is_empty()));
    }
    let names: Vec<_> = asked.iter().filter_map(|p| p.to_str()).collect();
    let options = Options {
        input: Some(&names.join("\0").into_bytes()),
        accept: &[1],
        ..Options::default()
    };
    let Ok(answer) = run_with(root, &["check-ignore", "-z", "--stdin"], options) else {
        return (true, vec![]);
    };
    #[cfg(test)]
    eprintln!("asked: {names:?}, ignored: {answer:?}");
    let ignored: HashSet<_> = answer.split_terminator('\0').map(Path::new).collect();
    let quiet = |path: &PathBuf| path.ancestors().any(|dir| ignored.contains(dir));
    let any = !paths.iter().all(quiet);
    // Remember only the topmost folders, and only those without tracked files.
    let folders = ignored
        .iter()
        .filter(|p| p.ancestors().skip(1).all(|dir| !ignored.contains(dir)))
        .filter(|p| root.join(p).is_dir())
        .filter(|p| {
            let name = p.to_string_lossy();
            run(root, &["ls-files", "--", &name]).is_ok_and(|files| files.is_empty())
        })
        .map(|p| p.to_path_buf())
        .collect();
    (any, folders)
}

fn subscribe(
    root: &Path,
    changed: impl Fn() -> bool + Send + 'static,
) -> Result<RecommendedWatcher, String> {
    // A burst of writes holds at most one pending refresh, even during a checkout.
    let (tx, rx) = mpsc::sync_channel(1);
    // The system reports real paths, so compare with those.
    let real = |path: PathBuf| path.canonicalize().unwrap_or(path);
    let base = real(root.to_owned());
    let (own, common) = dirs(root);
    let git = vec![real(own), real(common)];
    let burst = Arc::new(Mutex::new(Burst::default()));
    let mut watcher = {
        let (base, git, burst) = (base.clone(), git.clone(), burst.clone());
        notify::recommended_watcher(move |event: notify::Result<Event>| {
            let mut burst = burst.lock().unwrap();
            let any = match event {
                Ok(event) => {
                    #[cfg(test)]
                    eprintln!("{event:?}");
                    collect(&event, &base, &git, &mut burst)
                }
                Err(_) => {
                    burst.sure = true;
                    true
                }
            };
            if any {
                let _ = tx.try_send(());
            }
        })
        .map_err(|e| e.to_string())?
    };
    watcher
        .watch(&base, RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;
    for dir in git {
        if !dir.starts_with(&base) && dir.exists() {
            watcher
                .watch(&dir, RecursiveMode::Recursive)
                .map_err(|e| e.to_string())?;
        }
    }
    // Git on Windows cannot run in the real path, which starts with \\?\ there.
    let root = root.to_owned();
    std::thread::spawn(move || {
        while rx.recv().is_ok() {
            std::thread::sleep(Duration::from_millis(180));
            let _ = rx.try_recv();
            let (sure, paths) = {
                let mut burst = burst.lock().unwrap();
                let sure = std::mem::take(&mut burst.sure);
                (sure, std::mem::take(&mut burst.paths))
            };
            #[cfg(test)]
            eprintln!("sure: {sure}, paths: {paths:?}");
            if !sure {
                if paths.is_empty() {
                    continue;
                }
                let (any, folders) = matters(&root, &paths);
                burst.lock().unwrap().ignored.extend(folders);
                if !any {
                    continue;
                }
            }
            if !changed() {
                break;
            }
        }
    });
    Ok(watcher)
}

#[tauri::command]
pub async fn watch(
    state: State<'_, Repositories>,
    watches: State<'_, Watches>,
    id: usize,
    events: Channel<()>,
) -> Result<(), String> {
    let root = state.get(id)?;
    let key = events.id();
    let watcher = tauri::async_runtime::spawn_blocking(move || {
        subscribe(&root, move || events.send(()).is_ok())
    })
    .await
    .map_err(|e| e.to_string())??;
    watches.0.lock().unwrap().insert(key, watcher);
    Ok(())
}

#[tauri::command]
pub async fn unwatch(watches: State<'_, Watches>, key: u32) -> Result<(), String> {
    let watcher = watches.0.lock().unwrap().remove(&key);
    drop(watcher);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn reports_work_and_stays_quiet_about_ignored_files() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        run(root, &["init", "-q"]).unwrap();
        fs::write(root.join(".gitignore"), "target/\n*.log\n").unwrap();
        fs::create_dir(root.join("target")).unwrap();
        let (tx, rx) = mpsc::channel();
        let _watcher = subscribe(root, move || tx.send(()).is_ok()).unwrap();
        // The system may still deliver what happened just before.
        while rx.recv_timeout(Duration::from_millis(900)).is_ok() {}
        for i in 0..50 {
            fs::write(root.join(format!("target/{i}")), "built").unwrap();
        }
        fs::write(root.join("x.log"), "noise").unwrap();
        assert!(rx.recv_timeout(Duration::from_millis(1500)).is_err());
        fs::write(root.join("file.txt"), "edited").unwrap();
        rx.recv_timeout(Duration::from_secs(6)).unwrap();
        while rx.recv_timeout(Duration::from_millis(900)).is_ok() {}
        fs::write(root.join(".git/refs/heads/new"), "").unwrap();
        rx.recv_timeout(Duration::from_secs(6)).unwrap();
    }
}
