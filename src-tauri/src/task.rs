//! Long commands report what they are doing and can be cancelled.
use std::{
    cell::RefCell,
    collections::HashMap,
    fs::File,
    io::{Read, Write},
    process::ChildStderr,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU32, Ordering},
    },
    time::{Duration, Instant},
};

type Report = Box<dyn Fn(&str) + Send + Sync>;

pub struct Task {
    report: Report,
    child: AtomicU32,
    cancelled: AtomicBool,
}

thread_local! {
    static CURRENT: RefCell<Option<Arc<Task>>> = const { RefCell::new(None) };
}
static RUNNING: Mutex<Option<HashMap<u32, Arc<Task>>>> = Mutex::new(None);

pub fn current() -> Option<Arc<Task>> {
    CURRENT.with_borrow(Clone::clone)
}

/// Commands started by `work` on this thread report under the key.
pub fn scope<T>(key: u32, report: Report, work: impl FnOnce() -> T) -> T {
    let task = Arc::new(Task {
        report,
        child: AtomicU32::new(0),
        cancelled: AtomicBool::new(false),
    });
    let mut running = RUNNING.lock().unwrap();
    running.get_or_insert_default().insert(key, task.clone());
    drop(running);
    CURRENT.set(Some(task));
    let result = work();
    CURRENT.set(None);
    RUNNING.lock().unwrap().as_mut().unwrap().remove(&key);
    result
}

pub fn cancel(key: u32) {
    let task = RUNNING
        .lock()
        .unwrap()
        .as_ref()
        .and_then(|r| r.get(&key).cloned());
    if let Some(task) = task {
        task.cancelled.store(true, Ordering::SeqCst);
        task.stop();
    }
}

impl Task {
    pub fn started(&self, child: u32) {
        self.child.store(child, Ordering::SeqCst);
        if self.cancelled() {
            self.stop();
        }
    }

    pub fn finished(&self) {
        self.child.store(0, Ordering::SeqCst);
    }

    pub fn cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }

    // A polite stop lets Git remove its half-finished files.
    fn stop(&self) {
        let child = self.child.load(Ordering::SeqCst).to_string();
        if child != "0" {
            let _ = if cfg!(windows) {
                std::process::Command::new("taskkill")
                    .args(["/T", "/F", "/PID", &child])
                    .status()
            } else {
                std::process::Command::new("kill").arg(&child).status()
            };
        }
    }

    /// Keeps the whole text and reports its latest line a few times per second.
    pub fn follow(&self, mut pipe: ChildStderr, mut copy: Option<File>) {
        let mut buffer = [0; 4096];
        let mut line = Vec::new();
        let mut last = Instant::now() - Duration::from_secs(1);
        while let Ok(size @ 1..) = pipe.read(&mut buffer) {
            if let Some(file) = &mut copy {
                let _ = file.write_all(&buffer[..size]);
            }
            for &byte in &buffer[..size] {
                if byte != b'\r' && byte != b'\n' {
                    line.push(byte);
                    continue;
                }
                if !line.trim_ascii().is_empty() && last.elapsed() > Duration::from_millis(80) {
                    last = Instant::now();
                    (self.report)(String::from_utf8_lossy(&line).trim());
                }
                line.clear();
            }
        }
    }
}
