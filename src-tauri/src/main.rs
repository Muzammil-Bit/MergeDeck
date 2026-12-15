#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod git;
mod repositories;
mod watch;
use tauri::Manager;

fn main() {
    tauri::Builder::default()
        .manage(watch::Watches::default())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let path = app.path().app_data_dir()?.join("repositories.json");
            app.manage(repositories::Repositories::load(path)?);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            repositories::repositories,
            repositories::open_repository,
            repositories::status,
            repositories::history,
            repositories::preview,
            repositories::stage,
            repositories::commit,
            watch::watch,
            watch::unwatch,
        ])
        .run(tauri::generate_context!())
        .expect("failed to start Relay");
}
