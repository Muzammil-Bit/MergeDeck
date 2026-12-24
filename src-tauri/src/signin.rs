//! What Git and SSH ask while they run, and the sign-ins people typed.
use serde::Serialize;
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Write},
    net::{TcpListener, TcpStream},
    path::PathBuf,
    process::Command,
    sync::{Arc, Mutex, MutexGuard, OnceLock, mpsc},
    time::Duration,
};

/// Git and SSH ask through a small copy of this program, which passes the question to the window.
struct Asker {
    port: u16,
    token: String,
}
static ASKER: OnceLock<Asker> = OnceLock::new();

#[derive(Serialize, Clone, Debug)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Question {
    key: u64,
    /// The words of Git or SSH.
    text: String,
    /// Set when this asks for a name and a password.
    #[serde(rename = "signIn")]
    sign_in: Option<Wanted>,
}

#[derive(Serialize, Clone, Debug)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Wanted {
    /// The server's address, without a name in it.
    place: String,
    user: Option<String>,
    /// The address or a credential helper already decided the name.
    fixed: bool,
    /// The server refused the last try.
    refused: bool,
}

#[derive(Clone, Default)]
struct SignIn {
    number: u64,
    place: String,
    user: String,
    password: String,
}

/// A question on screen. Everybody who needs the same sign-in waits for the same one.
struct Open {
    key: u64,
    about: Option<Prompt>,
    waiting: Vec<mpsc::Sender<Option<SignIn>>>,
}

#[derive(Default)]
struct Try {
    silent: bool,
    used: Vec<SignIn>,
    /// Git's error and the sign-ins from the last round.
    refused: Option<(String, Vec<SignIn>)>,
    dismissed: Option<String>,
}

/// Sign-ins stay in memory only. Git itself hands the good ones to its password store.
#[derive(Default)]
struct State {
    last: u64,
    kept: Vec<SignIn>,
    open: Vec<Open>,
    tries: HashMap<u64, Try>,
}
static STATE: Mutex<Option<State>> = Mutex::new(None);

impl State {
    fn number(&mut self) -> u64 {
        self.last += 1;
        self.last
    }
}

fn with<T>(work: impl FnOnce(&mut State) -> T) -> T {
    let mut state: MutexGuard<_> = STATE.lock().unwrap();
    work(state.get_or_insert_default())
}

#[derive(Clone, PartialEq, Debug)]
struct Prompt {
    place: String,
    /// Only a question for a password names somebody.
    user: Option<String>,
}

impl Prompt {
    /// Git writes "Username for 'https://host': " and "Password for 'https://name@host': ".
    /// Git LFS uses double quotes.
    fn parse(text: &str) -> Option<Self> {
        let (secret, rest) = match text.strip_prefix("Username for ") {
            Some(rest) => (false, rest),
            None => (true, text.strip_prefix("Password for ")?),
        };
        let url = rest.trim().trim_end_matches(':').trim_matches(['\'', '"']);
        let (scheme, rest) = url.split_once("://")?;
        let (host, path) = rest.split_at(rest.find('/').unwrap_or(rest.len()));
        let (user, host) = match host.rsplit_once('@') {
            Some((user, host)) => (Some(user), host),
            None => (None, host),
        };
        // Without a name there is nothing to pair the password with.
        if secret && user.is_none_or(str::is_empty) {
            return None;
        }
        Some(Self {
            place: format!("{scheme}://{host}{path}"),
            user: user.filter(|_| secret).map(plain),
        })
    }

    fn fits(&self, found: &SignIn) -> bool {
        // Older versions of Git do not escape the name, so a "%" may be part of it.
        let same = |user: &String| *user == found.user || *user == plain(&found.user);
        self.place == found.place && self.user.as_ref().is_none_or(same)
    }
}

