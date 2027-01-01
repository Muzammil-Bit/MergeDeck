//! Every Git operation against throwaway repositories.
use crate::{
    avatar,
    branches::{self, Blocked, Switch, Sync},
    changes::{self, CommitOptions, Ignore},
    conflict::{self, Choice, Finish, OperationKind, Piece, Side, operation},
    diff::{self, Patch, Ranges, Target, View},
    git::{Change, LIMIT, R, STARTED, Snapshot, dirs, root, run, status},
    history::{self, Only},
    setup,
    undo::{self, Back},
};
use std::{fs, path::Path};

struct Repo(tempfile::TempDir);

impl std::ops::Deref for Repo {
    type Target = Path;
    fn deref(&self) -> &Path {
        self.0.path()
    }
}

impl Repo {
    fn write(&self, name: &str, text: &str) {
        let path = self.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }
    fn read(&self, name: &str) -> String {
        fs::read_to_string(self.join(name)).unwrap()
    }
    fn git(&self, args: &[&str]) -> String {
        run(self, args).unwrap().trim_end().into()
    }
    /// Write a file and commit everything.
    fn commit(&self, name: &str, text: &str, title: &str) -> String {
        self.write(name, text);
        self.git(&["add", "-A"]);
        self.git(&["commit", "-qm", title]);
        self.git(&["rev-parse", "HEAD"])
    }
    fn titles(&self) -> Vec<String> {
        let page = history::history(self, "HEAD", None, 0, &Only::default()).unwrap();
        page.commits.into_iter().map(|c| c.title).collect()
    }
    fn status(&self) -> Snapshot {
        status(self).unwrap()
    }
    fn file(&self, name: &str) -> Change {
        let mut files = self.status().files;
        let at = files.iter().position(|f| f.name == name).expect(name);
        files.swap_remove(at)
    }
    fn patch(&self, name: &str) -> Patch {
        let target = Target::from(&self.file(name));
        diff::file(self, &target, self.status().unborn, View::default()).unwrap()
    }
    fn stage_lines(&self, name: &str, lines: Ranges) -> R {
        let tag = self.patch(name).tag;
        diff::stage_lines(self, name, &tag, View::default(), &lines)
    }
    fn index(&self, name: &str) -> String {
        run(self, &["show", &format!(":{name}")]).unwrap()
    }
}

fn empty() -> Repo {
    let repo = Repo(tempfile::tempdir().unwrap());
    repo.git(&["init", "-q", "-b", "main"]);
    for (key, value) in [
        ("user.name", "Test"),
        ("user.email", "test@example.invalid"),
        ("commit.gpgsign", "false"),
        ("tag.gpgsign", "false"),
        ("core.hooksPath", "hooks"),
        ("core.autocrlf", "false"),
    ] {
        repo.git(&["config", key, value]);
    }
    repo
}

fn repo() -> Repo {
    let repo = empty();
    repo.commit("base", "base\n", "base");
    repo
}

/// A repository with a bare copy as its remote.
fn with_remote() -> (Repo, Repo) {
    let repo = repo();
    let remote = Repo(tempfile::tempdir().unwrap());
    let url = remote.to_str().unwrap().to_owned();
    repo.git(&["clone", "--bare", "-q", ".", &url]);
    repo.git(&["remote", "add", "origin", &url]);
    sync(&repo, Sync::Fetch).unwrap();
    repo.git(&["branch", "-q", "-u", "origin/main"]);
    (repo, remote)
}

fn sync(repo: &Repo, action: Sync) -> R {
    let branch = repo.status().branch;
    branches::sync(repo, action, "origin", &branch, false)
}

fn strings(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| (*s).into()).collect()
}

fn commit(repo: &Path, message: &str, files: &[&str]) -> R {
    changes::commit(repo, message, &strings(files), CommitOptions::default())
}

fn go(repo: &Repo, branch: &str, create: bool) -> Result<(), Vec<Blocked>> {
    let to = Switch {
        branch: branch.into(),
        create,
        ..Switch::default()
    };
    branches::switch(&[(0, repo.to_path_buf())], &to)
}

fn names(repo: &Repo) -> Vec<String> {
    let list = branches::branches(repo).unwrap().list;
    let local = list.into_iter().filter(|b| b.remote.is_none());
    local.map(|b| b.name).collect()
}

#[test]
fn reads_files_before_the_first_commit() {
    let repo = empty();
    let name = "file [1] with späces.txt";
    repo.write(name, "hello\n");
    let same = root(&repo).unwrap().canonicalize().unwrap();
    assert_eq!(same, repo.canonicalize().unwrap());
    assert!(repo.status().unborn);
    assert_eq!(repo.file(name).code, "?");
    assert!(repo.patch(name).raw.contains("+hello"));
    changes::stage(&repo, &strings(&[name]), true).unwrap();
    let file = repo.file(name);
    assert_eq!(
        (file.code.as_str(), file.staged, file.unstaged),
        ("A", true, false)
    );
    let patch = repo.patch(name);
    assert!(patch.raw.contains("+hello"));
    assert_eq!(patch.staged, [(0, 1)]);
    repo.write(name, &"x".repeat(LIMIT as usize));
    let target = Target::from(&repo.file(name));
    let read = |large| {
        let view = View {
            large,
            ..View::default()
        };
        diff::file(&repo, &target, true, view)
    };
    assert!(read(false).err().unwrap().starts_with("[large]"));
    assert!(read(true).is_ok());
    let elsewhere = tempfile::tempdir().unwrap();
    assert!(root(elsewhere.path()).unwrap_err().starts_with("[plain]"));
}

#[test]
fn reports_every_kind_of_change_once() {
    let repo = empty();
    for name in ["edit", "gone", "both", "old name", "index only"] {
        repo.write(name, &format!("{name}\nsecond\nthird\n"));
    }
    repo.git(&["add", "-A"]);
    repo.git(&["commit", "-qm", "base"]);
    repo.write("edit", "x\n");
    fs::remove_file(repo.join("gone")).unwrap();
    repo.write("both", "1\n");
    repo.git(&["add", "both"]);
    repo.write("both", "2\n");
    repo.git(&["mv", "old name", "new name"]);
    repo.git(&["rm", "-q", "--cached", "index only"]);
    repo.write("dir/fresh", "x");
    let list: Vec<_> = repo
        .status()
        .files
        .into_iter()
        .map(|f| {
            (
                f.name,
                f.from.unwrap_or_default(),
                f.code,
                f.staged,
                f.unstaged,
            )
        })
        .collect();
    let row = |name: &str, from: &str, code: &str, staged, unstaged| {
        (
            name.to_owned(),
            from.to_owned(),
            code.to_owned(),
            staged,
            unstaged,
        )
    };
    assert_eq!(
        list,
        [
            row("both", "", "M", true, true),
            row("edit", "", "M", false, true),
            row("gone", "", "D", false, true),
            row("index only", "", "D", true, true),
            row("new name", "old name", "R", true, false),
            row("dir/fresh", "", "?", false, true),
        ]
    );
    let renamed = repo.patch("new name");
    assert!(
        renamed.raw.contains("rename from old name"),
        "{}",
        renamed.raw
    );
    changes::discard(&repo, &strings(&["new name", "gone", "dir/fresh"]), true).unwrap();
    assert!(repo.join("old name").exists() && repo.join("gone").exists());
    assert!(!repo.join("new name").exists() && !repo.join("dir/fresh").exists());
    assert_eq!(repo.status().files.len(), 3);
}

#[test]
fn stages_single_lines_and_remembers_them() {
    let repo = empty();
    repo.commit("f", "a\nb\nc\nd\ne\n", "base");
    repo.write("f", "a\nB\nc\nD\ne\nlast");
    // -b +B -d +D +last
    let patch = repo.patch("f");
    assert!(patch.staged.is_empty());
    repo.stage_lines("f", vec![(0, 2)]).unwrap();
    assert_eq!(repo.index("f"), "a\nB\nc\nd\ne\n");
    assert_eq!(repo.patch("f").staged, [(0, 2)]);
    repo.stage_lines("f", vec![(1, 2), (4, 5)]).unwrap();
    assert_eq!(repo.index("f"), "a\nb\nB\nc\nd\ne\nlast");
    assert_eq!(repo.patch("f").staged, [(1, 2), (4, 5)]);
    // A half staged addition in the middle keeps its line break.
    repo.stage_lines("f", vec![(0, 5)]).unwrap();
    let file = repo.file("f");
    assert!(file.staged && !file.unstaged);
    repo.stage_lines("f", vec![]).unwrap();
    assert!(!repo.file("f").staged);
    // Text that changed in the meantime is refused.
    let tag = patch.tag;
    repo.write("f", "a\nB\nc\nd\ne\n");
    assert!(diff::stage_lines(&repo, "f", &tag, View::default(), &vec![(0, 1)]).is_err());
    // Lines staged by another program are recognised.
    repo.write("f", "a\nB\nc\nd\ne\n");
    repo.git(&["add", "f"]);
    repo.write("f", "a\nB\nc\nd\ne\nmore\n");
    assert_eq!(repo.patch("f").staged, [(0, 2)]);
    // A staged version that exists nowhere else is not thrown away.
    repo.write("f", "a\nother\nc\nd\ne\nmore\n");
    let error = repo.stage_lines("f", vec![(0, 2)]).unwrap_err();
    assert!(error.contains("no longer in the file"), "{error}");
    assert!(repo.index("f").contains('B'));
}

