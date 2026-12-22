#![cfg_attr(
    not(any(debug_assertions, feature = "benchmark")),
    windows_subsystem = "windows"
)]

mod git;
mod repositories;
mod watch;
use tauri::Manager;

fn main() {
    tauri::Builder::default()
        .manage(watch::Watches::default())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            #[cfg(feature = "benchmark")]
            let path = {
                use tauri::Listener;
                app.listen("relay-sample", |event| {
                    println!("RELAY_SAMPLE {}", event.payload())
                });
                std::path::PathBuf::from(
                    std::env::var_os("RELAY_BENCH_REGISTRY").ok_or("Benchmark fixture missing")?,
                )
            };
            #[cfg(not(feature = "benchmark"))]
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
            repositories::sync_remote,
            repositories::branches,
            repositories::switch_branches,
            repositories::stage_all,
            repositories::projects,
            repositories::save_projects,
            repositories::apply_hunk,
            repositories::stage,
            repositories::commit,
            watch::watch,
            watch::unwatch,
        ])
        .run(tauri::generate_context!())
        .expect("failed to start Relay");
}