/// Undoes the escapes of an address.
fn plain(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut result = vec![];
    let mut i = 0;
    while i < bytes.len() {
        let code = (bytes[i] == b'%')
            .then(|| std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok())
            .flatten()
            .and_then(|hex| u8::from_str_radix(hex, 16).ok());
        result.push(code.unwrap_or(bytes[i]));
        i += if code.is_some() { 3 } else { 1 };
    }
    String::from_utf8_lossy(&result).into_owned()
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
    let show = Arc::new(show);
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let show = show.clone();
            std::thread::spawn(move || serve(stream, &*show));
        }
    });
}

fn serve(mut stream: TcpStream, show: &dyn Fn(Question)) -> Option<()> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let mut lines = BufReader::new(stream.try_clone().ok()?).lines();
    if lines.next()?.ok()? != ASKER.get()?.token {
        return None;
    }
    let id = lines.next()?.ok()?.parse().unwrap_or(0);
    let text: String = serde_json::from_str(&lines.next()?.ok()?).ok()?;
    let answer = reply(id, text, show);
    writeln!(stream, "{}", serde_json::to_string(&answer).ok()?).ok()
}

fn reply(id: u64, text: String, show: &dyn Fn(Question)) -> Option<String> {
    let about = Prompt::parse(&text);
    let secret = about.as_ref().is_none_or(|a| a.user.is_some());
    let part = |found: SignIn| if secret { found.password } else { found.user };
    let (tx, rx) = mpsc::channel();
    let (key, question) = match with(|state| {
        let attempt = state.tries.get(&id);
        if let Some(about) = &about {
            // The password has to belong to the name this command got a moment ago.
            let used = attempt.map_or(&[][..], |a| &a.used);
            let mut known = used.iter().chain(state.kept.iter().rev());
            if let Some(found) = known.find(|s| about.fits(s)).cloned() {
                if let Some(attempt) = state.tries.get_mut(&id) {
                    attempt.used.push(found.clone());
                }
                return Err(Some(found));
            }
        }
        if attempt.is_some_and(|a| a.silent) {
            return Err(None);
        }
        let same = |open: &&mut Open| about.is_some() && open.about == about;
        if let Some(open) = state.open.iter_mut().find(same) {
            open.waiting.push(tx);
            return Ok((open.key, None));
        }
        let sign_in = about.as_ref().map(|about| {
            let host = about.place.split("://").last().unwrap_or_default();
            let last = attempt
                .and_then(|a| a.refused.as_ref())
                .filter(|(error, _)| error.contains(host));
            let before = last.and_then(|(_, used)| used.iter().find(|s| s.place == about.place));
            Wanted {
                place: about.place.clone(),
                user: about.user.clone().or(before.map(|s| s.user.clone())),
                fixed: about.user.is_some(),
                refused: last.is_some(),
            }
        });
        let key = state.number();
        state.open.push(Open {
            key,
            about: about.clone(),
            waiting: vec![tx],
        });
        Ok((key, Some(Question { key, text, sign_in })))
    }) {
        Ok(asked) => asked,
        Err(known) => return known.map(part),
    };
    if let Some(question) = question {
        show(question);
    }
    let found = rx.recv_timeout(Duration::from_secs(300)).ok().flatten();
    with(|state| {
        state.open.retain(|open| open.key != key);
        if let (Some(attempt), Some(about)) = (state.tries.get_mut(&id), &about) {
            match &found {
                Some(found) => attempt.used.push(found.clone()),
                None => attempt.dismissed = Some(about.place.clone()),
            }
        }
    });
    found.map(part)
}

