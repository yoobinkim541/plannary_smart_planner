//! Sign-up, sign-in and passwords. scrypt takes tens of milliseconds, so the database is never locked meanwhile.

use axum::http::StatusCode;
use rusqlite::{Connection, named_params};

use super::{Result, account};
use crate::{
    App, db,
    guest::{self, is_guest},
    http::{Reply, Request, refuse},
    password::{self, NO_PASSWORD},
    session::{self, Credential, User},
};

const MIN_PASSWORD_LENGTH: usize = 6;

fn check_new_password(password: &str) -> Result<()> {
    // UTF-16 units, as the sign-up form counts them.
    if password.encode_utf16().count() < MIN_PASSWORD_LENGTH {
        return Err(refuse(StatusCode::BAD_REQUEST, "비밀번호는 6자 이상이어야 합니다."));
    }
    Ok(())
}

fn email(req: &Request) -> String {
    req.body.str("email").unwrap_or_default().trim().to_lowercase()
}

fn is_email(value: &str) -> bool {
    value.split_once('@').is_some_and(|(name, domain)| {
        !name.is_empty()
            && !domain.is_empty()
            && !domain.contains('@')
            && !value.contains(char::is_whitespace)
    })
}

fn user_id_by_email(db: &Connection, email: &str) -> rusqlite::Result<Option<i64>> {
    let sql = "SELECT user_id FROM users WHERE email = $email";
    db::first(db, sql, named_params! { "$email": email }, |r| r.get(0))
}

fn guest_user(db: &Connection, req: &Request) -> rusqlite::Result<Option<User>> {
    Ok(session::user(db, req)?.filter(|user| is_guest(&user.email)))
}

/// Starts a session and answers with the account.
fn signed_in(db: &Connection, req: &Request, status: StatusCode, user_id: i64) -> Result {
    let credential = session::create(db, req, user_id)?;
    let mut me = account::me(db, user_id)?;
    let mut set_cookie = None;
    match credential {
        Credential::Cookie(cookie) => set_cookie = Some(cookie),
        Credential::Token(token) => me.session_token = Some(token),
    }
    let mut reply = Reply::json(status, &me)?;
    reply.set_cookie = set_cookie;
    Ok(reply)
}

/// From a guest session the guest account itself becomes the member account, so what the visitor did is kept.
pub fn signup(app: &App, req: &Request) -> Result {
    let email = email(req);
    let password = req.body.str("password").unwrap_or_default();
    if !is_email(&email) || is_guest(&email) {
        return Err(refuse(StatusCode::BAD_REQUEST, "이메일 형식이 올바르지 않습니다."));
    }
    check_new_password(password)?;
    let taken = || refuse(StatusCode::CONFLICT, "이미 가입된 이메일입니다.");
    if user_id_by_email(&app.db(), &email)?.is_some() {
        return Err(taken());
    }
    let hash = password::hash(password);
    let name = req.body.text("displayName").unwrap_or_else(|| name_from(&email));

    let db = app.db();
    // Someone may have taken the address while we were hashing.
    if user_id_by_email(&db, &email)?.is_some() {
        return Err(taken());
    }
    if let Some(guest) = guest_user(&db, req)? {
        db::run(
            &db,
            "UPDATE users SET email = $email, password_hash = $hash, display_name = $name, updated_at = $now
              WHERE user_id = $userId",
            named_params! {
                "$email": email, "$hash": hash, "$name": name, "$now": db::now_iso(), "$userId": guest.id,
            },
        )?;
        return Reply::ok(&account::me(&db, guest.id)?);
    }
    db::run(
        &db,
        "INSERT INTO users (email, password_hash, display_name) VALUES ($email, $hash, $name)",
        named_params! { "$email": email, "$hash": hash, "$name": name },
    )?;
    signed_in(&db, req, StatusCode::CREATED, db.last_insert_rowid())
}

fn name_from(email: &str) -> &str {
    email.split('@').next().unwrap_or(email)
}

pub fn guest(app: &App, req: &Request) -> Result {
    let mut db = app.db();
    // A visitor who is already a guest keeps their space instead of getting a second one.
    if let Some(guest) = guest_user(&db, req)? {
        return Reply::ok(&account::me(&db, guest.id)?);
    }
    if !app.guest_limit.allow(&req.client_address()) {
        return Err(refuse(StatusCode::TOO_MANY_REQUESTS, "잠시 후 다시 시도해 주세요."));
    }
    let user_id = guest::create(&mut db)?;
    signed_in(&db, req, StatusCode::CREATED, user_id)
}

