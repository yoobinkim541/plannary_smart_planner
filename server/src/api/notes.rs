use axum::http::StatusCode;
use rusqlite::{Connection, named_params};
use serde::Serialize;

use super::{Result, ensure_found};
use crate::{
    body::{Body, truthy},
    db::{self, Number},
    http::{Reply, refuse},
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    id: String,
    text: String,
    color: String,
    x: Number,
    y: Number,
    archived: bool,
    created_at: String,
}

pub fn list(db: &Connection, user_id: i64) -> rusqlite::Result<Vec<Note>> {
    db::list(
        db,
        "SELECT * FROM notes WHERE user_id = $userId AND archived = 0 ORDER BY created_at",
        named_params! { "$userId": user_id },
        |r| {
            Ok(Note {
                id: r.get("note_id")?,
                text: r.get("text")?,
                color: r.get("color")?,
                x: r.get("x")?,
                y: r.get("y")?,
                archived: r.get("archived")?,
                created_at: r.get("created_at")?,
            })
        },
    )
}

/// The client may pick the id (optimistic UI). Posting the same id again overwrites the user's own note only.
pub fn create(db: &Connection, user_id: i64, body: &Body) -> Result {
    let id = super::new_or_client_id(body)?;
    let changed = db::run(
        db,
        "INSERT INTO notes (note_id, user_id, text, color, x, y)
         VALUES ($id, $userId, $text, $color, $x, $y)
         ON CONFLICT (note_id) DO UPDATE
            SET text = excluded.text, color = excluded.color, x = excluded.x, y = excluded.y, archived = 0
          WHERE notes.user_id = excluded.user_id",
        named_params! {
            "$id": id,
            "$userId": user_id,
            "$text": body.text("text").map_or("(빈 메모)", str::trim),
            "$color": body.text("color").unwrap_or("yellow"),
            "$x": body.number("x").unwrap_or(80.0),
            "$y": body.number("y").unwrap_or(80.0),
        },
    )?;
    if changed == 0 {
        return Err(refuse(StatusCode::CONFLICT, "이미 사용 중인 id입니다."));
    }
    Reply::created(&id)
}

pub fn patch(db: &Connection, user_id: i64, id: &str, body: &Body) -> Result {
    ensure_found(db::run(
        db,
        "UPDATE notes SET text = COALESCE($text, text), color = COALESCE($color, color),
                x = COALESCE($x, x), y = COALESCE($y, y), archived = COALESCE($archived, archived)
          WHERE note_id = $id AND user_id = $userId",
        named_params! {
            "$text": body.str("text"),
            "$color": body.text("color"),
            "$x": body.number("x"),
            "$y": body.number("y"),
            "$archived": body.get("archived").map(truthy),
            "$id": id,
            "$userId": user_id,
        },
    )?)?;
    Ok(Reply::empty())
}

pub fn delete(db: &Connection, user_id: i64, id: &str) -> Result {
    ensure_found(db::run(
        db,
        "DELETE FROM notes WHERE note_id = $id AND user_id = $userId",
        named_params! { "$id": id, "$userId": user_id },
    )?)?;
    Ok(Reply::empty())
}
