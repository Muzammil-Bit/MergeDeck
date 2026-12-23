//! A small file about what went wrong. It stays on this computer.
use std::{
    fs,
    io::Write,
    path::PathBuf,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

static FILE: Mutex<Option<PathBuf>> = Mutex::new(None);
const LIMIT: u64 = 1024 * 1024;

pub fn start(folder: PathBuf) {
    let file = folder.join("merge-deck.log");
    let _ = fs::create_dir_all(folder);
    // One older file is enough to look back.
    if fs::metadata(&file).is_ok_and(|about| about.len() > LIMIT) {
        let _ = fs::rename(&file, file.with_extension("old.log"));
    }
    *FILE.lock().unwrap() = Some(file);
    let usual = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |about| {
        note(&format!("Crash: {about}"));
        usual(about);
    }));
}

pub fn file() -> Option<PathBuf> {
    // A crash while writing must not take the log away.
    FILE.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

pub fn note(text: &str) {
    let Some(path) = file() else {
        return;
    };
    let line = format!("{} {}\n", now(), hide(text).replace('\n', "\n    "));
    let _ = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .and_then(|mut file| file.write_all(line.as_bytes()));
}

/// Addresses can contain a password. It stands between "://" and "@".
fn hide(text: &str) -> String {
    let mut parts = text.split("://");
    let mut result = parts.next().unwrap_or_default().to_owned();
    for part in parts {
        let end = part
            .find(|c: char| c == '/' || c.is_whitespace() || c == '\'' || c == '"')
            .unwrap_or(part.len());
        let from = part[..end].rfind('@').map_or(0, |at| at + 1);
        result += "://";
        result += &part[from..];
    }
    result
}

// Days since 1970 as a date, so this needs no library.
fn date(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let day = z.rem_euclid(146_097);
    let year = (day - day / 1460 + day / 36_524 - day / 146_096) / 365;
    let rest = day - (365 * year + year / 4 - year / 100);
    let shifted = (5 * rest + 2) / 153;
    let month = if shifted < 10 {
        shifted + 3
    } else {
        shifted - 9
    };
    let year = year + era * 400 + i64::from(month <= 2);
    (year, month, rest - (153 * shifted + 2) / 5 + 1)
}

fn now() -> String {
    let seconds = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_secs() as i64);
    let (year, month, day) = date(seconds / 86_400);
    let time = seconds % 86_400;
    let (hour, minute, second) = (time / 3600, time / 60 % 60, time % 60);
    format!("{year}-{month:02}-{day:02} {hour:02}:{minute:02}:{second:02}Z")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hides_passwords_and_knows_the_date() {
        let text = "fatal: 'https://me:secret@host/a' and https://x@y.z/b@c, ssh://host/d";
        let safe = "fatal: 'https://host/a' and https://y.z/b@c, ssh://host/d";
        assert_eq!(hide(text), safe);
        assert_eq!(date(0), (1970, 1, 1));
        assert_eq!(date(19_782), (2024, 2, 29));
        assert_eq!(date(20_453), (2025, 12, 31));
    }
}
