//! Patches for the viewer, and staging or discarding single lines of them.
use crate::git::{
    Change, LIMIT, Login, Options, R, TOO_LARGE, bytes, run, run_login, run_with, status_of,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    hash::{DefaultHasher, Hasher},
    path::{Path, PathBuf},
    sync::Mutex,
};

/// How the viewer wants to see a patch.
#[derive(Deserialize, Default, Clone, Copy)]
#[serde(default)]
pub struct View {
    /// Hide changes that only touch whitespace.
    pub quiet: bool,
    /// Include the whole file around the changes.
    pub full: bool,
    /// Read it although it is large.
    pub large: bool,
}

/// Positions in the list of changed lines, as start and end.
pub type Ranges = Vec<(u32, u32)>;

#[derive(Serialize, Default)]
pub struct Patch {
    pub raw: String,
    pub tag: String,
    /// The changed lines that are staged.
    pub staged: Ranges,
    /// Old and new size of a binary file.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sizes: Option<[Option<u64>; 2]>,
}

/// What the interface knows about a changed file, which saves asking Git again.
#[derive(Deserialize)]
pub struct Target {
    pub name: String,
    #[serde(default)]
    pub from: Option<String>,
    pub code: String,
    #[serde(default)]
    pub staged: bool,
    #[serde(default)]
    pub unstaged: bool,
}

impl From<&Change> for Target {
    fn from(f: &Change) -> Self {
        Self {
            name: f.name.clone(),
            from: f.from.clone(),
            code: f.code.clone(),
            staged: f.staged,
            unstaged: f.unstaged,
        }
    }
}

const LARGE: u64 = 64 * LIMIT;

