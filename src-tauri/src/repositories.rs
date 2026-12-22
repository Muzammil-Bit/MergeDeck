use crate::git;
use std::{fs, path::PathBuf, sync::Mutex};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

pub struct Repositories {
    path: PathBuf,
    // Repository IDs are positions in this list, so an empty slot (null on disk) stays put.
    roots: Mutex<Vec<Option<PathBuf>>>,
}

impl Repositories {
    pub fn load(path: PathBuf) -> Result<Self, std::io::Error> {
        let roots = match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes)?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => vec![],
            Err(e) => return Err(e),
        };
        Ok(Self {
            path,
            roots: Mutex::new(roots),
        })
    }

    fn add(&self, root: PathBuf) -> Result<usize, std::io::Error> {
        let mut roots = self.roots.lock().unwrap();
        if let Some(index) = roots.iter().position(|path| path.as_ref() == Some(&root)) {
            return Ok(index);
        }
        let mut next = roots.clone();
        next.push(Some(root));
        let dir = self.path.parent().unwrap();
        fs::create_dir_all(dir)?;
        let file = tempfile::NamedTempFile::new_in(dir)?;
        serde_json::to_writer(file.as_file(), &next)?;
        file.persist(&self.path)?;
        *roots = next;
        Ok(roots.len() - 1)
    }

    pub(crate) fn get(&self, id: usize) -> Result<PathBuf, String> {
        self.roots
            .lock()
            .unwrap()
            .get(id)
            .cloned()
            .flatten()
            .ok_or_else(|| "Unknown repository".into())
    }
}

async fn background<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn repositories(state: State<'_, Repositories>) -> Vec<Option<PathBuf>> {
    state.roots.lock().unwrap().clone()
}

#[tauri::command]
pub async fn open_repository(app: AppHandle) -> Result<Option<usize>, String> {
    background(move || {
        let Some(folder) = app.dialog().file().blocking_pick_folder() else {
            return Ok(None);
        };
        let path = folder.into_path().map_err(|e| e.to_string())?;
        let root = git::root(&path)?;
        app.state::<Repositories>()
            .add(root)
            .map(Some)
            .map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub async fn status(state: State<'_, Repositories>, id: usize) -> Result<git::Snapshot, String> {
    let root = state.get(id)?;
    background(move || git::status(&root)).await
}

#[tauri::command]
pub async fn history(
    state: State<'_, Repositories>,
    id: usize,
) -> Result<Vec<git::Commit>, String> {
    let root = state.get(id)?;
    background(move || git::history(&root)).await
}

#[tauri::command]
pub async fn preview(
    state: State<'_, Repositories>,
    id: usize,
    file: Option<String>,
    hash: Option<String>,
    staged: bool,
) -> Result<String, String> {
    let root = state.get(id)?;
    background(move || git::preview(&root, file, hash, staged)).await
}

#[tauri::command]
pub async fn stage(
    state: State<'_, Repositories>,
    id: usize,
    file: String,
    staged: bool,
) -> Result<(), String> {
    let root = state.get(id)?;
    background(move || git::stage(&root, &file, staged)).await
}

#[tauri::command]
pub async fn commit(
    state: State<'_, Repositories>,
    id: usize,
    message: String,
    expected: Vec<String>,
) -> Result<(), String> {
    let root = state.get(id)?;
    background(move || git::commit(&root, &message, &expected)).await
}

#[tauri::command]
pub async fn branches(state: State<'_, Repositories>, id: usize) -> Result<Vec<String>, String> {
    let root = state.get(id)?;
    background(move || git::branches(&root)).await
}

#[tauri::command]
pub async fn switch_branch(
    state: State<'_, Repositories>,
    id: usize,
    branch: String,
) -> Result<(), String> {
    let root = state.get(id)?;
    background(move || git::switch_branch(&root, &branch)).await
}

#[tauri::command]
pub async fn remotes(state: State<'_, Repositories>, id: usize) -> Result<Vec<String>, String> {
    let root = state.get(id)?;
    background(move || git::remotes(&root)).await
}
#[tauri::command]
pub async fn sync_remote(
    state: State<'_, Repositories>,
    id: usize,
    action: String,
    remote: String,
    branch: String,
) -> Result<(), String> {
    let root = state.get(id)?;
    background(move || git::sync_remote(&root, &action, &remote, &branch)).await
}

#[tauri::command]
pub async fn apply_hunk(
    state: State<'_, Repositories>,
    id: usize,
    file: String,
    staged: bool,
    expected: String,
) -> Result<(), String> {
    let root = state.get(id)?;
    background(move || git::apply_hunk(&root, &file, staged, &expected)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn remember_unique_roots() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("repositories.json");
        let store = Repositories::load(path.clone()).unwrap();
        assert!(store.get(0).is_err());
        assert_eq!(store.add(temp.path().into()).unwrap(), 0);
        assert_eq!(store.add(temp.path().into()).unwrap(), 0);
        assert_eq!(
            Repositories::load(path).unwrap().get(0).unwrap(),
            temp.path()
        );
    }

    #[test]
    fn empty_slots_keep_repository_ids() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("repositories.json");
        fs::write(&path, r#"[null,"/one"]"#).unwrap();
        let store = Repositories::load(path.clone()).unwrap();
        assert!(store.get(0).is_err());
        assert_eq!(store.get(1).unwrap(), PathBuf::from("/one"));
        assert_eq!(store.add("/one".into()).unwrap(), 1);
        assert_eq!(store.add("/two".into()).unwrap(), 2);
        assert_eq!(fs::read_to_string(path).unwrap(), r#"[null,"/one","/two"]"#);
    }
}
