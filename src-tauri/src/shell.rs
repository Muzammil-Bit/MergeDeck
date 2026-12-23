//! The user's own environment, credential questions, editors and terminals.
use serde::Serialize;
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Mutex, OnceLock, mpsc},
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

/// Git and SSH ask through a small copy of this program, which passes the question to the window.
struct Asker {
    port: u16,
    token: String,
}
static ASKER: OnceLock<Asker> = OnceLock::new();
static WAITING: Mutex<Option<HashMap<u64, mpsc::Sender<Option<String>>>>> = Mutex::new(None);

#[derive(Serialize, Clone)]
pub struct Question {
    key: u64,
    text: String,
}

pub fn listen(show: impl Fn(Question) + Send + Sync + 'static) {
    let Ok(listener) = TcpListener::bind(("127.0.0.1", 0)) else {
        return;
    };
    let Ok(address) = listener.local_addr() else {
        return;
    };
    // The temporary file name is random, which makes it a secret only our children learn.
    let Ok(secret) = tempfile::Builder::new().rand_bytes(32).tempfile() else {
        return;
    };
    let token = secret.path().file_name().unwrap().to_string_lossy().into();
    if ASKER
        .set(Asker {
            port: address.port(),
            token,
        })
        .is_err()
    {
        return;
    }
    let show = std::sync::Arc::new(show);
    std::thread::spawn(move || {
        for (key, stream) in listener.incoming().flatten().enumerate() {
            let show = show.clone();
            std::thread::spawn(move || serve(key as u64, stream, &*show));
        }
    });
}

fn serve(key: u64, stream: TcpStream, show: &dyn Fn(Question)) -> Option<()> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let mut lines = BufReader::new(stream.try_clone().ok()?).lines();
    if lines.next()?.ok()? != ASKER.get()?.token {
        return None;
    }
    let text = serde_json::from_str(&lines.next()?.ok()?).ok()?;
    let (tx, rx) = mpsc::channel();
    WAITING
        .lock()
        .unwrap()
        .get_or_insert_default()
        .insert(key, tx);
    show(Question { key, text });
    let answer = rx.recv_timeout(Duration::from_secs(300)).ok().flatten();
    WAITING.lock().unwrap().as_mut()?.remove(&key);
    let mut stream = stream;
    writeln!(stream, "{}", serde_json::to_string(&answer).ok()?).ok()
}

pub fn answer(key: u64, value: Option<String>) {
    if let Some(tx) = WAITING.lock().unwrap().as_ref().and_then(|w| w.get(&key)) {
        let _ = tx.send(value);
    }
}

/// Runs instead of the app when Git or SSH started this program to ask something.
pub fn ask_if_asked() {
    let (Ok(port), Ok(token)) = (
        std::env::var("RELAY_ASK_PORT"),
        std::env::var("RELAY_ASK_TOKEN"),
    ) else {
        return;
    };
    let ask = || -> Option<String> {
        let question = std::env::args().nth(1)?;
        let mut stream = TcpStream::connect(("127.0.0.1", port.parse().ok()?)).ok()?;
        writeln!(
            stream,
            "{token}\n{}",
            serde_json::to_string(&question).ok()?
        )
        .ok()?;
        let reply = BufReader::new(stream).lines().next()?.ok()?;
        serde_json::from_str::<Option<String>>(&reply).ok()?
    };
    match ask() {
        Some(text) => {
            println!("{text}");
            std::process::exit(0)
        }
        None => std::process::exit(1),
    }
}

pub fn known_path(command: &mut Command) {
    if let Some(Some(path)) = SHELL_PATH.get() {
        command.env("PATH", path);
    }
}

pub fn prepare(command: &mut Command, ask: bool) {
    if let Some(path) = path() {
        command.env("PATH", path);
    }
    let me = std::env::current_exe().ok();
    match (ask, ASKER.get(), me) {
        (true, Some(asker), Some(me)) => {
            command
                .env("GIT_ASKPASS", &me)
                .env("SSH_ASKPASS", &me)
                .env("SSH_ASKPASS_REQUIRE", "force")
                .env("RELAY_ASK_PORT", asker.port.to_string())
                .env("RELAY_ASK_TOKEN", &asker.token);
        }
        _ => {
            command
                .env("GIT_ASKPASS", if cfg!(windows) { "" } else { "false" })
                .env("SSH_ASKPASS_REQUIRE", "never")
                .env("GCM_INTERACTIVE", "never");
        }
    }
}

#[derive(Serialize)]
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

    #[test]
    fn passes_questions_on_and_returns_the_answer() {
        listen(|q| answer(q.key, Some(format!("re: {}", q.text))));
        let asker = ASKER.get().unwrap();
        let ask = |token: &str| {
            let mut stream = TcpStream::connect(("127.0.0.1", asker.port)).unwrap();
            writeln!(stream, "{token}\n\"Password?\"").unwrap();
            BufReader::new(stream).lines().next()
        };
        assert_eq!(ask(&asker.token).unwrap().unwrap(), "\"re: Password?\"");
        assert!(!matches!(ask("wrong"), Some(Ok(_))));
    }
}
