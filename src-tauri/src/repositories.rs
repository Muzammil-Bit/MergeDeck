//! The list of repositories and the interface's own files.
use crate::git::{R, native, root};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};

/// A named group of repositories that are worked on together.
#[derive(Serialize, Deserialize, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Project {
    pub id: usize,
    pub name: String,
    pub repos: Vec<usize>,
}

/// Everything the interface needs to start.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Loaded {
    repos: Vec<Option<Known>>,
    projects: Vec<Project>,
    #[cfg_attr(test, ts(type = "import(\"./api\").SavedSettings | null"))]
    settings: serde_json::Value,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename = "KnownPath"))]
struct Known {
    path: PathBuf,
    missing: bool,
}

// Replace the file in one step, so a crash cannot leave half a list behind.
fn save(path: &Path, value: &impl Serialize) -> R {
    let write = || -> Result<(), std::io::Error> {
        let dir = path.parent().unwrap();
        fs::create_dir_all(dir)?;
        let file = tempfile::NamedTempFile::new_in(dir)?;
        serde_json::to_writer(file.as_file(), value)?;
        file.persist(path)?;
        Ok(())
    };
    write().map_err(|e| format!("Cannot save {} ({e})", path.display()))
}

fn read<T: DeserializeOwned + Default>(path: &Path) -> R<T> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|e| format!("Cannot read {} ({e})", path.display())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(T::default()),
        Err(e) => Err(format!("Cannot read {} ({e})", path.display())),
    }
}

pub struct Repositories {
    path: PathBuf,
    // Repository IDs are positions in this list, so an empty slot (null on disk) stays put.
    roots: Mutex<Vec<Option<PathBuf>>>,
}

impl Repositories {
    pub fn load(path: PathBuf) -> R<Self> {
        let saved: Vec<Option<PathBuf>> = read(&path)?;
        Ok(Self {
            // Earlier versions kept the slashes of Git.
            roots: Mutex::new(saved.into_iter().map(|root| root.map(native)).collect()),
            path,
        })
    }

    fn change<T>(&self, edit: impl FnOnce(&mut Vec<Option<PathBuf>>) -> R<T>) -> R<T> {
        let mut roots = self.roots.lock().unwrap();
        let mut next = roots.clone();
        let result = edit(&mut next)?;
        if *roots != next {
            save(&self.path, &next)?;
            *roots = next;
        }
        Ok(result)
    }

    /// Adds the repository that contains this folder.
    pub fn add(&self, folder: &Path) -> R<usize> {
        self.add_root(root(folder)?)
    }

    pub fn add_root(&self, root: PathBuf) -> R<usize> {
        self.change(|roots| {
            let found = roots.iter().position(|path| path.as_ref() == Some(&root));
            Ok(found.unwrap_or_else(|| {
                roots.push(Some(root));
                roots.len() - 1
            }))
        })
    }

    pub fn relocate(&self, id: usize, folder: &Path) -> R {
        let root = root(folder)?;
        self.change(|roots| {
            if roots.iter().any(|path| path.as_ref() == Some(&root)) {
                return Err("This repository is already in the list.".into());
            }
            *roots.get_mut(id).ok_or("Unknown repository")? = Some(root);
            Ok(())
        })
    }

    pub fn remove(&self, id: usize) -> R {
        self.change(|roots| {
            *roots.get_mut(id).ok_or("Unknown repository")? = None;
            Ok(())
        })
    }

    fn beside(&self, name: &str) -> PathBuf {
        self.path.with_file_name(name)
    }

    pub fn everything(&self) -> R<Loaded> {
        let known = |path: &Option<PathBuf>| {
            path.as_ref().map(|path| Known {
                path: path.clone(),
                missing: !path.exists(),
            })
        };
        Ok(Loaded {
            repos: self.roots.lock().unwrap().iter().map(known).collect(),
            projects: read(&self.beside("projects.json"))?,
            // Damaged settings must not keep anybody out of their repositories.
            settings: read(&self.beside("settings.json")).unwrap_or_default(),
        })
    }

    pub fn save_projects(&self, projects: &[Project]) -> R {
        save(&self.beside("projects.json"), &projects)
    }

    pub fn save_settings(&self, settings: &serde_json::Value) -> R {
        save(&self.beside("settings.json"), settings)
    }

    pub fn roots(&self) -> Vec<PathBuf> {
        self.roots
            .lock()
            .unwrap()
            .iter()
            .flatten()
            .cloned()
            .collect()
    }

    pub fn get(&self, id: usize) -> R<PathBuf> {
        let root = self.roots.lock().unwrap().get(id).cloned().flatten();
        root.ok_or_else(|| "Unknown repository".into())
    }
}

/// The folders in a folder, for finding a repository by typing.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Folders {
    path: String,
    /// The folder above, written the way it can be typed.
    parent: Option<String>,
    /// The folder itself is a repository.
    repo: bool,
    folders: Vec<Folder>,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
struct Folder {
    name: String,
    repo: bool,
}

