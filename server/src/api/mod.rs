//! REST API for the web and Android apps. Every query is scoped by the session's user id.

mod account;
mod auth;
mod bookmarks;
mod eclass;
mod notes;
mod projects;
mod tasks;
mod wiki;

use axum::http::{Method, StatusCode};
use rusqlite::Connection;
use serde::Serialize;
use serde_json::json;

use crate::{
    App,
    body::Body,
    db,
    http::{ApiError, Reply, Request, not_found, refuse},
    session::{self, User},
};

type Result<T = Reply> = std::result::Result<T, ApiError>;

const GET: &Method = &Method::GET;
const POST: &Method = &Method::POST;
const PUT: &Method = &Method::PUT;
const PATCH: &Method = &Method::PATCH;
const DELETE: &Method = &Method::DELETE;

/// Answers a request for `/api/<segments>`.
pub fn handle(app: &App, req: &Request, segments: &[&str]) -> Result {
    match (&req.method, segments) {
        (GET, ["health"]) => health(app),
        (GET, ["mobile", "config"]) => mobile_config(app),
        (POST, ["client-errors"]) => client_error(app, req),
        (GET, ["auth", "config"]) => Reply::ok(&json!({ "googleClientId": app.config.google_client_id })),
        (POST, ["auth", "signup"]) => auth::signup(app, req),
        (POST, ["auth", "guest"]) => auth::guest(app, req),
        (POST, ["auth", "login"]) => auth::login(app, req),
        (POST, ["auth", "google"]) => auth::google(app, req),
        (POST, ["auth", "logout"]) => auth::logout(app, req),
        _ => signed_in(app, req, segments),
    }
}

fn signed_in(app: &App, req: &Request, segments: &[&str]) -> Result {
    let mut db = app.db();
    let user =
        session::user(&db, req)?.ok_or_else(|| refuse(StatusCode::UNAUTHORIZED, "로그인이 필요합니다."))?;
    session::slide(&db, req, &user)?;
    if (&req.method, segments) == (POST, &["me", "password"][..]) {
        drop(db); // it hashes, and locks the database again when it writes
        return auth::change_password(app, req, &user);
    }
    if (&req.method, segments) == (PUT, &["eclass"][..]) {
        drop(db); // it waits for the school's server
        return eclass::connect(app, req, &user);
    }
    let db = &mut *db;
    let body = &req.body;
    match (&req.method, segments) {
        (GET, ["bootstrap"]) => bootstrap(db, user.id),

        (GET, ["me"]) => Reply::ok(&account::me(db, user.id)?),
        (DELETE, ["me"]) => account::delete(db, req, &user),
        (PUT, ["me", "profile"]) => account::update_profile(db, &user, body),
        (PATCH, ["me", "settings", scope]) => account::update_settings(db, user.id, scope, body),
        (PUT, ["me", "onboarding"]) => account::update_onboarding(db, user.id, body),

        (GET, ["tasks"]) => Reply::ok(&tasks::list(db, user.id)?),
        (POST, ["tasks"]) => tasks::create(db, user.id, body),
        (PUT, ["tasks", id]) => tasks::replace(db, user.id, id, body),
        (PATCH, ["tasks", id]) => tasks::patch(db, user.id, id, body),
        (POST, ["tasks", id, "toggle"]) => tasks::toggle(db, user.id, id, body),
        (DELETE, ["tasks", id]) => tasks::delete(db, user.id, id),

        (GET, ["projects"]) => Reply::ok(&projects::list(db, user.id)?),
        (POST, ["projects"]) => projects::create(db, user.id, body),
        (PATCH, ["projects", id]) => projects::patch(db, user.id, id, body),
        (DELETE, ["projects", id]) => projects::delete(db, user.id, id),

        (GET, ["notes"]) => Reply::ok(&notes::list(db, user.id)?),
        (POST, ["notes"]) => notes::create(db, user.id, body),
        (PATCH, ["notes", id]) => notes::patch(db, user.id, id, body),
        (DELETE, ["notes", id]) => notes::delete(db, user.id, id),

        (GET, ["bookmarks"]) => Reply::ok(&bookmarks::list(db, user.id)?),
        (POST, ["bookmarks"]) => bookmarks::create(db, user.id, body),
        (PATCH, ["bookmarks", id]) => bookmarks::patch(db, user.id, id, body),
        (DELETE, ["bookmarks", id]) => bookmarks::delete(db, user.id, id),

        (GET, ["wiki"]) => Reply::ok(&wiki::list(db, user.id)?),
        (POST, ["wiki"]) => wiki::create(db, user.id, body),
        (PATCH, ["wiki", id]) => wiki::patch(db, user.id, id, body),
        (PUT, ["wiki", id, "content"]) => wiki::save_content(db, &user, id, body),
        (GET, ["wiki", id, "revisions"]) => wiki::revisions(db, user.id, id),
        (DELETE, ["wiki", id]) => wiki::delete(db, user.id, id),

        (GET, ["eclass"]) => eclass::status(app, db, user.id),
        (POST, ["eclass", "sync"]) => eclass::sync(app, db, user.id),
        (DELETE, ["eclass"]) => eclass::disconnect(db, user.id),

        _ => Err(not_found()),
    }
}

