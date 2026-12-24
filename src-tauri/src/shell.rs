//! The user's own environment, editors and terminals.
use serde::Serialize;
use std::{
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{OnceLock, mpsc},
    time::Duration,
};

// Apps started from the Finder get a bare PATH. Hooks, LFS and credential helpers
// need the one from the user's shell. It is read once, off the main thread.
static SHELL_PATH: OnceLock<Option<String>> = OnceLock::new();

pub fn path() -> Option<&'static str> {
    SHELL_PATH
        .get_or_init(|| {
            if cfg!(windows) {
                return None;
            }
            let shell = std::env::var("SHELL").ok()?;
            let mut child = Command::new(shell)
                .args(["-ilc", "printf '\\n__RELAY__%s\\n' \"$PATH\""])
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .ok()?;
            let output = child.stdout.take()?;
            let (tx, rx) = mpsc::channel();
            std::thread::spawn(move || {
                let line = BufReader::new(output)
                    .lines()
                    .map_while(Result::ok)
                    .find_map(|l| l.strip_prefix("__RELAY__").map(str::to_owned));
                let _ = tx.send(line);
            });
            // A shell profile that waits for something must not hold up Git.
            let found = rx.recv_timeout(Duration::from_secs(4)).ok().flatten();
            let _ = child.kill();
            let _ = child.wait();
            found
        })
        .as_deref()
}

pub fn known_path(command: &mut Command) {
    if let Some(Some(path)) = SHELL_PATH.get() {
        command.env("PATH", path);
    }
}

