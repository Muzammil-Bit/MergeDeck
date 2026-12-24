//! Pull requests and repository lists of the websites that host repositories.
//! Requests go through the system's curl and passwords through Git's own credential store.
use crate::{
    git::{Code, R, quiet},
    repositories::Repositories,
    setup, shell, signin,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, HashMap},
    io::{Read, Write},
    path::Path,
    process::{Command, Stdio},
    sync::Mutex,
    time::{Duration, Instant},
};

#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename = "Site"))]
enum Kind {
    #[serde(rename = "Azure DevOps")]
    Azure,
    GitHub,
}

/// Where a repository lives. Names are written the way they stand in a web address.
#[derive(Clone, PartialEq, Debug)]
struct Site {
    kind: Kind,
    host: String,
    /// The organisation or person.
    owner: String,
    /// Only Azure DevOps has projects.
    project: String,
    repo: String,
    url: String,
}

fn escape(text: &str) -> String {
    let mut result = String::new();
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || b"-._~".contains(&byte) {
            result.push(byte as char);
        } else {
            result += &format!("%{byte:02X}");
        }
    }
    result
}

fn unescape(text: &str) -> String {
    let mut bytes = vec![];
    let mut rest = text.as_bytes();
    while let Some((&first, tail)) = rest.split_first() {
        let code = (first == b'%')
            .then(|| std::str::from_utf8(tail.get(..2)?).ok())
            .flatten()
            .and_then(|hex| u8::from_str_radix(hex, 16).ok());
        bytes.push(code.unwrap_or(first));
        rest = if code.is_some() { &tail[2..] } else { tail };
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

impl Site {
    fn parse(url: &str) -> Option<Self> {
        let url = url.trim();
        let (place, path) = match url.split_once("://") {
            Some(("https" | "http" | "ssh", rest)) => rest.split_once('/')?,
            Some(_) => return None,
            None => url.split_once(':')?,
        };
        let host = place.rsplit('@').next()?.split(':').next()?.to_lowercase();
        // Addresses mix escaped and plain names, so bring all of them into one form.
        let parts: Vec<_> = path
            .split('/')
            .filter(|part| !part.is_empty())
            .map(|part| escape(&unescape(part)))
            .collect();
        let parts: Vec<_> = parts.iter().map(String::as_str).collect();
        let azure = |owner: &str, project: &str, repo: &str| {
            Some(Self {
                kind: Kind::Azure,
                host: "dev.azure.com".into(),
                owner: owner.to_lowercase(),
                project: project.into(),
                repo: repo.into(),
                url: url.into(),
            })
        };
        // A project's first repository has its name, and the address then leaves the project out.
        let inside = |owner: &str, rest: &[&str]| match rest {
            [project, "_git", repo] => azure(owner, project, repo),
            ["_git", repo] => azure(owner, repo, repo),
            _ => None,
        };
        if host == "ssh.dev.azure.com" || host == "vs-ssh.visualstudio.com" {
            return match parts[..] {
                ["v3", owner, project, repo] => azure(owner, project, repo),
                _ => None,
            };
        }
        if host == "dev.azure.com" {
            return inside(parts.first()?, &parts[1..]);
        }
        if let Some(owner) = host.strip_suffix(".visualstudio.com") {
            let skip = parts
                .first()
                .is_some_and(|p| p.eq_ignore_ascii_case("DefaultCollection"));
            return inside(owner, &parts[usize::from(skip)..]);
        }
        let host = host.strip_prefix("ssh.").unwrap_or(&host);
        // Companies can run GitHub on a server of their own.
        if !host.starts_with("github.") {
            return None;
        }
        let [owner, repo] = parts[..] else {
            return None;
        };
        Some(Self {
            kind: Kind::GitHub,
            host: host.into(),
            owner: owner.into(),
            project: String::new(),
            repo: repo.strip_suffix(".git").unwrap_or(repo).into(),
            url: url.into(),
        })
    }

    fn of(root: &Path, remote: &str) -> R<Self> {
        setup::remotes(root)?
            .iter()
            .find(|r| r.name == remote)
            .and_then(|r| Self::parse(&r.url))
            .ok_or_else(|| "Merge Deck knows pull requests on Azure DevOps and GitHub only.".into())
    }

    fn name(&self) -> &'static str {
        match self.kind {
            Kind::Azure => "Azure DevOps",
            Kind::GitHub => "GitHub",
        }
    }

    /// One sign-in counts for everything under this name.
    fn account(&self) -> String {
        match self.kind {
            Kind::Azure => format!("{}.dev.azure.com", self.owner),
            Kind::GitHub => self.host.clone(),
        }
    }

    fn api(&self, path: &str) -> String {
        match self.kind {
            Kind::Azure => {
                let mark = if path.contains('?') { '&' } else { '?' };
                let version = if path.starts_with("_apis/connectionData")
                    || path.contains("/policy/evaluations")
                {
                    "7.1-preview"
                } else {
                    "7.1"
                };
                format!(
                    "https://{}/{}/{path}{mark}api-version={version}",
                    self.host, self.owner
                )
            }
            Kind::GitHub if self.host == "github.com" => format!("https://api.github.com/{path}"),
            Kind::GitHub if path == "graphql" => format!("https://{}/api/graphql", self.host),
            Kind::GitHub => format!("https://{}/api/v3/{path}", self.host),
        }
    }

    fn pulls_path(&self) -> String {
        match self.kind {
            Kind::Azure => format!(
                "{}/_apis/git/repositories/{}/pullrequests",
                self.project, self.repo
            ),
            Kind::GitHub => format!("repos/{}/{}/pulls", self.owner, self.repo),
        }
    }
}

// Signing in

/// Where a sign-in came from.
#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename = "TokenFrom"))]
#[serde(rename_all = "camelCase")]
pub enum From {
    /// A token somebody gave to Merge Deck.
    Saved,
    /// The Azure CLI or the GitHub CLI.
    Cli,
    /// What Git uses to push.
    Git,
}

#[derive(Clone)]
struct Token {
    secret: String,
    from: From,
    /// Short-lived ones of the Azure CLI are sent in another way.
    bearer: bool,
    until: Instant,
}

const HOUR: Duration = Duration::from_secs(3600);
// Tokens that worked, by account. Asking the command line tools again takes a second each time.
static TOKENS: Mutex<BTreeMap<String, Token>> = Mutex::new(BTreeMap::new());

fn known(account: &str) -> Option<Token> {
    let tokens = TOKENS.lock().unwrap();
    let token = tokens.get(account)?;
    (token.until > Instant::now()).then(|| token.clone())
}

/// The output of a small program that must not hold anything up.
fn ask(mut command: Command, input: &str) -> Option<String> {
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let _ = child.stdin.take()?.write_all(input.as_bytes());
    let mut pipe = child.stdout.take()?;
    let reader = std::thread::spawn(move || {
        let mut text = String::new();
        pipe.read_to_string(&mut text).map(|_| text).ok()
    });
    let start = Instant::now();
    let status = loop {
        match child.try_wait().ok()? {
            Some(status) => break status,
            None if start.elapsed() > Duration::from_secs(30) => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
            None => std::thread::sleep(Duration::from_millis(10)),
        }
    };
    status.success().then(|| reader.join().ok()?).flatten()
}

fn credential(action: &str, input: &str) -> Option<String> {
    let mut command = quiet("git");
    command
        .args(["credential", action])
        .current_dir(std::env::temp_dir())
        .env("GIT_TERMINAL_PROMPT", "0");
    // Looking for a password never asks for one.
    shell::own_path(&mut command);
    signin::prepare(&mut command, signin::Ask::Never);
    ask(command, input)
}

fn password(input: &str) -> Option<String> {
    let found = credential("fill", input)?;
    let secret = found.lines().find_map(|l| l.strip_prefix("password="))?;
    (!secret.is_empty()).then(|| secret.to_owned())
}

// A place of its own in Git's store, so this token never replaces the one Git pushes with.
fn drawer(account: &str) -> String {
    format!("protocol=https\nhost={account}.merge-deck.invalid\nusername=merge-deck\n")
}

// Azure DevOps has the same number everywhere.
const AZURE: &str = "499b84ac-1321-427f-aa17-267ca6975798";

fn cli(site: &Site) -> Option<(String, bool, Duration)> {
    // The Azure CLI prefers this one as well.
    if site.kind == Kind::Azure
        && let Ok(secret) = std::env::var("AZURE_DEVOPS_EXT_PAT")
    {
        return Some((secret, false, HOUR));
    }
    let run = |program: &str, args: &[&str]| {
        let mut command = quiet(shell::on_path(program)?);
        command.args(args);
        shell::known_path(&mut command);
        ask(command, "")
    };
    if site.kind == Kind::GitHub {
        let found = run("gh", &["auth", "token", "--hostname", &site.host])?;
        return Some((found.trim().to_owned(), false, HOUR));
    }
    let args = ["account", "get-access-token", "-o", "json", "--resource"];
    let found: Value = serde_json::from_str(&run("az", &[&args[..], &[AZURE]].concat())?).ok()?;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_secs();
    // An old CLI does not say when the token ends. It is good for five minutes at least.
    let left = found["expires_on"]
        .as_u64()
        .map_or(300, |end| end.saturating_sub(now));
    let left = Duration::from_secs(left.saturating_sub(60));
    Some((found["accessToken"].as_str()?.to_owned(), true, left))
}

fn token(site: &Site, from: From) -> Option<Token> {
    let (secret, bearer, left) = match from {
        From::Saved => (password(&drawer(&site.account()))?, false, HOUR),
        From::Cli => cli(site)?,
        // Without a password in reach of https there is nothing to borrow.
        From::Git if site.url.starts_with("https://") => {
            (password(&format!("url={}\n", site.url))?, false, HOUR)
        }
        From::Git => return None,
    };
    usable(&secret).then(|| Token {
        secret,
        from,
        bearer,
        until: Instant::now() + left,
    })
}

fn usable(secret: &str) -> bool {
    !secret.is_empty() && secret.bytes().all(|b| b.is_ascii_graphic())
}

fn base64(bytes: &[u8]) -> String {
    const LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut text = String::new();
    for part in bytes.chunks(3) {
        let n = part
            .iter()
            .chain(&[0, 0])
            .take(3)
            .fold(0, |n, &b| n << 8 | usize::from(b));
        for i in 0..4 {
            text.push(match i <= part.len() {
                true => LETTERS[n >> (18 - 6 * i) & 63] as char,
                false => '=',
            });
        }
    }
    text
}

fn header(token: &Token) -> String {
    if token.bearer {
        return format!("Authorization: Bearer {}", token.secret);
    }
    let pair = format!("x-access-token:{}", token.secret);
    format!("Authorization: Basic {}", base64(pair.as_bytes()))
}

/// Lets Git use the sign-in of Merge Deck or of a command line tool when it has none of its own.
/// The settings only reach this one command, so a token that ends soon is never stored.
pub fn lend(command: &mut Command, urls: &[String]) {
    let mut lent = vec![];
    for url in urls {
        let Some(site) = Site::parse(url).filter(|site| site.url.starts_with("https://")) else {
            continue;
        };
        if token(&site, From::Git).is_some() {
            continue;
        }
        let account = site.account();
        // A sign-in that does not fit here would keep Git from asking for a better one.
        if known(&account).is_none() {
            let who = match site.kind {
                Kind::Azure => "_apis/connectionData",
                Kind::GitHub => "user",
            };
            let _ = send(&site, "GET", who, None);
        }
        let Some(token) = known(&account) else {
            continue;
        };
        // Everything up to the path. A name in the address would keep the setting from matching.
        let place = site.url["https://".len()..].split('/').next().unwrap();
        let host = place.rsplit('@').next().unwrap();
        let scope = match site.kind {
            Kind::Azure if host == "dev.azure.com" => format!("https://{host}/{}", site.owner),
            _ => format!("https://{host}"),
        };
        lent.push((format!("http.{scope}.extraHeader"), header(&token)));
    }
    lent.sort();
    lent.dedup();
    let old: usize = std::env::var("GIT_CONFIG_COUNT")
        .ok()
        .and_then(|n| n.parse().ok())
        .unwrap_or(0);
    if lent.is_empty() {
        return;
    }
    command.env("GIT_CONFIG_COUNT", (old + lent.len()).to_string());
    for (i, (key, value)) in lent.into_iter().enumerate() {
        command.env(format!("GIT_CONFIG_KEY_{}", old + i), key);
        command.env(format!("GIT_CONFIG_VALUE_{}", old + i), value);
    }
}

// Requests

enum Failed {
    SignIn,
    Other(String),
}

fn quote(text: &str) -> String {
    let text = text.replace('\\', "\\\\").replace('"', "\\\"");
    format!("\"{}\"", text.replace('\n', "\\n").replace('\r', "\\r"))
}

fn once(
    site: &Site,
    token: &Token,
    method: &str,
    path: &str,
    body: Option<&Value>,
) -> Result<Value, Failed> {
    let other = |text: String| Failed::Other(text);
    // The settings go through standard input, because everybody can read the arguments of a program.
    let mut config = format!(
        "silent\nshow-error\ngloboff\nconnect-timeout = 8\nmax-time = 30\nproto = \"=https\"\nrequest = {method}\n\
         user-agent = \"MergeDeck\"\nwrite-out = \"\\n%{{http_code}}\"\n\
         header = \"Accept: application/json\"\nurl = {}\nheader = {}\n",
        quote(&site.api(path)),
        quote(&header(token)),
    );
    if let Some(body) = body {
        config += "header = \"Content-Type: application/json\"\n";
        config += &format!("data-binary = {}\n", quote(&body.to_string()));
    }
    let mut child = quiet("curl")
        .args(["-q", "--config", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| other(format!("Cannot start curl ({e})")))?;
    let _ = child.stdin.take().unwrap().write_all(config.as_bytes());
    let output = child.wait_with_output().map_err(|e| other(e.to_string()))?;
    if !output.status.success() {
        let why = String::from_utf8_lossy(&output.stderr);
        let why = why
            .trim()
            .rsplit(": ")
            .next()
            .unwrap_or_default()
            .to_owned();
        return Err(other(format!("{} did not answer. {why}", site.name())));
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let (text, code) = text.rsplit_once('\n').unwrap_or_default();
    answer(site, code.parse().unwrap_or(0), text)
}

fn answer(site: &Site, code: u16, text: &str) -> Result<Value, Failed> {
    // Azure DevOps sends people without a sign-in to a web page instead of refusing them.
    // The Azure CLI can also be signed in as somebody this organisation has never seen.
    if matches!(code, 401 | 203 | 302) || code == 403 && text.contains("not been materialized") {
        return Err(Failed::SignIn);
    }
    let value: Value = serde_json::from_str(text).unwrap_or(Value::Null);
    let first = &value["errors"][0];
    // A token that may not read the checks still gets everything else.
    let partly = value["data"]["repository"].is_object();
    if (200..300).contains(&code) && (first.is_null() || partly) {
        return Ok(value);
    }
    // GitHub hides what an account may not see.
    let hidden = site.kind == Kind::GitHub && (code == 404 || first["type"] == "NOT_FOUND");
    if hidden {
        return Err(Failed::SignIn);
    }
    let texts = [&first["message"], &value["message"]];
    let text = texts.into_iter().find_map(Value::as_str);
    Err(Failed::Other(match text {
        Some(text) => text.into(),
        None => format!("{} answered with an error ({code}).", site.name()),
    }))
}

/// Tries every sign-in there is, because the first one may belong to somebody else.
fn send(site: &Site, method: &str, path: &str, body: Option<&Value>) -> R<Value> {
    let account = site.account();
    let remembered = known(&account);
    let sources = [From::Saved, From::Cli, From::Git].into_iter();
    let tokens = remembered
        .into_iter()
        .chain(sources.filter_map(|from| token(site, from)));
    for token in tokens {
        match once(site, &token, method, path, body) {
            Err(Failed::SignIn) => {
                TOKENS.lock().unwrap().remove(&account);
            }
            Err(Failed::Other(text)) => return Err(text),
            Ok(value) => {
                TOKENS.lock().unwrap().insert(account, token);
                return Ok(value);
            }
        }
    }
    Err(Code::SignIn.with(&format!(
        "{} needs a sign-in that can see {}.",
        site.name(),
        if site.repo.is_empty() {
            &site.owner
        } else {
            &site.repo
        }
    )))
}

/// Remembers a token after it proved to work. False says that it is forgotten when the app closes.
pub fn save_token(root: &Path, remote: &str, secret: &str) -> R<bool> {
    let site = Site::of(root, remote)?;
    let secret = secret.trim();
    if !usable(secret) {
        return Err("This does not look like an access token.".into());
    }
    let token = Token {
        secret: secret.into(),
        from: From::Saved,
        bearer: false,
        until: Instant::now() + 24 * HOUR,
    };
    match once(
        &site,
        &token,
        "GET",
        &format!("{}?per_page=1&$top=1", site.pulls_path()),
        None,
    ) {
        Ok(_) => {}
        Err(Failed::Other(text)) => return Err(text),
        Err(Failed::SignIn) => {
            return Err(format!(
                "{} did not accept this token for {}. Check that it is still valid and may read code and pull requests.",
                site.name(),
                unescape(&site.repo)
            ));
        }
    }
    let account = site.account();
    let place = drawer(&account);
    credential("approve", &format!("{place}password={secret}\n"));
    let kept = password(&place).as_deref() == Some(secret);
    TOKENS.lock().unwrap().insert(account, token);
    Ok(kept)
}

pub fn forget_token(root: &Path, remote: &str) -> R {
    let account = Site::of(root, remote)?.account();
    TOKENS.lock().unwrap().remove(&account);
    let place = drawer(&account);
    if let Some(secret) = password(&place) {
        credential("reject", &format!("{place}password={secret}\n"));
    }
    match password(&place) {
        Some(_) => {
            Err("Git could not forget the token. Remove “merge-deck” from your passwords.".into())
        }
        None => Ok(()),
    }
}

// Pull requests

#[derive(Serialize, Debug, PartialEq, Clone, Copy)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename = "CheckState"))]
#[serde(rename_all = "camelCase")]
pub enum State {
    Ok,
    Waiting,
    Failed,
}

#[derive(Serialize, Debug)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Check {
    name: String,
    state: State,
    /// It may fail without holding up the merge.
    optional: bool,
}

#[derive(Serialize, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum Review {
    None,
    Approved,
    Changes,
}

#[derive(Serialize, Debug)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Pull {
    number: u64,
    title: String,
    body: String,
    url: String,
    author: String,
    mine: bool,
    /// Approved by the person who is signed in.
    approved: bool,
    source: String,
    target: String,
    /// The last commit. Approving and merging only work for what was on screen.
    head: String,
    draft: bool,
    /// It comes from a copy of the repository.
    fork: bool,
    review: Review,
    checks: Vec<Check>,
    conflicts: bool,
    /// It merges by itself once everything is fine.
    auto: bool,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Pulls {
    site: Kind,
    from: Option<From>,
    list: Vec<Pull>,
    /// The ways to merge this repository allows.
    ways: Vec<Way>,
    can_wait: bool,
    more: bool,
}

const PAGE: usize = 50;

fn text(value: &Value) -> String {
    value.as_str().unwrap_or_default().into()
}
fn list(value: &Value) -> &[Value] {
    value.as_array().map_or(&[], Vec::as_slice)
}
fn branch(value: &Value) -> String {
    let name = value.as_str().unwrap_or_default();
    name.strip_prefix("refs/heads/").unwrap_or(name).into()
}

const QUERY: &str = "query($owner: String!, $name: String!) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed autoMergeAllowed
    pullRequests(states: OPEN, first: 50, orderBy: { field: CREATED_AT, direction: DESC }) {
      pageInfo { hasNextPage }
      nodes {
        number title body url isDraft isCrossRepository headRefName baseRefName headRefOid mergeable reviewDecision
        author { login }
        autoMergeRequest { enabledAt }
        latestOpinionatedReviews(first: 20) { nodes { state author { login } } }
        commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 50) { nodes {
          __typename
          ... on CheckRun { name status conclusion }
          ... on StatusContext { context state }
        } } } } } }
      }
    }
  }
}";

