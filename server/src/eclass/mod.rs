//! School e-Class: keeps a user's sign-in encrypted, visits the site every few hours and turns assignments, quizzes,
//! lectures and exam dates into tasks. The user owns the tasks: the sync never reopens one, never recreates a deleted
//! one and never overwrites a title or deadline the user changed.

mod parse;
mod site;
mod syllabus;

use std::{
    collections::HashMap,
    panic::{AssertUnwindSafe, catch_unwind},
    sync::Arc,
    thread,
    time::Duration,
};

use aws_lc_rs::{
    aead::{AES_256_GCM, Aad, LessSafeKey, NONCE_LEN, Nonce, UnboundKey},
    rand::{SecureRandom, SystemRandom},
};
use base64::{
    Engine,
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
};
use chrono::{DateTime, NaiveDate};
use rusqlite::{Connection, named_params};
use serde::Serialize;
use url::Url;

use crate::{App, db};
use parse::{Item, Kind};
use site::{Collected, Error, Session};

const HOUR_MS: i64 = 3_600_000;
const SYNC_EVERY_MS: i64 = 3 * HOUR_MS;
const RETRY_AFTER_MS: i64 = HOUR_MS;
/// The user may ask again after this long.
const MIN_PAUSE_MS: i64 = 60_000;
/// Syllabi rarely change and take the most requests.
const SYLLABI_EVERY_MS: i64 = 20 * HOUR_MS;
const PROJECT_NAME: &str = "e-Class";

pub struct Settings {
    base: Url,
    key: LessSafeKey,
}

impl Settings {
    /// `key` is 32 bytes in base64. The error must not echo it.
    pub fn new(key: &str, base: &str) -> Result<Self, String> {
        let bytes = STANDARD.decode(key.trim()).unwrap_or_default();
        let key = UnboundKey::new(&AES_256_GCM, &bytes)
            .map_err(|_| "ECLASS_ENCRYPTION_KEY must be 32 bytes in base64 (openssl rand -base64 32)")?;
        let base = Url::parse(base).map_err(|_| format!("ECLASS_BASE_URL is not a URL: {base}"))?;
        Ok(Self { base, key: LessSafeKey::new(key) })
    }

    /// The user's id is authenticated too, so a row copied to another user does not decrypt.
    fn encrypt(&self, user_id: i64, username: &str, password: &str) -> String {
        let mut nonce = [0u8; NONCE_LEN];
        SystemRandom::new().fill(&mut nonce).expect("the OS random source works");
        let mut sealed = serde_json::to_vec(&(username, password)).expect("strings serialize");
        self.key
            .seal_in_place_append_tag(
                Nonce::assume_unique_for_key(nonce),
                Aad::from(user_id.to_be_bytes()),
                &mut sealed,
            )
            .expect("a short text can be sealed");
        URL_SAFE_NO_PAD.encode([&nonce[..], &sealed].concat())
    }

    /// None when the key was changed since.
    fn decrypt(&self, user_id: i64, credentials: &str) -> Option<(String, String)> {
        let mut bytes = URL_SAFE_NO_PAD.decode(credentials).ok()?;
        let (nonce, sealed) = bytes.split_at_mut_checked(NONCE_LEN)?;
        let nonce = Nonce::try_assume_unique_for_key(nonce).ok()?;
        let plain = self.key.open_in_place(nonce, Aad::from(user_id.to_be_bytes()), sealed).ok()?;
        serde_json::from_slice(plain).ok()
    }
}

/// What the user gets to read, and whether trying again without them makes sense.
fn explain(error: &Error) -> (&'static str, bool) {
    match error {
        Error::Rejected => ("e-Class 학번 또는 비밀번호가 올바르지 않습니다.", false),
        Error::Unreachable(_) => ("e-Class에 접속할 수 없습니다. 학교 서버가 열리면 다시 시도합니다.", true),
        Error::Unreadable(_) => ("e-Class 화면을 읽지 못했습니다. 학교 사이트가 바뀌었을 수 있습니다.", true),
    }
}

/// Korea has no daylight saving time.
fn korean_today(now_ms: i64) -> NaiveDate {
    DateTime::from_timestamp_millis(now_ms + 9 * HOUR_MS).expect("the clock is sane").date_naive()
}

