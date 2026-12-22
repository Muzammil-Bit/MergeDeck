use crate::git;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::UNIX_EPOCH,
};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

/// A named group of repositories that are worked on together.
#[derive(Serialize, Deserialize, Debug, PartialEq)]
pub struct Project {
    id: usize,
    name: String,
    repos: Vec<usize>,
}

/// Everything the interface shows about a repository without opening it.
#[derive(Serialize)]
pub struct Overview {
    #[serde(flatten)]
    snapshot: git::Snapshot,
    remotes: Vec<String>,
    fetched: Option<u64>,
}

// Replace the file in one step, so a crash cannot leave half a list behind.
fn save(path: &Path, value: &impl Serialize) -> Result<(), std::io::Error> {
    let dir = path.parent().unwrap();
    fs::create_dir_all(dir)?;
    let file = tempfile::NamedTempFile::new_in(dir)?;
    serde_json::to_writer(file.as_file(), value)?;
    file.persist(path)?;
    Ok(())
}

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
        save(&self.path, &next)?;
        *roots = next;
        Ok(roots.len() - 1)
    }

    fn projects_path(&self) -> PathBuf {
        self.path.with_file_name("projects.json")
    }

    fn projects(&self) -> Result<Vec<Project>, std::io::Error> {
        match fs::read(self.projects_path()) {
            Ok(bytes) => Ok(serde_json::from_slice(&bytes)?),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
            Err(e) => Err(e),
        }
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
pub fn projects(state: State<'_, Repositories>) -> Result<Vec<Project>, String> {
    state
        .projects()
        .map_err(|e| format!("Cannot read projects ({e})"))
}

#[tauri::command]
pub fn save_projects(state: State<'_, Repositories>, projects: Vec<Project>) -> Result<(), String> {
    save(&state.projects_path(), &projects).map_err(|e| format!("Cannot save projects ({e})"))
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
pub async fn status(state: State<'_, Repositories>, id: usize) -> Result<Overview, String> {
    let root = state.get(id)?;
    background(move || {
        let fetched = fs::metadata(root.join(".git/FETCH_HEAD"))
            .and_then(|file| file.modified())
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map(|time| time.as_secs());
        Ok(Overview {
            snapshot: git::status(&root)?,
            remotes: git::remotes(&root)?,
            fetched,
        })
    })
    .await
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
pub async fn stage_all(
    state: State<'_, Repositories>,
    id: usize,
    staged: bool,
) -> Result<(), String> {
    let root = state.get(id)?;
    background(move || git::stage_all(&root, staged)).await
}

/// The outer error is unexpected. The inner list names the repositories that cannot switch.
#[tauri::command]
pub async fn switch_branches(
    state: State<'_, Repositories>,
    ids: Vec<usize>,
    branch: String,
    create: bool,
) -> Result<Vec<git::Blocked>, String> {
    let repos = ids
        .into_iter()
        .map(|id| Ok((id, state.get(id)?)))
        .collect::<Result<Vec<_>, String>>()?;
    background(move || {
        Ok(git::switch_branches(&repos, &branch, create)
            .err()
            .unwrap_or_default())
    })
    .await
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

    #[test]
    fn projects_survive_a_restart() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("repositories.json");
        let store = Repositories::load(path.clone()).unwrap();
        assert_eq!(store.projects().unwrap(), vec![]);
        let list = vec![Project {
            id: 1,
            name: "Scanner".into(),
            repos: vec![3, 4],
        }];
        save(&store.projects_path(), &list).unwrap();
        assert_eq!(Repositories::load(path).unwrap().projects().unwrap(), list);
        fs::write(store.projects_path(), "{").unwrap();
        assert!(store.projects().is_err());
    }
}
