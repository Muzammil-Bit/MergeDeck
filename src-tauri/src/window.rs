//! The commands the web view can call, the native menu and dialogs.
use crate::{api, diff, git::R, repositories::Repositories, task};
use serde::Deserialize;
use std::path::PathBuf;
use tauri::{
    AppHandle, Emitter, Manager,
    ipc::Response,
    menu::{CheckMenuItem, IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu},
};
use tauri_plugin_dialog::DialogExt;

async fn background<T: Send + 'static>(work: impl FnOnce() -> R<T> + Send + 'static) -> R<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| e.to_string())?
}

/// With a key, the command reports its progress and can be cancelled.
#[tauri::command]
pub async fn call(app: AppHandle, key: Option<u32>, call: api::Call) -> R<Response> {
    background(move || {
        let store = app.state::<Repositories>();
        let work = || api::dispatch(&store, call);
        let result = match key {
            None => work(),
            Some(key) => {
                let app = app.clone();
                let report = move |text: &str| {
                    let _ = app.emit("progress", (key, text));
                };
                task::scope(key, Box::new(report), work)
            }
        };
        result.map(Response::new)
    })
    .await
}

/// A file's content as plain bytes, for pictures.
#[tauri::command]
pub async fn content(app: AppHandle, id: usize, at: Option<String>, file: String) -> R<Response> {
    let root = app.state::<Repositories>().get(id)?;
    background(move || diff::content(&root, at.as_deref(), &file).map(Response::new)).await
}

#[tauri::command]
pub async fn pick_folder(app: AppHandle, title: String) -> R<Option<PathBuf>> {
    background(move || {
        let picked = app
            .dialog()
            .file()
            .set_title(title)
            .set_can_create_directories(true)
            .blocking_pick_folder();
        picked
            .map(|folder| folder.into_path().map_err(|e| e.to_string()))
            .transpose()
    })
    .await
}

/// One entry of the menu bar. The interface describes the whole menu, so shortcuts,
/// buttons and menus can never disagree.
#[derive(Deserialize)]
pub struct Entry {
    #[serde(default)]
    id: String,
    #[serde(default)]
    text: String,
    key: Option<String>,
    #[serde(default)]
    off: bool,
    checked: Option<bool>,
    role: Option<String>,
    items: Option<Vec<Entry>>,
}

type Item = Box<dyn IsMenuItem<tauri::Wry>>;

fn build(app: &AppHandle, entry: &Entry) -> tauri::Result<Item> {
    if let Some(items) = &entry.items {
        let menu = Submenu::new(app, &entry.text, true)?;
        for item in items {
            menu.append(&*build(app, item)?)?;
        }
        return Ok(Box::new(menu));
    }
    if let Some(role) = &entry.role {
        let item = match role.as_str() {
            "about" => PredefinedMenuItem::about(app, None, None),
            "services" => PredefinedMenuItem::services(app, None),
            "hide" => PredefinedMenuItem::hide(app, None),
            "hideOthers" => PredefinedMenuItem::hide_others(app, None),
            "showAll" => PredefinedMenuItem::show_all(app, None),
            "quit" => PredefinedMenuItem::quit(app, None),
            "undo" => PredefinedMenuItem::undo(app, None),
            "redo" => PredefinedMenuItem::redo(app, None),
            "cut" => PredefinedMenuItem::cut(app, None),
            "copy" => PredefinedMenuItem::copy(app, None),
            "paste" => PredefinedMenuItem::paste(app, None),
            "selectAll" => PredefinedMenuItem::select_all(app, None),
            "minimize" => PredefinedMenuItem::minimize(app, None),
            "zoom" => PredefinedMenuItem::maximize(app, None),
            "fullscreen" => PredefinedMenuItem::fullscreen(app, None),
            "close" => PredefinedMenuItem::close_window(app, None),
            _ => PredefinedMenuItem::separator(app),
        }?;
        return Ok(Box::new(item));
    }
    let key = entry.key.as_deref();
    Ok(match entry.checked {
        Some(on) => Box::new(CheckMenuItem::with_id(
            app,
            &entry.id,
            &entry.text,
            !entry.off,
            on,
            key,
        )?),
        None => Box::new(MenuItem::with_id(
            app,
            &entry.id,
            &entry.text,
            !entry.off,
            key,
        )?),
    })
}

#[tauri::command]
pub async fn set_menu(app: AppHandle, menus: Vec<Entry>) -> R {
    let make = || -> tauri::Result<()> {
        let menu = Menu::new(&app)?;
        for entry in &menus {
            menu.append(&*build(&app, entry)?)?;
        }
        app.set_menu(menu)?;
        Ok(())
    };
    make().map_err(|e| e.to_string())
}
