use axum::http::StatusCode;
use rusqlite::Connection;

use super::Result;
use crate::{
    App,
    eclass::{self, ConnectError},
    guest::is_guest,
    http::{ApiError, Reply, Request, refuse},
    session::User,
};

pub fn status(app: &App, db: &Connection, user_id: i64) -> Result {
    Reply::ok(&eclass::status(app, db, user_id)?)
}

/// Waits for the school, so it must not hold the database.
pub fn connect(app: &App, req: &Request, user: &User) -> Result {
    let Some(settings) = &app.config.eclass else {
        return Err(refuse(StatusCode::NOT_FOUND, "이 서버는 e-Class 연동을 지원하지 않습니다."));
    };
    if is_guest(&user.email) {
        return Err(refuse(StatusCode::FORBIDDEN, "회원가입 후 e-Class를 연결할 수 있습니다."));
    }
    let username = req.body.text("username").map(str::trim);
    let (Some(username), Some(password)) = (username, req.body.text("password")) else {
        return Err(refuse(StatusCode::BAD_REQUEST, "학번과 비밀번호를 입력해 주세요."));
    };
    if username.len() > 100 || password.len() > 200 {
        return Err(refuse(StatusCode::BAD_REQUEST, "학번 또는 비밀번호가 너무 깁니다."));
    }
    // Planary must not become a way to guess school passwords.
    if !app.eclass_logins.allow(&user.id.to_string()) {
        return Err(refuse(
            StatusCode::TOO_MANY_REQUESTS,
            "시도가 너무 많습니다. 15분 뒤에 다시 시도해 주세요.",
        ));
    }
    match eclass::connect(app, settings, user.id, username, password) {
        Ok(()) => status(app, &app.db(), user.id),
        Err(ConnectError::Site(message, false)) => Err(refuse(StatusCode::BAD_REQUEST, message)),
        Err(ConnectError::Site(message, true)) => Err(refuse(StatusCode::SERVICE_UNAVAILABLE, message)),
        Err(ConnectError::Db(err)) => Err(ApiError::Db(err)),
    }
}

pub fn sync(app: &App, db: &Connection, user_id: i64) -> Result {
    if !eclass::request_sync(app, db, user_id)? {
        return Err(refuse(StatusCode::CONFLICT, "방금 동기화했거나 연결이 멈춰 있습니다."));
    }
    status(app, db, user_id)
}

pub fn disconnect(db: &Connection, user_id: i64) -> Result {
    eclass::disconnect(db, user_id)?;
    Ok(Reply::empty())
}