#[test]
fn stages_lines_of_new_deleted_and_crlf_files() {
    let repo = empty();
    repo.commit("gone", "1\n2\n3\n", "base");
    repo.write("new", "1\n2\n3\n");
    repo.stage_lines("new", vec![(1, 2)]).unwrap();
    assert_eq!(repo.index("new"), "2\n");
    assert_eq!(repo.patch("new").staged, [(1, 2)]);
    fs::remove_file(repo.join("gone")).unwrap();
    repo.stage_lines("gone", vec![(0, 1)]).unwrap();
    assert_eq!(repo.index("gone"), "2\n3\n");
    repo.git(&["config", "core.autocrlf", "true"]);
    repo.write("win", "a\r\nb\r\n");
    repo.git(&["add", "win"]);
    repo.git(&["commit", "-qm", "win"]);
    repo.write("win", "A\r\nb\r\nc\r\n");
    repo.stage_lines("win", vec![(2, 3)]).unwrap();
    assert_eq!(repo.index("win"), "a\nb\nc\n");
    let tag = repo.patch("win").tag;
    diff::discard_lines(&repo, "win", &tag, View::default(), &vec![(0, 2)]).unwrap();
    assert_eq!(repo.read("win"), "a\r\nb\r\nc\r\n");
}

#[test]
fn discards_only_the_selected_lines() {
    let repo = empty();
    let original: String = (0..40).map(|i| format!("row {i}\n")).collect();
    repo.commit("f", &original, "base");
    let edited = original
        .replace("row 1\n", "first\n")
        .replace("row 20\n", "row 20\nadded\nagain\n")
        .replace("row 39\n", "end");
    repo.write("f", &edited);
    // -row1 +first +added +again -row39 +end
    repo.stage_lines("f", vec![(0, 4)]).unwrap();
    let tag = repo.patch("f").tag;
    let drop = |tag: &str, lines| diff::discard_lines(&repo, "f", tag, View::default(), &lines);
    drop(&tag, vec![(2, 3), (4, 6)]).unwrap();
    let expected = original
        .replace("row 1\n", "first\n")
        .replace("row 20\n", "row 20\nagain\n");
    assert_eq!(repo.read("f"), expected);
    assert_eq!(
        repo.index("f"),
        expected,
        "Discarded lines are unstaged as well"
    );
    assert!(drop(&tag, vec![(0, 1)]).is_err());
}

#[test]
fn hides_whitespace_and_shows_the_whole_file() {
    let repo = empty();
    let text: String = (0..50).map(|i| format!("row {i}\n")).collect();
    repo.commit("f", &text, "base");
    repo.write(
        "f",
        &text
            .replace("row 25\n", "  row   25\n")
            .replace("row 40", "forty"),
    );
    let target = Target::from(&repo.file("f"));
    let read = |view| diff::file(&repo, &target, false, view).unwrap().raw;
    let quiet = read(View {
        quiet: true,
        ..View::default()
    });
    assert!(!quiet.contains("row   25") && quiet.contains("forty"));
    assert!(!read(View::default()).contains("row 5\n"));
    assert!(
        read(View {
            full: true,
            ..View::default()
        })
        .contains(" row 5\n")
    );
}

#[test]
fn shows_pictures_and_binary_sizes() {
    let repo = empty();
    let first = repo.commit("a.png", "\0\u{1}\u{2}", "base");
    repo.write("a.png", "\0\u{1}\u{2}\u{3}");
    assert_eq!(repo.patch("a.png").sizes, Some([Some(3), Some(4)]));
    assert_eq!(diff::content(&repo, None, "a.png").unwrap().len(), 4);
    assert_eq!(
        diff::content(&repo, Some("HEAD"), "a.png").unwrap().len(),
        3
    );
    assert_eq!(
        diff::content(&repo, Some(&first), "a.png").unwrap().len(),
        3
    );
    // The size stays known when only the name or nothing but the bytes changed.
    repo.write("a.png", "\0\u{1}\u{3}");
    assert_eq!(repo.patch("a.png").sizes, Some([Some(3), Some(3)]));
    repo.write("a.png", "\0\u{1}\u{2}");
    repo.git(&["mv", "a.png", "b.png"]);
    assert_eq!(repo.patch("b.png").sizes, Some([Some(3), Some(3)]));
    repo.write("text", "a line\n");
    assert_eq!(repo.patch("text").sizes, None);
    assert!(diff::content(&repo, None, "../x").is_err());
    assert!(diff::content(&repo, Some("--all"), "x").is_err());
}

#[test]
fn commits_only_what_was_reviewed() {
    let repo = empty();
    let path = "-file [1]";
    let files = strings(&[path]);
    repo.write(path, "first\n");
    changes::stage(&repo, &files, true).unwrap();
    changes::stage(&repo, &files, false).unwrap();
    assert!(!repo.status().files[0].staged);
    changes::stage(&repo, &files, true).unwrap();
    repo.write(path, "second\n");
    assert!(commit(&repo, "wrong", &["other"]).is_err());
    assert!(commit(&repo, "  ", &[path]).is_err());
    commit(&repo, "initial\n\nbody", &[path]).unwrap();
    assert_eq!(repo.titles(), ["initial"]);
    assert_eq!(repo.git(&["show", "HEAD:-file [1]"]), "first");
    assert!(!repo.status().files[0].staged);
    changes::stage_all(&repo, true).unwrap();
    assert!(repo.status().files[0].staged);
    changes::stage_all(&repo, false).unwrap();
    assert!(!repo.status().files[0].staged);

    // Amend, sign off, and commit without changes.
    let options = |amend, empty, sign_off| CommitOptions {
        amend,
        empty,
        sign_off,
        ..CommitOptions::default()
    };
    assert!(changes::commit(&repo, "x", &[], options(false, false, false)).is_err());
    changes::commit(&repo, "better", &[], options(true, false, true)).unwrap();
    assert_eq!(repo.titles(), ["better"]);
    assert!(
        repo.git(&["log", "-1", "--format=%B"])
            .contains("Signed-off-by: Test")
    );
    changes::commit(&repo, "nothing", &[], options(false, true, false)).unwrap();
    assert_eq!(repo.titles(), ["nothing", "better"]);
}

#[test]
fn stages_the_expected_files_with_the_commit() {
    let repo = empty();
    let text = "one\ntwo\nthree\nfour\n";
    repo.commit("old", text, "first");
    fs::remove_file(repo.join("old")).unwrap();
    repo.write("new", text);
    repo.write("later", "x");
    let options = || CommitOptions {
        stage: true,
        ..CommitOptions::default()
    };
    // A commit that fails leaves nothing staged.
    assert!(changes::commit(&repo, " ", &strings(&["old", "new"]), options()).is_err());
    assert!(repo.status().files.iter().all(|f| !f.staged));
    // Both sides of a renamed file arrive as one.
    changes::commit(&repo, "rename", &strings(&["old", "new"]), options()).unwrap();
    let left = repo.status().files;
    assert_eq!(left.len(), 1);
    assert!(left[0].name == "later" && !left[0].staged);
    // What was staged elsewhere in the meantime is not swept away.
    repo.write("new", "changed\n");
    repo.git(&["add", "new"]);
    assert!(changes::commit(&repo, "x", &strings(&["later"]), options()).is_err());
    assert!(repo.file("new").staged);
    assert_eq!(repo.titles(), ["rename", "first"]);
}

#[test]
fn undoes_commits_and_keeps_their_changes() {
    let repo = repo();
    let hash = repo.commit("two", "2\n", "two");
    let last = history::last_local(&repo).unwrap();
    assert_eq!(
        (last.hash.as_str(), last.title.as_str(), last.merge),
        (&*hash, "two", false)
    );
    assert!(changes::undo_commit(&repo, &"a".repeat(40)).is_err());
    changes::undo_commit(&repo, &hash).unwrap();
    assert!(repo.file("two").staged);
    changes::undo_commit(&repo, &repo.git(&["rev-parse", "HEAD"])).unwrap();
    assert!(repo.status().unborn);
    assert_eq!(repo.status().files.len(), 2);
    assert!(history::last_local(&repo).is_none());
}

