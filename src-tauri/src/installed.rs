//! Finds programs on Windows the way their installers record them, as most are not on PATH.
use std::path::{Path, PathBuf};

/// What an installer wrote about a program.
#[derive(Default)]
struct App {
    name: String,
    version: String,
    icon: String,
    folder: String,
    uninstall: String,
}

// An icon or uninstaller entry can have quotes, options and an icon number around the path.
fn clean(text: &str) -> &str {
    let text = text.trim();
    if let Some(rest) = text.strip_prefix('"') {
        return rest.split('"').next().unwrap_or(rest);
    }
    match text.rsplit_once(',') {
        Some((path, number)) if number.trim().parse::<i32>().is_ok() => path,
        _ => text,
    }
}

/// The newest installed copy of a program.
fn newest(apps: &[App], bin: &str) -> Option<PathBuf> {
    let files = match bin {
        "code" => vec!["Code.exe".into()],
        "code-insiders" => vec!["Code - Insiders.exe".into()],
        "codium" => vec!["VSCodium.exe".into()],
        "idea-ce" => vec!["idea64.exe".into(), "idea.exe".into()],
        _ => vec![format!("{bin}64.exe"), format!("{bin}.exe")],
    };
    let find = |app: &App| {
        let icon = Path::new(clean(&app.icon));
        let folder = Path::new(clean(&app.folder));
        let above = Path::new(clean(&app.uninstall)).parent();
        files.iter().find_map(|file| {
            let named = icon
                .file_name()
                .is_some_and(|name| name.eq_ignore_ascii_case(file));
            named
                .then(|| icon.to_path_buf())
                .into_iter()
                .chain([folder.join(file), folder.join("bin").join(file)])
                .chain(above.map(|dir| dir.join("bin").join(file)))
                .find(|path| path.is_absolute() && path.is_file())
        })
    };
    apps.iter()
        // Both editions of IntelliJ IDEA use the same file name.
        .filter(|app| {
            !bin.starts_with("idea") || app.name.contains("Community") == (bin == "idea-ce")
        })
        .filter_map(|app| {
            let version: Vec<u32> = app
                .version
                .split('.')
                .map_while(|n| n.parse().ok())
                .collect();
            Some((version, find(app)?))
        })
        .max()
        .map(|(_, path)| path)
}

#[cfg(windows)]
pub struct Installed(Vec<App>);

#[cfg(windows)]
impl Installed {
    pub fn read() -> Self {
        use windows_registry::{CURRENT_USER, LOCAL_MACHINE};
        const APPS: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall";
        const APPS_32: &str = r"Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall";
        let mut apps = vec![];
        for (hive, path) in [
            (CURRENT_USER, APPS),
            (LOCAL_MACHINE, APPS),
            (LOCAL_MACHINE, APPS_32),
        ] {
            let Ok(list) = hive.open(path) else { continue };
            let Ok(names) = list.keys() else { continue };
            for key in names.filter_map(|name| list.open(name).ok()) {
                let text = |name| key.get_string(name).unwrap_or_default();
                apps.push(App {
                    name: text("DisplayName"),
                    version: text("DisplayVersion"),
                    icon: text("DisplayIcon"),
                    folder: text("InstallLocation"),
                    uninstall: text("UninstallString"),
                });
            }
        }
        Self(apps)
    }

    pub fn find(&self, bin: &str) -> Option<PathBuf> {
        use windows_registry::{CLASSES_ROOT, CURRENT_USER, LOCAL_MACHINE};
        let text = |hive: &windows_registry::Key, path, name| {
            hive.open(path).and_then(|key| key.get_string(name)).ok()
        };
        let path = match bin {
            "" => return None,
            "git-bash" => text(LOCAL_MACHINE, r"Software\GitForWindows", "InstallPath")
                .map(|folder| Path::new(&folder).join("git-bash.exe")),
            "alacritty" => text(
                CLASSES_ROOT,
                r"Directory\Background\shell\Open Alacritty here",
                "Icon",
            )
            .map(PathBuf::from),
            "warp-terminal" => {
                text(CURRENT_USER, r"Software\Warp.dev\Warp", "InstallationPath").map(PathBuf::from)
            }
            _ => None,
        };
        path.filter(|path| path.is_file())
            .or_else(|| newest(&self.0, bin))
    }
}

/// Windows has wsl.exe even when no Linux system is installed.
#[cfg(windows)]
pub fn has_linux() -> bool {
    windows_registry::CURRENT_USER
        .open(r"Software\Microsoft\Windows\CurrentVersion\Lxss")
        .and_then(|key| key.get_string("DefaultDistribution"))
        .is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_newest_program_an_installer_recorded() {
        assert_eq!(clean(r#""C:\a b\x.exe",0"#), r"C:\a b\x.exe");
        assert_eq!(clean(r"C:\a, b\x.exe,0"), r"C:\a, b\x.exe");
        assert_eq!(clean(r"C:\a, b\x.exe"), r"C:\a, b\x.exe");

        let home = tempfile::tempdir().unwrap();
        let file = |name: &str| {
            let path = home.path().join(name);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, "").unwrap();
            path
        };
        let app = |name: &str, version: &str| App {
            name: name.into(),
            version: version.into(),
            ..App::default()
        };
        let text = |path: &Path| path.to_str().unwrap().to_owned();
        let code = file("code/Code.exe");
        let old = file("idea9/bin/idea64.exe");
        let new = file("idea10/bin/idea64.exe");
        let community = file("ce/bin/idea64.exe");
        let studio = file("studio/bin/studio64.exe");
        let apps = [
            App {
                icon: text(&code) + ",0",
                ..app("Microsoft Visual Studio Code (User)", "1.99.0")
            },
            App {
                folder: text(&home.path().join("idea10")),
                ..app("IntelliJ IDEA", "10.1")
            },
            App {
                icon: text(&old),
                ..app("IntelliJ IDEA", "9.3")
            },
            App {
                icon: text(&community),
                ..app("IntelliJ IDEA Community Edition", "11")
            },
            App {
                uninstall: text(&home.path().join("studio/uninstall.exe")),
                ..app("Android Studio", "2025.1")
            },
            app("No paths", ""),
        ];
        assert_eq!(newest(&apps, "code"), Some(code));
        assert_eq!(newest(&apps, "idea"), Some(new));
        assert_eq!(newest(&apps, "idea-ce"), Some(community));
        assert_eq!(newest(&apps, "studio"), Some(studio));
        assert_eq!(newest(&apps, "code-insiders"), None);
    }
}
