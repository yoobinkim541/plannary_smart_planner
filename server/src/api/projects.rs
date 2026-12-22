use rusqlite::{Connection, named_params};
use serde::Serialize;

use super::{Result, ensure_found};
use crate::{body::Body, db, http::Reply};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    id: String,
    name: String,
    color: String,
    icon: String,
    total_tasks: i64,
    done_tasks: i64,
    progress: i64,
    created_at: String,
}

pub fn list(db: &Connection, user_id: i64) -> rusqlite::Result<Vec<Project>> {
    db::list(
        db,
        "SELECT * FROM v_project_progress WHERE user_id = $userId ORDER BY created_at",
        named_params! { "$userId": user_id },
        |r| {
            Ok(Project {
                id: r.get("project_id")?,
                name: r.get("name")?,
                color: r.get("color")?,
                icon: r.get("icon")?,
                total_tasks: r.get("total_tasks")?,
                done_tasks: r.get("done_tasks")?,
                progress: r.get("progress")?,
                created_at: r.get("created_at")?,
            })
        },
    )
}

pub fn create(db: &Connection, user_id: i64, body: &Body) -> Result {
    let id = db::new_id();
    db::run(
        db,
        "INSERT INTO projects (project_id, user_id, name, color, icon) VALUES ($id, $userId, $name, $color, $icon)",
        named_params! {
            "$id": id,
            "$userId": user_id,
            "$name": body.text("name").map_or("새 프로젝트", str::trim),
            "$color": body.text("color").unwrap_or("#7f0df2"),
            "$icon": body.text("icon").unwrap_or("📁"),
        },
    )?;
    Reply::created(&id)
}

pub fn patch(db: &Connection, user_id: i64, id: &str, body: &Body) -> Result {
    ensure_found(db::run(
        db,
        "UPDATE projects SET name = COALESCE($name, name), color = COALESCE($color, color), icon = COALESCE($icon, icon)
          WHERE project_id = $id AND user_id = $userId",
        named_params! {
            "$name": body.text("name"), "$color": body.text("color"), "$icon": body.text("icon"),
            "$id": id, "$userId": user_id,
        },
    )?)?;
    Ok(Reply::empty())
}

/// tasks.project_id and wiki_pages.project_id are ON DELETE SET NULL, so no cleanup pass is needed.
pub fn delete(db: &Connection, user_id: i64, id: &str) -> Result {
    ensure_found(db::run(
        db,
        "DELETE FROM projects WHERE project_id = $id AND user_id = $userId",
        named_params! { "$id": id, "$userId": user_id },
    )?)?;
    Ok(Reply::empty())
}