#[cfg(unix)]
#[test]
fn explains_hooks_and_can_skip_them() {
    use std::os::unix::fs::PermissionsExt;
    let repo = repo();
    repo.write(
        "hooks/pre-commit",
        "#!/bin/sh\necho 'checking style'\necho 'bad style' >&2\nexit 1\n",
    );
    let hook = repo.join("hooks/pre-commit");
    fs::set_permissions(hook, fs::Permissions::from_mode(0o755)).unwrap();
    repo.git(&["add", "hooks"]);
    let files = strings(&["hooks/pre-commit"]);
    let seen = std::sync::Arc::new(std::sync::Mutex::new(vec![]));
    let log = seen.clone();
    let report = move |text: &str| log.lock().unwrap().push(text.to_owned());
    let error = crate::task::scope(7, Box::new(report), || {
        changes::commit(&repo, "x", &files, CommitOptions::default()).unwrap_err()
    });
    assert!(
        error.starts_with("[hook]") && error.contains("bad style"),
        "{error}"
    );
    assert_eq!(seen.lock().unwrap()[0], "checking style");
    let options = CommitOptions {
        skip_hooks: true,
        ..CommitOptions::default()
    };
    changes::commit(&repo, "x", &files, options).unwrap();
    // A command that hangs can be stopped.
    fs::write(repo.join("hooks/pre-commit"), "#!/bin/sh\nexec sleep 30\n").unwrap();
    repo.git(&["add", "hooks"]);
    std::thread::scope(|s| {
        let run = s.spawn(|| {
            crate::task::scope(8, Box::new(|_: &str| {}), || {
                changes::commit(&repo, "x", &files, CommitOptions::default()).unwrap_err()
            })
        });
        std::thread::sleep(std::time::Duration::from_millis(700));
        crate::task::cancel(8);
        assert!(run.join().unwrap().starts_with("[cancelled]"));
    });
    // Files that were only staged for a cancelled commit are unstaged again.
    repo.git(&["reset", "-q"]);
    std::thread::scope(|s| {
        let options = CommitOptions {
            stage: true,
            ..CommitOptions::default()
        };
        let run = s.spawn(|| {
            crate::task::scope(9, Box::new(|_: &str| {}), || {
                changes::commit(&repo, "x", &files, options).unwrap_err()
            })
        });
        std::thread::sleep(std::time::Duration::from_millis(700));
        crate::task::cancel(9);
        assert!(run.join().unwrap().starts_with("[cancelled]"));
    });
    assert!(!repo.file("hooks/pre-commit").staged);
}

#[test]
fn ignores_files_folders_and_types() {
    let repo = repo();
    repo.write(".gitignore", "x");
    repo.write("logs/a[1].log", "");
    repo.write("other/b.log", "");
    let ignore = |file, kind| changes::ignore(&repo, file, kind);
    ignore("logs/a[1].log", Ignore::File).unwrap();
    assert_eq!(repo.read(".gitignore"), "x\n/logs/a\\[1\\].log\n");
    assert_eq!(repo.status().files.len(), 2);
    assert!(ignore("logs/a[1].log", Ignore::File).is_err());
    ignore("other/b.log", Ignore::Folder).unwrap();
    assert_eq!(repo.status().files.len(), 1);
    ignore("other/b.log", Ignore::Extension).unwrap();
    assert!(repo.read(".gitignore").ends_with("/other/\n*.log\n"));
    assert!(ignore("top", Ignore::Folder).is_err());
    assert!(ignore("../top", Ignore::File).is_err());
}

#[test]
fn stashes_restores_and_drops() {
    let repo = repo();
    repo.write("base", "edited\n");
    repo.write("new", "new\n");
    changes::stage(&repo, &strings(&["base"]), true).unwrap();
    assert!(changes::stashes(&repo).unwrap().is_empty());
    changes::stash(&repo, &[], "halfway").unwrap();
    assert!(repo.status().files.is_empty());
    let stash = changes::stashes(&repo).unwrap().remove(0);
    assert_eq!(stash.title, "On main: halfway");
    let files =
        history::stash_files(&repo, &stash.base, &stash.hash, stash.new.as_deref()).unwrap();
    assert_eq!(
        files.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(),
        ["base", "new"]
    );
    changes::restore_stash(&repo, &stash.hash).unwrap();
    assert!(repo.file("base").staged && repo.join("new").exists());
    assert!(changes::restore_stash(&repo, &stash.hash).is_err());
    // Only some files.
    changes::stash(&repo, &strings(&["new"]), "one").unwrap();
    assert_eq!(repo.status().files.len(), 1);
    changes::drop_stash(&repo, &changes::stashes(&repo).unwrap()[0].hash).unwrap();
    assert!(changes::stashes(&repo).unwrap().is_empty());
}

#[test]
fn takes_back_what_was_discarded() {
    let repo = repo();
    repo.commit("old", "1\n2\n3\n4\n5\n", "old");
    repo.commit("gone", "gone\n", "gone");
    repo.commit("part", "a\r\nb\r\n", "part");
    // A staged version that differs from the file, a rename, a deletion and new files.
    repo.write("part", "a\r\nstaged\r\n");
    repo.git(&["add", "part"]);
    repo.write("part", "a\r\nstaged\r\non disk\r\n");
    repo.git(&["mv", "old", "renamed"]);
    fs::remove_file(repo.join("gone")).unwrap();
    repo.write("dir/new", "new\n");
    repo.write("dir/tool", "#!/bin/sh\n");
    #[cfg(unix)]
    {
        let runs = std::os::unix::fs::PermissionsExt::from_mode(0o755);
        fs::set_permissions(repo.join("dir/tool"), runs).unwrap();
        std::os::unix::fs::symlink("base", repo.join("link")).unwrap();
    }
    let look = || {
        let state = repo.git(&["status", "--porcelain=v2", "-uall"]);
        (state, repo.read("part"), repo.index("part"))
    };
    let before = look();
    let files: Vec<_> = repo.status().files.into_iter().map(|f| f.name).collect();
    let saved = undo::discard(&repo, &files, true).unwrap().unwrap();
    assert!(repo.status().files.is_empty());
    undo::undo(&repo, &saved).unwrap();
    assert_eq!(look(), before);
    assert_eq!(repo.read("dir/new"), "new\n");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let tool = fs::metadata(repo.join("dir/tool")).unwrap();
        assert_ne!(tool.permissions().mode() & 0o111, 0);
        assert!(repo.join("link").is_symlink());
    }

    // Many files share a few Git processes instead of taking one each.
    for i in 0..1500 {
        repo.write(&format!("many/{i}"), &format!("{i}\n"));
    }
    let many: Vec<_> = (0..1500).map(|i| format!("many/{i}")).collect();
    let already = STARTED.get();
    let saved = undo::discard(&repo, &many, true).unwrap().unwrap();
    undo::undo(&repo, &saved).unwrap();
    let started = STARTED.get() - already;
    assert!(started < 50, "{started} Git processes");
    assert_eq!(repo.read("many/1499"), "1499\n");

    // Newer work is never overwritten.
    let saved = undo::discard(&repo, &strings(&["part"]), true)
        .unwrap()
        .unwrap();
    repo.write("part", "newer\n");
    assert!(undo::undo(&repo, &saved).is_err());
    assert_eq!(repo.read("part"), "newer\n");
}

#[test]
fn takes_back_a_dropped_stash_and_a_reset() {
    let repo = repo();
    let first = repo.git(&["rev-parse", "HEAD"]);
    let second = repo.commit("base", "two\n", "two");
    repo.write("base", "three\n");
    changes::stash(&repo, &[], "Work").unwrap();
    let stash = changes::stashes(&repo).unwrap().remove(0);
    changes::drop_stash(&repo, &stash.hash).unwrap();
    undo::store_stash(&repo, &stash.hash, &stash.title).unwrap();
    let again = changes::stashes(&repo).unwrap().remove(0);
    assert_eq!((again.hash, again.title), (stash.hash, stash.title));

    history::reset(&repo, &first).unwrap();
    assert!(undo::move_back(&repo, &second, &second, Back::Mixed).is_err());
    undo::move_back(&repo, &first, &second, Back::Mixed).unwrap();
    assert_eq!(repo.titles(), ["two", "base"]);
    assert!(repo.status().files.is_empty());
    changes::undo_commit(&repo, &second).unwrap();
    undo::move_back(&repo, &first, &second, Back::Soft).unwrap();
    assert!(repo.status().files.is_empty());
}

#[test]
fn switches_only_to_real_branches() {
    let repo = repo();
    repo.git(&["switch", "--detach", "-q"]);
    assert!(repo.status().detached);
    assert!(go(&repo, "--force", false).is_err());
    assert!(go(&repo, "--force", true).is_err());
    assert!(go(&repo, "missing", false).is_err());
    assert!(go(&repo, "bad..name", true).is_err());
    assert!(go(&repo, "main", true).is_err());
    go(&repo, "main", false).unwrap();
    assert_eq!(repo.status().branch, "main");
}

#[test]
fn reports_the_progress_of_a_switch() {
    use std::sync::{Arc, Mutex};
    let repo = repo();
    go(&repo, "many", true).unwrap();
    for i in 0..300 {
        repo.write(&format!("many/{i}"), "text\n");
    }
    repo.git(&["add", "."]);
    repo.git(&["commit", "-qm", "many"]);
    go(&repo, "main", false).unwrap();
    let seen = Arc::new(Mutex::new(vec![]));
    let copy = seen.clone();
    let report = move |text: &str| copy.lock().unwrap().push(text.to_owned());
    crate::task::scope(u32::MAX, Box::new(report), || go(&repo, "many", false)).unwrap();
    let seen = seen.lock().unwrap();
    assert!(
        seen.iter().any(|t| t.starts_with("Updating files:")),
        "{seen:?}"
    );
    assert!(repo.status().files.is_empty());
    assert_eq!(repo.read("many/299"), "text\n");
}

