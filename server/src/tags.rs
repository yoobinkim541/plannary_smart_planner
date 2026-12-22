//! Tags are shared by bookmarks and wiki pages of one user.

use rusqlite::{Connection, named_params};
use serde_json::Value;

use crate::db::run;

#[derive(Clone, Copy)]
pub enum Owner {
    Bookmark,
    WikiPage,
}

impl Owner {
    /// Link table and its key column.
    const fn table(self) -> (&'static str, &'static str) {
        match self {
            Self::Bookmark => ("bookmark_tags", "bookmark_id"),
            Self::WikiPage => ("wiki_page_tags", "page_id"),
        }
    }

    /// SQL expression: the tag names of the row whose id is `outer_key`, as a JSON array in link order.
    pub fn names_json(self, outer_key: &str) -> String {
        let (table, key) = self.table();
        format!(
            "(SELECT json_group_array(name)
                FROM (SELECT g.name FROM {table} l JOIN tags g ON g.tag_id = l.tag_id
                       WHERE l.{key} = {outer_key} ORDER BY l.position))"
        )
    }
}

/// Links the names, creating missing tags, in the given order.
pub fn link(
    db: &Connection,
    owner: Owner,
    owner_id: &str,
    user_id: i64,
    names: &[&str],
) -> rusqlite::Result<()> {
    let (table, key) = owner.table();
    let link = format!(
        "INSERT INTO {table} ({key}, tag_id, position)
         SELECT $ownerId, tag_id, $position FROM tags WHERE user_id = $userId AND name = $name"
    );
    for (position, name) in (0_i64..).zip(names) {
        run(
            db,
            "INSERT INTO tags (user_id, name) VALUES ($userId, $name) ON CONFLICT (user_id, name) DO NOTHING",
            named_params! { "$userId": user_id, "$name": name },
        )?;
        run(
            db,
            &link,
            named_params! { "$ownerId": owner_id, "$position": position, "$userId": user_id, "$name": name },
        )?;
    }
    Ok(())
}

/// Replaces the tags of a row with the usable names in a request value.
pub fn set(
    db: &Connection,
    owner: Owner,
    owner_id: &str,
    user_id: i64,
    names: Option<&Value>,
) -> rusqlite::Result<()> {
    let mut clean: Vec<&str> = Vec::new();
    for name in names.and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str) {
        let name = name.trim();
        if !name.is_empty() && !clean.contains(&name) {
            clean.push(name);
        }
    }
    let (table, key) = owner.table();
    let unlink = format!("DELETE FROM {table} WHERE {key} = $ownerId");
    run(db, &unlink, named_params! { "$ownerId": owner_id })?;
    link(db, owner, owner_id, user_id, &clean)
}

/// Drops the user's tags that nothing points at.
pub fn prune(db: &Connection, user_id: i64) -> rusqlite::Result<usize> {
    run(
        db,
        "DELETE FROM tags WHERE user_id = $userId
            AND NOT EXISTS (SELECT 1 FROM bookmark_tags b WHERE b.tag_id = tags.tag_id)
            AND NOT EXISTS (SELECT 1 FROM wiki_page_tags w WHERE w.tag_id = tags.tag_id)",
        named_params! { "$userId": user_id },
    )
}
