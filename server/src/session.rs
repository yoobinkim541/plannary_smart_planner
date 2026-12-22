//! Server-side sessions. The client holds a random token; only its SHA-256 is stored.

use aws_lc_rs::digest::{SHA256, digest};
use chrono::DateTime;
use rusqlite::{Connection, named_params};

use crate::{
    db::{self, DAY_MS, iso, now_ms},
    http::Request,
};

const COOKIE: &str = "planary_session";
const TTL_MS: i64 = 30 * DAY_MS;

pub struct User {
    pub id: i64,
    pub email: String,
    pub display_name: String,
    pub password_hash: String,
    session_expires_at: String,
}

/// How a new session reaches the client. Native apps cannot rely on a browser cookie jar: they send
/// `X-Planary-Client: android`, get the token in the body, keep it in the OS keystore and present it as
/// `Authorization: Bearer`. Browsers only ever get the cookie, so script on a page cannot read the token.
pub enum Credential {
    Cookie(String),
    Token(String),
}

fn sha256(token: &str) -> String {
    digest(&SHA256, token.as_bytes()).as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

fn bearer(req: &Request) -> Option<&str> {
    let token = req.header("authorization")?.strip_prefix("Bearer ")?.trim_start();
    let valid =
        token.len() >= 20 && token.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
    valid.then_some(token)
}

fn cookie(req: &Request) -> Option<&str> {
    req.header("cookie")?
        .split(';')
        .filter_map(|pair| pair.split_once('='))
        .find(|(name, value)| name.trim() == COOKIE && !value.trim().is_empty())
        .map(|(_, value)| value.trim())
}

pub fn token_hash(req: &Request) -> Option<String> {
    bearer(req).or_else(|| cookie(req)).map(sha256)
}

pub fn create(db: &Connection, req: &Request, user_id: i64) -> rusqlite::Result<Credential> {
    let token = db::random_base64url::<32>();
    let expires = now_ms() + TTL_MS;
    db::run(
        db,
        "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($hash, $userId, $expiresAt)",
        named_params! { "$hash": sha256(&token), "$userId": user_id, "$expiresAt": iso(expires) },
    )?;
    if req.header("x-planary-client") == Some("android") {
        return Ok(Credential::Token(token));
    }
    let expires = DateTime::from_timestamp_millis(expires)
        .expect("30 days from now is a valid time")
        .format("%a, %d %b %Y %H:%M:%S GMT");
    let secure = if req.is_secure() { "; Secure" } else { "" };
    Ok(Credential::Cookie(format!(
        "{COOKIE}={token}; Path=/; Expires={expires}; HttpOnly{secure}; SameSite=Lax"
    )))
}

/// Deletes the session. Browsers also get a cookie that clears theirs.
pub fn destroy(db: &Connection, req: &Request) -> rusqlite::Result<Option<String>> {
    if let Some(hash) = token_hash(req) {
        db::run(db, "DELETE FROM sessions WHERE token_hash = $hash", named_params! { "$hash": hash })?;
    }
    Ok(bearer(req).is_none().then(|| format!("{COOKIE}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT")))
}

/// The signed-in user, if any.
pub fn user(db: &Connection, req: &Request) -> rusqlite::Result<Option<User>> {
    let Some(hash) = token_hash(req) else { return Ok(None) };
    db::first(
        db,
        "SELECT u.user_id, u.email, u.display_name, u.password_hash, s.expires_at
           FROM sessions s JOIN users u ON u.user_id = s.user_id
          WHERE s.token_hash = $hash AND s.expires_at > $now",
        named_params! { "$hash": hash, "$now": db::now_iso() },
        |r| {
            Ok(User {
                id: r.get(0)?,
                email: r.get(1)?,
                display_name: r.get(2)?,
                password_hash: r.get(3)?,
                session_expires_at: r.get(4)?,
            })
        },
    )
}

/// Bearer sessions slide: a request in the last half of the lifetime pushes expiry out again, so an app in regular
/// use is not signed out every 30 days.
pub fn slide(db: &Connection, req: &Request, user: &User) -> rusqlite::Result<()> {
    let now = now_ms();
    if let Some(token) = bearer(req)
        && user.session_expires_at < iso(now + TTL_MS / 2)
    {
        db::run(
            db,
            "UPDATE sessions SET expires_at = $expiresAt WHERE token_hash = $hash",
            named_params! { "$expiresAt": iso(now + TTL_MS), "$hash": sha256(token) },
        )?;
    }
    Ok(())
}