#[test]
fn switches_a_group_together_or_not_at_all() {
    let (one, two) = (repo(), repo());
    let repos = [(4, one.to_path_buf()), (7, two.to_path_buf())];
    let on = || [one.status().branch, two.status().branch];
    let all = |branch: &str, create, stash| {
        let to = Switch {
            branch: branch.into(),
            create,
            stash,
            base: None,
        };
        branches::switch(&repos, &to)
    };
    all("topic", true, false).unwrap();
    assert_eq!(on(), ["topic", "topic"]);
    for repo in [&one, &two] {
        repo.commit("base", "topic\n", "topic");
    }
    // Unrelated local work travels along. Work that would be lost blocks everyone.
    one.write("notes", "keep\n");
    all("main", false, false).unwrap();
    assert_eq!(on(), ["main", "main"]);
    two.write("base", "unsaved\n");
    let blocked = all("topic", false, false).unwrap_err();
    assert_eq!(
        (blocked.len(), blocked[0].id, blocked[0].dirty),
        (1, 7, true)
    );
    assert_eq!(on(), ["main", "main"]);
    assert_eq!(two.read("base"), "unsaved\n");

    // The dry run cannot foresee a lock, so the first repository has to move back.
    let lock = two.join(".git/HEAD.lock");
    fs::write(&lock, "").unwrap();
    assert_eq!(all("topic", false, true).unwrap_err()[0].id, 7);
    assert_eq!(on(), ["main", "main"]);
    assert!(all("fresh", true, false).is_err());
    assert_eq!(on(), ["main", "main"]);
    assert!(!names(&one).contains(&"fresh".into()));
    assert_eq!(
        (one.read("notes"), two.read("base")),
        ("keep\n".into(), "unsaved\n".into())
    );
    assert!(changes::stashes(&two).unwrap().is_empty());
    fs::remove_file(lock).unwrap();

    // Leaving changes behind puts them in a stash of the branch they belong to.
    all("topic", false, true).unwrap();
    assert_eq!(on(), ["topic", "topic"]);
    assert!(one.status().files.is_empty() && two.status().files.is_empty());
    assert_eq!(
        changes::stashes(&two).unwrap()[0].title,
        "On main: Changes on main"
    );
}

#[test]
fn works_with_branches_on_the_remote() {
    let (repo, remote) = with_remote();
    let hash = repo.git(&["rev-parse", "HEAD"]);
    remote.git(&["branch", "shared", &hash]);
    sync(&repo, Sync::Fetch).unwrap();
    let all = branches::branches(&repo).unwrap();
    assert_eq!(all.main.as_deref(), Some("main"));
    let shared = all.list.iter().find(|b| b.name == "shared").unwrap();
    assert_eq!(shared.remote.as_deref(), Some("origin"));
    go(&repo, "shared", false).unwrap();
    assert_eq!(repo.status().upstream.as_deref(), Some("origin/shared"));

    let newer = repo.commit("x", "x\n", "newer");
    let to = Switch {
        branch: "from-main".into(),
        create: true,
        base: Some("refs/heads/main".into()),
        stash: false,
    };
    branches::switch(&[(0, repo.to_path_buf())], &to).unwrap();
    assert_eq!(repo.git(&["rev-parse", "HEAD"]), hash);
    assert_eq!(repo.status().upstream, None);

    branches::rename(&repo, "from-main", "renamed").unwrap();
    assert!(branches::rename(&repo, "renamed", "main").is_err());
    let gone = branches::delete(&repo, "shared", true, Some("origin")).unwrap();
    assert_eq!(gone.unwrap(), newer);
    assert_eq!(names(&repo), ["main", "renamed"]);
    assert!(
        remote
            .git(&["branch"])
            .lines()
            .all(|b| !b.contains("shared"))
    );
    assert!(branches::delete(&repo, "renamed", true, None).is_err());
}

#[test]
fn keeps_local_work_when_the_remote_fails() {
    let (repo, remote) = with_remote();
    repo.git(&["branch", "work"]);
    repo.git(&["push", "-q", "origin", "work"]);
    let head = repo.git(&["rev-parse", "HEAD"]);
    let delete = || branches::delete(&repo, "work", true, Some("origin"));
    let tag = || history::tag(&repo, "v1", &head, "", Some("origin"));

    let url = repo.git(&["remote", "get-url", "origin"]);
    repo.git(&["remote", "set-url", "origin", "missing"]);
    delete().unwrap_err();
    assert_eq!(names(&repo), ["main", "work"]);
    tag().unwrap_err();
    assert_eq!(repo.git(&["tag"]), "");
    repo.git(&["remote", "set-url", "origin", &url]);
    tag().unwrap();
    assert_eq!(remote.git(&["tag"]), "v1");

    // Git keeps a branch that another folder uses, so the remote has to keep it, too.
    let other = tempfile::tempdir().unwrap();
    let folder = other.path().join("work");
    let folder = folder.to_str().unwrap();
    repo.git(&["worktree", "add", "-q", folder, "work"]);
    assert!(delete().unwrap_err().contains("checked out in"));
    assert!(remote.git(&["branch"]).contains("work"));
    repo.git(&["worktree", "remove", folder]);
    assert_eq!(delete().unwrap(), Some(head));
    assert_eq!(names(&repo), ["main"]);
    assert!(!remote.git(&["branch"]).contains("work"));
}

#[test]
fn syncs_and_handles_diverged_branches() {
    let (repo, remote) = with_remote();
    let tracking = || {
        let s = repo.status();
        (s.upstream, s.ahead, s.behind)
    };
    let upstream = Some("origin/main".to_owned());
    assert_eq!(tracking(), (upstream.clone(), 0, 0));
    assert!(
        history::last_local(&repo).is_none(),
        "Everything is on the remote"
    );
    assert!(branches::sync(&repo, Sync::Push, "unknown", "main", false).is_err());
    assert!(branches::sync(&repo, Sync::Push, "origin", "other", false).is_err());
    repo.commit("local", "x\n", "local");
    assert_eq!(tracking(), (upstream.clone(), 1, 0));
    sync(&repo, Sync::Push).unwrap();
    assert_eq!(remote.git(&["log", "-1", "--format=%s"]), "local");

    let other = Repo(tempfile::tempdir().unwrap());
    other.git(&["clone", "-q", remote.to_str().unwrap(), "."]);
    other.git(&["config", "user.name", "Other"]);
    other.git(&["config", "user.email", "other@example.invalid"]);
    let advance = |name: &str| {
        other.git(&["pull", "-q", "--rebase"]);
        other.commit(name, "x\n", name);
        other.git(&["push", "-q"]);
    };
    advance("incoming");
    sync(&repo, Sync::Pull).unwrap();
    assert_eq!(repo.titles()[0], "incoming");

    advance("second");
    repo.commit("mine", "x\n", "mine");
    assert!(sync(&repo, Sync::Push).unwrap_err().starts_with("[behind]"));
    sync(&repo, Sync::Fetch).unwrap();
    assert_eq!(tracking(), (upstream.clone(), 1, 1));
    assert!(
        !branches::rewritten(&repo, &repo.status()),
        "New work of others is no rewrite"
    );
    let before = repo.git(&["rev-parse", "HEAD"]);
    // Like `git pull`, it merges unless a setting asks for something else.
    for how in [Sync::Merge, Sync::Pull] {
        sync(&repo, how).unwrap();
        assert_eq!(tracking(), (upstream.clone(), 2, 0));
        repo.git(&["reset", "-q", "--hard", &before]);
    }
    repo.git(&["config", "pull.ff", "only"]);
    assert!(sync(&repo, Sync::Pull).is_err());
    repo.git(&["config", "pull.rebase", "true"]);
    sync(&repo, Sync::Pull).unwrap();
    assert_eq!(repo.titles()[..2], ["mine", "second"]);
    repo.git(&["config", "branch.main.rebase", "false"]);
    repo.git(&["config", "--unset", "pull.ff"]);
    repo.git(&["reset", "-q", "--hard", &before]);
    sync(&repo, Sync::Rebase).unwrap();
    assert_eq!(repo.titles()[..2], ["mine", "second"]);
    sync(&repo, Sync::Push).unwrap();

    // Replacing the remote only works while nobody else pushed.
    changes::commit(
        &repo,
        "mine, better",
        &[],
        CommitOptions {
            amend: true,
            ..CommitOptions::default()
        },
    )
    .unwrap();
    assert!(branches::rewritten(&repo, &repo.status()));
    repo.commit("later", "x\n", "later");
    assert!(
        branches::rewritten(&repo, &repo.status()),
        "More commits change nothing about that"
    );
    repo.git(&["reset", "-q", "--hard", "HEAD~"]);
    advance("third");
    assert!(
        sync(&repo, Sync::Force)
            .unwrap_err()
            .starts_with("[behind]")
    );
    sync(&repo, Sync::Fetch).unwrap();
    assert!(
        !branches::rewritten(&repo, &repo.status()),
        "Somebody else has a commit there"
    );
    sync(&repo, Sync::Force).unwrap();
    assert_eq!(remote.git(&["log", "-1", "--format=%s"]), "mine, better");

    go(&repo, "topic", true).unwrap();
    assert_eq!(repo.status().upstream, None);
    sync(&repo, Sync::Publish).unwrap();
    assert_eq!(repo.status().upstream.as_deref(), Some("origin/topic"));
    remote.git(&["branch", "-D", "topic"]);
    sync(&repo, Sync::Fetch).unwrap();
    assert_eq!(repo.status().upstream, None, "The remote copy is gone");
}