/// The user's own PATH, for commands that start hooks or helpers.
pub fn own_path(command: &mut Command) {
    if let Some(path) = path() {
        command.env("PATH", path);
    }
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Tools {
    editors: Vec<&'static str>,
    terminals: Vec<&'static str>,
}

// Name shown to people, macOS app name, command for the other systems.
const EDITORS: &[(&str, &str, &str)] = &[
    ("Visual Studio Code", "Visual Studio Code", "code"),
    ("Cursor", "Cursor", "cursor"),
    ("Zed", "Zed", "zed"),
    ("Windsurf", "Windsurf", "windsurf"),
    ("VSCodium", "VSCodium", "codium"),
    (
        "VS Code Insiders",
        "Visual Studio Code - Insiders",
        "code-insiders",
    ),
    ("Sublime Text", "Sublime Text", "subl"),
    ("Android Studio", "Android Studio", "studio"),
    ("IntelliJ IDEA", "IntelliJ IDEA", "idea"),
    ("IntelliJ IDEA CE", "IntelliJ IDEA CE", "idea-ce"),
    ("WebStorm", "WebStorm", "webstorm"),
    ("PhpStorm", "PhpStorm", "phpstorm"),
    ("PyCharm", "PyCharm", "pycharm"),
    ("Rider", "Rider", "rider"),
    ("GoLand", "GoLand", "goland"),
    ("CLion", "CLion", "clion"),
    ("RubyMine", "RubyMine", "rubymine"),
    ("RustRover", "RustRover", "rustrover"),
    ("Fleet", "Fleet", "fleet"),
    ("Xcode", "Xcode", ""),
    ("Nova", "Nova", ""),
    ("BBEdit", "BBEdit", ""),
    ("TextMate", "TextMate", "mate"),
    ("MacVim", "MacVim", ""),
    ("VimR", "VimR", ""),
    ("Neovide", "Neovide", "neovide"),
    ("Emacs", "Emacs", "emacs"),
    ("Pulsar", "Pulsar", "pulsar"),
    ("RStudio", "RStudio", "rstudio"),
    ("Eclipse", "Eclipse", "eclipse"),
    ("Notepad++", "", "notepad++"),
];
const TERMINALS: &[(&str, &str, &str)] = &[
    ("Terminal", "Terminal", ""),
    ("iTerm", "iTerm", ""),
    ("Ghostty", "Ghostty", "ghostty"),
    ("Warp", "Warp", "warp-terminal"),
    ("WezTerm", "WezTerm", "wezterm"),
    ("kitty", "kitty", "kitty"),
    ("Alacritty", "Alacritty", "alacritty"),
    ("Hyper", "Hyper", "hyper"),
    ("Tabby", "Tabby", "tabby"),
    ("Windows Terminal", "", "wt"),
    ("PowerShell", "", "powershell"),
    ("GNOME Terminal", "", "gnome-terminal"),
    ("Konsole", "", "konsole"),
];

fn mac_app(name: &str) -> Option<PathBuf> {
    if name.is_empty() {
        return None;
    }
    let home = std::env::var("HOME").unwrap_or_default();
    [
        "/Applications".into(),
        format!("{home}/Applications"),
        "/System/Applications/Utilities".into(),
        "/Applications/Utilities".into(),
        "/Applications/Setapp".into(),
    ]
    .into_iter()
    .map(|dir| Path::new(&dir).join(format!("{name}.app")))
    .find(|app| app.exists())
}

pub fn on_path(name: &str) -> Option<PathBuf> {
    if name.is_empty() {
        return None;
    }
    let path = path()
        .map(std::ffi::OsString::from)
        .or_else(|| std::env::var_os("PATH"))?;
    let ends: &[&str] = if cfg!(windows) {
        &[".exe", ".cmd", ".bat"]
    } else {
        &[""]
    };
    std::env::split_paths(&path)
        .flat_map(|dir| ends.iter().map(move |end| dir.join(format!("{name}{end}"))))
        .find(|file| file.is_file())
}

fn installed(list: &'static [(&str, &str, &str)]) -> Vec<&'static str> {
    list.iter()
        .filter(|(_, app, bin)| {
            if cfg!(target_os = "macos") {
                mac_app(app).is_some()
            } else {
                on_path(bin).is_some()
            }
        })
        .map(|(name, ..)| *name)
        .collect()
}

pub fn tools() -> Tools {
    Tools {
        editors: installed(EDITORS),
        terminals: installed(TERMINALS),
    }
}

fn start(mut command: Command) -> Result<(), String> {
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    let mut child = command
        .spawn()
        .map_err(|e| format!("Could not open the app ({e})"))?;
    // Collect the exit code, so no finished process stays behind.
    std::thread::spawn(move || child.wait());
    Ok(())
}

/// Opens a folder or file. A custom command gets the path in place of "%", or at its end.
pub fn open(app: &str, target: &Path, terminal: bool) -> Result<(), String> {
    let list = if terminal { TERMINALS } else { EDITORS };
    let Some((_, mac, bin)) = list.iter().find(|(name, ..)| *name == app) else {
        let mut words = split(app).into_iter();
        let program = words.next().ok_or("Choose an app in the settings first.")?;
        let mut args: Vec<_> = words.collect();
        let place = target.to_string_lossy();
        if args.iter().any(|a| a.contains('%')) {
            args.iter_mut().for_each(|a| *a = a.replace('%', &place));
        } else {
            args.push(place.into_owned());
        }
        let mut command = if cfg!(target_os = "macos") && program.ends_with(".app") {
            let mut open = Command::new("open");
            open.args(["-a", &program]);
            open
        } else {
            Command::new(program)
        };
        command.args(args);
        if let Some(path) = path() {
            command.env("PATH", path);
        }
        return start(command);
    };
    let folder: Option<&[&str]> = match *bin {
        "kitty" => Some(&["--directory"]),
        "alacritty" => Some(&["--working-directory"]),
        "wezterm" => Some(&["start", "--cwd"]),
        "wt" => Some(&["-d"]),
        "konsole" => Some(&["--workdir"]),
        _ => None,
    };
    if cfg!(target_os = "macos") {
        let bundle = mac_app(mac).ok_or_else(|| format!("{app} is not installed."))?;
        let mut command = Command::new("open");
        match folder.filter(|_| terminal) {
            Some(args) => command
                .arg("-na")
                .arg(bundle)
                .arg("--args")
                .args(args)
                .arg(target),
            None => command.arg("-a").arg(bundle).arg(target),
        };
        return start(command);
    }
    let program = on_path(bin).ok_or_else(|| format!("{app} is not installed."))?;
    let mut command = Command::new(program);
    if terminal {
        command.current_dir(target);
        if let Some(args) = folder {
            command.args(args).arg(target);
        }
    } else {
        command.arg(target);
    }
    start(command)
}

// Words separated by spaces. Quotes keep a path with spaces together.
fn split(text: &str) -> Vec<String> {
    let mut words = vec![String::new()];
    let mut quote = None;
    for c in text.trim().chars() {
        match (quote, c) {
            (Some(q), c) if c == q => quote = None,
            (None, '"' | '\'') => quote = Some(c),
            (None, ' ') => words.push(String::new()),
            _ => words.last_mut().unwrap().push(c),
        }
    }
    words.retain(|w| !w.is_empty());
    words
}

/// Shows a file in the Finder or its counterpart.
pub fn reveal(target: &Path) -> Result<(), String> {
    if !target.exists() {
        return Err("This file is no longer on disk.".into());
    }
    let mut command;
    if cfg!(target_os = "macos") {
        command = Command::new("open");
        command.arg("-R").arg(target);
    } else if cfg!(windows) {
        command = Command::new("explorer");
        command.arg(format!("/select,{}", target.display()));
    } else {
        command = Command::new("xdg-open");
        command.arg(target.parent().unwrap_or(target));
    }
    start(command)
}

/// Opens a web address or a file with its usual app.
pub fn launch(target: &str) -> Result<(), String> {
    let mut command = if cfg!(target_os = "macos") {
        Command::new("open")
    } else if cfg!(windows) {
        Command::new("explorer")
    } else {
        Command::new("xdg-open")
    };
    command.arg(target);
    start(command)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_custom_commands_and_finds_the_shell_path() {
        assert_eq!(split("vim -c 'set nu'  %"), ["vim", "-c", "set nu", "%"]);
        assert_eq!(split("\"/a b/c\" --x"), ["/a b/c", "--x"]);
        assert!(split("  ").is_empty());
        assert!(cfg!(windows) || path().is_some_and(|p| p.contains("/bin")));
    }
}