// ── The connection ──────────────────────────────────────────────────────────

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// The server has a key to keep passwords with.
    available: bool,
    connected: bool,
    /// Shortened, to tell accounts apart.
    username: Option<String>,
    /// Running or about to.
    syncing: bool,
    /// Stopped until the user signs in again.
    needs_login: bool,
    last_synced_at: Option<String>,
    error: Option<String>,
    course_count: i64,
    open_tasks: i64,
}

pub fn status(app: &App, db: &Connection, user_id: i64) -> rusqlite::Result<Status> {
    let Some(settings) = &app.config.eclass else { return Ok(Status::default()) };
    let row = db::first(
        db,
        "SELECT c.*, (SELECT COUNT(*) FROM eclass_items i JOIN tasks t ON t.task_id = i.task_id
                       WHERE i.user_id = c.user_id AND t.completed = 0 AND t.archived = 0) AS open_tasks
           FROM eclass_connections c WHERE c.user_id = $userId",
        named_params! { "$userId": user_id },
        |r| {
            let credentials: String = r.get("credentials")?;
            let next: Option<String> = r.get("next_sync_at")?;
            Ok(Status {
                available: true,
                connected: true,
                username: settings.decrypt(user_id, &credentials).map(|(name, _)| shorten(&name)),
                syncing: next.as_ref().is_some_and(|next| *next <= db::now_iso()),
                needs_login: next.is_none(),
                last_synced_at: r.get("last_synced_at")?,
                error: r.get("last_error")?,
                course_count: r.get("course_count")?,
                open_tasks: r.get("open_tasks")?,
            })
        },
    )?;
    Ok(row.unwrap_or(Status { available: true, ..Status::default() }))
}

fn shorten(username: &str) -> String {
    let count = username.chars().count();
    username.chars().enumerate().map(|(i, c)| if i < 2 || i + 2 >= count { c } else { '*' }).collect()
}

