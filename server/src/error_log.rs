//! One JSON-lines file per UTC day, `errors-YYYY-MM-DD.jsonl`. Files older than RETENTION_DAYS are deleted, as the
//! privacy policy and the account-deletion page promise.

use std::{
    fs::{self, OpenOptions},
    io::{self, Write},
    path::PathBuf,
    sync::atomic::{AtomicBool, Ordering},
};

use serde_json::Value;

use crate::db::{DAY_MS, iso};

const RETENTION_DAYS: i64 = 90;

pub struct ErrorLog {
    dir: PathBuf,
    write_failed: AtomicBool,
}

impl ErrorLog {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir, write_failed: AtomicBool::new(false) }
    }

    pub fn write(&self, now_ms: i64, entry: &Value) {
        eprintln!("[planary] {entry}");
        if let Err(err) = self.append(now_ms, entry)
            && !self.write_failed.swap(true, Ordering::Relaxed)
        {
            // Not fatal for the request, but say so once: a silent failure here once dropped every log in production.
            eprintln!("[planary] cannot write error log in {}: {err}", self.dir.display());
        }
    }

    fn append(&self, now_ms: i64, entry: &Value) -> io::Result<()> {
        fs::create_dir_all(&self.dir)?;
        let file = self.dir.join(format!("errors-{}.jsonl", &iso(now_ms)[..10]));
        OpenOptions::new().create(true).append(true).open(file)?.write_all(format!("{entry}\n").as_bytes())
    }

    pub fn prune(&self, now_ms: i64) -> io::Result<()> {
        if !self.dir.exists() {
            return Ok(());
        }
        let cutoff = format!("errors-{}.jsonl", &iso(now_ms - RETENTION_DAYS * DAY_MS)[..10]);
        for entry in fs::read_dir(&self.dir)? {
            let entry = entry?;
            let name = entry.file_name();
            let Some(name) = name.to_str() else { continue };
            // errors.jsonl is the single file that old versions appended to forever.
            if name == "errors.jsonl" || (is_daily(name) && *name < *cutoff) {
                fs::remove_file(entry.path())?;
            }
        }
        Ok(())
    }
}

fn is_daily(name: &str) -> bool {
    name.strip_prefix("errors-")
        .and_then(|rest| rest.strip_suffix(".jsonl"))
        .is_some_and(crate::body::is_date)
}