fn github_check(value: &Value) -> Check {
    let is = |key: &str, words: &[&str]| value[key].as_str().is_some_and(|s| words.contains(&s));
    let run = value["__typename"] == "CheckRun";
    let state = if run && !is("status", &["COMPLETED"]) || is("state", &["PENDING", "EXPECTED"]) {
        State::Waiting
    } else if is("conclusion", &["SUCCESS", "NEUTRAL", "SKIPPED"]) || is("state", &["SUCCESS"]) {
        State::Ok
    } else {
        State::Failed
    };
    Check {
        name: text(&value[if run { "name" } else { "context" }]),
        state,
        optional: false,
    }
}

fn github_pull(value: &Value, me: &Value) -> Pull {
    let reviews = list(&value["latestOpinionatedReviews"]["nodes"]);
    let any = |state: &str| reviews.iter().any(|r| r["state"] == state);
    let decision = &value["reviewDecision"];
    let contexts = &value["commits"]["nodes"][0]["commit"]["statusCheckRollup"]["contexts"];
    Pull {
        number: value["number"].as_u64().unwrap_or(0),
        title: text(&value["title"]),
        body: text(&value["body"]),
        url: text(&value["url"]),
        author: text(&value["author"]["login"]),
        mine: value["author"]["login"] == *me,
        approved: reviews
            .iter()
            .any(|r| r["state"] == "APPROVED" && r["author"]["login"] == *me),
        source: text(&value["headRefName"]),
        target: text(&value["baseRefName"]),
        head: text(&value["headRefOid"]),
        draft: value["isDraft"] == true,
        fork: value["isCrossRepository"] == true,
        review: if decision == "CHANGES_REQUESTED" || any("CHANGES_REQUESTED") {
            Review::Changes
        } else if decision == "APPROVED" || decision.is_null() && any("APPROVED") {
            Review::Approved
        } else {
            Review::None
        },
        checks: list(&contexts["nodes"]).iter().map(github_check).collect(),
        conflicts: value["mergeable"] == "CONFLICTING",
        auto: !value["autoMergeRequest"].is_null(),
    }
}