#[test]
fn moves_other_branches_forward_and_pushes_their_tags() {
    let (repo, remote) = with_remote();
    let hash = |repo: &Repo, name: &str| repo.git(&["rev-parse", name]);
    for name in ["old", "busy", "kept"] {
        repo.git(&["branch", name]);
        repo.git(&["push", "-q", "-u", "origin", name]);
    }
    go(&repo, "busy", false).unwrap();
    repo.commit("own", "x\n", "own");
    go(&repo, "kept", false).unwrap();
    let new = repo.commit("new", "x\n", "new");
    for name in ["main", "old", "busy", "kept"] {
        repo.git(&["push", "-q", "origin", &format!("{new}:refs/heads/{name}")]);
    }
    go(&repo, "main", false).unwrap();
    let busy = hash(&repo, "busy");
    sync(&repo, Sync::Fetch).unwrap();
    assert_eq!(hash(&repo, "old"), new);
    assert_eq!(hash(&repo, "busy"), busy, "It has a commit of its own");
    assert_ne!(
        hash(&repo, "main"),
        new,
        "The current branch waits for a pull"
    );

    sync(&repo, Sync::Pull).unwrap();
    history::tag(&repo, "v1", &new, "", None).unwrap();
    repo.commit("more", "x\n", "more");
    sync(&repo, Sync::Push).unwrap();
    assert_eq!(remote.git(&["tag"]), "v1");
}

#[test]
fn carries_local_changes_that_fit_onto_the_other_branch() {
    let repo = repo();
    let text = |first: &str, last: &str| format!("{first}\n{}{last}\n", "line\n".repeat(20));
    repo.commit("f", &text("a", "z"), "start");
    go(&repo, "topic", true).unwrap();
    repo.commit("f", &text("topic", "z"), "topic");
    repo.commit("there", "x\n", "there");
    go(&repo, "main", false).unwrap();

    repo.write("f", &text("a", "mine"));
    repo.write("new", "new\n");
    go(&repo, "topic", false).unwrap();
    assert_eq!(repo.read("f"), text("topic", "mine"));
    assert_eq!(repo.read("new"), "new\n");
    assert!(changes::stashes(&repo).unwrap().is_empty());
    go(&repo, "main", false).unwrap();
    assert_eq!(repo.read("f"), text("a", "mine"));

    // What does not fit stays where it is.
    repo.write("f", &text("mine", "z"));
    assert!(go(&repo, "topic", false).unwrap_err()[0].dirty);
    assert_eq!(repo.read("f"), text("mine", "z"));
    repo.git(&["checkout", "-q", "f"]);
    repo.write("there", "mine\n");
    assert!(go(&repo, "topic", false).unwrap_err()[0].dirty);
    assert_eq!(repo.read("there"), "mine\n");
    assert_eq!(repo.status().branch, "main");
    assert!(changes::stashes(&repo).unwrap().is_empty());
}

#[test]
fn renames_a_branch_to_other_capitals() {
    let repo = repo();
    go(&repo, "Topic", true).unwrap();
    branches::rename(&repo, "Topic", "topic").unwrap();
    assert_eq!(names(&repo), ["main", "topic"]);
    assert_eq!(repo.status().branch, "topic");
    assert!(branches::rename(&repo, "topic", "main").is_err());
}

#[test]
fn says_when_local_changes_are_in_the_way() {
    let repo = repo();
    go(&repo, "topic", true).unwrap();
    let picks = [
        repo.commit("base", "topic\n", "one"),
        repo.commit("two", "x\n", "two"),
    ];
    go(&repo, "main", false).unwrap();
    let head = repo.git(&["rev-parse", "HEAD"]);
    repo.write("base", "mine\n");
    let merge = branches::merge(&repo, "refs/heads/topic", false);
    assert!(merge.unwrap_err().starts_with("[dirty]"));
    for picks in [&picks[..1], &picks[..]] {
        let copied = history::cherry_pick(&repo, picks, None);
        assert!(copied.unwrap_err().starts_with("[dirty]"));
        assert!(operation(&repo).is_none());
    }
    assert_eq!(repo.git(&["rev-parse", "HEAD"]), head);
    assert_eq!(repo.read("base"), "mine\n");
}

#[test]
fn takes_back_what_an_operation_did() {
    let repo = repo();
    let start = repo.commit("f", "1\n", "one");
    let two = repo.commit("g", "2\n", "two");
    repo.write("base", "uncommitted\n");
    history::rewrite(
        &repo,
        std::slice::from_ref(&two),
        Some(&start),
        Some("both"),
    )
    .unwrap();
    let squashed = repo.git(&["rev-parse", "HEAD"]);
    undo::move_back(&repo, &squashed, &two, Back::Files).unwrap();
    assert_eq!(repo.titles(), ["two", "one", "base"]);
    assert_eq!(repo.read("base"), "uncommitted\n");
    // Files that are needed for the way back must not have changes of their own.
    let before = history::cherry_pick(&repo, &[repo_pick(&repo)], None).unwrap();
    let after = repo.git(&["rev-parse", "HEAD"]);
    repo.write("picked", "mine\n");
    assert!(undo::move_back(&repo, &after, &before, Back::Files).is_err());
    assert_eq!(repo.read("picked"), "mine\n");

    // After conflicts, Git still knows where it started.
    let repo = diverged();
    let main = repo.git(&["rev-parse", "main"]);
    let topic = repo.git(&["rev-parse", "topic"]);
    let solve = || {
        repo.write("base", "both\n");
        conflict::resolve(&repo, &strings(&["base"]), Side::Done).unwrap();
        let start = conflict::finish(&repo, Finish::Continue).unwrap().unwrap();
        assert!(operation(&repo).is_none());
        let head = repo.git(&["rev-parse", "HEAD"]);
        undo::move_back(&repo, &head, &start, Back::Files).unwrap();
        start
    };
    branches::merge(&repo, "refs/heads/topic", false).unwrap();
    assert_eq!(solve(), main);
    let picks: Vec<_> = repo
        .git(&["rev-list", "--reverse", "main..topic"])
        .lines()
        .map(str::to_owned)
        .collect();
    history::cherry_pick(&repo, &picks, None).unwrap();
    assert_eq!(solve(), main);
    go(&repo, "topic", false).unwrap();
    branches::rebase(&repo, "refs/heads/main").unwrap();
    assert_eq!(solve(), topic);
}

/// A commit on another branch, ready to be copied.
fn repo_pick(repo: &Repo) -> String {
    repo.git(&["stash", "-q"]);
    go(repo, "side", true).unwrap();
    let pick = repo.commit("picked", "x\n", "picked");
    go(repo, "two-again", true).unwrap();
    repo.git(&["reset", "-q", "--hard", "HEAD~"]);
    pick
}

#[test]
fn keeps_messages_clean_and_empty_copies() {
    let repo = diverged();
    branches::merge(&repo, "refs/heads/topic", false).unwrap();
    conflict::resolve(&repo, &strings(&["base"]), Side::Theirs).unwrap();
    conflict::finish(&repo, Finish::Continue).unwrap();
    assert_eq!(
        repo.git(&["log", "-1", "--format=%B"]),
        "Merge branch 'topic' into main"
    );
    // A copied commit without changes of its own stays, also in the middle of several.
    let repo = diverged();
    let picks: Vec<_> = repo
        .git(&["rev-list", "--reverse", "main..topic"])
        .lines()
        .map(str::to_owned)
        .collect();
    for (picks, titles) in [
        (&picks[..], ["more", "topic", "main", "base"].as_slice()),
        (&picks[..1], &["topic", "main", "base"]),
    ] {
        let start = history::cherry_pick(&repo, picks, None).unwrap();
        conflict::resolve(&repo, &strings(&["base"]), Side::Ours).unwrap();
        conflict::finish(&repo, Finish::Continue).unwrap();
        assert!(operation(&repo).is_none());
        assert_eq!(repo.titles(), titles);
        assert!(!repo.git(&["log", "--format=%B"]).contains("Conflicts"));
        repo.git(&["reset", "-q", "--hard", &start]);
    }
}

#[test]
fn says_which_side_lacks_a_file() {
    let repo = repo();
    go(&repo, "topic", true).unwrap();
    fs::remove_file(repo.join("base")).unwrap();
    repo.git(&["commit", "-qam", "gone"]);
    go(&repo, "main", false).unwrap();
    repo.commit("base", "changed\n", "changed");
    let lacking = || {
        let mut files = repo.status().files;
        conflict::count(&repo, &mut files);
        files[0].lacking
    };
    branches::merge(&repo, "refs/heads/topic", false).unwrap();
    assert_eq!(lacking(), Some(Side::Theirs));
    conflict::finish(&repo, Finish::Abort).unwrap();
    go(&repo, "topic", false).unwrap();
    branches::merge(&repo, "refs/heads/main", false).unwrap();
    assert_eq!(lacking(), Some(Side::Ours));
}

/// Two branches that changed the same line, now on `main`.
fn diverged() -> Repo {
    let repo = repo();
    go(&repo, "topic", true).unwrap();
    repo.commit("base", "topic\n", "topic");
    repo.commit("gone", "x\n", "more");
    go(&repo, "main", false).unwrap();
    repo.commit("base", "main\n", "main");
    repo
}

