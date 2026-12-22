use axum::http::StatusCode;
use rusqlite::{Connection, named_params};
use serde::Serialize;

use super::Result;
use crate::{
    body::Body,
    db::{self, Json},
    guest,
    http::{Reply, Request, refuse},
    session::{self, User},
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Me {
    uid: i64,
    email: String,
    display_name: String,
    #[serde(rename = "photoURL")]
    photo_url: Option<String>,
    school: Option<String>,
    student_id: Option<String>,
    bio: Option<String>,
    onboarding_completed: bool,
    onboarding_current_step: Option<String>,
    onboarding_progress: Option<Json>,
    preferences: Json,
    notif_prefs: Json,
    created_at: String,
    is_guest: bool,
    /// Only for native apps, only in the answer to a sign-in.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_token: Option<String>,
}

pub fn me(db: &Connection, user_id: i64) -> rusqlite::Result<Me> {
    // json_group_object over no rows is '{}'.
    let sql = "SELECT u.*,
                      (SELECT json_group_object(setting_key, json(value_json)) FROM user_settings s
                        WHERE s.user_id = u.user_id AND s.scope = 'preferences') AS preferences,
                      (SELECT json_group_object(setting_key, json(value_json)) FROM user_settings s
                        WHERE s.user_id = u.user_id AND s.scope = 'notifications') AS notifications
                 FROM users u WHERE u.user_id = $userId";
    db.prepare_cached(sql)?.query_row(named_params! { "$userId": user_id }, |r| {
        let email: String = r.get("email")?;
        Ok(Me {
            uid: r.get("user_id")?,
            is_guest: guest::is_guest(&email),
            email,
            display_name: r.get("display_name")?,
            photo_url: r.get("photo_url")?,
            school: r.get("school")?,
            student_id: r.get("student_id")?,
            bio: r.get("bio")?,
            onboarding_completed: r.get("onboarding_completed")?,
            onboarding_current_step: r.get("onboarding_step")?,
            onboarding_progress: r.get("onboarding_progress")?,
            preferences: r.get("preferences")?,
            notif_prefs: r.get("notifications")?,
            created_at: r.get("created_at")?,
            session_token: None,
        })
    })
}

pub fn update_profile(db: &Connection, user: &User, body: &Body) -> Result {
    db::run(
        db,
        "UPDATE users SET display_name = $name, photo_url = $photo, school = $school, student_id = $studentId,
                bio = $bio, updated_at = $now WHERE user_id = $userId",
        named_params! {
            "$name": body.text("name").unwrap_or(&user.display_name),
            "$photo": body.text("photoURL"),
            "$school": body.text("school"),
            "$studentId": body.text("studentId"),
            "$bio": body.text("bio"),
            "$now": db::now_iso(),
            "$userId": user.id,
        },
    )?;
    Reply::ok(&me(db, user.id)?)
}

pub fn update_settings(db: &mut Connection, user_id: i64, scope: &str, body: &Body) -> Result {
    if scope != "preferences" && scope != "notifications" {
        return Err(refuse(StatusCode::NOT_FOUND, "알 수 없는 설정입니다."));
    }
    let now = db::now_iso();
    let tx = db::write_tx(db)?;
    for (key, value) in body.fields() {
        db::run(
            &tx,
            "INSERT INTO user_settings (user_id, scope, setting_key, value_json, updated_at)
             VALUES ($userId, $scope, $key, $value, $now)
             ON CONFLICT (user_id, scope, setting_key)
             DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
            named_params! {
                "$userId": user_id, "$scope": scope, "$key": key, "$value": value.to_string(), "$now": now,
            },
        )?;
    }
    tx.commit()?;
    Ok(Reply::empty())
}

pub fn update_onboarding(db: &Connection, user_id: i64, body: &Body) -> Result {
    db::run(
        db,
        "UPDATE users SET onboarding_step = $step, onboarding_completed = $completed,
                onboarding_progress = COALESCE($progress, onboarding_progress), updated_at = $now
          WHERE user_id = $userId",
        named_params! {
            "$step": body.text("currentStep"),
            "$completed": body.truthy("completed"),
            "$progress": body.get("progress").map(ToString::to_string),
            "$now": db::now_iso(),
            "$userId": user_id,
        },
    )?;
    Ok(Reply::empty())
}

/// ON DELETE CASCADE removes sessions, settings, projects, tasks, notes, bookmarks, tags and wiki pages.
pub fn delete(db: &Connection, req: &Request, user: &User) -> Result {
    db::run(db, "DELETE FROM users WHERE user_id = $userId", named_params! { "$userId": user.id })?;
    let mut reply = Reply::empty();
    reply.set_cookie = session::destroy(db, req)?;
    Ok(reply)
}