/// Without a root the path starts at the home folder, and so does `~`.
pub fn folders(typed: &str) -> R<Folders> {
    let home = std::env::home_dir().ok_or("Cannot find your home folder.")?;
    let rest = typed
        .strip_prefix('~')
        .filter(|rest| rest.is_empty() || rest.starts_with(['/', '\\']))
        .map(|rest| rest.trim_start_matches(['/', '\\']));
    let path: PathBuf = home.join(rest.unwrap_or(typed)).components().collect();
    let entries = fs::read_dir(&path).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory => {
            "This folder does not exist.".into()
        }
        std::io::ErrorKind::PermissionDenied => {
            "Merge Deck is not allowed to read this folder.".into()
        }
        _ => format!("Cannot read this folder ({e})"),
    })?;
    let mut folders: Vec<Folder> = entries
        .flatten()
        .filter_map(|entry| {
            let kind = entry.file_type().ok()?;
            let path = entry.path();
            // A link can lead to a folder.
            if !kind.is_dir() && !(kind.is_symlink() && path.is_dir()) {
                return None;
            }
            Some(Folder {
                name: entry.file_name().into_string().ok()?,
                repo: path.join(".git").exists(),
            })
        })
        .collect();
    folders.sort_by_cached_key(|folder| folder.name.to_lowercase());
    let parent = path.parent().map(|parent| {
        let text = match parent.strip_prefix(&home) {
            Ok(rest) => Path::new("~").join(rest),
            Err(_) => parent.into(),
        };
        // An empty last part ends the path with a separator.
        text.join("").to_string_lossy().into_owned()
    });
    Ok(Folders {
        repo: path.join(".git").exists(),
        path: path.to_string_lossy().into_owned(),
        parent,
        folders,
    })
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
        assert_eq!(store.add_root(temp.path().into()).unwrap(), 0);
        assert_eq!(store.add_root(temp.path().into()).unwrap(), 0);
        assert!(store.add(temp.path()).unwrap_err().contains("existing Git"));
        let again = Repositories::load(path).unwrap();
        assert_eq!(again.get(0).unwrap(), temp.path());
    }

    #[test]
    fn lists_folders_and_marks_repositories() {
        let temp = tempfile::tempdir().unwrap();
        for folder in ["b/.git", "A", "b/inner"] {
            fs::create_dir_all(temp.path().join(folder)).unwrap();
        }
        fs::write(temp.path().join("file"), "").unwrap();
        let names = |found: &Folders| -> Vec<_> {
            let list = found.folders.iter();
            list.map(|f| (f.name.clone(), f.repo)).collect()
        };
        let typed = format!("{}/", temp.path().display());
        let found = folders(&typed).unwrap();
        assert_eq!(names(&found), [("A".into(), false), ("b".into(), true)]);
        assert!(!found.repo);
        let inside = folders(&format!("{typed}b/")).unwrap();
        assert!(inside.repo);
        assert_eq!(Path::new(&inside.path), temp.path().join("b"));
        assert_eq!(Path::new(&inside.parent.unwrap()), temp.path());
        let missing = folders(&format!("{typed}none/")).err().unwrap();
        assert!(missing.contains("does not exist"));
        let home = std::env::home_dir().unwrap();
        assert_eq!(Path::new(&folders("~/").unwrap().path), home);
    }

    #[test]
    fn empty_slots_keep_repository_ids() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("repositories.json");
        fs::write(&path, r#"[null,"/one"]"#).unwrap();
        let store = Repositories::load(path.clone()).unwrap();
        assert!(store.get(0).is_err());
        assert_eq!(store.get(1).unwrap(), PathBuf::from("/one"));
        assert_eq!(store.add_root("/one".into()).unwrap(), 1);
        assert_eq!(store.add_root("/two".into()).unwrap(), 2);
        store.remove(1).unwrap();
        assert!(store.get(1).is_err());
        assert!(store.remove(9).is_err());
        assert_eq!(fs::read_to_string(path).unwrap(), r#"[null,null,"/two"]"#);
    }

    #[cfg(windows)]
    #[test]
    fn writes_paths_like_windows() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("repositories.json");
        fs::write(&path, r#"["C:/code/one"]"#).unwrap();
        let store = Repositories::load(path).unwrap();
        assert_eq!(store.get(0).unwrap().to_str(), Some(r"C:\code\one"));
        assert_eq!(store.add_root("C:/code/one".into()).unwrap(), 0);
        crate::git::run(temp.path(), &["init", "-q"]).unwrap();
        assert!(!root(temp.path()).unwrap().to_str().unwrap().contains('/'));
    }

    #[test]
    fn projects_and_settings_survive_a_restart() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("repositories.json");
        let store = Repositories::load(path.clone()).unwrap();
        assert!(store.everything().unwrap().projects.is_empty());
        let list = vec![Project {
            id: 1,
            name: "Scanner".into(),
            repos: vec![3, 4],
        }];
        store.save_projects(&list).unwrap();
        store.save_settings(&serde_json::json!({"tab": 4})).unwrap();
        let all = Repositories::load(path).unwrap().everything().unwrap();
        assert_eq!(all.projects, list);
        assert_eq!(all.settings["tab"], 4);
        fs::write(temp.path().join("settings.json"), "{").unwrap();
        assert!(store.everything().is_ok());
        fs::write(temp.path().join("projects.json"), "{").unwrap();
        assert!(store.everything().is_err());
    }
}