fn azure_check(value: &Value) -> Option<Check> {
    let config = &value["configuration"];
    let state = match value["status"].as_str()? {
        "approved" => State::Ok,
        "rejected" | "broken" => State::Failed,
        "queued" | "running" => State::Waiting,
        _ => return None,
    };
    let names = [
        &config["settings"]["displayName"],
        &config["type"]["displayName"],
    ];
    let name = names.into_iter().filter_map(Value::as_str);
    Some(Check {
        name: name
            .into_iter()
            .find(|n| !n.is_empty())
            .unwrap_or("Policy")
            .into(),
        state,
        optional: config["isBlocking"] == false,
    })
}

fn azure_pull(value: &Value, me: &Value, site: &Site) -> Pull {
    let reviewers = list(&value["reviewers"]);
    let votes = |wanted: fn(i64) -> bool| {
        let mut votes = reviewers.iter().filter_map(|r| r["vote"].as_i64());
        votes.any(wanted)
    };
    let number = value["pullRequestId"].as_u64().unwrap_or(0);
    Pull {
        number,
        title: text(&value["title"]),
        body: text(&value["description"]),
        url: format!(
            "https://{}/{}/{}/_git/{}/pullrequest/{number}",
            site.host, site.owner, site.project, site.repo
        ),
        author: text(&value["createdBy"]["displayName"]),
        mine: value["createdBy"]["id"] == *me,
        approved: reviewers
            .iter()
            .any(|r| r["id"] == *me && r["vote"].as_i64() > Some(0)),
        source: branch(&value["sourceRefName"]),
        target: branch(&value["targetRefName"]),
        head: text(&value["lastMergeSourceCommit"]["commitId"]),
        draft: value["isDraft"] == true,
        fork: !value["forkSource"].is_null(),
        review: if votes(|vote| vote < 0) {
            Review::Changes
        } else if votes(|vote| vote > 0) {
            Review::Approved
        } else {
            Review::None
        },
        checks: vec![],
        conflicts: value["mergeStatus"] == "conflicts",
        auto: !value["autoCompleteSetBy"].is_null(),
    }
}

