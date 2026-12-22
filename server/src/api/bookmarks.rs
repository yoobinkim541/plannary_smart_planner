use std::borrow::Cow;

use axum::http::StatusCode;
use rusqlite::{Connection, named_params};
use serde::Serialize;
use url::Url;

use super::{Result, ensure_found};
use crate::{
    body::Body,
    db::{self, Json},
    http::{Reply, refuse},
    tags::{self, Owner},
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bookmark {
    id: String,
    url: String,
    title: Option<String>,
    tags: Json,
    created_at: String,
}

pub fn list(db: &Connection, user_id: i64) -> rusqlite::Result<Vec<Bookmark>> {
    let sql = format!(
        "SELECT b.*, {} AS tags_json FROM bookmarks b WHERE b.user_id = $userId ORDER BY b.created_at DESC",
        Owner::Bookmark.names_json("b.bookmark_id"),
    );
    db::list(db, &sql, named_params! { "$userId": user_id }, |r| {
        Ok(Bookmark {
            id: r.get("bookmark_id")?,
            url: r.get("url")?,
            title: r.get("title")?,
            tags: r.get("tags_json")?,
            created_at: r.get("created_at")?,
        })
    })
}

/// The address with a scheme, and the first label of its host ("sqlite" for www.sqlite.org) as a stand-in title.
fn parse_url(input: &str) -> Option<(Cow<'_, str>, String)> {
    let lower = input.get(..8).unwrap_or(input).to_ascii_lowercase();
    let url = if lower.starts_with("http://") || lower.starts_with("https://") {
        Cow::Borrowed(input)
    } else {
        Cow::Owned(format!("https://{input}"))
    };
    let parsed = Url::parse(&url).ok()?;
    let host = parsed.host_str()?;
    let label = host.strip_prefix("www.").unwrap_or(host).split('.').next()?.to_owned();
    Some((url, label))
}

pub fn create(db: &mut Connection, user_id: i64, body: &Body) -> Result {
    let input = body.text("url").ok_or_else(|| refuse(StatusCode::BAD_REQUEST, "URL을 입력해 주세요."))?;
    let (url, label) =
        parse_url(input.trim()).ok_or_else(|| refuse(StatusCode::BAD_REQUEST, "올바른 URL이 아닙니다."))?;
    let id = db::new_id();
    let tx = db::write_tx(db)?;
    db::run(
        &tx,
        "INSERT INTO bookmarks (bookmark_id, user_id, url, title) VALUES ($id, $userId, $url, $title)",
        named_params! {
            "$id": id, "$userId": user_id, "$url": url, "$title": body.text("title").unwrap_or(&label),
        },
    )?;
    tags::set(&tx, Owner::Bookmark, &id, user_id, body.get("tags"))?;
    tx.commit()?;
    Reply::created(&id)
}

pub fn patch(db: &mut Connection, user_id: i64, id: &str, body: &Body) -> Result {
    let tx = db::write_tx(db)?;
    let changed = db::run(
        &tx,
        "UPDATE bookmarks SET title = CASE WHEN $setTitle THEN $title ELSE title END
          WHERE bookmark_id = $id AND user_id = $userId",
        named_params! {
            "$setTitle": body.get("title").is_some(), "$title": body.text("title"), "$id": id, "$userId": user_id,
        },
    )?;
    if changed == 0 {
        return Err(refuse(StatusCode::NOT_FOUND, "북마크를 찾을 수 없습니다."));
    }
    if let Some(names) = body.get("tags") {
        tags::set(&tx, Owner::Bookmark, id, user_id, Some(names))?;
        tags::prune(&tx, user_id)?;
    }
    tx.commit()?;
    Ok(Reply::empty())
}

pub fn delete(db: &mut Connection, user_id: i64, id: &str) -> Result {
    let tx = db::write_tx(db)?;
    ensure_found(db::run(
        &tx,
        "DELETE FROM bookmarks WHERE bookmark_id = $id AND user_id = $userId",
        named_params! { "$id": id, "$userId": user_id },
    )?)?;
    tags::prune(&tx, user_id)?;
    tx.commit()?;
    Ok(Reply::empty())
}

#[cfg(test)]
mod tests {
    use super::parse_url;

    #[test]
    fn urls_get_a_scheme_and_a_title() {
        let parsed = |input| parse_url(input).map(|(url, title)| (url.into_owned(), title));
        assert_eq!(parsed("sqlite.org"), Some(("https://sqlite.org".into(), "sqlite".into())));
        assert_eq!(
            parsed("HTTP://www.example.com/a"),
            Some(("HTTP://www.example.com/a".into(), "example".into()))
        );
        assert_eq!(parsed("한글.kr").map(|p| p.0), Some("https://한글.kr".into()));
        assert_eq!(parsed("not a url"), None);
    }
}
