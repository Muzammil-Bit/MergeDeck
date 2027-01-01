#![cfg_attr(
    not(any(debug_assertions, feature = "benchmark")),
    windows_subsystem = "windows"
)]

mod api;
mod avatar;
mod branches;
mod changes;
mod check;
mod conflict;
mod diff;
mod git;
mod history;
mod hosting;
#[cfg(any(windows, test))]
mod installed;
mod log;
mod repositories;
mod setup;
mod shell;
mod signin;
mod task;
mod undo;
mod update;
mod watch;
mod window;

#[cfg(test)]
mod tests;
#[cfg(test)]
mod types;

use tauri::{Emitter, Manager};

#[cfg(feature = "benchmark")]
fn registry() -> std::path::PathBuf {
    std::env::var_os("RELAY_BENCH_REGISTRY")
        .expect("Benchmark fixture missing")
        .into()
}

/// Answers requests on standard input without a window, so tests can use the real backend.
#[cfg(feature = "benchmark")]
fn bridge() {
    #[derive(serde::Deserialize)]
    struct Request {
        key: u32,
        call: api::Call,
    }
    let store = repositories::Repositories::load(registry()).unwrap();
    let send = |value: serde_json::Value| println!("{value}");
    std::thread::scope(|s| {
        for line in std::io::stdin().lines().map_while(Result::ok) {
            let store = &store;
            s.spawn(move || {
                let Request { key, call } = serde_json::from_str(&line).unwrap();
                let report = move |text: &str| send(serde_json::json!({"key": key, "text": text}));
                let work = || api::dispatch(store, call);
                send(match task::scope(key, Box::new(report), work) {
                    Ok(json) => serde_json::json!({"key": key, "json": json}),
                    Err(error) => serde_json::json!({"key": key, "error": error}),
                });
            });
        }
    });
}

fn main() {
    signin::ask_if_asked();
    // Shell profiles can be slow. Start reading the PATH before anything needs it.
    std::thread::spawn(shell::path);
    #[cfg(feature = "benchmark")]
    if std::env::var_os("RELAY_BRIDGE").is_some() {
        return bridge();
    }
    tauri::Builder::default()
        .manage(watch::Watches::default())
        .manage(window::MenuBar::default())
        .manage(update::Updates::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            #[cfg(feature = "benchmark")]
            let path = {
                use tauri::Listener;
                app.listen("relay-sample", |event| {
                    println!("RELAY_SAMPLE {}", event.payload())
                });
                registry()
            };
            #[cfg(not(feature = "benchmark"))]
            let path = app.path().app_data_dir()?.join("repositories.json");
            #[cfg(not(feature = "benchmark"))]
            log::start(app.path().app_log_dir()?);
            app.manage(repositories::Repositories::load(path)?);
            // Windows only: its own title bar has a Paste entry, which has to read the clipboard.
            for window in &app.config().app.windows {
                if !window.create {
                    tauri::WebviewWindowBuilder::from_config(app.handle(), window)?
                        .enable_clipboard_access()
                        .build()?;
                }
            }
            let handle = app.handle().clone();
            signin::listen(move |question| {
                let _ = handle.emit("question", question);
            });
            Ok(())
        })
        .on_menu_event(|app, event| {
            let _ = app.emit("menu", &event.id().0);
        })
        .invoke_handler(tauri::generate_handler![
            window::call,
            window::content,
            window::pick_folder,
            window::pick_folders,
            window::set_menu,
            update::find_update,
            update::forget_update,
            update::install_update,
            watch::watch,
            watch::unwatch,
        ])
        .build(tauri::generate_context!())
        .expect("failed to start Merge Deck")
        .run(|app, event| update::on_event(app, &event));
}