pub fn inside(name: &str) -> R {
    let normal = |c| matches!(c, std::path::Component::Normal(_));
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

pub fn empty_tree(root: &Path) -> R<String> {
    let options = Options {
        input: Some(b""),
        ..Options::default()
    };
    let id = run_with(root, &["hash-object", "-t", "tree", "--stdin"], options)?;
    Ok(id.trim_end().into())
}

fn diff(root: &Path, view: View, extra: &[&str], files: &[&str]) -> R<Vec<u8>> {
    let mut args = vec![
        "diff",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        "--submodule=short",
        "--src-prefix=a/",
        "--dst-prefix=b/",
        if view.full {
            "--unified=99999999"
        } else {
            "--unified=3"
        },
    ];
    if view.quiet {
        args.push("--ignore-all-space");
    }
    args.extend(extra);
    args.push("--");
    args.extend(files);
    let options = Options {
        limit: if view.large { LARGE } else { LIMIT },
        accept: &[1],
        ..Options::default()
    };
    bytes(root, &args, options)
}

fn working(root: &Path, file: &Target, unborn: bool, view: View) -> R<Vec<u8>> {
    inside(&file.name)?;
    if file.name.ends_with('/') {
        return Ok(vec![]);
    }
    let name = file.name.as_str();
    if file.code == "?" {
        let size = std::fs::metadata(root.join(name)).map_or(0, |m| m.len());
        if size > if view.large { LARGE } else { LIMIT } {
            return Err(TOO_LARGE.into());
        }
        return diff(root, view, &["--no-index"], &["/dev/null", name]);
    }
    if file.code == "Conflict" {
        // The current branch's version against the file with its conflict markers.
        return diff(root, view, &["--ours"], &[name]);
    }
    let base = if unborn {
        empty_tree(root)?
    } else {
        "HEAD".into()
    };
    match &file.from {
        Some(from) => diff(root, view, &["--find-renames", &base], &[from, name]),
        None => diff(root, view, &["--no-renames", &base], &[name]),
    }
}

/// Proves later that both sides still mean the same content.
pub fn tag(raw: &[u8]) -> String {
    let mut hasher = DefaultHasher::new();
    hasher.write(raw);
    format!("{:016x}", hasher.finish())
}

#[derive(PartialEq, Clone, Copy)]
enum Kind {
    Same,
    Removed,
    Added,
}

struct Line {
    kind: Kind,
    // The text without its first character, with its line break if it has one.
    start: usize,
    end: usize,
    old: u32,
    new: u32,
    hunk: u32,
}

fn lines(raw: &[u8]) -> Vec<Line> {
    let mut result: Vec<Line> = Vec::new();
    let (mut old, mut new, mut before, mut after, mut hunk) = (0, 0, 0, 0, 0);
    let mut at = 0;
    while at < raw.len() {
        let end = raw[at..]
            .iter()
            .position(|&b| b == b'\n')
            .map_or(raw.len(), |i| at + i + 1);
        match raw[at] {
            b'\\' => {
                if let Some(last) = result.last_mut() {
                    last.end -= 1;
                }
            }
            first if before > 0 || after > 0 => {
                let kind = match first {
                    b'+' => Kind::Added,
                    b'-' => Kind::Removed,
                    _ => Kind::Same,
                };
                result.push(Line {
                    kind,
                    start: at + 1,
                    end,
                    old,
                    new,
                    hunk,
                });
                if kind != Kind::Added {
                    old += 1;
                    before -= 1;
                }
                if kind != Kind::Removed {
                    new += 1;
                    after -= 1;
                }
            }
            b'@' => {
                let header = String::from_utf8_lossy(&raw[at..end]);
                let mut ranges = header.split(' ').skip(1).map(|part| {
                    let (from, count) = part[1..].split_once(',').unwrap_or((&part[1..], "1"));
                    (from.parse().unwrap_or(0), count.parse().unwrap_or(0))
                });
                (old, before) = ranges.next().unwrap_or((0, 0));
                (new, after) = ranges.next().unwrap_or((0, 0));
                hunk += 1;
            }
            _ => {}
        }
        at = end;
    }
    result
}

fn to_ranges(marks: impl Iterator<Item = bool>) -> Ranges {
    let mut ranges: Ranges = vec![];
    for (i, on) in marks.enumerate() {
        let i = i as u32;
        match ranges.last_mut() {
            Some(last) if on && last.1 == i => last.1 += 1,
            _ if on => ranges.push((i, i + 1)),
            _ => {}
        }
    }
    ranges
}

fn to_marks(ranges: &Ranges, count: usize) -> Vec<bool> {
    let mut marks = vec![false; count];
    for &(from, to) in ranges {
        let to = (to as usize).min(count);
        marks[(from as usize).min(to)..to].fill(true);
    }
    marks
}

// Two diffs can describe one edit in different ways. Remember what was staged here,
// so the viewer shows exactly the lines a person picked.
type Known = HashMap<(PathBuf, String), (String, String, Ranges)>;
static KNOWN: Mutex<Option<Known>> = Mutex::new(None);

fn known(root: &Path, file: &str, blob: &str, tag: &str) -> Option<Ranges> {
    let all = KNOWN.lock().unwrap();
    let (at, seen, ranges) = all.as_ref()?.get(&(root.into(), file.into()))?;
    (at == blob && seen == tag).then(|| ranges.clone())
}

fn index_blob(root: &Path, file: &str) -> R<String> {
    let entry = run(root, &["ls-files", "-s", "--", file])?;
    Ok(entry.split(' ').nth(1).unwrap_or_default().into())
}

fn staged_marks(root: &Path, file: &Target, raw: &[u8], tag: &str) -> R<Ranges> {
    let count = lines(raw).iter().filter(|l| l.kind != Kind::Same).count();
    if !file.staged || count == 0 {
        return Ok(vec![]);
    }
    if !file.unstaged {
        return Ok(vec![(0, count as u32)]);
    }
    let remembered = KNOWN
        .lock()
        .unwrap()
        .as_ref()
        .is_some_and(|k| k.contains_key(&(root.to_owned(), file.name.clone())));
    if remembered && let Some(ranges) = known(root, &file.name, &index_blob(root, &file.name)?, tag)
    {
        return Ok(ranges);
    }
    let bare = |cached: &'static str| {
        let args = [
            "diff",
            "--no-color",
            "--no-ext-diff",
            "--no-textconv",
            "--no-renames",
            "--unified=0",
            cached,
            "--",
            &file.name,
        ];
        let options = Options {
            limit: LARGE,
            ..Options::default()
        };
        bytes(root, &args, options)
    };
    let (staged, rest) = std::thread::scope(|s| {
        let staged = s.spawn(|| bare("--cached"));
        (staged.join().unwrap(), bare("--patch"))
    });
    let (staged, rest) = (staged?, rest?);
    let gone: HashSet<_> = lines(&staged)
        .iter()
        .filter(|l| l.kind == Kind::Removed)
        .map(|l| l.old)
        .collect();
    let fresh: HashSet<_> = lines(&rest)
        .iter()
        .filter(|l| l.kind == Kind::Added)
        .map(|l| l.new)
        .collect();
    Ok(to_ranges(
        lines(raw)
            .iter()
            .filter(|l| l.kind != Kind::Same)
            .map(|l| match l.kind {
                Kind::Removed => gone.contains(&l.old),
                _ => !fresh.contains(&l.new),
            }),
    ))
}

fn finish(raw: Vec<u8>, sizes: impl FnOnce() -> [Option<u64>; 2]) -> Patch {
    let head = &raw[..raw.len().min(4096)];
    let binary = head.windows(14).any(|w| w == b"\nBinary files ");
    Patch {
        tag: tag(&raw),
        sizes: binary.then(sizes),
        raw: String::from_utf8(raw)
            .unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned()),
        staged: vec![],
    }
}