fn azure_me(site: &Site) -> R<Value> {
    // The answer stays the same for as long as the sign-in does.
    static PEOPLE: Mutex<Option<HashMap<(String, String), Value>>> = Mutex::new(None);
    let account = site.account();
    let find = |secret: String| {
        let people = PEOPLE.lock().unwrap();
        people.as_ref()?.get(&(account.clone(), secret)).cloned()
    };
    if let Some(me) = known(&account).and_then(|t| find(t.secret)) {
        return Ok(me);
    }
    let me = send(site, "GET", "_apis/connectionData", None)?["authenticatedUser"]["id"].clone();
    if !me.is_string() {
        return Err("Azure DevOps did not say who you are.".into());
    }
    if let Some(token) = known(&account) {
        let mut people = PEOPLE.lock().unwrap();
        people
            .get_or_insert_default()
            .insert((account, token.secret), me.clone());
    }
    Ok(me)
}

pub fn pulls(root: &Path, remote: &str) -> R<Pulls> {
    let site = Site::of(root, remote)?;
    let (list, ways, can_wait, more) = match site.kind {
        Kind::GitHub => {
            let body = json!({"query": QUERY, "variables": {"owner": unescape(&site.owner), "name": unescape(&site.repo)}});
            let data = &send(&site, "POST", "graphql", Some(&body))?["data"];
            let repo = &data["repository"];
            let found = &repo["pullRequests"];
            let pulls = list(&found["nodes"]);
            let ways = [
                (Way::Merge, "mergeCommitAllowed"),
                (Way::Squash, "squashMergeAllowed"),
                (Way::Rebase, "rebaseMergeAllowed"),
            ];
            (
                pulls
                    .iter()
                    .map(|v| github_pull(v, &data["viewer"]["login"]))
                    .collect(),
                ways.into_iter()
                    .filter(|(_, key)| repo[key] == true)
                    .map(|(way, _)| way)
                    .collect(),
                repo["autoMergeAllowed"] == true,
                found["pageInfo"]["hasNextPage"] == true,
            )
        }
        Kind::Azure => {
            let me = azure_me(&site)?;
            let path = format!(
                "{}?searchCriteria.status=active&$top={PAGE}",
                site.pulls_path()
            );
            let found = send(&site, "GET", &path, None)?;
            let found = list(&found["value"]);
            let mut pulls: Vec<_> = found.iter().map(|v| azure_pull(v, &me, &site)).collect();
            // Every pull request has to be asked about on its own.
            for (pulls, values) in pulls.chunks_mut(8).zip(found.chunks(8)) {
                std::thread::scope(|s| {
                    for (pull, value) in pulls.iter_mut().zip(values) {
                        let site = &site;
                        s.spawn(move || {
                            pull.checks = azure_checks(site, value).unwrap_or_default()
                        });
                    }
                });
            }
            let more = pulls.len() == PAGE;
            (
                pulls,
                vec![Way::Merge, Way::Squash, Way::Rebase],
                true,
                more,
            )
        }
    };
    Ok(Pulls {
        site: site.kind,
        from: known(&site.account()).map(|t| t.from),
        list,
        ways,
        can_wait,
        more,
    })
}

