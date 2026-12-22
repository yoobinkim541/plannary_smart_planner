//! SQLite access: one connection behind a mutex, opened with the schema brought up to date.

use std::{
    fs,
    path::Path,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use aws_lc_rs::rand::{SecureRandom, SystemRandom};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use chrono::{DateTime, SecondsFormat};
use rusqlite::{
    Connection, OptionalExtension, Params, Row, Transaction, TransactionBehavior,
    types::{FromSql, FromSqlResult, Value, ValueRef},
};
use serde::{Serialize, Serializer};
use serde_json::value::RawValue;

/// `MIGRATIONS[n]` takes a file from `user_version` n to n + 1.
const MIGRATIONS: [&str; 3] = [
    include_str!("../../db/schema.sql"),
    include_str!("../../db/migrations/002_google_sign_in.sql"),
    include_str!("../../db/migrations/003_eclass.sql"),
];

const LATEST: u32 = MIGRATIONS.len() as u32;

pub const DAY_MS: i64 = 86_400_000;

pub fn open(file: &Path) -> Result<Connection, String> {
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("cannot create {}: {e}", dir.display()))?;
    }
    let mut db = Connection::open(file).map_err(|e| format!("cannot open {}: {e}", file.display()))?;
    prepare(&mut db).map_err(|e| format!("cannot prepare {}: {e}", file.display()))?;
    Ok(db)
}

fn prepare(db: &mut Connection) -> Result<(), Box<dyn std::error::Error>> {
    db.busy_timeout(Duration::from_secs(5))?;
    db.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")?;
    db.set_prepared_statement_cache_capacity(128);
    let version: u32 = db.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if version > LATEST {
        return Err(
            format!("schema version {version} is newer than this server ({})", MIGRATIONS.len()).into()
        );
    }
    for (from, sql) in (0..).zip(MIGRATIONS).skip(version as usize) {
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", from + 1_u32)?;
        tx.commit()?;
    }
    Ok(())
}

/// A write transaction that takes the lock up front. Dropping it without `commit` rolls back.
pub fn write_tx(db: &mut Connection) -> rusqlite::Result<Transaction<'_>> {
    db.transaction_with_behavior(TransactionBehavior::Immediate)
}

/// Runs a statement and returns the number of changed rows.
pub fn run(db: &Connection, sql: &str, params: impl Params) -> rusqlite::Result<usize> {
    db.prepare_cached(sql)?.execute(params)
}

pub fn first<T>(
    db: &Connection,
    sql: &str,
    params: impl Params,
    map: impl FnOnce(&Row<'_>) -> rusqlite::Result<T>,
) -> rusqlite::Result<Option<T>> {
    db.prepare_cached(sql)?.query_row(params, map).optional()
}

pub fn list<T>(
    db: &Connection,
    sql: &str,
    params: impl Params,
    map: impl FnMut(&Row<'_>) -> rusqlite::Result<T>,
) -> rusqlite::Result<Vec<T>> {
    db.prepare_cached(sql)?.query_map(params, map)?.collect()
}

// ── Ids and times ───────────────────────────────────────────────────────────

pub fn random_base64url<const N: usize>() -> String {
    let mut bytes = [0u8; N];
    SystemRandom::new().fill(&mut bytes).expect("the OS random source works");
    URL_SAFE_NO_PAD.encode(bytes)
}

/// 20 URL-safe characters.
pub fn new_id() -> String {
    random_base64url::<15>()
}

pub fn is_client_id(id: &str) -> bool {
    (1..=40).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).expect("the clock is past 1970").as_millis() as i64
}

/// "2026-11-26T12:34:56.789Z": fixed width, so string order is time order.
pub fn iso(ms: i64) -> String {
    DateTime::from_timestamp_millis(ms)
        .expect("timestamps stay within chrono's range")
        .to_rfc3339_opts(SecondsFormat::Millis, true)
}

pub fn now_iso() -> String {
    iso(now_ms())
}

// ── Column types for JSON answers ───────────────────────────────────────────

/// A column that already holds JSON text, copied into the answer without parsing. Besides saving work, this keeps
/// stored documents serde_json would refuse as a value (a lone `\ud83d` escape) from being shown as empty.
#[derive(Serialize)]
#[serde(transparent)]
pub struct Json(Box<RawValue>);

impl FromSql for Json {
    fn column_result(value: ValueRef<'_>) -> FromSqlResult<Self> {
        RawValue::from_string(value.as_str()?.to_owned())
            .map(Json)
            .map_err(|e| rusqlite::types::FromSqlError::Other(Box::new(e)))
    }
}

/// A REAL column. Whole numbers are written without ".0", as JavaScript does; SQLite also lets text into these
/// columns, which is passed through.
pub struct Number(Value);

impl FromSql for Number {
    fn column_result(value: ValueRef<'_>) -> FromSqlResult<Self> {
        Value::column_result(value).map(Number)
    }
}

impl Serialize for Number {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        const MAX_SAFE_INTEGER: f64 = 9_007_199_254_740_991.0;
        match &self.0 {
            Value::Integer(n) => s.serialize_i64(*n),
            Value::Real(n) if n.fract() == 0.0 && n.abs() <= MAX_SAFE_INTEGER => s.serialize_i64(*n as i64),
            Value::Real(n) => s.serialize_f64(*n),
            Value::Text(text) => s.serialize_str(text),
            Value::Null | Value::Blob(_) => s.serialize_none(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn json_columns_survive_lone_surrogates() {
        let db = Connection::open_in_memory().unwrap();
        let stored = r#"{"blocks":[{"text":"\ud83d"}]}"#;
        let json: Json = db.query_row("SELECT ?1", [stored], |r| r.get(0)).unwrap();
        assert_eq!(serde_json::to_string(&json).unwrap(), stored);
    }

    #[test]
    fn numbers_print_like_javascript() {
        let print = |v| serde_json::to_string(&Number(v)).unwrap();
        assert_eq!(print(Value::Real(1766000000000.0)), "1766000000000");
        assert_eq!(print(Value::Real(-1.5)), "-1.5");
        assert_eq!(print(Value::Text("top".into())), "\"top\"");
        assert_eq!(print(Value::Null), "null");
    }

    #[test]
    fn iso_times_match_the_schema_format() {
        assert_eq!(iso(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso(1_764_160_496_789), "2025-11-26T12:34:56.789Z");
    }

    #[test]
    fn newer_files_are_refused() {
        let mut db = Connection::open_in_memory().unwrap();
        db.pragma_update(None, "user_version", LATEST + 1).unwrap();
        assert!(prepare(&mut db).unwrap_err().to_string().contains("newer"));
    }
}