#[test]
fn compares_and_merges_with_conflicts() {
    let repo = diverged();
    let topic = "refs/heads/topic";
    let result = branches::compare(&repo, topic).unwrap();
    assert_eq!(
        (result.ahead, result.behind, result.conflicts),
        (1, 2, strings(&["base"]))
    );
    let behind = history::history(&repo, topic, Some("HEAD"), 0, &Only::default()).unwrap();
    assert_eq!(behind.commits.len(), 2);

    branches::merge(&repo, topic, false).unwrap();
    let state = operation(&repo).unwrap();
    assert_eq!(
        (state.kind, state.name.as_str()),
        (OperationKind::Merge, "Merge branch 'topic' into main")
    );
    assert_eq!(repo.file("base").code, "Conflict");
    assert!(repo.patch("base").raw.contains("<<<<<<<"));
    assert!(changes::stage(&repo, &strings(&["base"]), true).is_err());
    assert!(changes::stage_all(&repo, true).is_err());
    conflict::finish(&repo, Finish::Abort).unwrap();
    assert!(operation(&repo).is_none());

    branches::merge(&repo, topic, false).unwrap();
    conflict::resolve(&repo, &strings(&["base"]), Side::Theirs).unwrap();
    assert!(conflict::resolve(&repo, &strings(&["base"]), Side::Ours).is_err());
    conflict::finish(&repo, Finish::Continue).unwrap();
    assert_eq!(repo.read("base"), "topic\n");
    assert_eq!(repo.titles()[0], "Merge branch 'topic' into main");
    assert_eq!(branches::compare(&repo, topic).unwrap().behind, 0);
}

#[test]
fn resolves_each_conflict_on_its_own() {
    let repo = repo();
    let text = |a: &str, b: &str| format!("top\r\n{a}\r\n1\r\n2\r\n3\r\n4\r\n{b}\r\nend\r\n");
    repo.commit("f", &text("a", "b"), "start");
    go(&repo, "topic", true).unwrap();
    repo.commit("f", &text("their a", "their b"), "theirs");
    go(&repo, "main", false).unwrap();
    repo.commit("f", &text("our a", "our b"), "ours");
    branches::merge(&repo, "refs/heads/topic", false).unwrap();

    let found = conflict::pieces(&repo, "f").unwrap();
    assert_eq!(found.pieces.len(), 5);
    assert_eq!(
        found.pieces[1],
        Piece::Clash {
            ours: "our a\r\n".into(),
            theirs: "their a\r\n".into()
        }
    );
    let with = |tag: &str, choices: &[Choice]| conflict::resolve_with(&repo, "f", tag, choices);
    assert!(with(&found.tag, &[Choice::Ours]).is_err());
    assert!(with("old", &[Choice::Ours, Choice::Ours]).is_err());
    with(&found.tag, &[Choice::Theirs, Choice::Both]).unwrap();
    assert_eq!(repo.read("f"), text("their a", "our b\r\ntheir b"));
    assert_ne!(repo.file("f").code, "Conflict");

    // The conflict can come back, but only while Git still knows it.
    conflict::reopen(&repo, "f").unwrap();
    assert_eq!(repo.file("f").code, "Conflict");
    let again = conflict::pieces(&repo, "f").unwrap();
    assert_eq!(again.pieces.len(), 5);
    with(&again.tag, &[Choice::Ours, Choice::Ours]).unwrap();
    conflict::finish(&repo, Finish::Continue).unwrap();
    assert!(conflict::reopen(&repo, "f").is_err());
    assert_eq!(repo.read("f"), text("our a", "our b"));
}

#[test]
fn takes_conflicts_that_were_resolved_in_an_editor() {
    let repo = repo();
    repo.commit(".gitattributes", "*.lock -merge\n", "attributes");
    let both = |side: &str| {
        for name in ["text", "own.lock", "gone"] {
            repo.write(name, &format!("{side}\n"));
        }
        repo.write("picture", &format!("\0{side}"));
    };
    both("start");
    repo.commit("x", "x\n", "start");
    go(&repo, "topic", true).unwrap();
    both("theirs");
    repo.commit("x", "y\n", "theirs");
    go(&repo, "main", false).unwrap();
    both("ours");
    fs::remove_file(repo.join("gone")).unwrap();
    repo.git(&["add", "-A"]);
    repo.git(&["commit", "-qm", "ours"]);
    branches::merge(&repo, "refs/heads/topic", false).unwrap();
    let left = || {
        let mut files = repo.status().files;
        conflict::count(&repo, &mut files);
        files.retain(|f| f.code == "Conflict");
        let left = files.into_iter().map(|f| (f.name, f.conflicts));
        left.collect::<Vec<_>>()
    };
    let expected = |text| {
        [
            ("gone", None),
            ("own.lock", None),
            ("picture", None),
            ("text", text),
        ]
        .map(|(name, left)| (name.to_owned(), left))
    };
    assert_eq!(left(), expected(Some(1)));
    // Half of the markers are still markers.
    repo.write("text", "ours\n=======\r\ntheirs\n");
    assert_eq!(left(), expected(Some(1)));
    // Keeping one side in the editor is an answer, too.
    repo.write("text", "ours\n");
    assert_eq!(left(), expected(Some(0)));

    // The others never had markers, so they wait for a choice and nothing is staged before it.
    assert!(conflict::finish(&repo, Finish::Continue).is_err());
    assert_eq!(repo.file("text").code, "Conflict");
    let others = strings(&["gone", "own.lock", "picture"]);
    conflict::resolve(&repo, &others, Side::Theirs).unwrap();
    conflict::finish(&repo, Finish::Continue).unwrap();
    assert!(operation(&repo).is_none() && repo.status().files.is_empty());
    assert_eq!(
        (repo.read("text"), repo.read("own.lock")),
        ("ours\n".into(), "theirs\n".into())
    );
}

#[test]
fn never_guesses_where_a_conflict_ends() {
    let ok = "<<<<<<< a\n1\n||||||| base\n0\n=======\n2\n>>>>>>> b\n";
    let clash = Piece::Clash {
        ours: "1\n".into(),
        theirs: "2\n".into(),
    };
    assert_eq!(conflict::split(ok).unwrap(), [clash]);
    assert_eq!(conflict::split("title\n=======\n").unwrap().len(), 1);
    for unclear in [
        "<<<<<<< a\n1\n",
        "<<<<<<< a\ntitle\n=======\n1\n=======\n2\n>>>>>>> b\n",
        "<<<<<<< a\n1\n>>>>>>> b\n",
    ] {
        assert!(conflict::split(unclear).is_err(), "{unclear}");
    }
}

#[test]
fn squashes_a_branch_into_one_commit() {
    let repo = diverged();
    branches::merge(&repo, "refs/heads/topic", true).unwrap();
    assert_eq!(operation(&repo).unwrap().kind, OperationKind::Squash);
    conflict::finish(&repo, Finish::Abort).unwrap();
    assert!(repo.status().files.is_empty());
    branches::merge(&repo, "refs/heads/topic", true).unwrap();
    repo.write("base", "both\n");
    conflict::resolve(&repo, &strings(&["base"]), Side::Done).unwrap();
    conflict::finish(&repo, Finish::Continue).unwrap();
    assert!(operation(&repo).is_none());
    assert_eq!(repo.git(&["rev-list", "--count", "HEAD"]), "3");
    assert_eq!(repo.read("base"), "both\n");
    // Keeping our side everywhere leaves nothing to commit, which ends it as well.
    branches::merge(&repo, "refs/heads/topic", true).unwrap();
    repo.write("own", "mine\n");
    assert!(conflict::finish(&repo, Finish::Continue).is_err());
    assert_eq!(operation(&repo).unwrap().kind, OperationKind::Squash);
    conflict::resolve(&repo, &strings(&["base"]), Side::Ours).unwrap();
    conflict::finish(&repo, Finish::Continue).unwrap();
    assert!(operation(&repo).is_none());
    assert_eq!(repo.git(&["rev-list", "--count", "HEAD"]), "3");
    assert_eq!(
        (repo.read("base"), repo.read("own")),
        ("both\n".into(), "mine\n".into())
    );
    fs::remove_file(repo.join("own")).unwrap();
    go(&repo, "clean", true).unwrap();
    repo.commit("extra", "x\n", "extra");
    go(&repo, "main", false).unwrap();
    branches::merge(&repo, "refs/heads/clean", true).unwrap();
    assert!(repo.status().files.is_empty() && repo.join("extra").exists());
    assert!(branches::merge(&repo, "refs/heads/clean", true).is_err());
}

#[test]
fn rebases_step_by_step() {
    let repo = diverged();
    go(&repo, "topic", false).unwrap();
    branches::rebase(&repo, "refs/heads/main").unwrap();
    let state = operation(&repo).unwrap();
    assert_eq!(
        (state.kind, state.step, state.total),
        (OperationKind::Rebase, 1, 2)
    );
    assert_eq!(
        (state.branch.as_deref(), state.name.as_str()),
        (Some("topic"), "main")
    );
    repo.write("base", "merged\n");
    conflict::resolve(&repo, &strings(&["base"]), Side::Done).unwrap();
    conflict::finish(&repo, Finish::Continue).unwrap();
    assert!(operation(&repo).is_none());
    assert_eq!(repo.titles(), ["more", "topic", "main", "base"]);
    // Choosing what is already there leaves nothing to commit, which skips the commit.
    let repo = diverged();
    go(&repo, "topic", false).unwrap();
    branches::rebase(&repo, "refs/heads/main").unwrap();
    conflict::resolve(&repo, &strings(&["base"]), Side::Ours).unwrap();
    conflict::finish(&repo, Finish::Continue).unwrap();
    assert_eq!(repo.titles(), ["more", "main", "base"]);
}