fn azure_checks(site: &Site, pull: &Value) -> R<Vec<Check>> {
    let project = pull["repository"]["project"]["id"]
        .as_str()
        .ok_or("No project")?;
    let artifact = format!(
        "vstfs:///CodeReview/CodeReviewId/{project}/{}",
        pull["pullRequestId"]
    );
    let path = format!(
        "{project}/_apis/policy/evaluations?artifactId={}",
        escape(&artifact)
    );
    let found = send(site, "GET", &path, None)?;
    Ok(list(&found["value"])
        .iter()
        .filter_map(azure_check)
        .collect())
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct NewPull {
    title: String,
    body: String,
    source: String,
    target: String,
    draft: bool,
    /// Numbers of work items on Azure DevOps.
    work_items: Vec<u32>,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename = "NewPullMade"))]
pub struct Made {
    number: u64,
    url: String,
}

pub fn create(root: &Path, remote: &str, new: &NewPull) -> R<Made> {
    let site = Site::of(root, remote)?;
    if new.title.trim().is_empty() {
        return Err("Enter a title.".into());
    }
    if new.source == new.target {
        return Err("A pull request needs two different branches.".into());
    }
    let body = match site.kind {
        Kind::GitHub => json!({
            "title": new.title.trim(), "body": new.body, "draft": new.draft,
            "head": new.source, "base": new.target,
        }),
        Kind::Azure => json!({
            "title": new.title.trim(), "description": new.body, "isDraft": new.draft,
            "sourceRefName": format!("refs/heads/{}", new.source),
            "targetRefName": format!("refs/heads/{}", new.target),
            "workItemRefs": new.work_items.iter().map(|id| json!({"id": id.to_string()})).collect::<Vec<_>>(),
        }),
    };
    let made = send(&site, "POST", &site.pulls_path(), Some(&body))?;
    Ok(match site.kind {
        Kind::GitHub => Made {
            number: made["number"].as_u64().unwrap_or(0),
            url: text(&made["html_url"]),
        },
        Kind::Azure => {
            let pull = azure_pull(&made, &Value::Null, &site);
            Made {
                number: pull.number,
                url: pull.url,
            }
        }
    })
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename = "PullWay"))]
#[serde(rename_all = "camelCase")]
pub enum Way {
    Merge,
    Squash,
    Rebase,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename = "PullStep"))]
