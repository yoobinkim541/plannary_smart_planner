use axum::http::StatusCode;
use rusqlite::{Connection, Row, ToSql, named_params, types::Value as Sql};
use serde::Serialize;
use serde_json::{Value, json};

use super::{Result, ensure_found};
use crate::{
    body::{self, Body},
    db::{self, Json, Number},
    http::{Reply, refuse},
    session::User,
    tags::{self, Owner},
};

const REVISIONS_KEPT: u32 = 50;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    id: String,
    title: String,
    parent_id: Option<String>,
    project_id: Option<String>,
    icon: String,
    cover_url: Option<String>,
    cover_position_x: Number,
    cover_position: Number,
    cover_height: Number,
    cover_zoom: Number,
    cover_crop_mode: Option<String>,
    order_index: Number,
    content: Json,
    tags: Json,
    created_at: String,
    updated_at: String,
}

fn from_row(r: &Row<'_>) -> rusqlite::Result<Page> {
    Ok(Page {
        id: r.get("page_id")?,
        title: r.get("title")?,
        parent_id: r.get("parent_id")?,
        project_id: r.get("project_id")?,
        icon: r.get("icon")?,
        cover_url: r.get("cover_url")?,
        cover_position_x: r.get("cover_pos_x")?,
        cover_position: r.get("cover_pos_y")?,
        cover_height: r.get("cover_height")?,
        cover_zoom: r.get("cover_zoom")?,
        cover_crop_mode: r.get("cover_crop_mode")?,
        order_index: r.get("order_index")?,
        content: r.get("content_json")?,
        tags: r.get("tags_json")?,
        created_at: r.get("created_at")?,
        updated_at: r.get("updated_at")?,
    })
}

pub fn list(db: &Connection, user_id: i64) -> rusqlite::Result<Vec<Page>> {
    let sql = format!(
        "SELECT w.*, {} AS tags_json FROM wiki_pages w
          WHERE w.user_id = $userId ORDER BY w.order_index, w.created_at",
        Owner::WikiPage.names_json("w.page_id"),
    );
    db::list(db, &sql, named_params! { "$userId": user_id }, from_row)
}

pub fn create(db: &Connection, user_id: i64, body: &Body) -> Result {
    let id = super::new_or_client_id(body)?;
    let taken =
        db::first(db, "SELECT 1 FROM wiki_pages WHERE page_id = $id", named_params! { "$id": id }, |_| {
            Ok(())
        })?;
    if taken.is_some() {
        return Err(refuse(StatusCode::CONFLICT, "이미 사용 중인 id입니다."));
    }
    db::run(
        db,
        "INSERT INTO wiki_pages (page_id, user_id, parent_id, title, order_index)
         VALUES ($id, $userId, $parentId, $title, $orderIndex)",
        named_params! {
            "$id": id,
            "$userId": user_id,
            "$parentId": body.text("parentId"),
            "$title": body.text("title").unwrap_or("새 페이지"),
            "$orderIndex": db::now_ms(),
        },
    )?;
    Reply::created(&id)
}

/// Would making `parent_id` the parent of `page_id` close a loop?
fn creates_cycle(db: &Connection, page_id: &str, parent_id: &str) -> rusqlite::Result<bool> {
    db::first(
        db,
        "WITH RECURSIVE subtree (page_id) AS (
           SELECT $pageId
           UNION
           SELECT w.page_id FROM wiki_pages w JOIN subtree s ON w.parent_id = s.page_id
         )
         SELECT 1 FROM subtree WHERE page_id = $parentId",
        named_params! { "$pageId": page_id, "$parentId": parent_id },
        |_| Ok(()),
    )
    .map(|hit| hit.is_some())
}

/// Request field and column of what `PATCH` may change besides the tags.
const META_COLUMNS: [(&str, &str); 11] = [
    ("title", "title"),
    ("parentId", "parent_id"),
    ("projectId", "project_id"),
    ("icon", "icon"),
    ("coverUrl", "cover_url"),
    ("coverPosition", "cover_pos_y"),
    ("coverPositionX", "cover_pos_x"),
    ("coverHeight", "cover_height"),
    ("coverZoom", "cover_zoom"),
    ("coverCropMode", "cover_crop_mode"),
    ("orderIndex", "order_index"),
];

fn meta_value(field: &str, value: &Value) -> Result<Sql> {
    let text = body::text(value);
    Ok(match (field, value) {
        ("title", _) => Sql::Text(text.unwrap_or("(제목 없음)").into()),
        ("icon", _) => Sql::Text(text.unwrap_or("📄").into()),
        ("orderIndex", _) => Sql::Real(value.as_f64().unwrap_or(0.0)),
        (_, Value::Null | Value::String(_)) => text.map_or(Sql::Null, |t| Sql::Text(t.into())),
        (_, Value::Number(n)) => n.as_f64().map_or(Sql::Null, Sql::Real),
        _ => {
            let message = format!("{field} 값의 형식이 올바르지 않습니다.");
            return Err(refuse(StatusCode::BAD_REQUEST, message));
        }
    })
}

