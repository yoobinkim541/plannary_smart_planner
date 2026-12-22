use axum::http::StatusCode;
use rusqlite::{Connection, Row, named_params};
use serde::Serialize;
use serde_json::Value;

use super::{Result, ensure_found};
use crate::{
    body::Body,
    db::{self, Json, Number},
    http::{Reply, refuse},
};

const SELECT: &str = "
    SELECT t.*, e.kind AS eclass_kind, e.course AS eclass_course, e.url AS eclass_url,
           (SELECT json_group_array(minutes_before)
              FROM (SELECT minutes_before FROM task_reminders r
                     WHERE r.task_id = t.task_id ORDER BY minutes_before DESC)) AS reminders_json
      FROM tasks t LEFT JOIN eclass_items e ON e.task_id = t.task_id";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    id: String,
    title: String,
    memo: Option<String>,
    priority: String,
    due_date: Option<String>,
    due_time: Option<String>,
    project_id: Option<String>,
    image_url: Option<String>,
    completed: bool,
    completed_at: Option<String>,
    completed_date: Option<String>,
    archived: bool,
    order_index: Number,
    reminder_minutes: Json,
    created_at: String,
    updated_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    eclass: Option<EclassSource>,
}

/// Where a task made by the e-Class sync comes from.
#[derive(Serialize)]
struct EclassSource {
    kind: String,
    course: Option<String>,
    url: Option<String>,
}

fn from_row(r: &Row<'_>) -> rusqlite::Result<Task> {
    Ok(Task {
        id: r.get("task_id")?,
        title: r.get("title")?,
        memo: r.get("memo")?,
        priority: r.get("priority")?,
        due_date: r.get("due_date")?,
        due_time: r.get("due_time")?,
        project_id: r.get("project_id")?,
        image_url: r.get("image_url")?,
        completed: r.get("completed")?,
        completed_at: r.get("completed_at")?,
        completed_date: r.get("completed_date")?,
        archived: r.get("archived")?,
        order_index: r.get("order_index")?,
        reminder_minutes: r.get("reminders_json")?,
        created_at: r.get("created_at")?,
        updated_at: r.get("updated_at")?,
        eclass: match r.get("eclass_kind")? {
            Some(kind) => {
                Some(EclassSource { kind, course: r.get("eclass_course")?, url: r.get("eclass_url")? })
            }
            None => None,
        },
    })
}

pub fn list(db: &Connection, user_id: i64) -> rusqlite::Result<Vec<Task>> {
    let sql = format!("{SELECT} WHERE t.user_id = $userId ORDER BY t.order_index, t.created_at");
    db::list(db, &sql, named_params! { "$userId": user_id }, from_row)
}

fn get(db: &Connection, user_id: i64, id: &str) -> Result<Task> {
    let sql = format!("{SELECT} WHERE t.task_id = $id AND t.user_id = $userId");
    db::first(db, &sql, named_params! { "$id": id, "$userId": user_id }, from_row)?
        .ok_or_else(|| refuse(StatusCode::NOT_FOUND, "작업을 찾을 수 없습니다."))
}

fn title(body: &Body) -> Result<&str> {
    body.text("title").map(str::trim).ok_or_else(|| refuse(StatusCode::BAD_REQUEST, "제목을 입력해 주세요."))
}

fn priority(body: &Body) -> &str {
    body.str("priority").filter(|p| ["low", "medium", "high"].contains(p)).unwrap_or("medium")
}

/// Leaves the reminders alone when the request does not mention them.
fn replace_reminders(db: &Connection, task_id: &str, body: &Body) -> rusqlite::Result<()> {
    let Some(minutes) = body.array("reminderMinutes") else { return Ok(()) };
    db::run(db, "DELETE FROM task_reminders WHERE task_id = $taskId", named_params! { "$taskId": task_id })?;
    for value in minutes.iter().filter_map(whole_minutes) {
        db::run(
            db,
            "INSERT OR IGNORE INTO task_reminders (task_id, minutes_before) VALUES ($taskId, $minutes)",
            named_params! { "$taskId": task_id, "$minutes": value },
        )?;
    }
    Ok(())
}

fn whole_minutes(value: &Value) -> Option<i64> {
    let n = match value {
        Value::String(text) => text.trim().parse().ok()?,
        other => other.as_f64()?,
    };
    (n >= 0.0 && n.fract() == 0.0).then_some(n as i64)
}

