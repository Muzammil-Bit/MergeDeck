//! Checks on what the interface names, before any of it reaches Git or the disk.
use crate::git::R;
use std::path::{Component, Path};

/// Only files inside of the repository.
pub fn inside(name: &str) -> R {
    let normal = |c| matches!(c, Component::Normal(_));
    if name.is_empty() || !Path::new(name).components().all(normal) {
        return Err("Invalid file path".into());
    }
    Ok(())
}

pub fn valid_hash(id: &str) -> R {
    if matches!(id.len(), 40 | 64) && id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Ok(());
    }
    Err("Choose a commit".into())
}
