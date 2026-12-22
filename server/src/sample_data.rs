//! Example workspace (projects, tasks, notes, bookmarks, wiki) for the demo account and for guest accounts.
//! Call it inside a transaction. Dates are relative to now, so "today" always has something due.

use rusqlite::{Connection, named_params};
use serde_json::{Value, json};

use crate::{
    db::{DAY_MS, iso, new_id, now_ms, run},
    tags,
};

#[derive(Default)]
struct Task<'a> {
    title: &'a str,
    project: Option<&'a str>,
    /// Days from today.
    due: Option<i64>,
    time: Option<&'a str>,
    priority: &'a str,
    done: bool,
    archived: bool,
    memo: Option<&'a str>,
    reminders: &'a [i64],
}

const HOUR_MS: i64 = 3_600_000;

pub fn insert(db: &Connection, user_id: i64, author: &str) -> rusqlite::Result<()> {
    let now = now_ms();
    // "Today" is the date in Korea, where the visitors are; the UTC date is yesterday until 9 in the morning.
    let day = |offset: i64| iso(now + 9 * HOUR_MS + offset * DAY_MS)[..10].to_owned();
    // Lists sort by creation time, so rows written in the same millisecond need different ones.
    let created = |days_ago: i64, order: i64| iso(now - days_ago * DAY_MS + order * 1000);

    let project = |order: i64, name: &str, color: &str, icon: &str| {
        let id = new_id();
        run(
            db,
            "INSERT INTO projects (project_id, user_id, name, color, icon, created_at)
             VALUES ($id, $userId, $name, $color, $icon, $createdAt)",
            named_params! {
                "$id": id, "$userId": user_id, "$name": name, "$color": color, "$icon": icon,
                "$createdAt": created(20, order),
            },
        )?;
        Ok::<_, rusqlite::Error>(id)
    };
    let database = project(0, "데이터베이스 텀프로젝트", "#2563eb", "🗄️")?;
    let algorithms = project(1, "알고리즘 과제", "#10b981", "🧮")?;
    let life = project(2, "생활", "#f59e0b", "🏠")?;
    let (database, algorithms, life) = (Some(&*database), Some(&*algorithms), Some(&*life));

    #[rustfmt::skip]
    let tasks = [
        Task { title: "ER 다이어그램 그리기", project: database, due: Some(-2), priority: "high", done: true, ..Task::default() },
        Task { title: "schema.sql 작성", project: database, due: Some(-1), priority: "high", done: true, ..Task::default() },
        Task { title: "REST API 구현", project: database, due: Some(0), time: Some("18:00"), priority: "high", done: true, ..Task::default() },
        Task { title: "대표 SQL 쿼리 실행 결과 캡처", project: database, due: Some(1), priority: "medium", reminders: &[60], ..Task::default() },
        Task { title: "보고서 6쪽 작성", project: database, due: Some(5), priority: "high", reminders: &[1440, 60],
               memo: Some("- [x] Abstract\n- [ ] Design\n- [ ] Evaluation"), ..Task::default() },
        Task { title: "발표 슬라이드", project: database, due: Some(6), priority: "medium", ..Task::default() },
        Task { title: "동적 계획법 문제 풀이", project: algorithms, due: Some(2), priority: "medium", ..Task::default() },
        Task { title: "근사 알고리즘 정리", project: algorithms, due: Some(4), priority: "low", done: true, ..Task::default() },
        Task { title: "지난 학기 과제 정리", project: algorithms, priority: "low", done: true, archived: true, ..Task::default() },
        Task { title: "장보기", project: life, due: Some(0), priority: "low", ..Task::default() },
        Task { title: "운동 30분", due: Some(0), time: Some("07:30"), priority: "medium", reminders: &[10], ..Task::default() },
        Task { title: "도서관 책 반납", due: Some(3), priority: "medium", ..Task::default() },
    ];
    let yesterday = iso(now - DAY_MS);
    for (order, task) in (0i64..).zip(&tasks) {
        let id = new_id();
        let completed_at = task.done.then_some(&*yesterday);
        run(
            db,
            "INSERT INTO tasks (task_id, user_id, project_id, title, memo, due_date, due_time, priority, completed,
                                completed_at, completed_date, archived, order_index, created_at)
             VALUES ($id, $userId, $projectId, $title, $memo, $due, $time, $priority, $done, $completedAt,
                     $completedDate, $archived, $order, $createdAt)",
            named_params! {
                "$id": id, "$userId": user_id, "$projectId": task.project, "$title": task.title, "$memo": task.memo,
                "$due": task.due.map(day), "$time": task.time, "$priority": task.priority, "$done": task.done,
                "$completedAt": completed_at, "$completedDate": task.done.then(|| day(-1)),
                "$archived": task.archived, "$order": order,
                "$createdAt": iso(now - 10 * DAY_MS + (order + 1) * DAY_MS * 3 / 10),
            },
        )?;
        for minutes in task.reminders {
            run(
                db,
                "INSERT INTO task_reminders (task_id, minutes_before) VALUES ($id, $minutes)",
                named_params! { "$id": id, "$minutes": minutes },
            )?;
        }
    }

    let notes = [
        ("인덱스는 WHERE와 ORDER BY에 같이 쓰이는 컬럼 순서대로", "yellow", 60, 60),
        ("ON DELETE SET NULL vs CASCADE 차이 보고서에 넣기", "blue", 300, 80),
        ("EXPLAIN QUERY PLAN 캡처 잊지 말기", "pink", 540, 70),
    ];
    for (order, (text, color, x, y)) in (0..).zip(notes) {
        run(
            db,
            "INSERT INTO notes (note_id, user_id, text, color, x, y, created_at)
             VALUES ($id, $userId, $text, $color, $x, $y, $createdAt)",
            named_params! {
                "$id": new_id(), "$userId": user_id, "$text": text, "$color": color, "$x": x, "$y": y,
                "$createdAt": created(3, order),
            },
        )?;
    }

    let bookmarks = [
        ("https://www.sqlite.org/lang.html", "SQLite SQL", &["db", "docs"][..]),
        ("https://www.sqlite.org/eqp.html", "EXPLAIN QUERY PLAN", &["db", "docs"]),
        ("https://doc.rust-lang.org/book/", "The Rust Programming Language", &["backend"]),
    ];
    for (order, (url, title, names)) in (0..).zip(bookmarks) {
        let id = new_id();
        run(
            db,
            "INSERT INTO bookmarks (bookmark_id, user_id, url, title, created_at)
             VALUES ($id, $userId, $url, $title, $createdAt)",
            named_params! {
                "$id": id, "$userId": user_id, "$url": url, "$title": title, "$createdAt": created(3, order),
            },
        )?;
        tags::link(db, tags::Owner::Bookmark, &id, user_id, names)?;
    }

    let mut order = tasks.len() as i64;
    let mut page = |title: &str,
                    icon: &str,
                    parent: Option<&str>,
                    project: Option<&str>,
                    names: &[&str],
                    blocks: Value| {
        let id = new_id();
        run(
            db,
            "INSERT INTO wiki_pages (page_id, user_id, parent_id, project_id, title, icon, order_index, content_json)
             VALUES ($id, $userId, $parentId, $projectId, $title, $icon, $order, $content)",
            named_params! {
                "$id": id, "$userId": user_id, "$parentId": parent, "$projectId": project, "$title": title,
                "$icon": icon, "$order": order,
                "$content": json!({ "time": now, "blocks": blocks, "version": "redesign-v1" }).to_string(),
            },
        )?;
        order += 1;
        tags::link(db, tags::Owner::WikiPage, &id, user_id, names)?;
        run(
            db,
            "INSERT INTO wiki_revisions (page_id, author_id, author_name, blocks_json, saved_at)
             VALUES ($id, $userId, $author, $blocks, $savedAt)",
            named_params! {
                "$id": id, "$userId": user_id, "$author": author, "$blocks": blocks.to_string(),
                "$savedAt": iso(now - 2 * DAY_MS),
            },
        )?;
        Ok::<_, rusqlite::Error>(id)
    };
    let p = |text: &str| json!({ "type": "paragraph", "data": { "text": text } });
    let h = |text: &str, level: u8| json!({ "type": "header", "data": { "text": text, "level": level } });
    let root = page(
        "데이터베이스",
        "🗄️",
        None,
        database,
        &["db"],
        json!([h("데이터베이스 수업 노트", 1), p("정규화, 트랜잭션, 인덱스 정리")]),
    )?;
    page(
        "정규화",
        "📐",
        Some(&root),
        None,
        &["db"],
        json!([h("1NF ~ BCNF", 2), p("반복 그룹 제거 → 부분 종속 제거 → 이행 종속 제거")]),
    )?;
    let transactions = page(
        "트랜잭션",
        "🔒",
        Some(&root),
        None,
        &["db"],
        json!([h("ACID", 2), p("SQLite는 BEGIN IMMEDIATE로 쓰기 잠금을 먼저 잡는다")]),
    )?;
    page("WAL 모드", "📝", Some(&transactions), None, &[], json!([p("읽기와 쓰기가 서로 막지 않는다")]))?;
    page(
        "주간 회고",
        "📓",
        None,
        None,
        &[],
        json!([h("이번 주", 2), p("Firestore에서 SQLite로 옮기는 작업을 끝냈다.")]),
    )?;
    Ok(())
}
