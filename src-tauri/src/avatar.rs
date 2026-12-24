//! What a repository looks like from the outside: its own logo and the kind of project it is.
use crate::git::{self, Options, R};
use serde::Serialize;
use std::{collections::HashSet, path::Path};

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename = "Look"))]
pub struct Found {
    /// Logos and app icons, the best one first.
    pub pictures: Vec<String>,
    pub kind: Option<&'static str>,
}

/// Icons every new Flutter project starts with. They say nothing about this one.
const PLACEHOLDERS: &str = "0467bf12aa 09d4391482 0a3f5fa40f 0ec3034392 13b35eba55 17987b79bb 28c6bf0301 2ccbfd967d 2f1632cfdd 321773cd85 326c0e72c9 4cd7b0099c 4cde12118d 4d6372eebd 502f463a9b 6a84f41e14 6ed2d933e1 7353c41ecf 75b2d164a5 797d452e45 82b6f9d9a3 84ac32ae7d 8953cba090 8aaa46ac1a a6d6b8609d bdb57226d5 c4df70d39d c8f9ed8f5c d0e1f58536 d0ef06e7ed d5f1c8d34e d69c56691f db77bb4b7b dc9ada4725 dcdc2306c2 e9f5fea27c eb9b4d76e5 f083318e09 f091b6b0bc fe730945a0";

/// Folders with files of other people or other purposes.
const FOREIGN: &[&str] = &[
    "node_modules",
    "vendor",
    "third_party",
    "pods",
    "test",
    "tests",
    "__tests__",
    "fixtures",
    "example",
    "examples",
    "build",
    "dist",
];

/// How likely a picture is the face of the whole project. Higher is better.
fn rank(path: &str) -> Option<i32> {
    let (stem, kind) = path.rsplit_once('.')?;
    if !matches!(kind, "png" | "svg" | "ico" | "webp" | "jpg" | "jpeg") {
        return None;
    }
    let (folder, name) = stem.rsplit_once('/').unwrap_or(("", stem));
    let parent = folder.rsplit('/').next().unwrap_or("");
    let score = if parent.ends_with(".appiconset") {
        if name.contains("1024") || name.contains("512") {
            100
        } else if name.contains("60x60@3x") || name.contains("256") {
            98
        } else {
            90
        }
    } else if name == "ic_launcher" {
        match parent {
            "mipmap-xxxhdpi" => 96,
            "mipmap-xxhdpi" => 94,
            _ => return None,
        }
    } else if name.starts_with("apple-touch-icon") {
        88
    } else if matches!(name, "icon-192" | "icon-512" | "128x128" | "128x128@2x")
        || name.starts_with("android-chrome-")
    {
        87
    } else if matches!(name, "icon" | "app-icon" | "app_icon" | "appicon") {
        86
    } else if name == "logo" {
        84
    } else if name == "favicon" {
        match kind {
            "svg" => 82,
            "png" => 78,
            _ => 70,
        }
    } else if name.starts_with("logo-") || name.starts_with("logo_") {
        74
    } else {
        return None;
    };
    if folder.split('/').any(|part| FOREIGN.contains(&part)) {
        return None;
    }
    Some(score - 2 * folder.split('/').count() as i32)
}

/// The kind of project, by files near the top that only such a project has.
fn kind(near: &HashSet<&str>, endings: &HashSet<&str>, package: &str) -> Option<&'static str> {
    let has = |names: &[&str]| names.iter().any(|name| near.contains(name));
    let ends = |kinds: &[&str]| kinds.iter().any(|kind| endings.contains(kind));
    let uses = |names: &[&str]| {
        names
            .iter()
            .any(|name| package.contains(&format!("\"{name}\"")))
    };
    Some(
        if has(&["project.godot", "projectversion.txt"]) || ends(&["uproject"]) {
            "game"
        } else if has(&["pubspec.yaml", "podfile", "androidmanifest.xml"])
            || uses(&["react-native", "expo", "@capacitor/core"])
        {
            "phone"
        } else if has(&["tauri.conf.json"]) || uses(&["electron"]) {
            "window"
        } else if has(&[
            "mkdocs.yml",
            "docusaurus.config.js",
            "docusaurus.config.ts",
            "book.toml",
        ]) {
            "book"
        } else if ends(&["tf"]) || has(&["chart.yaml", "pulumi.yaml", "ansible.cfg"]) {
            "cloud"
        } else if has(&[
            "go.mod",
            "manage.py",
            "artisan",
            "pom.xml",
            "build.gradle",
            "config.ru",
            "nest-cli.json",
        ]) || ends(&["sln", "slnx", "csproj"])
            || uses(&["express", "fastify", "@nestjs/core", "hono", "koa"])
        {
            "server"
        } else if has(&["index.html", "angular.json"])
            || uses(&["next", "nuxt", "astro", "react", "vue", "svelte", "gatsby"])
        {
            "globe"
        } else if ends(&["ipynb"]) {
            "chart"
        } else if ends(&["sql"]) {
            "database"
        } else if has(&[
            "package.json",
            "cargo.toml",
            "pyproject.toml",
            "setup.py",
            "gemfile",
            "composer.json",
            "package.swift",
        ]) {
            "code"
        } else if has(&[".zshrc", ".bashrc"]) || ends(&["sh"]) {
            "terminal"
        } else {
            return None;
        },
    )
}

pub fn look(root: &Path) -> R<Found> {
    let options = Options {
        limit: 64 * 1024 * 1024,
        ..Options::default()
    };
    let raw = git::bytes(root, &["ls-files", "-s", "-z"], options)?;
    let text = String::from_utf8_lossy(&raw);
    let entries = || {
        text.split('\0').filter_map(|entry| {
            let (about, path) = entry.split_once('\t')?;
            Some((about.split(' ').nth(1)?, path))
        })
    };
    let mut pictures = vec![];
    for (hash, path) in entries() {
        // Most files are no pictures, and those need no closer look.
        let end = path.rsplit('.').next().unwrap_or("");
        if end.len() > 4 || PLACEHOLDERS.contains(&hash[..10]) {
            continue;
        }
        if let Some(score) = rank(&path.to_ascii_lowercase()) {
            pictures.push((score, hash, path));
        }
    }
    pictures.sort_by_key(|(score, _, path)| (-score, path.len()));
    let mut seen = HashSet::new();
    pictures.retain(|(_, hash, _)| seen.insert(*hash));

    let top: String = entries()
        .map(|(_, path)| path)
        .filter(|path| path.bytes().filter(|&b| b == b'/').count() < 2)
        .collect::<Vec<_>>()
        .join("\0")
        .to_ascii_lowercase();
    let near: HashSet<&str> = top
        .split('\0')
        .filter_map(|path| path.rsplit('/').next())
        .collect();
    let endings = near
        .iter()
        .filter_map(|name| Some(name.rsplit_once('.')?.1))
        .collect();
    let package = std::fs::read_to_string(root.join("package.json")).unwrap_or_default();
    Ok(Found {
        pictures: pictures
            .into_iter()
            .take(6)
            .map(|(_, _, path)| path.into())
            .collect(),
        kind: kind(&near, &endings, &package),
    })
}
