//! The list of repositories and the interface's own files.
use crate::git::{R, root};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};

/// A named group of repositories that are worked on together.
#[derive(Serialize, Deserialize, Debug, PartialEq)]
pub struct Project {
    pub id: usize,
    pub name: String,
    pub repos: Vec<usize>,
}

/// Everything the interface needs to start.
#[derive(Serialize)]
pub struct Loaded {
    repos: Vec<Option<Known>>,
    projects: Vec<Project>,
    settings: serde_json::Value,
}

#[derive(Serialize)]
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
        Ok(Self {
            roots: Mutex::new(read(&path)?),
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

    pub fn get(&self, id: usize) -> R<PathBuf> {
        let root = self.roots.lock().unwrap().get(id).cloned().flatten();
        root.ok_or_else(|| "Unknown repository".into())
    }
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
