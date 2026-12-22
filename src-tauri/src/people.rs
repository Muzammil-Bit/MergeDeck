//! Profile pictures of commit authors, from GitHub if that is where the repository lives.
use crate::git::{self, Login, Options, R};
use crate::setup;
use base64::{Engine, prelude::BASE64_STANDARD};
use serde::Deserialize;
use std::{path::Path, time::Duration};

#[derive(Deserialize)]
struct Entry {
    sha: String,
    /// Missing when no account belongs to the email of the commit.
    author: Option<Account>,
}

#[derive(Deserialize)]
struct Account {
    avatar_url: Option<String>,
}

/// Owner and name of a repository on github.com.
pub fn on_github(url: &str) -> Option<(&str, &str)> {
    let rest = match url.split_once("://") {
        Some((_, rest)) => rest.split_once('/').and_then(|(host, path)| {
            let host = host.rsplit('@').next()?.split(':').next()?;
            (host == "github.com").then_some(path)
        }),
        None => url
            .split_once(':')
            .and_then(|(host, path)| (host.rsplit('@').next()? == "github.com").then_some(path)),
    }?;
    let rest = rest.trim_matches('/');
    let (owner, name) = rest.strip_suffix(".git").unwrap_or(rest).split_once('/')?;
    let plain = |text: &str| {
        !text.is_empty()
            && !text.starts_with('.')
            && text
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
    };
    (plain(owner) && plain(name)).then_some((owner, name))
}

/// The sign-in Git already has for GitHub. This never asks for one.
fn sign_in(root: &Path) -> Option<String> {
    let options = Options {
        input: Some(b"protocol=https\nhost=github.com\n\n"),
        login: Login::Silent,
        ..Options::default()
    };
    let text = git::run_with(root, &["credential", "fill"], options).ok()?;
    let field = |key: &str| text.lines().find_map(|l| l.strip_prefix(key));
    let pair = format!("{}:{}", field("username=")?, field("password=")?);
    Some(format!("Basic {}", BASE64_STANDARD.encode(pair)))
}

/// Asks GitHub alone, and follows no redirects, so the sign-in cannot end up anywhere else.
fn ask(path: &str, login: Option<&str>) -> R<Vec<u8>> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(15)))
        .max_redirects(0)
        .max_redirects_will_error(true)
        .https_only(true)
        .build()
        .into();
    let mut request = agent
        .get(format!("https://api.github.com/{path}"))
        .header("User-Agent", "git-client")
        .header("Accept", "application/vnd.github+json");
    if let Some(login) = login {
        request = request.header("Authorization", login);
    }
    let mut response = request.call().map_err(|e| e.to_string())?;
    let body = response.body_mut().with_config().limit(8 * git::LIMIT);
    body.read_to_vec().map_err(|e| e.to_string())
}

/// Commits from `hash` backwards with the pictures of their authors, or nothing without GitHub.
pub fn people(root: &Path, hash: &str) -> R<Option<Vec<(String, String)>>> {
    crate::diff::valid_hash(hash)?;
    let mut remotes = setup::remotes(root)?;
    remotes.sort_by_key(|r| r.name != "origin");
    let Some((owner, name)) = remotes.iter().find_map(|r| on_github(&r.url)) else {
        return Ok(None);
    };
    let path = format!("repos/{owner}/{name}/commits?sha={hash}&per_page=100");
    // Public repositories need no sign-in, so an outdated one is no obstacle.
    let body = match sign_in(root) {
        Some(login) => ask(&path, Some(&login)).or_else(|_| ask(&path, None)),
        None => ask(&path, None),
    }?;
    pictures(&body).map(Some)
}

pub fn pictures(body: &[u8]) -> R<Vec<(String, String)>> {
    let entries: Vec<Entry> = serde_json::from_slice(body).map_err(|e| e.to_string())?;
    Ok(entries
        .into_iter()
        .filter_map(|e| {
            let url = e.author?.avatar_url?;
            if !url.starts_with("https://avatars.githubusercontent.com/") {
                return None;
            }
            let more = if url.contains('?') { '&' } else { '?' };
            Some((e.sha, format!("{url}{more}s=64")))
        })
        .collect())
}