#[serde(tag = "do", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Step {
    Approve,
    Merge {
        way: Way,
        /// Delete the branch afterwards.
        tidy: bool,
        /// Wait for the checks and reviews, and merge then.
        wait: bool,
    },
    /// Stop waiting.
    Hold,
    Close,
    Reopen,
    /// End the draft.
    Ready,
    Describe {
        body: String,
    },
}

const CHANGED: &str = "This pull request changed in the meantime. Look at it again first.";

/// True once it is done. Azure DevOps can still be merging.
pub fn act(root: &Path, remote: &str, number: u64, head: &str, step: &Step) -> R<bool> {
    let site = Site::of(root, remote)?;
    let path = format!("{}/{number}", site.pulls_path());
    match site.kind {
        Kind::GitHub => github_act(&site, &path, head, step).map(|()| true),
        Kind::Azure => azure_act(&site, &path, head, step),
    }
}

fn github_act(site: &Site, path: &str, head: &str, step: &Step) -> R {
    let patch = |body: Value| send(site, "PATCH", path, Some(&body)).map(drop);
    // Only the newer half of GitHub's interface can do some things, and it has other names.
    let graph = |action: &str, more: &str| {
        let id = send(site, "GET", path, None)?["node_id"].clone();
        let query = format!(
            "mutation($id: ID!) {{ {action}(input: {{ pullRequestId: $id{more} }}) {{ clientMutationId }} }}"
        );
        let body = json!({"query": query, "variables": {"id": id}});
        send(site, "POST", "graphql", Some(&body)).map(drop)
    };
    let unchanged = || {
        let now = send(site, "GET", path, None)?;
        if now["head"]["sha"] == head {
            Ok(now)
        } else {
            Err(CHANGED.to_owned())
        }
    };
    match step {
        Step::Approve => {
            unchanged()?;
            let body = json!({"event": "APPROVE", "commit_id": head});
            send(site, "POST", &format!("{path}/reviews"), Some(&body)).map(drop)
        }
        Step::Merge {
            way, wait: true, ..
        } => {
            unchanged()?;
            let way = match way {
                Way::Merge => "MERGE",
                Way::Squash => "SQUASH",
                Way::Rebase => "REBASE",
            };
            graph(
                "enablePullRequestAutoMerge",
                &format!(", mergeMethod: {way}"),
            )
        }
        Step::Merge { way, tidy, .. } => {
            let now = unchanged()?;
            let way = match way {
                Way::Merge => "merge",
                Way::Squash => "squash",
                Way::Rebase => "rebase",
            };
            let body = json!({"sha": head, "merge_method": way});
            send(site, "PUT", &format!("{path}/merge"), Some(&body))?;
            let own = now["head"]["repo"]["id"] == now["base"]["repo"]["id"];
            if let Some(name) = now["head"]["ref"].as_str().filter(|_| *tidy && own) {
                let name: Vec<_> = name.split('/').map(escape).collect();
                let place = format!(
                    "repos/{}/{}/git/refs/heads/{}",
                    site.owner,
                    site.repo,
                    name.join("/")
                );
                // GitHub may have deleted it by itself, and the merge is what counts.
                let _ = send(site, "DELETE", &place, None);
            }
            Ok(())
        }
        Step::Hold => graph("disablePullRequestAutoMerge", ""),
        Step::Ready => graph("markPullRequestReadyForReview", ""),
        Step::Close => patch(json!({"state": "closed"})),
        Step::Reopen => patch(json!({"state": "open"})),
        Step::Describe { body } => patch(json!({"body": body})),
    }
}