/// Ten wrong passwords for one account from one address lock that pair for 15 minutes.
pub fn login(app: &App, req: &Request) -> Result {
    let email = email(req);
    let password = req.body.str("password").unwrap_or_default();
    let failure_key = format!("{}|{email}", req.client_address());
    if app.login_failures.is_full(&failure_key) {
        return Err(refuse(
            StatusCode::TOO_MANY_REQUESTS,
            "로그인 시도가 너무 많아요. 15분 뒤에 다시 시도해 주세요.",
        ));
    }
    let account: Option<(i64, String)> = db::first(
        &app.db(),
        "SELECT user_id, password_hash FROM users WHERE email = $email",
        named_params! { "$email": email },
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let firebase = app.config.firebase_hash.as_ref();
    let Some((user_id, stored)) = account.filter(|(_, hash)| password::verify(password, hash, firebase))
    else {
        app.login_failures.allow(&failure_key);
        return Err(refuse(StatusCode::UNAUTHORIZED, "이메일 또는 비밀번호가 올바르지 않습니다."));
    };
    app.login_failures.reset(&failure_key);
    let rehashed = password::needs_rehash(&stored).then(|| password::hash(password));

    let db = app.db();
    if let Some(hash) = rehashed {
        // Only if it is still the hash we checked: the password may have been changed meanwhile.
        db::run(
            &db,
            "UPDATE users SET password_hash = $hash WHERE user_id = $userId AND password_hash = $stored",
            named_params! { "$hash": hash, "$userId": user_id, "$stored": stored },
        )?;
    }
    db::run(
        &db,
        "DELETE FROM sessions WHERE user_id = $userId AND expires_at <= $now",
        named_params! { "$userId": user_id, "$now": db::now_iso() },
    )?;
    signed_in(&db, req, StatusCode::OK, user_id)
}

/// Finds the account by Google subject, else links the account with the same verified email, else turns the guest
/// into a member, else creates an account without a password.
pub fn google(app: &App, req: &Request) -> Result {
    let client_id = app
        .config
        .google_client_id
        .as_deref()
        .ok_or_else(|| refuse(StatusCode::NOT_FOUND, "Google 로그인이 설정되지 않았습니다."))?;
    let profile = app
        .google_keys
        .verify(req.body.str("credential").unwrap_or_default(), client_id, db::now_ms())
        .map_err(|e| refuse(StatusCode::UNAUTHORIZED, format!("Google 로그인에 실패했습니다: {e}")))?;
    let email = profile.email.to_lowercase();
    let name = profile.name.as_deref().filter(|n| !n.is_empty()).unwrap_or_else(|| name_from(&email));

    let mut db = app.db();
    let tx = db::write_tx(&mut db)?;
    let by_subject = db::first(
        &tx,
        "SELECT user_id FROM users WHERE google_sub = $sub",
        named_params! { "$sub": profile.sub },
        |r| r.get(0),
    )?;
    let user_id = if let Some(id) = by_subject {
        id
    } else if let Some(id) = user_id_by_email(&tx, &email)? {
        db::run(
            &tx,
            "UPDATE users SET google_sub = $sub WHERE user_id = $userId",
            named_params! { "$sub": profile.sub, "$userId": id },
        )?;
        id
    } else if let Some(guest) = guest_user(&tx, req)? {
        db::run(
            &tx,
            "UPDATE users SET email = $email, display_name = $name, photo_url = $photo, google_sub = $sub,
                    updated_at = $now WHERE user_id = $userId",
            named_params! {
                "$email": email, "$name": name, "$photo": profile.picture, "$sub": profile.sub,
                "$now": db::now_iso(), "$userId": guest.id,
            },
        )?;
        guest.id
    } else {
        db::run(
            &tx,
            "INSERT INTO users (email, password_hash, display_name, photo_url, google_sub)
             VALUES ($email, $none, $name, $photo, $sub)",
            named_params! {
                "$email": email, "$none": NO_PASSWORD, "$name": name, "$photo": profile.picture, "$sub": profile.sub,
            },
        )?;
        tx.last_insert_rowid()
    };
    tx.commit()?;
    signed_in(&db, req, StatusCode::OK, user_id)
}

pub fn logout(app: &App, req: &Request) -> Result {
    let mut reply = Reply::empty();
    reply.set_cookie = session::destroy(&app.db(), req)?;
    Ok(reply)
}

pub fn change_password(app: &App, req: &Request, user: &User) -> Result {
    // Guests become members through sign-up, not by giving the temporary account a password.
    if is_guest(&user.email) {
        return Err(refuse(StatusCode::BAD_REQUEST, "회원가입으로 계정을 만들어 주세요."));
    }
    // Google-only accounts have no password yet; they may set one without the current password.
    let current = req.body.str("current").unwrap_or_default();
    if user.password_hash != NO_PASSWORD
        && !password::verify(current, &user.password_hash, app.config.firebase_hash.as_ref())
    {
        return Err(refuse(StatusCode::BAD_REQUEST, "현재 비밀번호가 올바르지 않습니다."));
    }
    let next = req.body.str("next").unwrap_or_default();
    check_new_password(next)?;
    let hash = password::hash(next);

    let mut db = app.db();
    let tx = db::write_tx(&mut db)?;
    db::run(
        &tx,
        "UPDATE users SET password_hash = $hash, updated_at = $now WHERE user_id = $userId",
        named_params! { "$hash": hash, "$now": db::now_iso(), "$userId": user.id },
    )?;
    // Sign out every other device; keep the session that made the change.
    db::run(
        &tx,
        "DELETE FROM sessions WHERE user_id = $userId AND token_hash <> $keep",
        named_params! { "$userId": user.id, "$keep": session::token_hash(req) },
    )?;
    tx.commit()?;
    Ok(Reply::empty())
}

#[cfg(test)]
mod tests {
    use super::is_email;

    #[test]
    fn emails_need_one_at_sign_and_no_spaces() {
        assert!(is_email("a@b") && is_email("first.last+tag@example.co.kr"));
        for bad in ["", "a", "@b", "a@", "a@b@c", "a b@c", "a@b c"] {
            assert!(!is_email(bad), "{bad}");
        }
    }
}
