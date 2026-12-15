use crate::repositories::Repositories;
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::{
    collections::HashMap,
    path::Path,
    sync::{Mutex, mpsc},
    time::Duration,
};
use tauri::{State, ipc::Channel};

#[derive(Default)]
pub struct Watches(Mutex<HashMap<u32, RecommendedWatcher>>);

fn relevant(event: &Event, root: &Path) -> bool {
    if event.need_rescan() {
        return true;
    }
    if matches!(event.kind, EventKind::Access(_)) {
        return false;
    }
    event.paths.iter().any(|path| {
        let Ok(relative) = path.strip_prefix(root.join(".git")) else {
            return true;
        };
        matches!(
            relative.to_str(),
            Some("HEAD" | "index" | "packed-refs" | "config")
        ) || relative.starts_with("refs")
    })
}

fn subscribe(
    root: &Path,
    changed: impl Fn() -> bool + Send + 'static,
) -> Result<RecommendedWatcher, String> {
    // A burst of writes holds at most one pending refresh, even during a checkout.
    let (tx, rx) = mpsc::sync_channel(1);
    let base = root.to_owned();
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<Event>| {
        if event.is_err() || event.is_ok_and(|e| relevant(&e, &base)) {
            let _ = tx.try_send(());
        }
    })
    .map_err(|e| e.to_string())?;
    watcher
        .watch(root, RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;
    if root.join(".git").is_file() {
        let dir = crate::git::git_dir(root)?;
        watcher
            .watch(&dir, RecursiveMode::Recursive)
            .map_err(|e| e.to_string())?;
    }
    std::thread::spawn(move || {
        while rx.recv().is_ok() {
            std::thread::sleep(Duration::from_millis(180));
            let _ = rx.try_recv();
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
    #[test]
    fn detects_working_tree_writes() {
        let temp = tempfile::tempdir().unwrap();
        let (tx, rx) = mpsc::channel();
        let _watcher = subscribe(temp.path(), move || tx.send(()).is_ok()).unwrap();
        std::fs::write(temp.path().join("file.txt"), "edited").unwrap();
        rx.recv_timeout(Duration::from_secs(6)).unwrap();
    }
}