/// The name only matters for a sign-in whose name was still open.
pub fn answer(key: u64, user: Option<String>, value: Option<String>) {
    with(|state| {
        let Some(at) = state.open.iter().position(|open| open.key == key) else {
            return;
        };
        let Open { about, waiting, .. } = state.open.swap_remove(at);
        let found = value.map(|password| SignIn {
            number: state.number(),
            user: about
                .as_ref()
                .and_then(|a| a.user.clone())
                .or(user)
                .unwrap_or_default(),
            place: about.as_ref().map(|a| a.place.clone()).unwrap_or_default(),
            password,
        });
        if let (Some(found), Some(_)) = (&found, about) {
            state
                .kept
                .retain(|s| s.place != found.place || s.user != found.user);
            state.kept.push(found.clone());
        }
        for tx in waiting {
            let _ = tx.send(found.clone());
        }
    });
}

/// One Git command and its repeats after a refused sign-in.
pub struct Attempt(u64);

impl Attempt {
    pub fn new(silent: bool) -> Self {
        Self(with(|state| {
            let id = state.number();
            let attempt = Try {
                silent,
                ..Try::default()
            };
            state.tries.insert(id, attempt);
            id
        }))
    }

    pub fn prepare(&self, command: &mut Command) {
        command.env("RELAY_ASK_TRY", self.0.to_string());
    }

    /// Forgets what the server refused. True when asking again can help.
    pub fn refused(&self, error: &str) -> bool {
        let refused = error.contains("Authentication failed for");
        // Somebody else may have access. Some servers hide a repository instead of refusing it.
        let forget = refused
            || ["Authentication required", "error: 403", "not found"]
                .iter()
                .any(|words| error.contains(words));
        if !forget {
            return false;
        }
        with(|state| {
            let Some(attempt) = state.tries.get_mut(&self.0) else {
                return false;
            };
            let used = std::mem::take(&mut attempt.used);
            // Another command may have a newer sign-in for the same place by now.
            state
                .kept
                .retain(|kept| used.iter().all(|s| s.number != kept.number));
            // Git drops a saved password when it is refused, so the first repeat asks for a new one.
            // After that, a failure without a question would only repeat itself.
            let again = refused
                && !attempt.silent
                && attempt.dismissed.is_none()
                && ASKER.get().is_some()
                && (attempt.refused.is_none() || !used.is_empty());
            attempt.refused = Some((error.into(), used));
            again
        })
    }

    /// The server whose question was closed without an answer.
    pub fn dismissed(&self) -> Option<String> {
        with(|state| state.tries.get(&self.0)?.dismissed.clone())
    }
}

impl Drop for Attempt {
    fn drop(&mut self) {
        with(|state| state.tries.remove(&self.0));
    }
}

fn program() -> Option<PathBuf> {
    #[cfg(test)]
    return tests::program();
    #[cfg(not(test))]
    std::env::current_exe().ok()
}

/// Decides what happens when Git or SSH has a question.
pub enum Ask {
    Never,
    /// Only with a sign-in that is still in memory.
    Silent,
    Window,
}

