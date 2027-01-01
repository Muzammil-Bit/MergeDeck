//! Every request of the interface goes through here. It names repositories by ID, never by path.
use crate::{
    avatar,
    branches::{self, Switch, Sync},
    changes::{self, CommitOptions, Ignore},
    check,
    conflict::{self, Choice, Finish, Operation, Side},
    diff::{self, Ranges, Target, View},
    git::{self, R},
    history,
    hosting::{self, NewPull, Step},
    log,
    repositories::{self, Project, Repositories},
    setup, shell, signin, task,
    undo::{self, Back, Undo},
};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(
    tag = "cmd",
    content = "args",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Call {
    // The app
    Load {},
    SaveProjects {
        projects: Vec<Project>,
    },
    SaveSettings {
        #[cfg_attr(test, ts(type = "import(\"./settings\").Settings"))]
        settings: serde_json::Value,
    },
    AddRepository {
        path: PathBuf,
    },
    Folders {
        typed: String,
    },
    RemoveRepository {
        id: usize,
        trash: bool,
    },
    Relocate {
        id: usize,
        path: PathBuf,
    },
    CreateRepository {
        new: setup::New,
    },
    Clone {
        url: String,
        path: PathBuf,
    },
    Identity {},
    SaveIdentity {
        identity: setup::Identity,
    },
    Tools {},
    Open {
        id: usize,
        app: String,
        file: Option<String>,
        terminal: bool,
    },
    Launch {
        id: usize,
        file: String,
    },
    Reveal {
        id: usize,
        file: Option<String>,
    },
    Browse {
        url: String,
    },
    Answer {
        key: u64,
        user: Option<String>,
        value: Option<String>,
    },
    Cancel {
        key: u32,
    },
    /// The interface ran into a problem of its own.
    Report {
        text: String,
    },
    ShowLog {},
    // Local work
    Status {
        id: usize,
    },
    Diff {
        id: usize,
        file: Target,
        unborn: bool,
        view: View,
    },
    Stage {
        id: usize,
        files: Vec<String>,
        staged: bool,
    },
    StageAll {
        id: usize,
        staged: bool,
    },
    StageLines {
        id: usize,
        file: String,
        tag: String,
        view: View,
        lines: Ranges,
    },
    DiscardLines {
        id: usize,
        file: String,
        tag: String,
        view: View,
        lines: Ranges,
    },
    Discard {
        id: usize,
        files: Vec<String>,
        permanent: bool,
    },
    UndoDiscard {
        id: usize,
        undo: Undo,
    },
    StoreStash {
        id: usize,
        hash: String,
        title: String,
    },
    MoveBack {
        id: usize,
        from: String,
        to: String,
        how: Back,
    },
    Ignore {
        id: usize,
        file: String,
        kind: Ignore,
    },
    Commit {
        id: usize,
        message: String,
        expected: Vec<String>,
        options: CommitOptions,
    },
    UndoCommit {
        id: usize,
        hash: String,
    },
    Authors {
        id: usize,
    },
    Stashes {
        id: usize,
    },
    Stash {
        id: usize,
        files: Vec<String>,
        message: String,
    },
    StashFiles {
        id: usize,
        base: String,
        hash: String,
        new: Option<String>,
    },
    RestoreStash {
        id: usize,
        hash: String,
    },
    DropStash {
        id: usize,
        hash: String,
    },
    // Branches and remotes
    Branches {
        id: usize,
    },
    Switch {
        ids: Vec<usize>,
        to: Switch,
    },
    RenameBranch {
        id: usize,
        from: String,
        to: String,
    },
    DeleteBranch {
        id: usize,
        branch: String,
        local: bool,
        remote: Option<String>,
    },
    Sync {
        id: usize,
        action: Sync,
        remote: String,
        branch: String,
        silent: bool,
    },
    Compare {
        id: usize,
        other: String,
    },
    Merge {
        id: usize,
        other: String,
        squash: bool,
    },
    Rebase {
        id: usize,
        onto: String,
    },
    Resolve {
        id: usize,
        files: Vec<String>,
        side: Side,
    },
    Conflict {
        id: usize,
        file: String,
    },
    ResolveWith {
        id: usize,
        file: String,
        tag: String,
        choices: Vec<Choice>,
    },
    Reopen {
        id: usize,
        file: String,
    },
    Finish {
        id: usize,
        action: Finish,
    },
    Worktrees {
        id: usize,
    },
    AddWorktree {
        id: usize,
        path: String,
        branch: String,
        create: bool,
    },
    MoveWorktree {
        id: usize,
        path: String,
        to: String,
    },
    RemoveWorktree {
        id: usize,
        path: String,
        force: bool,
    },
    // The website of a remote
    Pulls {
        id: usize,
        remote: String,
    },
    CreatePull {
        id: usize,
        remote: String,
        new: NewPull,
    },
    ActOnPull {
        id: usize,
        remote: String,
        number: u64,
        head: String,
        step: Step,
    },
    SaveToken {
        id: usize,
        remote: String,
        token: String,
    },
    ForgetToken {
        id: usize,
        remote: String,
    },
    Cloneable {},
    // History
    History {
        id: usize,
        tip: String,
        without: Option<String>,
        skip: usize,
        #[serde(default)]
        only: history::Only,
    },
    Details {
        id: usize,
        from: Option<String>,
        to: String,
    },
    Between {
        id: usize,
        base: String,
        to: String,
        file: Target,
        view: View,
    },
    Revert {
        id: usize,
        hash: String,
    },
    Reset {
        id: usize,
        hash: String,
    },
    Checkout {
        id: usize,
        hash: String,
    },
    CherryPick {
        id: usize,
        hashes: Vec<String>,
        branch: Option<Switch>,
    },
    Rewrite {
        id: usize,
        moved: Vec<String>,
        after: Option<String>,
        message: Option<String>,
    },
    Tag {
        id: usize,
        name: String,
        hash: String,
        message: String,
        remote: Option<String>,
    },
    PushTag {
        id: usize,
        remote: String,
        name: Option<String>,
    },
    DeleteTag {
        id: usize,
        name: String,
        remote: Option<String>,
    },
    Look {
        id: usize,
    },
    // Settings of one repository
    Config {
        id: usize,
    },
    SaveConfig {
        id: usize,
        config: setup::NewConfig,
        opened: setup::NewConfig,
    },
    Lfs {
        id: usize,
        pattern: String,
    },
}

/// Everything the interface shows about a repository without opening it.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename = "Status"))]
pub struct Overview {
    #[serde(flatten)]
    snapshot: git::Snapshot,
    remotes: Vec<setup::Remote>,
    fetched: Option<u64>,
    operation: Option<Operation>,
    last: Option<history::Last>,
    stashes: usize,
    /// The remote only has commits that an amend or a rebase replaced here, so a force push is next.
    rewritten: bool,
}

fn overview(root: &std::path::Path) -> R<Overview> {
    std::thread::scope(|s| {
        let remotes = s.spawn(|| setup::remotes(root));
        let last = s.spawn(|| history::last_local(root));
        let mut snapshot = git::status(root)?;
        conflict::count(root, &mut snapshot.files);
        let stashes = std::fs::read(git::dirs(root).1.join("logs/refs/stash"));
        Ok(Overview {
            rewritten: branches::rewritten(root, &snapshot),
            snapshot,
            remotes: remotes.join().unwrap()?,
            fetched: setup::last_fetch(root),
            operation: conflict::operation(root),
            last: last.join().unwrap(),
            stashes: stashes.map_or(0, |log| log.iter().filter(|&&b| b == b'\n').count()),
        })
    })
}

/// Answers with JSON text, which the web view parses faster than any other form.
pub fn dispatch(store: &Repositories, call: Call) -> R<String> {
    fn json(value: impl Serialize) -> R<String> {
        serde_json::to_string(&value).map_err(|e| e.to_string())
    }
    let at = |id| store.get(id);
    let inside = |id, file: Option<&String>| {
        let root = at(id)?;
        match file {
            Some(file) => check::inside(file).map(|_| root.join(file)),
            None => Ok(root),
        }
    };
    match call {
        Call::Load {} => json(store.everything()?),
        Call::SaveProjects { projects } => json(store.save_projects(&projects)?),
        Call::SaveSettings { settings } => json(store.save_settings(&settings)?),
        Call::AddRepository { path } => json(store.add(&path)?),
        Call::Folders { typed } => json(repositories::folders(&typed)?),
        Call::RemoveRepository { id, trash } => {
            if trash {
                changes::trash_folder(&at(id)?)?;
            }
            json(store.remove(id)?)
        }
        Call::Relocate { id, path } => json(store.relocate(id, &path)?),
        Call::CreateRepository { new } => json(store.add(&setup::create(&new)?)?),
        Call::Clone { url, path } => json(store.add_root(setup::clone(&url, &path)?)?),
        Call::Identity {} => json(setup::identity()),
        Call::SaveIdentity { identity } => json(setup::save_identity(&identity)?),
        Call::Tools {} => json(shell::tools()),
        Call::Open {
            id,
            app,
            file,
            terminal,
        } => json(shell::open(&app, &inside(id, file.as_ref())?, terminal)?),
        Call::Launch { id, file } => {
            let path = inside(id, Some(&file))?;
            // Windows runs these instead of opening them, and a repository can come from anybody.
            if cfg!(windows) && shell::runs(&path) {
                return json(shell::reveal(&path)?);
            }
            json(shell::launch(&path.to_string_lossy())?)
        }
        Call::Reveal { id, file } => json(shell::reveal(&inside(id, file.as_ref())?)?),
        Call::Browse { url } => {
            if !url.starts_with("https://") && !url.starts_with("http://") {
                return Err("This is not a web address.".into());
            }
            json(shell::launch(&url)?)
        }
        Call::Answer { key, user, value } => {
            signin::answer(key, user, value);
            json(())
        }
        Call::Cancel { key } => {
            task::cancel(key);
            json(())
        }

        Call::Look { id } => json(avatar::look(&at(id)?)?),
        Call::Report { text } => {
            log::note(&format!("Interface: {text}"));
            json(())
        }
        Call::ShowLog {} => {
            let file = log::file().filter(|file| file.exists());
            json(shell::reveal(
                &file.ok_or("Nothing went wrong so far, so there is no log.")?,
            )?)
        }
        Call::Status { id } => json(overview(&at(id)?)?),
        Call::Diff {
            id,
            file,
            unborn,
            view,
        } => json(diff::file(&at(id)?, &file, unborn, view)?),
        Call::Stage { id, files, staged } => json(changes::stage(&at(id)?, &files, staged)?),
        Call::StageAll { id, staged } => json(changes::stage_all(&at(id)?, staged)?),
        Call::StageLines {
            id,
            file,
            tag,
            view,
            lines,
        } => json(diff::stage_lines(&at(id)?, &file, &tag, view, &lines)?),
        Call::DiscardLines {
            id,
            file,
            tag,
            view,
            lines,
        } => {
            let root = at(id)?;
            let names = [file];
            json(undo::keep(&root, &names, || {
                diff::discard_lines(&root, &names[0], &tag, view, &lines)
            })?)
        }
        Call::Discard {
            id,
            files,
            permanent,
        } => json(undo::discard(&at(id)?, &files, permanent)?),
        Call::UndoDiscard { id, undo } => json(undo::undo(&at(id)?, &undo)?),
        Call::StoreStash { id, hash, title } => json(undo::store_stash(&at(id)?, &hash, &title)?),
        Call::MoveBack { id, from, to, how } => json(undo::move_back(&at(id)?, &from, &to, how)?),
        Call::Ignore { id, file, kind } => json(changes::ignore(&at(id)?, &file, kind)?),
        Call::Commit {
            id,
            message,
            expected,
            options,
        } => json(changes::commit(&at(id)?, &message, &expected, options)?),
        Call::UndoCommit { id, hash } => json(changes::undo_commit(&at(id)?, &hash)?),
        Call::Authors { id } => json(changes::authors(&at(id)?)?),
        Call::Stashes { id } => json(changes::stashes(&at(id)?)?),
        Call::Stash { id, files, message } => json(changes::stash(&at(id)?, &files, &message)?),
        Call::StashFiles {
            id,
            base,
            hash,
            new,
        } => json(history::stash_files(
            &at(id)?,
            &base,
            &hash,
            new.as_deref(),
        )?),
        Call::RestoreStash { id, hash } => json(changes::restore_stash(&at(id)?, &hash)?),
        Call::DropStash { id, hash } => json(changes::drop_stash(&at(id)?, &hash)?),

        Call::Branches { id } => json(branches::branches(&at(id)?)?),
        Call::Switch { ids, to } => {
            let repos = ids.into_iter().map(|id| Ok((id, at(id)?)));
            let repos = repos.collect::<R<Vec<_>>>()?;
            json(branches::switch(&repos, &to).err().unwrap_or_default())
        }
        Call::RenameBranch { id, from, to } => json(branches::rename(&at(id)?, &from, &to)?),
        Call::DeleteBranch {
            id,
            branch,
            local,
            remote,
        } => json(branches::delete(
            &at(id)?,
            &branch,
            local,
            remote.as_deref(),
        )?),
        Call::Sync {
            id,
            action,
            remote,
            branch,
            silent,
        } => json(branches::sync(&at(id)?, action, &remote, &branch, silent)?),
        Call::Compare { id, other } => json(branches::compare(&at(id)?, &other)?),
        Call::Merge { id, other, squash } => json(branches::merge(&at(id)?, &other, squash)?),
        Call::Rebase { id, onto } => json(branches::rebase(&at(id)?, &onto)?),
        Call::Resolve { id, files, side } => json(conflict::resolve(&at(id)?, &files, side)?),
        Call::Conflict { id, file } => json(conflict::pieces(&at(id)?, &file)?),
        Call::ResolveWith {
            id,
            file,
            tag,
            choices,
        } => json(conflict::resolve_with(&at(id)?, &file, &tag, &choices)?),
        Call::Reopen { id, file } => json(conflict::reopen(&at(id)?, &file)?),
        Call::Finish { id, action } => json(conflict::finish(&at(id)?, action)?),
        Call::Worktrees { id } => json(branches::worktrees(&at(id)?)?),
        Call::AddWorktree {
            id,
            path,
            branch,
            create,
        } => {
            branches::add_worktree(&at(id)?, &path, &branch, create)?;
            json(store.add(&PathBuf::from(path))?)
        }
        Call::MoveWorktree { id, path, to } => json(branches::move_worktree(&at(id)?, &path, &to)?),
        Call::RemoveWorktree { id, path, force } => {
            json(branches::remove_worktree(&at(id)?, &path, force)?)
        }

        Call::Pulls { id, remote } => json(hosting::pulls(&at(id)?, &remote)?),
        Call::CreatePull { id, remote, new } => json(hosting::create(&at(id)?, &remote, &new)?),
        Call::ActOnPull {
            id,
            remote,
            number,
            head,
            step,
        } => json(hosting::act(&at(id)?, &remote, number, &head, &step)?),
        Call::SaveToken { id, remote, token } => {
            json(hosting::save_token(&at(id)?, &remote, &token)?)
        }
        Call::ForgetToken { id, remote } => json(hosting::forget_token(&at(id)?, &remote)?),
        Call::Cloneable {} => json(hosting::cloneable(store)?),

        Call::History {
            id,
            tip,
            without,
            skip,
            only,
        } => json(history::history(
            &at(id)?,
            &tip,
            without.as_deref(),
            skip,
            &only,
        )?),
        Call::Details { id, from, to } => json(history::details(&at(id)?, from.as_deref(), &to)?),
        Call::Between {
            id,
            base,
            to,
            file,
            view,
        } => json(diff::between(&at(id)?, &base, &to, &file, view)?),
        Call::Revert { id, hash } => json(history::revert(&at(id)?, &hash)?),
        Call::Reset { id, hash } => json(history::reset(&at(id)?, &hash)?),
        Call::Checkout { id, hash } => json(branches::detach(&at(id)?, &hash)?),
        Call::CherryPick { id, hashes, branch } => {
            json(history::cherry_pick(&at(id)?, &hashes, branch.as_ref())?)
        }
        Call::Rewrite {
            id,
            moved,
            after,
            message,
        } => json(history::rewrite(
            &at(id)?,
            &moved,
            after.as_deref(),
            message.as_deref(),
        )?),
        Call::Tag {
            id,
            name,
            hash,
            message,
            remote,
        } => json(history::tag(
            &at(id)?,
            &name,
            &hash,
            &message,
            remote.as_deref(),
        )?),
        Call::PushTag { id, remote, name } => {
            json(history::push_tag(&at(id)?, &remote, name.as_deref())?)
        }
        Call::DeleteTag { id, name, remote } => {
            json(history::delete_tag(&at(id)?, &name, remote.as_deref())?)
        }

        Call::Config { id } => json(setup::config(&at(id)?)?),
        Call::SaveConfig { id, config, opened } => {
            json(setup::save_config(&at(id)?, &opened, &config)?)
        }
        Call::Lfs { id, pattern } => json(setup::lfs(&at(id)?, &pattern)?),
    }
}