pub fn create(db: &mut Connection, user_id: i64, body: &Body) -> Result {
    let title = title(body)?;
    let id = db::new_id();
    let now = db::now_iso();
    let completed = body.truthy("completed");
    let tx = db::write_tx(db)?;
    db::run(
        &tx,
        "INSERT INTO tasks (task_id, user_id, project_id, title, memo, due_date, due_time, priority, image_url,
                            completed, completed_at, completed_date, archived, order_index)
         VALUES ($id, $userId, $projectId, $title, $memo, $dueDate, $dueTime, $priority, $imageUrl,
                 $completed, $completedAt, $completedDate, $archived, $orderIndex)",
        named_params! {
            "$id": id,
            "$userId": user_id,
            "$projectId": body.text("projectId"),
            "$title": title,
            "$memo": body.text("memo"),
            "$dueDate": body.date("dueDate"),
            "$dueTime": body.text("dueTime"),
            "$priority": priority(body),
            "$imageUrl": body.text("imageUrl"),
            "$completed": completed,
            "$completedAt": completed.then_some(&now),
            "$completedDate": completed.then(|| body.date("completedDate").unwrap_or(&now[..10])),
            "$archived": body.truthy("archived"),
            "$orderIndex": body.number("orderIndex").unwrap_or(0.0),
        },
    )?;
    replace_reminders(&tx, &id, body)?;
    tx.commit()?;
    Reply::json(StatusCode::CREATED, &get(db, user_id, &id)?)
}

/// Full edit from the task dialog. completed_at is kept while the task stays done.
pub fn replace(db: &mut Connection, user_id: i64, id: &str, body: &Body) -> Result {
    let title = title(body)?;
    let tx = db::write_tx(db)?;
    ensure_found(db::run(
        &tx,
        "UPDATE tasks SET project_id = $projectId, title = $title, memo = $memo, due_date = $dueDate,
                due_time = $dueTime, priority = $priority, image_url = $imageUrl, archived = $archived,
                order_index = $orderIndex,
                completed_at = CASE WHEN $completed = 0 THEN NULL ELSE COALESCE(completed_at, $now) END,
                completed_date = CASE WHEN $completed = 0 THEN NULL
                                      ELSE COALESCE(completed_date, $completedDate, substr($now, 1, 10)) END,
                completed = $completed, updated_at = $now
          WHERE task_id = $id AND user_id = $userId",
        named_params! {
            "$projectId": body.text("projectId"),
            "$title": title,
            "$memo": body.text("memo"),
            "$dueDate": body.date("dueDate"),
            "$dueTime": body.text("dueTime"),
            "$priority": priority(body),
            "$imageUrl": body.text("imageUrl"),
            "$archived": body.truthy("archived"),
            "$orderIndex": body.number("orderIndex").unwrap_or(0.0),
            "$completed": body.truthy("completed"),
            "$completedDate": body.date("completedDate"),
            "$now": db::now_iso(),
            "$id": id,
            "$userId": user_id,
        },
    )?)?;
    replace_reminders(&tx, id, body)?;
    tx.commit()?;
    Reply::ok(&get(db, user_id, id)?)
}

/// One UPDATE flips the flag, so two quick clicks can never both read the same old value.
pub fn toggle(db: &Connection, user_id: i64, id: &str, body: &Body) -> Result {
    ensure_found(db::run(
        db,
        "UPDATE tasks
            SET completed = 1 - completed,
                completed_at = CASE WHEN completed = 0 THEN $now ELSE NULL END,
                completed_date = CASE WHEN completed = 0 THEN COALESCE($localDate, substr($now, 1, 10)) ELSE NULL END,
                updated_at = $now
          WHERE task_id = $id AND user_id = $userId",
        named_params! {
            "$now": db::now_iso(), "$localDate": body.date("localDate"), "$id": id, "$userId": user_id,
        },
    )?)?;
    Reply::ok(&get(db, user_id, id)?)
}

/// Archive, restore or postpone.
pub fn patch(db: &Connection, user_id: i64, id: &str, body: &Body) -> Result {
    let (archived, due_date) = (body.get("archived"), body.get("dueDate"));
    if archived.is_none() && due_date.is_none() {
        return Err(refuse(StatusCode::BAD_REQUEST, "바꿀 항목이 없습니다."));
    }
    ensure_found(db::run(
        db,
        "UPDATE tasks SET archived = COALESCE($archived, archived),
                due_date = CASE WHEN $setDueDate THEN $dueDate ELSE due_date END, updated_at = $now
          WHERE task_id = $id AND user_id = $userId",
        named_params! {
            "$archived": archived.map(crate::body::truthy),
            "$setDueDate": due_date.is_some(),
            "$dueDate": body.date("dueDate"),
            "$now": db::now_iso(),
            "$id": id,
            "$userId": user_id,
        },
    )?)?;
    Reply::ok(&get(db, user_id, id)?)
}

pub fn delete(db: &Connection, user_id: i64, id: &str) -> Result {
    ensure_found(db::run(
        db,
        "DELETE FROM tasks WHERE task_id = $id AND user_id = $userId",
        named_params! { "$id": id, "$userId": user_id },
    )?)?;
    Ok(Reply::empty())
}