pub fn prepare(command: &mut Command, ask: Ask) {
    let asker = match ask {
        Ask::Never => None,
        _ => ASKER.get().zip(program()),
    };
    match &asker {
        Some((asker, me)) => command
            .env("GIT_ASKPASS", me)
            .env("RELAY_ASK_PORT", asker.port.to_string())
            .env("RELAY_ASK_TOKEN", &asker.token),
        None => command.env("GIT_ASKPASS", if cfg!(windows) { "" } else { "false" }),
    };
    match (ask, asker) {
        (Ask::Window, Some((_, me))) => command
            .env("SSH_ASKPASS", me)
            .env("SSH_ASKPASS_REQUIRE", "force"),
        _ => command
            .env("SSH_ASKPASS_REQUIRE", "never")
            .env("GCM_INTERACTIVE", "never"),
    };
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
        let id = std::env::var("RELAY_ASK_TRY").unwrap_or_default();
        let mut stream = TcpStream::connect(("127.0.0.1", port.parse().ok()?)).ok()?;
        let question = serde_json::to_string(&question).ok()?;
        writeln!(stream, "{token}\n{id}\n{question}").ok()?;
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

#[cfg(test)]
mod tests {
    use super::*;

    /// The test program cannot answer for Git, so a script does what `ask_if_asked` does.
    pub fn program() -> Option<PathBuf> {
        static SCRIPT: OnceLock<tempfile::TempPath> = OnceLock::new();
        let path = SCRIPT.get_or_init(|| {
            let mut file = tempfile::NamedTempFile::new().unwrap();
            let text = r#"#!/bin/bash
exec 3<>"/dev/tcp/127.0.0.1/$RELAY_ASK_PORT"
printf '%s\n%s\n"%s"\n' "$RELAY_ASK_TOKEN" "$RELAY_ASK_TRY" "$1" >&3
read -r reply <&3
[ "$reply" = null ] && exit 1
reply="${reply#\"}"
printf '%s\n' "${reply%\"}"
"#;
            file.write_all(text.as_bytes()).unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let mode = std::fs::Permissions::from_mode(0o700);
                file.as_file().set_permissions(mode).unwrap();
            }
            file.into_temp_path()
        });
        Some(path.to_path_buf())
    }

    #[test]
    fn reads_what_git_asks() {
        let read = |text| Prompt::parse(text).map(|p| (p.place, p.user));
        let place = |text: &str| text.to_owned();
        assert_eq!(
            read("Username for 'https://git.corp:8443': "),
            Some((place("https://git.corp:8443"), None))
        );
        for text in [
            "Password for 'https://sam%40corp.com@git.corp/a/b.git': ",
            "Password for \"https://sam@corp.com@git.corp/a/b.git\": ",
        ] {
            let user = Some(place("sam@corp.com"));
            assert_eq!(read(text), Some((place("https://git.corp/a/b.git"), user)));
        }
        assert_eq!(read("Password for 'https://git.corp': "), None);
        assert_eq!(read("Enter passphrase for key '/a/b': "), None);
        assert_eq!(plain("100%"), "100%");
    }

    #[cfg(unix)]
    mod server {
        use super::*;
        use crate::git::{Login, Options, R, run, run_with};
        use std::{
            io::Read,
            path::Path,
            process::Stdio,
            sync::atomic::{AtomicUsize, Ordering},
        };

        /// Serves the repositories in a folder to everybody who sends "Basic <accepted>".
        fn serve_git(folder: PathBuf, accepted: Arc<Mutex<&'static str>>) -> u16 {
            let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
            let port = listener.local_addr().unwrap().port();
            let handle = move |mut stream: TcpStream| -> Option<()> {
                let mut reader = BufReader::new(stream.try_clone().ok()?);
                let mut lines = vec![];
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).ok()?;
                    if line.trim().is_empty() {
                        break;
                    }
                    lines.push(line.trim().to_owned());
                }
                let header = |name: &str| {
                    lines.iter().find_map(|line| {
                        let (key, value) = line.split_once(": ")?;
                        key.eq_ignore_ascii_case(name).then(|| value.to_owned())
                    })
                };
                let size = header("Content-Length").map_or(0, |n| n.parse().unwrap());
                let mut body = vec![0; size];
                reader.read_exact(&mut body).ok()?;
                let wanted = format!("Basic {}", accepted.lock().unwrap());
                if header("Authorization") != Some(wanted) {
                    let refusal = "HTTP/1.1 401 No\r\nConnection: close\r\nContent-Length: 0\r\n\
                        WWW-Authenticate: Basic realm=\"x\"\r\n\r\n";
                    return stream.write_all(refusal.as_bytes()).ok();
                }
                let mut first = lines.first()?.split(' ');
                let (method, url) = (first.next()?, first.next()?);
                let (path, query) = url.split_once('?').unwrap_or((url, ""));
                let mut git = Command::new("git")
                    .arg("http-backend")
                    .env("GIT_PROJECT_ROOT", &folder)
                    .env("GIT_HTTP_EXPORT_ALL", "1")
                    .env("REMOTE_USER", "sam")
                    .env("REQUEST_METHOD", method)
                    .env("PATH_INFO", path)
                    .env("QUERY_STRING", query)
                    .env("CONTENT_LENGTH", size.to_string())
                    .env("CONTENT_TYPE", header("Content-Type").unwrap_or_default())
                    .stdin(Stdio::piped())
                    .stdout(Stdio::piped())
                    .spawn()
                    .unwrap();
                git.stdin.take()?.write_all(&body).ok()?;
                let output = git.wait_with_output().ok()?.stdout;
                stream
                    .write_all(b"HTTP/1.1 200 OK\r\nConnection: close\r\n")
                    .ok()?;
                stream.write_all(&output).ok()
            };
            let handle = Arc::new(handle);
            std::thread::spawn(move || {
                for stream in listener.incoming().flatten() {
                    let handle = handle.clone();
                    std::thread::spawn(move || handle(stream));
                }
            });
            port
        }

        // One test, because there is one listener for the whole program.
        #[test]
        fn asks_until_the_server_accepts_and_remembers_it() {
            type Answers = Vec<Option<(&'static str, &'static str)>>;
            static ANSWERS: Mutex<Answers> = Mutex::new(vec![]);
            static SEEN: Mutex<Vec<Question>> = Mutex::new(vec![]);
            static WAIT_FOR: AtomicUsize = AtomicUsize::new(1);
            listen(|q| {
                if q.sign_in.is_none() {
                    return answer(q.key, None, Some(format!("re: {}", q.text)));
                }
                // The other commands join the question that is already there.
                let joined = || {
                    with(|s| {
                        let open = s.open.iter().find(|open| open.key == q.key);
                        open.is_none_or(|open| {
                            open.waiting.len() >= WAIT_FOR.load(Ordering::SeqCst)
                        })
                    })
                };
                while !joined() {
                    std::thread::sleep(Duration::from_millis(5));
                }
                let (key, next) = (q.key, ANSWERS.lock().unwrap().remove(0));
                SEEN.lock().unwrap().push(q);
                let (user, password) = next.unzip();
                answer(key, user.map(str::to_owned), password.map(str::to_owned));
            });
            let asked = || {
                let seen = std::mem::take(&mut *SEEN.lock().unwrap());
                let flat = |q: Question| q.sign_in.map(|w| (w.user, w.refused)).unwrap();
                seen.into_iter().map(flat).collect::<Vec<_>>()
            };
            let next = |answers: &[Option<(&'static str, &'static str)>]| {
                *ANSWERS.lock().unwrap() = answers.to_vec();
            };

            let asker = ASKER.get().unwrap();
            let ask = |token: &str| {
                let mut stream = TcpStream::connect(("127.0.0.1", asker.port)).unwrap();
                writeln!(stream, "{token}\n\n\"Passphrase?\"").unwrap();
                BufReader::new(stream).lines().next()
            };
            assert_eq!(ask(&asker.token).unwrap().unwrap(), "\"re: Passphrase?\"");
            assert!(!matches!(ask("wrong"), Some(Ok(_))));

            // sam:good, and later sam:new.
            let accepted = Arc::new(Mutex::new("c2FtOmdvb2Q="));
            let folder = tempfile::tempdir().unwrap();
            let port = serve_git(folder.path().into(), accepted.clone());
            let bare = folder.path().join("a.git");
            run(folder.path(), &["init", "-q", "--bare", "a.git"]).unwrap();
            run(&bare, &["config", "http.receivepack", "true"]).unwrap();
            let url = format!("http://127.0.0.1:{port}/a.git");
            let make = |name: &str| {
                run(folder.path(), &["init", "-q", "-b", "main", name]).unwrap();
                let root = folder.path().join(name);
                for (key, value) in [
                    ("user.name", "Test"),
                    ("user.email", "test@example.invalid"),
                    ("commit.gpgsign", "false"),
                    // Never the real password store.
                    ("credential.helper", ""),
                ] {
                    run(&root, &["config", key, value]).unwrap();
                }
                run(&root, &["remote", "add", "origin", &url]).unwrap();
                root
            };
            let (one, two) = (make("one"), make("two"));
            run(&one, &["commit", "-q", "--allow-empty", "-m", "x"]).unwrap();
            let go = |root: &Path, args: &[&str], login| -> R<String> {
                let options = Options {
                    login,
                    ..Options::default()
                };
                run_with(root, args, options)
            };
            let sam = Some("sam".to_owned());
            let push = ["push", "-q", "origin", "main"];
            let fetch = ["fetch", "-q", "origin"];

            // Background work stays quiet.
            assert!(go(&one, &fetch, Login::Silent).is_err());
            // Closing the question ends the command, also after a refusal.
            next(&[Some(("sam", "bad")), None]);
            let error = go(&one, &push, Login::Ask).unwrap_err();
            assert_eq!(
                error,
                format!("You cancelled the sign-in to http://127.0.0.1:{port}.")
            );
            assert_eq!(asked(), [(None, false), (sam.clone(), true)]);
            assert!(run(&bare, &["rev-parse", "main"]).is_err());
            // A wrong password asks again and then carries on.
            next(&[Some(("sam", "bad")), Some(("sam", "good"))]);
            go(&one, &push, Login::Ask).unwrap();
            assert_eq!(asked(), [(None, false), (sam.clone(), true)]);
            assert!(run(&bare, &["rev-parse", "main"]).is_ok());
            // The next commands need no question, in the background as well.
            go(&two, &fetch, Login::Ask).unwrap();
            go(&two, &fetch, Login::Silent).unwrap();
            assert_eq!(asked(), []);

            // After a change of the password, both ask with one question.
            *accepted.lock().unwrap() = "c2FtOm5ldw==";
            next(&[Some(("sam", "new"))]);
            WAIT_FOR.store(2, Ordering::SeqCst);
            std::thread::scope(|s| {
                for root in [&one, &two] {
                    s.spawn(|| go(root, &fetch, Login::Ask).unwrap());
                }
            });
            WAIT_FOR.store(1, Ordering::SeqCst);
            // The first to ask decides the words, and it may not have been refused itself.
            assert_eq!(asked().len(), 1);

            // A saved password that is out of date leads to a question instead of an error.
            with(|s| s.kept.clear());
            let store = folder.path().join("store");
            std::fs::write(&store, format!("http://sam:old@127.0.0.1%3a{port}\n")).unwrap();
            let helper = format!("store --file={}", store.display());
            run(&one, &["config", "--add", "credential.helper", &helper]).unwrap();
            next(&[Some(("sam", "new"))]);
            go(&one, &fetch, Login::Ask).unwrap();
            assert_eq!(asked(), [(None, true)]);
            assert!(std::fs::read_to_string(&store).unwrap().contains("sam:new"));

            // A password in the address cannot be corrected here, so this does not go on forever.
            let fixed = format!("http://sam:old@127.0.0.1:{port}/a.git");
            assert!(go(&two, &["fetch", "-q", &fixed], Login::Ask).is_err());
            assert_eq!(asked(), []);

            // Cloning starts over as well.
            with(|s| s.kept.clear());
            next(&[Some(("sam", "bad")), Some(("sam", "new"))]);
            let target = folder.path().join("copy");
            let options = Options {
                login: Login::Ask,
                env: vec![
                    ("GIT_CONFIG_COUNT", "1".into()),
                    ("GIT_CONFIG_KEY_0", "credential.helper".into()),
                    ("GIT_CONFIG_VALUE_0", String::new()),
                ],
                ..Options::default()
            };
            let args = ["clone", "-q", "--", &url, target.to_str().unwrap()];
            run_with(folder.path(), &args, options).unwrap();
            assert_eq!(asked(), [(None, false), (sam, true)]);
        }
    }
}