pub fn patch(db: &mut Connection, user_id: i64, id: &str, body: &Body) -> Result {
    let mut sql = "UPDATE wiki_pages SET ".to_owned();
    let mut values: Vec<Sql> = Vec::new();
    for (field, column) in META_COLUMNS {
        if let Some(value) = body.get(field) {
            sql += &format!("{column} = ?, ");
            values.push(meta_value(field, value)?);
        }
    }
    // Moving a page in the tree is not an edit: it (and the siblings it renumbers) keep their edit time.
    let edited = body.fields().keys().any(|field| field != "parentId" && field != "orderIndex");
    sql += "updated_at = COALESCE(?, updated_at) WHERE page_id = ? AND user_id = ?";
    let now = edited.then(db::now_iso);
    let mut params: Vec<&dyn ToSql> = values.iter().map(|v| v as &dyn ToSql).collect();
    params.extend([&now as &dyn ToSql, &id, &user_id]);

    let tx = db::write_tx(db)?;
    if let Some(parent_id) = body.text("parentId")
        && creates_cycle(&tx, id, parent_id)?
    {
        return Err(refuse(StatusCode::CONFLICT, "페이지를 자기 하위 페이지 아래로 옮길 수 없습니다."));
    }
    if db::run(&tx, &sql, params.as_slice())? == 0 {
        return Err(refuse(StatusCode::NOT_FOUND, "페이지를 찾을 수 없습니다."));
    }
    if let Some(names) = body.get("tags") {
        tags::set(&tx, Owner::WikiPage, id, user_id, Some(names))?;
        tags::prune(&tx, user_id)?;
    }
    tx.commit()?;
    Ok(Reply::empty())
}

/// The content and its revision snapshot commit together; snapshots beyond the newest 50 are pruned.
pub fn save_content(db: &mut Connection, user: &User, id: &str, body: &Body) -> Result {
    // Anything but a list would replace the page with nothing.
    let blocks = body
        .get("blocks")
        .filter(|blocks| blocks.is_array())
        .ok_or_else(|| refuse(StatusCode::BAD_REQUEST, "blocks 배열이 필요합니다."))?;
    let now = db::now_ms();
    let saved_at = db::iso(now);
    let tx = db::write_tx(db)?;
    ensure_found(db::run(
        &tx,
        "UPDATE wiki_pages SET content_json = $content, updated_at = $now WHERE page_id = $id AND user_id = $userId",
        named_params! {
            "$content": json!({ "time": now, "blocks": blocks, "version": "redesign-v1" }).to_string(),
            "$now": saved_at,
            "$id": id,
            "$userId": user.id,
        },
    )?)?;
    db::run(
        &tx,
        "INSERT INTO wiki_revisions (page_id, author_id, author_name, blocks_json, saved_at)
         VALUES ($id, $userId, $author, $blocks, $now)",
        named_params! {
            "$id": id, "$userId": user.id, "$author": user.display_name, "$blocks": blocks.to_string(),
            "$now": saved_at,
        },
    )?;
    db::run(
        &tx,
        "DELETE FROM wiki_revisions
          WHERE page_id = $id
            AND revision_id NOT IN (SELECT revision_id FROM wiki_revisions WHERE page_id = $id
                                     ORDER BY saved_at DESC, revision_id DESC LIMIT $kept)",
        named_params! { "$id": id, "$kept": REVISIONS_KEPT },
    )?;
    tx.commit()?;
    Ok(Reply::empty())
}

pub fn revisions(db: &Connection, user_id: i64, id: &str) -> Result {
    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct Revision {
        id: String,
        author_name: String,
        blocks: Json,
        saved_at: String,
    }
    let revisions = db::list(
        db,
        "SELECT r.revision_id, r.author_name, r.blocks_json, r.saved_at
           FROM wiki_revisions r JOIN wiki_pages w ON w.page_id = r.page_id
          WHERE r.page_id = $id AND w.user_id = $userId
          ORDER BY r.saved_at DESC, r.revision_id DESC LIMIT $kept",
        named_params! { "$id": id, "$userId": user_id, "$kept": REVISIONS_KEPT },
        |r| {
            Ok(Revision {
                id: r.get::<_, i64>(0)?.to_string(),
                author_name: r.get(1)?,
                blocks: r.get(2)?,
                saved_at: r.get(3)?,
            })
        },
    )?;
    Reply::ok(&revisions)
}

/// Child pages, tag links and revisions go with it (ON DELETE CASCADE).
pub fn delete(db: &mut Connection, user_id: i64, id: &str) -> Result {
    let tx = db::write_tx(db)?;
    ensure_found(db::run(
        &tx,
        "DELETE FROM wiki_pages WHERE page_id = $id AND user_id = $userId",
        named_params! { "$id": id, "$userId": user_id },
    )?)?;
    tags::prune(&tx, user_id)?;
    tx.commit()?;
    Ok(Reply::empty())
}