fn ensure_found(changed: usize) -> Result<()> {
    if changed == 0 {
        return Err(refuse(StatusCode::NOT_FOUND, "항목을 찾을 수 없습니다."));
    }
    Ok(())
}

/// Everything the apps need at start, in one answer.
fn bootstrap(db: &Connection, user_id: i64) -> Result {
    #[derive(Serialize)]
    struct Bootstrap {
        me: account::Me,
        tasks: Vec<tasks::Task>,
        projects: Vec<projects::Project>,
        notes: Vec<notes::Note>,
        bookmarks: Vec<bookmarks::Bookmark>,
        wiki: Vec<wiki::Page>,
    }
    Reply::ok(&Bootstrap {
        me: account::me(db, user_id)?,
        tasks: tasks::list(db, user_id)?,
        projects: projects::list(db, user_id)?,
        notes: notes::list(db, user_id)?,
        bookmarks: bookmarks::list(db, user_id)?,
        wiki: wiki::list(db, user_id)?,
    })
}

/// For the container health check and uptime monitors: the process answers and the database can be read.
fn health(app: &App) -> Result {
    app.db().query_row("SELECT COUNT(*) FROM sqlite_schema", [], |_| Ok(()))?;
    Reply::ok(&json!({ "status": "ok", "version": env!("CARGO_PKG_VERSION") }))
}

/// Public, before any session: lets old app builds tell the user to update.
fn mobile_config(app: &App) -> Result {
    let android = &app.config.android;
    Reply::ok(&json!({
        "minVersionCode": android.min_version_code,
        "latestVersionCode": android.latest_version_code,
        "storeUrl": android.store_url,
    }))
}

/// Crash reports from the apps. Anyone may send one, so each field is cut short and each address is capped.
fn client_error(app: &App, req: &Request) -> Result {
    if !app.client_error_limit.allow(&req.client_address()) {
        return Err(refuse(StatusCode::TOO_MANY_REQUESTS, "잠시 후 다시 시도해 주세요."));
    }
    let cut = |key, max| req.body.str(key).map(|text| cut(text, max));
    let message = cut("message", 1000)
        .filter(|m| !m.is_empty())
        .ok_or_else(|| refuse(StatusCode::BAD_REQUEST, "message가 필요합니다."))?;
    let user: Option<User> = session::user(&app.db(), req)?;
    let now = db::now_ms();
    app.error_log.write(
        now,
        &json!({
            "ts": db::iso(now),
            "source": "app",
            "message": message,
            "stack": cut("stack", 8000),
            "componentStack": cut("componentStack", 4000),
            "fatal": req.body.get("fatal") == Some(&json!(true)),
            "route": cut("route", 200),
            "app": cut("appVersion", 40),
            "build": cut("buildNumber", 20),
            "platform": cut("platform", 40),
            "userId": user.map(|u| u.id),
        }),
    );
    Ok(Reply::empty())
}

fn cut(text: &str, max_chars: usize) -> &str {
    text.char_indices().nth(max_chars).map_or(text, |(end, _)| &text[..end])
}

/// Notes and wiki pages may come with an id the client made up; otherwise the server makes one.
fn new_or_client_id(body: &Body) -> Result<String> {
    match body.get("id") {
        None => Ok(db::new_id()),
        Some(id) => id
            .as_str()
            .filter(|id| db::is_client_id(id))
            .map(str::to_owned)
            .ok_or_else(|| refuse(StatusCode::BAD_REQUEST, "잘못된 id입니다.")),
    }
}
