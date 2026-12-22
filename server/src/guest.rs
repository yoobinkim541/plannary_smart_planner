//! "Look around without signing in": every visitor who asks gets a private guest account filled with the example
//! workspace. Guests are ordinary users whose email is in DOMAIN. Signing up from a guest session keeps the data;
//! guests that never sign up are deleted after TTL_DAYS (ON DELETE CASCADE removes their rows).

use rusqlite::{Connection, named_params};

use crate::{
    db::{self, DAY_MS},
    password::NO_PASSWORD,
    sample_data,
};

const DOMAIN: &str = "@guest.planary";
const TTL_DAYS: i64 = 3;

pub fn is_guest(email: &str) -> bool {
    email.to_lowercase().ends_with(DOMAIN)
}

pub fn create(db: &mut Connection) -> rusqlite::Result<i64> {
    let name = "게스트";
    let tx = db::write_tx(db)?;
    db::run(
        &tx,
        "INSERT INTO users (email, password_hash, display_name, onboarding_completed) VALUES ($email, $none, $name, 1)",
        named_params! {
            "$email": format!("guest-{}{DOMAIN}", db::new_id().to_lowercase()), "$none": NO_PASSWORD, "$name": name,
        },
    )?;
    let user_id = tx.last_insert_rowid();
    sample_data::insert(&tx, user_id, name)?;
    tx.commit()?;
    Ok(user_id)
}

/// Deletes expired guests and returns how many there were.
pub fn prune(db: &Connection, now_ms: i64) -> rusqlite::Result<usize> {
    db::run(
        db,
        "DELETE FROM users WHERE email LIKE $pattern AND created_at < $cutoff",
        named_params! { "$pattern": format!("%{DOMAIN}"), "$cutoff": db::iso(now_ms - TTL_DAYS * DAY_MS) },
    )
}