fn blob_size(root: &Path, spec: &str) -> Option<u64> {
    run(root, &["cat-file", "-s", spec])
        .ok()?
        .trim()
        .parse()
        .ok()
}

/// The last commit against the files on disk, with the staged lines marked.
pub fn file(root: &Path, file: &Target, unborn: bool, view: View) -> R<Patch> {
    let raw = working(root, file, unborn, view)?;
    let staged = if view.quiet || file.from.is_some() || file.code == "Conflict" {
        vec![]
    } else {
        staged_marks(root, file, &raw, &tag(&raw))?
    };
    let old = file.from.as_ref().unwrap_or(&file.name);
    let mut patch = finish(raw, || {
        [
            blob_size(root, &format!("HEAD:{old}")),
            std::fs::metadata(root.join(&file.name))
                .ok()
                .map(|m| m.len()),
        ]
    });
    patch.staged = staged;
    Ok(patch)
}

/// One file between two commits.
pub fn between(root: &Path, base: &str, to: &str, file: &Target, view: View) -> R<Patch> {
    valid_hash(base)?;
    valid_hash(to)?;
    let old = file.from.as_ref().unwrap_or(&file.name);
    let mut files = vec![old.as_str()];
    if file.from.is_some() {
        files.push(&file.name);
    }
    let raw = diff(root, view, &["--find-renames", base, to], &files)?;
    Ok(finish(raw, || {
        [
            blob_size(root, &format!("{base}:{old}")),
            blob_size(root, &format!("{to}:{}", file.name)),
        ]
    }))
}

/// The content of a file, for pictures. Without a commit it is the one on disk.
pub fn content(root: &Path, at: Option<&str>, file: &str) -> R<Vec<u8>> {
    inside(file)?;
    let Some(at) = at else {
        let path = root.join(file);
        let size = std::fs::metadata(&path).map_err(|e| e.to_string())?.len();
        if size > LARGE {
            return Err(TOO_LARGE.into());
        }
        return std::fs::read(path).map_err(|e| e.to_string());
    };
    if at != "HEAD" {
        valid_hash(at)?;
    }
    let options = Options {
        limit: LARGE,
        ..Options::default()
    };
    bytes(
        root,
        &["cat-file", "blob", &format!("{at}:{file}")],
        options,
    )
}

const STALE: &str = "This file changed. Review its current diff.";

struct Edit {
    change: Change,
    raw: Vec<u8>,
    // One mark per changed line: is it staged now?
    staged: Vec<bool>,
}

// Read the file again. The interface only names lines of a patch, and its tag proves
// that both sides mean the same patch.
fn review(root: &Path, name: &str, expected: &str, view: View) -> R<Edit> {
    let snapshot = status_of(root, &[name])?;
    let change = snapshot
        .files
        .into_iter()
        .find(|f| f.name == name)
        .ok_or(STALE)?;
    if change.sub || change.from.is_some() || change.code == "Conflict" || change.code == "T" {
        return Err("Single lines of this file cannot be selected.".into());
    }
    let target = Target::from(&change);
    let raw = working(root, &target, snapshot.unborn, view)?;
    if tag(&raw) != expected {
        return Err(STALE.into());
    }
    let count = lines(&raw).iter().filter(|l| l.kind != Kind::Same).count();
    let staged = to_marks(&staged_marks(root, &target, &raw, expected)?, count);
    Ok(Edit {
        change,
        raw,
        staged,
    })
}

// The committed file plus the chosen lines.
fn build(head: &[u8], raw: &[u8], chosen: &[bool]) -> Vec<u8> {
    let old: Vec<_> = head.split_inclusive(|&b| b == b'\n').collect();
    let mut result = Vec::with_capacity(head.len());
    let mut emit = |line: &[u8]| {
        // Only the last line may lack its line break.
        if result.last().is_some_and(|&b| b != b'\n') {
            result.push(b'\n');
        }
        result.extend_from_slice(line);
    };
    let mut done = 0;
    let mut change = 0;
    for line in lines(raw) {
        if line.kind != Kind::Added {
            let at = (line.old as usize).clamp(done + 1, old.len().max(done + 1)) - 1;
            old[done..at].iter().for_each(|l| emit(l));
            done = at + 1;
        }
        let on = line.kind != Kind::Same && {
            change += 1;
            chosen[change - 1]
        };
        if (line.kind == Kind::Added) == on {
            emit(&raw[line.start..line.end]);
        }
    }
    old[done.min(old.len())..].iter().for_each(|l| emit(l));
    result
}