pub enum ConnectError {
    Site(&'static str, bool),
    Db(rusqlite::Error),
}

impl From<rusqlite::Error> for ConnectError {
    fn from(err: rusqlite::Error) -> Self {
        Self::Db(err)
    }
}

/// Signs in once to check the password, then stores it and starts the first sync. Must be called without the database
/// lock: the school may take long to answer.
pub fn connect(
    app: &App,
    settings: &Settings,
    user_id: i64,
    username: &str,
    password: &str,
) -> Result<(), ConnectError> {
    if let Err(error) = Session::login(&settings.base, username, password) {
        eprintln!("[planary] e-Class sign-in, user {user_id}: {error}");
        let (message, retry) = explain(&error);
        return Err(ConnectError::Site(message, retry));
    }
    let mut db = app.db();
    let tx = db::write_tx(&mut db)?;
    let known = db::first(
        &tx,
        "SELECT project_id FROM projects WHERE user_id = $userId AND name = $name ORDER BY created_at LIMIT 1",
        named_params! { "$userId": user_id, "$name": PROJECT_NAME },
        |r| r.get::<_, String>(0),
    )?;
    let project_id = match known {
        Some(id) => id,
        None => {
            let id = db::new_id();
            db::run(
                &tx,
                "INSERT INTO projects (project_id, user_id, name, color, icon)
                 VALUES ($id, $userId, $name, '#3b82f6', '🎓')",
                named_params! { "$id": id, "$userId": user_id, "$name": PROJECT_NAME },
            )?;
            id
        }
    };
    db::run(
        &tx,
        "INSERT INTO eclass_connections (user_id, credentials, project_id, next_sync_at)
         VALUES ($userId, $credentials, $projectId, $now)
         ON CONFLICT (user_id) DO UPDATE SET credentials = excluded.credentials, next_sync_at = excluded.next_sync_at,
                                             syllabus_at = NULL, last_error = NULL",
        named_params! {
            "$userId": user_id, "$credentials": settings.encrypt(user_id, username, password),
            "$projectId": project_id, "$now": db::now_iso(),
        },
    )?;
    tx.commit()?;
    wake(app);
    Ok(())
}

/// Starts a sync now. False when there is nothing to start or the last one has only just ended.
pub fn request_sync(app: &App, db: &Connection, user_id: i64) -> rusqlite::Result<bool> {
    let now = db::now_ms();
    let changed = db::run(
        db,
        "UPDATE eclass_connections SET next_sync_at = MIN(next_sync_at, $now)
          WHERE user_id = $userId AND next_sync_at IS NOT NULL
            AND (last_synced_at IS NULL OR last_synced_at <= $recent)",
        named_params! { "$now": db::iso(now), "$userId": user_id, "$recent": db::iso(now - MIN_PAUSE_MS) },
    )?;
    wake(app);
    Ok(changed > 0)
}

/// Forgets the password. The tasks stay, and so does what is needed to not create them twice after reconnecting.
pub fn disconnect(db: &Connection, user_id: i64) -> rusqlite::Result<()> {
    db::run(
        db,
        "DELETE FROM eclass_connections WHERE user_id = $userId",
        named_params! { "$userId": user_id },
    )?;
    Ok(())
}

// ── The worker ──────────────────────────────────────────────────────────────

/// One thread visits the school for one user at a time. The queue is `next_sync_at`, so it survives restarts.
pub fn start_worker(app: &Arc<App>) {
    if app.config.eclass.is_none() {
        return;
    }
    let shared = app.clone();
    let worker = thread::Builder::new()
        .name("eclass".into())
        .spawn(move || {
            loop {
                match run_next(&shared) {
                    Ok(true) => {}
                    Ok(false) => thread::park_timeout(Duration::from_secs(60)),
                    Err(err) => {
                        eprintln!("[planary] e-Class sync failed: {err}");
                        thread::sleep(Duration::from_secs(60));
                    }
                }
            }
        })
        .expect("a thread can be started");
    let _ = app.eclass_worker.set(worker.thread().clone());
}

fn wake(app: &App) {
    if let Some(worker) = app.eclass_worker.get() {
        worker.unpark();
    }
}

struct Due {
    user_id: i64,
    credentials: String,
    syllabus_at: Option<String>,
}

/// Runs the sync that has waited longest. False when none is due.
fn run_next(app: &App) -> rusqlite::Result<bool> {
    let Some(settings) = &app.config.eclass else { return Ok(false) };
    let due = db::first(
        &app.db(),
        "SELECT user_id, credentials, syllabus_at FROM eclass_connections
          WHERE next_sync_at <= $now ORDER BY next_sync_at LIMIT 1",
        named_params! { "$now": db::now_iso() },
        |r| Ok(Due { user_id: r.get(0)?, credentials: r.get(1)?, syllabus_at: r.get(2)? }),
    )?;
    let Some(due) = due else { return Ok(false) };

    let started = db::now_ms();
    let today = korean_today(started);
    let syllabi =
        due.syllabus_at.as_deref().is_none_or(|at| at < db::iso(started - SYLLABI_EVERY_MS).as_str());
    let visit = || {
        let (username, password) = settings.decrypt(due.user_id, &due.credentials).ok_or(Error::Rejected)?;
        Session::login(&settings.base, &username, &password)?.collect(today, syllabi)
    };
    // The pages come from outside; one that trips the parser must not end the worker.
    let result = catch_unwind(AssertUnwindSafe(visit)).unwrap_or(Err(Error::Unreadable("panic")));
    finish(&mut app.db(), &due, syllabi, today, result)?;
    Ok(true)
}

/// Writes the outcome, unless the user has disconnected or changed the password meanwhile.
fn finish(
    db: &mut Connection,
    due: &Due,
    syllabi: bool,
    today: NaiveDate,
    result: Result<Collected, Error>,
) -> rusqlite::Result<()> {
    let tx = db::write_tx(db)?;
    let project_id = db::first(
        &tx,
        "SELECT project_id FROM eclass_connections WHERE user_id = $userId AND credentials = $credentials",
        named_params! { "$userId": due.user_id, "$credentials": due.credentials },
        |r| r.get::<_, Option<String>>(0),
    )?;
    let Some(project_id) = project_id else { return Ok(()) };
    let now = db::now_ms();
    match result {
        Ok(collected) => {
            let created = store(&tx, due.user_id, project_id.as_deref(), &collected, today)?;
            println!(
                "[planary] e-Class sync, user {}: {} courses, {} items, {created} new, to-do list {}",
                due.user_id,
                collected.courses,
                collected.items.len(),
                if collected.todo_seen { "read" } else { "empty or not found" },
            );
            db::run(
                &tx,
                "UPDATE eclass_connections
                    SET last_synced_at = $now, next_sync_at = $next, last_error = NULL, course_count = $courses,
                        syllabus_at = CASE WHEN $syllabi THEN $now ELSE syllabus_at END
                  WHERE user_id = $userId",
                named_params! {
                    "$now": db::iso(now), "$next": db::iso(now + SYNC_EVERY_MS),
                    "$courses": collected.courses as i64, "$syllabi": syllabi, "$userId": due.user_id,
                },
            )?;
        }
        Err(error) => {
            eprintln!("[planary] e-Class sync, user {}: {error}", due.user_id);
            let (message, retry) = explain(&error);
            // A refused password is not tried again: the school may lock the account.
            db::run(
                &tx,
                "UPDATE eclass_connections SET next_sync_at = $next, last_error = $error WHERE user_id = $userId",
                named_params! {
                    "$next": retry.then(|| db::iso(now + RETRY_AFTER_MS)), "$error": message,
                    "$userId": due.user_id,
                },
            )?;
        }
    }
    tx.commit()
}

// ── Tasks ───────────────────────────────────────────────────────────────────

struct Known {
    task_id: Option<String>,
    title: String,
    due_date: Option<String>,
    due_time: Option<String>,
    in_todo: bool,
    closed: bool,
}

/// Creates and updates tasks from what the site says, and returns how many are new.
fn store(
    db: &Connection,
    user_id: i64,
    project_id: Option<&str>,
    collected: &Collected,
    today: NaiveDate,
) -> rusqlite::Result<usize> {
    let mut known: HashMap<String, Known> = db::list(
        db,
        "SELECT item_key, task_id, title, due_date, due_time, in_todo, closed FROM eclass_items WHERE user_id = $userId",
        named_params! { "$userId": user_id },
        |r| {
            let known = Known {
                task_id: r.get(1)?,
                title: r.get(2)?,
                due_date: r.get(3)?,
                due_time: r.get(4)?,
                in_todo: r.get(5)?,
                closed: r.get(6)?,
            };
            Ok((r.get(0)?, known))
        },
    )?
    .into_iter()
    .collect();
    let today = today.to_string();
    let mut created = 0;

    for (key, item) in &collected.items {
        let due_date = item.due.map(|d| d.to_string());
        let Some(old) = known.remove(key) else {
            // Work of the past and work already handed in never becomes a task.
            if !item.submitted && due_date.as_ref().is_none_or(|due| *due >= today) {
                create(db, user_id, project_id, key, item, created)?;
                created += 1;
            }
            continue;
        };
        // An item can lose its deadline when a page is laid out differently; keep the one we know.
        let (due_date, due_time) = if due_date.is_some() {
            (due_date, item.due_time.clone())
        } else {
            (old.due_date.clone(), old.due_time.clone())
        };
        if let Some(task_id) = &old.task_id
            && (item.title != old.title || due_date != old.due_date || due_time != old.due_time)
        {
            db::run(
                db,
                "UPDATE tasks
                    SET title = CASE WHEN title = $oldTitle THEN $title ELSE title END,
                        due_time = CASE WHEN due_date IS $oldDate AND due_time IS $oldTime THEN $time ELSE due_time END,
                        due_date = CASE WHEN due_date IS $oldDate AND due_time IS $oldTime THEN $date ELSE due_date END,
                        updated_at = $now
                  WHERE task_id = $id",
                named_params! {
                    "$oldTitle": old.title, "$title": item.title, "$oldDate": old.due_date, "$oldTime": old.due_time,
                    "$date": due_date, "$time": due_time, "$now": db::now_iso(), "$id": task_id,
                },
            )?;
        }
        // Handed in, or taken off the to-do list before the deadline: done. After the deadline e-Class drops
        // everything from the list, so that says nothing.
        let left_list = collected.todo_seen
            && old.in_todo
            && !item.in_todo
            && due_date.as_ref().is_some_and(|d| *d >= today);
        let closing = !old.closed && (item.submitted || left_list);
        if closing {
            complete(db, old.task_id.as_deref(), &today)?;
        }
        db::run(
            db,
            "UPDATE eclass_items SET title = $title, due_date = $date, due_time = $time, url = COALESCE($url, url),
                    course = COALESCE($course, course), in_todo = $inTodo, closed = $closed
              WHERE user_id = $userId AND item_key = $key",
            named_params! {
                "$title": item.title, "$date": due_date, "$time": due_time, "$url": item.url, "$course": item.course,
                "$inTodo": if collected.todo_seen { item.in_todo } else { old.in_todo },
                "$closed": old.closed || closing, "$userId": user_id, "$key": key,
            },
        )?;
    }

    if collected.todo_seen {
        for (key, old) in known {
            if old.in_todo && !old.closed && old.due_date.is_some_and(|due| due >= today) {
                complete(db, old.task_id.as_deref(), &today)?;
                db::run(
                    db,
                    "UPDATE eclass_items SET closed = 1, in_todo = 0 WHERE user_id = $userId AND item_key = $key",
                    named_params! { "$userId": user_id, "$key": key },
                )?;
            }
        }
    }
    Ok(created)
}

fn create(
    db: &Connection,
    user_id: i64,
    project_id: Option<&str>,
    key: &str,
    item: &Item,
    position: usize,
) -> rusqlite::Result<()> {
    let id = db::new_id();
    let (priority, reminders): (_, &[i64]) = match item.kind {
        Kind::Exam => ("high", &[10_080, 4320, 1440]),
        Kind::Assignment => ("high", &[1440, 60]),
        Kind::Quiz => ("medium", &[1440, 60]),
        Kind::Lecture => ("medium", &[1440]),
    };
    let memo: Vec<&str> = [item.course.as_deref(), item.note.as_deref()].into_iter().flatten().collect();
    let due_date = item.due.map(|d| d.to_string());
    db::run(
        db,
        "INSERT INTO tasks (task_id, user_id, project_id, title, memo, due_date, due_time, priority, order_index)
         VALUES ($id, $userId, $projectId, $title, NULLIF($memo, ''), $date, $time, $priority, $order)",
        named_params! {
            "$id": id, "$userId": user_id, "$projectId": project_id, "$title": item.title,
            "$memo": memo.join(" · "), "$date": due_date, "$time": item.due_time, "$priority": priority,
            "$order": (db::now_ms() + position as i64) as f64,
        },
    )?;
    for minutes in reminders.iter().filter(|_| due_date.is_some()) {
        db::run(
            db,
            "INSERT INTO task_reminders (task_id, minutes_before) VALUES ($id, $minutes)",
            named_params! { "$id": id, "$minutes": minutes },
        )?;
    }
    db::run(
        db,
        "INSERT INTO eclass_items (user_id, item_key, task_id, kind, course, url, title, due_date, due_time, in_todo)
         VALUES ($userId, $key, $id, $kind, $course, $url, $title, $date, $time, $inTodo)",
        named_params! {
            "$userId": user_id, "$key": key, "$id": id, "$kind": item.kind.name(), "$course": item.course,
            "$url": item.url, "$title": item.title, "$date": due_date, "$time": item.due_time,
            "$inTodo": item.in_todo,
        },
    )?;
    Ok(())
}

fn complete(db: &Connection, task_id: Option<&str>, today: &str) -> rusqlite::Result<()> {
    db::run(
        db,
        "UPDATE tasks SET completed = 1, completed_at = $now, completed_date = $today, updated_at = $now
          WHERE task_id = $id AND completed = 0",
        named_params! { "$now": db::now_iso(), "$today": today, "$id": task_id },
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn credentials_only_open_for_their_user_and_key() {
        let settings =
            |byte: u8| Settings::new(&STANDARD.encode([byte; 32]), "https://eclass.example").unwrap();
        let sealed = settings(1).encrypt(7, "20231234", "비밀\"번호");
        assert_eq!(settings(1).decrypt(7, &sealed), Some(("20231234".into(), "비밀\"번호".into())));
        assert_eq!(settings(1).decrypt(8, &sealed), None);
        assert_eq!(settings(2).decrypt(7, &sealed), None);
        assert_ne!(sealed, settings(1).encrypt(7, "20231234", "비밀\"번호"));
        assert!(Settings::new("c2hvcnQ=", "https://eclass.example").is_err_and(|e| !e.contains("c2hvcnQ")));
        assert_eq!(shorten("20231234"), "20****34");
    }
}