#[test]
fn pages_through_history_with_tags_and_unpushed_commits() {
    let (repo, remote) = with_remote();
    for i in 0..120 {
        repo.git(&[
            "commit",
            "-q",
            "--allow-empty",
            "-m",
            &format!("commit {i}"),
        ]);
    }
    let head = repo.git(&["rev-parse", "HEAD"]);
    history::tag(&repo, "v1, final", &head, "", None).unwrap_err();
    history::tag(&repo, "v1", &head, "", Some("origin")).unwrap();
    assert_eq!(remote.git(&["tag"]), "v1");
    let first = history::history(&repo, "HEAD", None, 0, &Only::default()).unwrap();
    assert!(first.more);
    assert_eq!((first.commits.len(), first.local.len()), (100, 120));
    assert_eq!(first.commits[0].tags, ["v1"]);
    assert_eq!(first.commits[0].author, "Test");
    let second = history::history(&repo, "HEAD", None, 100, &Only::default()).unwrap();
    assert_eq!((second.commits.len(), second.more), (21, false));
    assert_eq!(second.commits[20].parents, 0);
    history::tag(&repo, "v2", &head, "", None).unwrap();
    history::push_tag(&repo, "origin", None).unwrap();
    assert_eq!(remote.git(&["tag"]), "v1\nv2");
    history::delete_tag(&repo, "v1", Some("origin")).unwrap();
    assert_eq!(
        (repo.git(&["tag"]), remote.git(&["tag"])),
        ("v2".into(), "v2".into())
    );
}

#[test]
fn finds_commits_by_text_author_and_file() {
    let repo = repo();
    repo.commit("old name", "1\n2\n3\n4\n", "Add [scan] list");
    repo.git(&["mv", "old name", "new"]);
    repo.git(&["commit", "-qm", "Rename it"]);
    repo.commit("other", "x\n", "Other work\n\nBecause of the scanner");
    repo.git(&[
        "-c",
        "user.name=Sara Malik",
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        "By Sara",
    ]);
    let ask = |only: Only| {
        let page = history::history(&repo, "HEAD", None, 0, &only).unwrap();
        page.commits
    };
    let search = |text: &str| -> Vec<String> {
        let only = Only {
            search: Some(text.into()),
            file: None,
        };
        ask(only).into_iter().map(|c| c.title).collect()
    };
    // The text is no pattern, and the description counts, too.
    assert_eq!(search("[SCAN]"), ["Add [scan] list"]);
    let mut both = search("scan");
    both.sort();
    assert_eq!(both, ["Add [scan] list", "Other work"]);
    assert_eq!(search(" malik "), ["By Sara"]);
    assert!(search("nowhere").is_empty());
    let head = repo.git(&["rev-parse", "HEAD"]);
    assert_eq!(search(&head[..8]), ["By Sara"]);

    let of_file = ask(Only {
        search: None,
        file: Some("new".into()),
    });
    let of_file: Vec<_> = of_file
        .iter()
        .map(|c| (c.title.as_str(), c.file.as_deref().unwrap()))
        .collect();
    assert_eq!(
        of_file,
        [("Rename it", "new"), ("Add [scan] list", "old name")]
    );
}

#[test]
fn shows_the_files_of_commits_and_ranges() {
    let repo = empty();
    let text = "1\n2\n3\n4\n5\n";
    // Windows has no tabs in file names.
    let new = if cfg!(windows) {
        "new name"
    } else {
        "new\tname"
    };
    let first = repo.commit("old name", text, "first");
    repo.git(&["mv", "old name", new]);
    repo.write("image", "\0\0");
    let second = repo.commit("other", "x\ny\n", "second\n\nwith a body");
    let one = history::details(&repo, None, &second).unwrap();
    assert_eq!(one.message, "second\n\nwith a body");
    let row = |i: usize| {
        let f = &one.files[i];
        (f.name.as_str(), f.code.as_str(), f.adds, f.dels)
    };
    assert_eq!(row(0), ("image", "A", None, None));
    assert_eq!(row(1), (new, "R", Some(0), Some(0)));
    assert_eq!(row(2), ("other", "A", Some(2), Some(0)));
    assert_eq!(one.files[1].from.as_deref(), Some("old name"));
    // The very first commit compares with nothing.
    let range = history::details(&repo, Some(&first), &second).unwrap();
    assert!(range.files.iter().all(|f| f.code == "A"));
    let file = Target {
        name: "other".into(),
        from: None,
        code: "A".into(),
        staged: false,
        unstaged: false,
    };
    let base = &one.files[2].base;
    let patch = diff::between(&repo, base, &second, &file, View::default()).unwrap();
    assert!(patch.raw.contains("+x\n+y\n"));
    assert!(diff::between(&repo, "--all", &second, &file, View::default()).is_err());
}

#[test]
fn reverts_resets_and_checks_out_commits() {
    let repo = repo();
    let second = repo.commit("two", "2\n", "two");
    history::revert(&repo, &second).unwrap();
    assert!(!repo.join("two").exists());
    assert_eq!(repo.titles()[0], "Revert \"two\"");
    let undo = repo.git(&["rev-parse", "HEAD"]);
    history::reset(&repo, &second).unwrap();
    assert_eq!(repo.file("two").code, "D");
    repo.git(&["reset", "-q", "--hard"]);
    branches::detach(&repo, &undo).unwrap();
    assert!(repo.status().detached);
    assert!(history::reset(&repo, "--hard").is_err());
}

#[test]
fn copies_commits_to_another_branch() {
    let repo = repo();
    go(&repo, "topic", true).unwrap();
    let hashes = [
        repo.commit("one", "1\n", "one"),
        repo.commit("two", "2\n", "two"),
    ];
    let main = Switch {
        branch: "main".into(),
        ..Switch::default()
    };
    history::cherry_pick(&repo, &hashes, Some(&main)).unwrap();
    assert_eq!(repo.status().branch, "main");
    assert_eq!(repo.titles(), ["two", "one", "base"]);
    // A conflict on the way can be skipped.
    let repo = diverged();
    let picks: Vec<_> = repo
        .git(&["rev-list", "--reverse", "main..topic"])
        .lines()
        .map(str::to_owned)
        .collect();
    history::cherry_pick(&repo, &picks, None).unwrap();
    assert_eq!(operation(&repo).unwrap().kind, OperationKind::CherryPick);
    conflict::finish(&repo, Finish::Skip).unwrap();
    assert!(operation(&repo).is_none());
    assert_eq!(repo.titles(), ["more", "main", "base"]);
}

#[test]
fn reorders_and_squashes_commits() {
    let repo = repo();
    let ids: Vec<_> = ["a", "b", "c", "d"]
        .iter()
        .map(|n| repo.commit(n, "x\n", n))
        .collect();
    let base = repo.git(&["rev-parse", "HEAD~4"]);
    let now = |title: &str| repo.git(&["log", "--format=%H", &format!("--grep=^{title}$")]);
    let rewrite = |moved: &[String], after: Option<&str>, message| {
        history::rewrite(&repo, moved, after, message)
    };
    repo.write("base", "uncommitted\n");
    rewrite(&ids[3..], Some(&ids[0]), None).unwrap();
    assert_eq!(repo.titles(), ["c", "b", "d", "a", "base"]);
    assert_eq!(repo.read("base"), "uncommitted\n");
    assert_eq!(
        repo.git(&["rev-parse", "HEAD~3"]),
        ids[0],
        "Older commits stay as they were"
    );
    rewrite(&[now("a")], Some(&now("c")), None).unwrap();
    assert_eq!(repo.titles(), ["a", "c", "b", "d", "base"]);
    rewrite(
        &[now("a"), now("b")],
        Some(&now("d")),
        Some("it's one\n\nbody"),
    )
    .unwrap();
    assert_eq!(repo.titles(), ["c", "it's one", "base"]);
    assert_eq!(repo.git(&["log", "-1", "--skip=1", "--format=%b"]), "body");
    // Below everything, so the first commit changes, too.
    rewrite(&[now("c")], None, None).unwrap();
    assert_eq!(repo.titles(), ["it's one", "base", "c"]);
    assert!(rewrite(std::slice::from_ref(&base), Some(&base), None).is_err());
    assert!(repo.status().files.iter().any(|f| f.name == "base"));

    // Moving across a dependent change stops with a conflict that can be aborted.
    let repo = empty();
    repo.commit("f", "1\n", "one");
    let two = repo.commit("f", "2\n", "two");
    let three = repo.commit("f", "3\n", "three");
    history::rewrite(&repo, &[two], Some(&three), None).unwrap();
    assert_eq!(operation(&repo).unwrap().kind, OperationKind::Rebase);
    conflict::finish(&repo, Finish::Abort).unwrap();
    assert_eq!(repo.titles(), ["three", "two", "one"]);
}