pub fn store(root: &Path, content: &[u8], write: bool) -> R<String> {
    let args: &[&str] = if write {
        &["hash-object", "-w", "--stdin"]
    } else {
        &["hash-object", "--stdin"]
    };
    let options = Options {
        input: Some(content),
        ..Options::default()
    };
    Ok(run_with(root, args, options)?.trim_end().into())
}

fn stage_edit(root: &Path, edit: &Edit, name: &str, expected: &str, next: &[bool]) -> R {
    if next == edit.staged {
        return Ok(());
    }
    if next.iter().all(|&on| on) {
        return run_login(root, &["add", "--all", "--", name]).map(drop);
    }
    if next.iter().all(|&on| !on) {
        return run(root, &["reset", "-q", "--", name]).map(drop);
    }
    let Edit {
        change,
        raw,
        staged,
    } = edit;
    let head = if change.blobs[0].bytes().any(|b| b != b'0') {
        let options = Options {
            limit: LARGE,
            ..Options::default()
        };
        bytes(root, &["cat-file", "blob", &change.blobs[0]], options)?
    } else {
        vec![]
    };
    // Never lose a staged version that is neither in the last commit nor on disk.
    if change.staged
        && change.unstaged
        && known(root, name, &change.blobs[1], expected).is_none()
        && store(root, &build(&head, raw, staged), false)? != change.blobs[1]
    {
        return Err(
            "The staged version has edits that are no longer in the file. Stage or unstage the whole file first."
                .into(),
        );
    }
    let blob = store(root, &build(&head, raw, next), true)?;
    let mode = match change.modes[1].trim_matches('0') {
        "" => match change.modes[0].trim_matches('0') {
            "" => {
                let text = String::from_utf8_lossy(&raw[..raw.len().min(4096)]);
                text.lines()
                    .find_map(|l| l.strip_prefix("new file mode "))
                    .unwrap_or("100644")
                    .to_owned()
            }
            _ => change.modes[0].clone(),
        },
        _ => change.modes[1].clone(),
    };
    let entry = format!("{mode},{blob},{name}");
    run(root, &["update-index", "--add", "--cacheinfo", &entry])?;
    KNOWN.lock().unwrap().get_or_insert_default().insert(
        (root.into(), name.into()),
        (blob, expected.into(), to_ranges(next.iter().copied())),
    );
    Ok(())
}

/// Stage exactly these lines of a file and nothing else of it.
pub fn stage_lines(root: &Path, name: &str, expected: &str, view: View, chosen: &Ranges) -> R {
    let edit = review(root, name, expected, view)?;
    let next = to_marks(chosen, edit.staged.len());
    stage_edit(root, &edit, name, expected, &next)
}

/// Undo these lines in the file on disk.
pub fn discard_lines(root: &Path, name: &str, expected: &str, view: View, chosen: &Ranges) -> R {
    let edit = review(root, name, expected, view)?;
    let gone = to_marks(chosen, edit.staged.len());
    if edit.change.code == "?" || edit.change.code == "D" || edit.change.code == "A" {
        return Err("Discard the whole file instead.".into());
    }
    let mut patch = format!("--- a/{name}\n+++ b/{name}\n").into_bytes();
    let all = lines(&edit.raw);
    let mut change = 0;
    let mut shift = 0i64;
    for hunk in all.chunk_by(|a, b| a.hunk == b.hunk) {
        let (mut body, mut old, mut new, mut any) = (vec![], 0, 0, false);
        for line in hunk {
            let on = line.kind != Kind::Same && {
                change += 1;
                gone[change - 1]
            };
            let mark = match line.kind {
                Kind::Removed if !on => continue,
                Kind::Removed => b'-',
                Kind::Added if on => b'+',
                _ => b' ',
            };
            any |= on;
            old += i64::from(mark != b'+');
            new += i64::from(mark != b'-');
            body.push(mark);
            body.extend_from_slice(&edit.raw[line.start..line.end]);
            if !body.ends_with(b"\n") {
                body.extend_from_slice(b"\n\\ No newline at end of file\n");
            }
        }
        if any {
            let start = i64::from(hunk[0].new);
            let from = start - shift - i64::from(old == 0) + i64::from(new == 0);
            shift += new - old;
            patch.extend(format!("@@ -{from},{old} +{start},{new} @@\n").bytes());
            patch.extend(body);
        }
    }
    let next: Vec<_> = edit
        .staged
        .iter()
        .zip(&gone)
        .map(|(s, g)| *s && !g)
        .collect();
    stage_edit(root, &edit, name, expected, &next)?;
    let options = Options {
        input: Some(&patch),
        login: Login::Ask,
        ..Options::default()
    };
    run_with(
        root,
        &["apply", "--reverse", "--whitespace=nowarn", "-"],
        options,
    )
    .map(drop)
}