fn azure_act(site: &Site, path: &str, head: &str, step: &Step) -> R<bool> {
    let patch = |body: Value| send(site, "PATCH", path, Some(&body));
    let unchanged = || {
        let now = send(site, "GET", path, None)?;
        if now["lastMergeSourceCommit"]["commitId"] == head {
            Ok(())
        } else {
            Err(CHANGED.to_owned())
        }
    };
    match step {
        Step::Approve => {
            unchanged()?;
            let me = azure_me(site)?;
            let place = format!("{path}/reviewers/{}", me.as_str().unwrap_or_default());
            send(site, "PUT", &place, Some(&json!({"vote": 10})))?;
        }
        Step::Merge { way, tidy, wait } => {
            unchanged()?;
            let way = match way {
                Way::Merge => "noFastForward",
                Way::Squash => "squash",
                Way::Rebase => "rebase",
            };
            let how = json!({"mergeStrategy": way, "deleteSourceBranch": tidy});
            if *wait {
                let me = azure_me(site)?;
                patch(json!({"autoCompleteSetBy": {"id": me}, "completionOptions": how}))?;
                return Ok(true);
            }
            patch(json!({
                "status": "completed", "completionOptions": how,
                "lastMergeSourceCommit": {"commitId": head},
            }))?;
            // It answers before it has merged.
            for _ in 0..20 {
                let now = send(site, "GET", path, None)?;
                if now["status"] == "completed" {
                    return Ok(true);
                }
                let state = now["mergeStatus"].as_str().unwrap_or_default();
                if matches!(state, "conflicts" | "failure" | "rejectedByPolicy") {
                    let why = now["mergeFailureMessage"].as_str();
                    return Err(why
                        .unwrap_or(
                            "Azure DevOps could not merge it. Look at its conflicts and policies.",
                        )
                        .into());
                }
                std::thread::sleep(Duration::from_millis(500));
            }
            return Ok(false);
        }
        Step::Hold => {
            let nobody = "00000000-0000-0000-0000-000000000000";
            patch(json!({"autoCompleteSetBy": {"id": nobody}}))?;
        }
        Step::Ready => drop(patch(json!({"isDraft": false}))?),
        Step::Close => drop(patch(json!({"status": "abandoned"}))?),
        Step::Reopen => drop(patch(json!({"status": "active"}))?),
        Step::Describe { body } => drop(patch(json!({"description": body}))?),
    }
    Ok(true)
}

// Repositories to clone

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename = "Cloneable"))]
pub struct Found {
    name: String,
    url: String,
    site: Kind,
}

fn azure_default() -> Option<String> {
    let file = std::env::home_dir()?.join(".azure/azuredevops/config");
    let text = std::fs::read_to_string(file).ok()?;
    let line = text
        .lines()
        .find(|l| l.trim_start().starts_with("organization"))?;
    Some(
        line.split_once('=')?
            .1
            .trim()
            .trim_end_matches('/')
            .to_owned(),
    )
}

/// What the accounts that are already in use can clone. Accounts without a sign-in are left out.
pub fn cloneable(store: &Repositories) -> R<Vec<Found>> {
    let mut accounts = BTreeMap::new();
    let urls = store.roots().into_iter().flat_map(|root| {
        let remotes = setup::remotes(&root).unwrap_or_default();
        remotes.into_iter().map(|r| r.url)
    });
    let usual = azure_default().map(|url| format!("{url}/_git/x"));
    let usual = usual.into_iter().chain(["https://github.com/x/x".into()]);
    for mut site in urls.chain(usual).filter_map(|url| Site::parse(&url)) {
        site.repo.clear();
        accounts.entry(site.account()).or_insert(site);
    }
    let found = std::thread::scope(|s| {
        let running: Vec<_> = accounts
            .values()
            .map(|site| s.spawn(move || repositories(site).unwrap_or_default()))
            .collect();
        running
            .into_iter()
            .flat_map(|t| t.join().unwrap_or_default())
            .collect()
    });
    Ok(found)
}

