//! Downloads new versions from GitHub. They are installed when the app restarts or quits.
use crate::{git::R, log};
use std::{
    sync::{
        Mutex, RwLock, RwLockWriteGuard,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};
use tauri::{
    AppHandle, Manager, RunEvent, async_runtime::Mutex as AsyncMutex, utils::platform::bundle_type,
};
use tauri_plugin_updater::{Update, UpdaterExt};

/// A new version that is downloaded and has the right signature.
struct Ready {
    update: Update,
    file: Vec<u8>,
}

#[derive(Default)]
pub struct Updates {
    ready: Mutex<Option<Ready>>,
    /// Held while looking and downloading, so nothing is downloaded twice.
    search: AsyncMutex<()>,
    /// Every request of the interface holds this. Nobody else can while an update is installed.
    pub requests: RwLock<()>,
    /// Somebody closed the app, as opposed to the system shutting down.
    closed: AtomicBool,
}

/// Builds that did not come from an installer have nothing that could be replaced.
fn installed() -> bool {
    if cfg!(any(debug_assertions, feature = "benchmark")) {
        return false;
    }
    if cfg!(target_os = "macos") {
        return std::env::current_exe()
            .is_ok_and(|exe| exe.parent().is_some_and(|p| p.ends_with("Contents/MacOS")));
    }
    bundle_type().is_some()
}

/// Answers with the version that is ready, once it is downloaded. None when there is nothing new.
#[tauri::command]
pub async fn find_update(app: AppHandle) -> R<Option<String>> {
    if !installed() {
        return Err(
            "This copy of Merge Deck was built by hand, so it cannot update itself.".into(),
        );
    }
    let updates = app.state::<Updates>();
    let _search = updates.search.lock().await;
    find(&app, &updates).await.map_err(|e| {
        log::note(&format!("Update: {e}"));
        format!("Could not look for updates. {e}")
    })
}

async fn find(app: &AppHandle, updates: &Updates) -> tauri_plugin_updater::Result<Option<String>> {
    // A connection that hangs must not hold back every later search.
    let updater = app
        .updater_builder()
        .configure_client(|client| {
            client
                .connect_timeout(Duration::from_secs(30))
                .read_timeout(Duration::from_secs(60))
        })
        .build()?;
    let Some(update) = updater.check().await? else {
        // A version that was taken back should not be installed either.
        *updates.ready.lock().unwrap() = None;
        return Ok(None);
    };
    let version = update.version.clone();
    let known = |ready: &Ready| ready.update.version == version;
    if !updates.ready.lock().unwrap().as_ref().is_some_and(known) {
        let file = update.download(|_, _| {}, || {}).await?;
        *updates.ready.lock().unwrap() = Some(Ready { update, file });
    }
    Ok(Some(version))
}

/// Somebody turned updates off, so a downloaded one must not be installed on quitting.
#[tauri::command]
pub async fn forget_update(app: AppHandle) {
    let updates = app.state::<Updates>();
    let _search = updates.search.lock().await;
    *updates.ready.lock().unwrap() = None;
}

/// Installs the new version and opens it. Only answers when that failed.
#[tauri::command]
pub async fn install_update(app: AppHandle) -> R {
    tauri::async_runtime::spawn_blocking(move || {
        let updates = app.state::<Updates>();
        let _alone = alone(&updates.requests, Duration::from_secs(5))
            .ok_or("Git is still working. Restart when it is done.")?;
        // Taken out, so quitting does not install it a second time.
        let ready = updates.ready.lock().unwrap().take();
        let ready = ready.ok_or("There is no update to install. Check for updates again.")?;
        // On Windows this ends the app, and the installer opens the new one.
        if let Err(e) = ready.update.install(&ready.file) {
            log::note(&format!("Update: {e}"));
            *updates.ready.lock().unwrap() = Some(ready);
            return Err(format!("Could not install the update. {e}"));
        }
        app.restart()
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Waits until no request is running. It never makes a request wait, because the one that is
/// running may need the answer of another one, such as a password.
fn alone(requests: &RwLock<()>, limit: Duration) -> Option<RwLockWriteGuard<'_, ()>> {
    let start = Instant::now();
    loop {
        if let Ok(guard) = requests.try_write() {
            return Some(guard);
        }
        if start.elapsed() >= limit {
            return None;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// Quitting is no moment to ask for a password.
fn installs_silently() -> bool {
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::fs::MetadataExt;
        // Replacing the app takes the right to write next to it, and to own it.
        let owns = || {
            let exe = std::env::current_exe().ok()?;
            let app = exe.ancestors().nth(3)?;
            let probe = tempfile::tempfile_in(app.parent()?).ok()?;
            Some(probe.metadata().ok()?.uid() == app.metadata().ok()?.uid())
        };
        owns() == Some(true)
    }
    #[cfg(not(target_os = "macos"))]
    {
        use tauri::utils::config::BundleType;
        matches!(bundle_type(), Some(BundleType::AppImage | BundleType::Nsis))
    }
}

/// Installs what is ready when the app quits, so the next start is the new version.
pub fn on_event(app: &AppHandle, event: &RunEvent) {
    let updates = app.state::<Updates>();
    match event {
        RunEvent::ExitRequested { .. } => updates.closed.store(true, Ordering::SeqCst),
        RunEvent::Exit => {
            // An installer that Windows stops while it shuts down could leave half an app behind.
            if cfg!(windows) && !updates.closed.load(Ordering::SeqCst) {
                return;
            }
            let Some(ready) = updates.ready.lock().unwrap().take() else {
                return;
            };
            if updates.requests.try_write().is_err() || !installs_silently() {
                return;
            }
            let update = ready.update.restart_after_install(false);
            if let Err(e) = update.install(&ready.file) {
                log::note(&format!("Update: {e}"));
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn waits_for_running_requests() {
        let requests = RwLock::new(());
        let running = requests.read().unwrap();
        assert!(alone(&requests, Duration::ZERO).is_none());
        std::thread::scope(|s| {
            let waiting = s.spawn(|| alone(&requests, Duration::from_secs(60)).is_some());
            // Others still get through, such as the answer to a question of the running one.
            drop(requests.try_read().unwrap());
            drop(running);
            assert!(waiting.join().unwrap());
        });
    }
}
