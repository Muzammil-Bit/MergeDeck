//! The commands the web view can call, the native menu and dialogs.
use crate::{
    api, diff,
    git::{Code, R},
    log,
    repositories::Repositories,
    task,
    update::Updates,
};
use serde::Deserialize;
use std::{path::PathBuf, sync::Mutex};
use tauri::{
    AppHandle, Emitter, Manager, Wry,
    ipc::Response,
    menu::{CheckMenuItem, IsMenuItem, Menu, MenuItem, MenuItemKind, PredefinedMenuItem, Submenu},
};
use tauri_plugin_dialog::{DialogExt, FileDialogBuilder};

async fn background<T: Send + 'static>(work: impl FnOnce() -> R<T> + Send + 'static) -> R<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| e.to_string())?
}

/// With a key, the command reports its progress and can be cancelled.
#[tauri::command]
pub async fn call(app: AppHandle, key: Option<u32>, call: api::Call) -> R<Response> {
    background(move || {
        let updates = app.state::<Updates>();
        let _running = updates.requests.read().unwrap();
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
        // Everything else with a code in front is a question and not a problem.
        if let Err(e) = &result
            && (!Code::any(e) || Code::Auth.is(e))
        {
            log::note(e);
        }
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
        let picked = folder_dialog(&app, title).blocking_pick_folder();
        picked
            .map(|folder| folder.into_path().map_err(|e| e.to_string()))
            .transpose()
    })
    .await
}

#[tauri::command]
pub async fn pick_folders(app: AppHandle, title: String) -> R<Vec<PathBuf>> {
    background(move || {
        let picked = folder_dialog(&app, title).blocking_pick_folders();
        picked
            .unwrap_or_default()
            .into_iter()
            .map(|folder| folder.into_path().map_err(|e| e.to_string()))
            .collect()
    })
    .await
}

fn folder_dialog(app: &AppHandle, title: String) -> FileDialogBuilder<Wry> {
    app.dialog()
        .file()
        .set_title(title)
        .set_can_create_directories(true)
}

/// One entry of the menu bar. The interface describes the whole menu, so shortcuts,
/// buttons and menus can never disagree.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename = "MenuEntry", optional_fields = nullable))]
pub struct Entry {
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<_>"))]
    id: String,
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<_>"))]
    text: String,
    key: Option<String>,
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<_>"))]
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

/// The menu bar as it was described last.
#[derive(Default)]
pub struct MenuBar(Mutex<Vec<Entry>>);

/// The entries that look different now. None when the menus have another structure.
fn changed<'a>(old: &[Entry], new: &'a [Entry]) -> Option<Vec<&'a Entry>> {
    if old.len() != new.len() {
        return None;
    }
    let mut found = vec![];
    for (a, b) in old.iter().zip(new) {
        let same = a.id == b.id
            && a.key == b.key
            && a.role == b.role
            && a.checked.is_some() == b.checked.is_some();
        match (&a.items, &b.items) {
            (Some(a_items), Some(b_items)) if same && a.text == b.text => {
                found.extend(changed(a_items, b_items)?)
            }
            (None, None) if same => {
                if a.text != b.text || a.off != b.off || a.checked != b.checked {
                    found.push(b);
                }
            }
            _ => return None,
        }
    }
    Some(found)
}

fn adjust(menu: &Menu<tauri::Wry>, entry: &Entry) -> tauri::Result<()> {
    for top in menu.items()? {
        match top.as_submenu().and_then(|menu| menu.get(&entry.id)) {
            Some(MenuItemKind::MenuItem(item)) => {
                item.set_text(&entry.text)?;
                item.set_enabled(!entry.off)?;
            }
            Some(MenuItemKind::Check(item)) => {
                item.set_text(&entry.text)?;
                item.set_enabled(!entry.off)?;
                item.set_checked(entry.checked == Some(true))?;
            }
            _ => {}
        }
    }
    Ok(())
}

/// A new menu makes the whole menu bar flash, so entries of the one on screen change in place.
#[tauri::command]
pub async fn set_menu(app: AppHandle, menus: Vec<Entry>) -> R {
    let bar = app.state::<MenuBar>();
    let mut last = bar.0.lock().unwrap();
    let make = || -> tauri::Result<()> {
        if let (false, Some(menu), Some(entries)) =
            (last.is_empty(), app.menu(), changed(&last, &menus))
        {
            return entries
                .into_iter()
                .try_for_each(|entry| adjust(&menu, entry));
        }
        let menu = Menu::new(&app)?;
        for entry in &menus {
            menu.append(&*build(&app, entry)?)?;
        }
        app.set_menu(menu)?;
        Ok(())
    };
    let result = make().map_err(|e| e.to_string());
    // After a failure the next call starts over.
    *last = if result.is_ok() { menus } else { vec![] };
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn menus(text: &str) -> Vec<Entry> {
        serde_json::from_str(text).unwrap()
    }

    #[test]
    fn changes_menu_entries_in_place() {
        let old = menus(
            r#"[{"text":"A","items":[{"id":"x","text":"X"},{"role":"line"},{"id":"y","text":"Y","checked":false}]}]"#,
        );
        let ids = |text: &str| -> Option<Vec<String>> {
            let new = menus(text);
            Some(changed(&old, &new)?.iter().map(|e| e.id.clone()).collect())
        };
        let same = r#"[{"text":"A","items":[{"id":"x","text":"X"},{"role":"line"},{"id":"y","text":"Y","checked":false}]}]"#;
        assert_eq!(ids(same), Some(vec![]));
        assert_eq!(
            ids(&same.replace(r#""X""#, r#""X","off":true"#)),
            Some(vec!["x".into()])
        );
        assert_eq!(ids(&same.replace("false", "true")), Some(vec!["y".into()]));
        assert_eq!(ids(&same.replace(r#","checked":false"#, "")), None);
        assert_eq!(ids(r#"[{"text":"A","items":[]}]"#), None);
    }
}