#[test]
fn manages_worktrees() {
    let repo = repo();
    let home = tempfile::tempdir().unwrap();
    let real = home.path().canonicalize().unwrap();
    // Git on Windows does not take paths in this form, and the app never uses it.
    let real = Path::new(real.to_str().unwrap().trim_start_matches(r"\\?\")).to_owned();
    let path = |name: &str| real.join(name).to_str().unwrap().to_owned();
    branches::add_worktree(&repo, &path("one"), "topic", true).unwrap();
    let list = branches::worktrees(&repo).unwrap();
    assert_eq!(list.len(), 2);
    assert!(list[0].main && list[1].branch.as_deref() == Some("topic"));
    assert!(
        go(&repo, "topic", false).unwrap_err()[0]
            .reason
            .contains("checked out in")
    );
    branches::move_worktree(&repo, &path("one"), &path("two")).unwrap();
    let tree = Repo(tempfile::tempdir_in(home.path()).unwrap());
    let two = real.join("two");
    assert_eq!(status(&two).unwrap().branch, "topic");
    assert_ne!(dirs(&two).0, dirs(&two).1);
    assert_eq!(
        dirs(&two).1.canonicalize().unwrap(),
        repo.join(".git").canonicalize().unwrap()
    );
    fs::write(two.join("draft"), "x").unwrap();
    let remove = |force| branches::remove_worktree(&repo, &path("two"), force);
    assert!(remove(false).unwrap_err().starts_with("[dirty]"));
    remove(true).unwrap();
    assert_eq!(branches::worktrees(&repo).unwrap().len(), 1);
    drop(tree);
}

#[test]
fn shows_and_discards_submodules() {
    let (repo, part) = (repo(), repo());
    let url = part.to_str().unwrap();
    repo.git(&[
        "-c",
        "protocol.file.allow=always",
        "submodule",
        "add",
        "-q",
        url,
        "lib",
    ]);
    repo.git(&["commit", "-qm", "sub"]);
    fs::write(repo.join("lib/base"), "x").unwrap();
    assert!(repo.file("lib").sub);
    assert!(repo.patch("lib").raw.contains("-dirty"));
    changes::discard(&repo, &strings(&["lib"]), true).unwrap();
    assert!(repo.status().files.is_empty());

    // A switch brings submodules along, unless they were somewhere else already.
    let at = |folder: &str| run(&repo.join(folder), &["rev-parse", "HEAD"]).unwrap();
    let old = at("lib");
    let new = part.commit("base", "new\n", "new");
    go(&repo, "topic", true).unwrap();
    run(&repo.join("lib"), &["fetch", "-q"]).unwrap();
    run(&repo.join("lib"), &["checkout", "-q", &new]).unwrap();
    repo.git(&["commit", "-qam", "newer sub"]);
    go(&repo, "main", false).unwrap();
    assert_eq!(at("lib"), old);
    assert!(repo.status().files.is_empty());
    branches::merge(&repo, "refs/heads/topic", false).unwrap();
    assert_eq!(at("lib").trim(), new);
    run(&repo.join("lib"), &["checkout", "-q", old.trim()]).unwrap();
    repo.git(&["branch", "other"]);
    go(&repo, "other", false).unwrap();
    assert_eq!(at("lib"), old, "It was moved by hand");
}

#[test]
fn creates_and_clones_repositories() {
    let home = tempfile::tempdir().unwrap();
    let new = setup::New {
        path: home.path().join("deep/fresh"),
        name: "Fresh".into(),
        description: "About it".into(),
        readme: true,
        ignore: "node_modules/\n".into(),
        license: String::new(),
        branch: "trunk".into(),
    };
    let root = setup::create(&new).unwrap();
    assert_eq!(
        fs::read_to_string(root.join("README.md")).unwrap(),
        "# Fresh\n\nAbout it\n"
    );
    assert_eq!(status(&root).unwrap().branch, "trunk");
    assert!(setup::create(&new).unwrap_err().contains("already"));
    let source = repo();
    let copy = home.path().join("copy");
    let from = source.to_str().unwrap();
    let place = setup::clone(from, &copy).unwrap();
    // Git for Windows may convert the line endings.
    let text = fs::read_to_string(place.join("base")).unwrap();
    assert_eq!(text.replace("\r\n", "\n"), "base\n");
    assert!(setup::clone(from, &copy).unwrap_err().contains("not empty"));
    assert!(setup::clone("--upload-pack=x", &home.path().join("x")).is_err());
    assert!(setup::clone(from, Path::new("relative")).is_err());
}

#[test]
fn saves_the_configuration_of_a_repository() {
    let repo = repo();
    let config = |remotes: &str| {
        let text = format!(
            r#"{{"remotes":[{remotes}],"ignore":"dist/\n","person":{{"name":"","email":"me@example.invalid"}}}}"#
        );
        serde_json::from_str::<setup::NewConfig>(&text).unwrap()
    };
    let one = r#"{"name":"origin","url":"https://example.invalid/a"}"#;
    let two = r#"{"name":"up.stream","url":"https://example.invalid/b"}"#;
    let opened = || {
        let now = serde_json::to_value(setup::config(&repo).unwrap()).unwrap();
        serde_json::from_value::<setup::NewConfig>(now).unwrap()
    };
    let save = |new: &setup::NewConfig| setup::save_config(&repo, &opened(), new);
    save(&config(&format!("{one},{two}"))).unwrap();
    assert_eq!(repo.read(".gitignore"), "dist/\n");
    assert_eq!(repo.git(&["remote"]), "origin\nup.stream");
    assert_eq!(setup::remotes(&repo).unwrap().len(), 2);
    save(&config(&one.replace("/a", "/c"))).unwrap();
    assert_eq!(repo.git(&["remote", "-v"]).lines().count(), 2);
    assert!(repo.git(&["remote", "get-url", "origin"]).ends_with("/c"));
    let json = serde_json::to_value(setup::config(&repo).unwrap()).unwrap();
    assert_eq!(json["person"]["name"], "");
    assert_eq!(json["person"]["email"], "me@example.invalid");

    // What changed elsewhere while the settings were open stays.
    let before = opened();
    repo.write(".gitignore", "dist/\nsecret\n");
    repo.git(&["remote", "add", "new", "https://example.invalid/new"]);
    repo.git(&["config", "user.name", "Somebody"]);
    setup::save_config(&repo, &before, &before).unwrap();
    assert_eq!(repo.read(".gitignore"), "dist/\nsecret\n");
    assert_eq!(repo.git(&["remote"]), "new\norigin");
    assert_eq!(repo.git(&["config", "user.name"]), "Somebody");
    // With changes on both sides nothing is written.
    let error = setup::save_config(&repo, &before, &config(one)).unwrap_err();
    assert!(error.contains("The remotes changed"), "{error}");
    assert_eq!(repo.git(&["remote"]), "new\norigin");

    repo.write(".gitignore", "a\r\nb\r\n");
    save(&config(one)).unwrap();
    assert_eq!(repo.read(".gitignore"), "dist/\r\n");
}

#[test]
fn understands_what_the_interface_sends() {
    use crate::{api, repositories::Repositories};
    let repo = repo();
    let store = Repositories::load(repo.join("list.json")).unwrap();
    let send = |text: &str| api::dispatch(&store, serde_json::from_str(text).unwrap());
    let path = serde_json::to_string(&*repo).unwrap();
    let add = format!(r#"{{"cmd":"addRepository","args":{{"path":{path}}}}}"#);
    assert_eq!(send(&add).unwrap(), "0");
    let text = send(r#"{"cmd":"status","args":{"id":0}}"#).unwrap();
    let status: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert_eq!(status["branch"], "main");
    assert_eq!(status["last"]["title"], "base");
    let commit = r#"{"cmd":"commit","args":{"id":0,"message":"x","expected":[],"options":{"empty":true,"signOff":true}}}"#;
    assert_eq!(send(commit).unwrap(), "null");
    assert!(send(r#"{"cmd":"status","args":{"id":3}}"#).is_err());
    assert!(send(r#"{"cmd":"reveal","args":{"id":0,"file":"../../etc"}}"#).is_err());
}

#[test]
fn finds_what_a_repository_looks_like() {
    let repo = repo();
    let found = avatar::look(&repo).unwrap();
    assert!(found.pictures.is_empty() && found.kind.is_none());
    repo.write("package.json", r#"{"dependencies":{"express":"1"}}"#);
    repo.write("node_modules/x/logo.png", "foreign");
    repo.write("docs/google-logo.svg", "of somebody else");
    repo.write("public/favicon.ico", "small");
    repo.write("src/assets/Logo.svg", "logo");
    repo.write("src/assets/copy/logo.svg", "logo");
    repo.commit("public/apple-touch-icon.png", "touch", "Add pictures");
    let found = avatar::look(&repo).unwrap();
    let expected = [
        "public/apple-touch-icon.png",
        "src/assets/Logo.svg",
        "public/favicon.ico",
    ];
    assert_eq!(found.pictures, expected);
    assert_eq!(found.kind, Some("server"));
    repo.commit("pubspec.yaml", "name: app", "Turn it into an app");
    assert_eq!(avatar::look(&repo).unwrap().kind, Some("phone"));
}