fn repositories(site: &Site) -> R<Vec<Found>> {
    let path = match site.kind {
        Kind::Azure => "_apis/git/repositories",
        Kind::GitHub => "user/repos?per_page=100&sort=pushed",
    };
    let found = send(site, "GET", path, None)?;
    let found = match site.kind {
        Kind::Azure => list(&found["value"]),
        Kind::GitHub => list(&found),
    };
    Ok(found
        .iter()
        .filter(|v| v["isDisabled"] != true)
        .map(|v| match site.kind {
            Kind::Azure => Found {
                name: format!("{}/{}", text(&v["project"]["name"]), text(&v["name"])),
                url: text(&v["remoteUrl"]),
                site: site.kind,
            },
            Kind::GitHub => Found {
                name: text(&v["full_name"]),
                url: text(&v["clone_url"]),
                site: site.kind,
            },
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn understands_every_way_to_write_an_address() {
        for url in [
            "https://org@dev.azure.com/Org/My%20Project/_git/app",
            "https://dev.azure.com/org/My Project/_git/app",
            "git@ssh.dev.azure.com:v3/org/My%20Project/app",
            "ssh://git@ssh.dev.azure.com:22/v3/org/My%20Project/app",
            "https://org.visualstudio.com/DefaultCollection/My%20Project/_git/app",
            "org@vs-ssh.visualstudio.com:v3/org/My%20Project/app",
        ] {
            let site = Site::parse(url).expect(url);
            let names = [&site.owner[..], &site.project, &site.repo];
            assert_eq!(names, ["org", "My%20Project", "app"], "{url}");
            assert_eq!(site.account(), "org.dev.azure.com");
        }
        let short = Site::parse("https://dev.azure.com/org/_git/app").unwrap();
        assert_eq!((&*short.project, &*short.repo), ("app", "app"));
        for url in ["git@github.com:me/app.git", "https://x:y@github.com/me/app"] {
            let site = Site::parse(url).unwrap();
            assert_eq!((&*site.owner, &*site.repo), ("me", "app"));
            assert_eq!(site.api("user"), "https://api.github.com/user");
        }
        for url in [
            "https://gitlab.com/a/b",
            "/src/app",
            "https://github.com/a",
            "https://dev.azure.com.evil.io/a/_git/b",
            "https://notgithub.com/a/b",
        ] {
            assert_eq!(Site::parse(url), None, "{url}");
        }
    }

    #[test]
    fn writes_requests_nobody_can_break_out_of() {
        assert_eq!(quote("a\"b\\c\nd"), r#""a\"b\\c\nd""#);
        assert!(!usable("a\nurl = evil") && !usable("") && usable("ghp_x+/="));
        for (plain, coded) in [
            ("", ""),
            ("a", "YQ=="),
            ("ab", "YWI="),
            ("abc", "YWJj"),
            (":pat~", "OnBhdH4="),
        ] {
            assert_eq!(base64(plain.as_bytes()), coded);
        }
    }

    #[test]
    fn tells_a_missing_sign_in_from_other_errors() {
        let azure = Site::parse("https://dev.azure.com/org/p/_git/app").unwrap();
        let github = Site::parse("https://github.com/me/app").unwrap();
        let signs_in = |site, code, text| matches!(answer(site, code, text), Err(Failed::SignIn));
        assert!(
            signs_in(&azure, 203, "<html>")
                && signs_in(&azure, 302, "")
                && signs_in(&azure, 401, "")
        );
        let stranger = r#"{"message":"Identity 1 has not been materialized"}"#;
        assert!(signs_in(&azure, 403, stranger));
        assert!(
            signs_in(&github, 404, "{}")
                && signs_in(&github, 200, r#"{"errors":[{"type":"NOT_FOUND"}]}"#)
        );
        let says = |code, text| match answer(&azure, code, text) {
            Err(Failed::Other(text)) => text,
            _ => String::new(),
        };
        assert_eq!(
            says(409, r#"{"message":"TF401179: already exists"}"#),
            "TF401179: already exists"
        );
        assert_eq!(
            says(500, "oops"),
            "Azure DevOps answered with an error (500)."
        );
        assert!(answer(&github, 204, "").is_ok());
    }

    #[test]
    fn reads_pull_requests_of_both_sites() {
        let site = Site::parse("https://dev.azure.com/org/p/_git/app").unwrap();
        let value = json!({
            "pullRequestId": 7, "title": "Add search", "createdBy": {"displayName": "Sara", "id": "s"},
            "sourceRefName": "refs/heads/feature/search", "targetRefName": "refs/heads/main",
            "mergeStatus": "conflicts", "lastMergeSourceCommit": {"commitId": "abc"},
            "reviewers": [{"id": "me", "vote": 10}, {"id": "x", "vote": -5}],
        });
        let pull = azure_pull(&value, &json!("me"), &site);
        assert_eq!(
            pull.url,
            "https://dev.azure.com/org/p/_git/app/pullrequest/7"
        );
        assert_eq!(
            (&*pull.source, &*pull.target, &*pull.head),
            ("feature/search", "main", "abc")
        );
        assert!(pull.approved && pull.conflicts && !pull.mine && !pull.auto && !pull.fork);
        assert_eq!(pull.review, Review::Changes);
        let check = |status: &str, blocking: bool| {
            azure_check(
                &json!({"status": status, "configuration": {"isBlocking": blocking, "type": {"displayName": "Build"}}}),
            )
        };
        let build = check("rejected", false).unwrap();
        assert!(build.name == "Build" && build.state == State::Failed && build.optional);
        assert_eq!(check("queued", true).unwrap().state, State::Waiting);
        assert!(check("notApplicable", true).is_none());

        let value = json!({
            "number": 3, "author": {"login": "me"}, "headRefName": "a", "baseRefName": "main", "mergeable": "MERGEABLE",
            "reviewDecision": null, "autoMergeRequest": {"enabledAt": "now"},
            "latestOpinionatedReviews": {"nodes": [{"state": "APPROVED", "author": {"login": "other"}}]},
            "commits": {"nodes": [{"commit": {"statusCheckRollup": {"contexts": {"nodes": [
                {"__typename": "CheckRun", "name": "test", "status": "IN_PROGRESS", "conclusion": null},
                {"__typename": "CheckRun", "name": "lint", "status": "COMPLETED", "conclusion": "SKIPPED"},
                {"__typename": "StatusContext", "context": "deploy", "state": "ERROR"},
            ]}}}}]},
        });
        let pull = github_pull(&value, &json!("me"));
        assert!(pull.mine && !pull.approved && pull.auto && !pull.conflicts);
        assert_eq!(pull.review, Review::Approved);
        let states: Vec<_> = pull.checks.iter().map(|c| c.state).collect();
        assert_eq!(states, [State::Waiting, State::Ok, State::Failed]);
        assert_eq!(pull.checks[2].name, "deploy");
    }
}
