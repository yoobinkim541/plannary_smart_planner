//! Reads the to-do list, the course list and the assignment and quiz tables out of e-Class pages.

use std::{collections::BTreeMap, sync::LazyLock};

use chrono::{Days, Months, NaiveDate};
use regex::Regex;
use scraper::{ElementRef, Html, Selector};
use url::Url;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Kind {
    Assignment,
    Quiz,
    Lecture,
    Exam,
}

impl Kind {
    pub fn name(self) -> &'static str {
        match self {
            Self::Assignment => "assignment",
            Self::Quiz => "quiz",
            Self::Lecture => "lecture",
            Self::Exam => "exam",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Item {
    pub kind: Kind,
    /// e-Class's course key.
    pub kj: String,
    pub course: Option<String>,
    pub title: String,
    pub due: Option<NaiveDate>,
    /// "HH:MM"
    pub due_time: Option<String>,
    pub url: Option<String>,
    pub note: Option<String>,
    pub submitted: bool,
    pub in_todo: bool,
}

/// Course key to name, when a page shows one.
pub type Courses = BTreeMap<String, Option<String>>;

pub fn regex(pattern: &str) -> Regex {
    Regex::new(pattern).expect("the pattern is valid")
}

pub fn select(css: &str) -> Selector {
    Selector::parse(css).expect("the selector is valid")
}

pub fn clean(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn text_of(element: ElementRef<'_>) -> String {
    clean(&element.text().collect::<Vec<_>>().join(" "))
}

fn child_text(element: ElementRef<'_>, css: &str) -> String {
    element.select(&select(css)).next().map(text_of).unwrap_or_default()
}

fn cut(text: String) -> String {
    text.chars().take(200).collect()
}

// ── Dates ───────────────────────────────────────────────────────────────────

/// The last date in the text, so that a period counts by its end, and the last time after that date.
pub fn due(text: &str, today: NaiveDate) -> Option<(NaiveDate, Option<String>)> {
    static DATE: LazyLock<Regex> = LazyLock::new(|| {
        regex(concat!(
            r"(?P<y>20\d{2})\s*[.\-/년]\s*(?P<m>\d{1,2})\s*[.\-/월]\s*(?P<d>\d{1,2})",
            r"|(?P<m2>\d{1,2})\s*월\s*(?P<d2>\d{1,2})\s*일",
            r"|~\s*(?P<m3>\d{1,2})[.\-/](?P<d3>\d{1,2})",
        ))
    });
    let (date, end) = DATE
        .captures_iter(text)
        .filter_map(|c| {
            let number = |name| c.name(name)?.as_str().parse::<u32>().ok();
            let month = number("m").or(number("m2")).or(number("m3"))?;
            let day = number("d").or(number("d2")).or(number("d3"))?;
            let date = match number("y") {
                Some(year) => NaiveDate::from_ymd_opt(year as i32, month, day)?,
                None => near(today, month, day)?,
            };
            Some((date, c.get(0)?.end()))
        })
        .last()?;
    Some((date, time(&text[end..])))
}

/// The day without a year that is at most half a year ago.
fn near(today: NaiveDate, month: u32, day: u32) -> Option<NaiveDate> {
    use chrono::Datelike;
    let oldest = today - Months::new(6);
    (oldest.year()..=oldest.year() + 1)
        .filter_map(|year| NaiveDate::from_ymd_opt(year, month, day))
        .find(|date| *date >= oldest)
}

fn time(text: &str) -> Option<String> {
    static TIME: LazyLock<Regex> =
        LazyLock::new(|| regex(r"(?i)(오전|오후|am|pm)?\s*(\d{1,2})\s*:\s*(\d{2})(?:\s*(am|pm)\b)?"));
    let c = TIME.captures_iter(text).last()?;
    let half = c.get(1).or(c.get(4)).map(|m| m.as_str().to_lowercase());
    let mut hour: u32 = c[2].parse().ok()?;
    let minute: u32 = c[3].parse().ok()?;
    match half.as_deref() {
        Some("오후" | "pm") if hour < 12 => hour += 12,
        Some("오전" | "am") if hour == 12 => hour = 0,
        _ => {}
    }
    match (hour, minute) {
        (24, 0) => Some("23:59".into()),
        (0..24, 0..60) => Some(format!("{hour:02}:{minute:02}")),
        _ => None,
    }
}

/// "D-3" is in three days, "D+1" was yesterday.
fn d_day(text: &str, today: NaiveDate) -> Option<NaiveDate> {
    static D_DAY: LazyLock<Regex> = LazyLock::new(|| regex(r"(?i)\bD\s*(?:([-+])\s*(\d{1,3})|-\s*day)"));
    let c = D_DAY.captures(text)?;
    let Some(days) = c.get(2) else { return Some(today) };
    let days = Days::new(days.as_str().parse().ok()?);
    if &c[1] == "-" { today.checked_add_days(days) } else { today.checked_sub_days(days) }
}

// ── Pages ───────────────────────────────────────────────────────────────────

fn classify(text: &str) -> Option<Kind> {
    static KINDS: LazyLock<[(Kind, Regex); 3]> = LazyLock::new(|| {
        [
            (Kind::Quiz, regex(r"(?i)quiz|퀴즈|test|시험")),
            (Kind::Assignment, regex(r"(?i)report|assign|homework|project|discuss|과제|프로젝트|토론")),
            (Kind::Lecture, regex(r"(?i)lecture|week|vod|video|contents|영상|온라인|강의")),
        ]
    });
    KINDS.iter().find(|(_, pattern)| pattern.is_match(text)).map(|(kind, _)| *kind)
}

/// The arguments of `goLecture('a', 'b', ...)`.
fn go_lecture(js: &str) -> Vec<String> {
    static CALL: LazyLock<Regex> = LazyLock::new(|| regex(r"goLecture\(([^)]*)\)"));
    static ARGUMENT: LazyLock<Regex> = LazyLock::new(|| regex(r#"'([^']*)'|"([^"]*)""#));
    let Some(call) = CALL.captures(js) else { return Vec::new() };
    ARGUMENT
        .captures_iter(&call[1])
        .map(|a| a.get(1).or(a.get(2)).map_or_else(String::new, |m| clean(m.as_str())))
        .collect()
}

fn course_key(text: &str) -> Option<String> {
    let text = text.trim();
    let ok = (1..64).contains(&text.len())
        && text.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b));
    ok.then(|| text.to_owned())
}

fn link(page: &Url, href: &str) -> Option<String> {
    let url = page.join(href).ok()?;
    (!href.is_empty() && !href.starts_with('#') && matches!(url.scheme(), "http" | "https"))
        .then(|| url.to_string())
}

/// A page that asks for the password instead of answering.
pub fn is_login_form(html: &Html) -> bool {
    html.select(&select(r#"input[name="usr_id"], input[name="usr_pwd"]"#)).next().is_some()
}

/// The entries of the to-do list.
pub fn todos(html: &Html, page: &Url, today: NaiveDate) -> Vec<Item> {
    static LABEL: LazyLock<Regex> = LazyLock::new(|| regex(r"^\[([^\]]*)\]\s*"));
    html.select(&select(".todo_wrap"))
        .filter_map(|todo| {
            let attr = |name| todo.value().attr(name).unwrap_or_default();
            let args = go_lecture(&format!("{} {}", attr("href"), attr("onclick")));
            let arg = |i: usize| args.get(i).map(String::as_str).unwrap_or_default();
            let full_title = child_text(todo, ".todo_title");
            let label = LABEL.captures(&full_title).map(|c| c[1].to_owned()).unwrap_or_default();
            let title = LABEL.replace(&full_title, "").into_owned();
            if title.is_empty() {
                return None;
            }
            let kind = [attr("data-id"), arg(1), &label, &title].into_iter().find_map(classify)?;
            let date = child_text(todo, ".todo_date");
            let (due, due_time) = match due(&date, today) {
                Some((date, time)) => (Some(date), time),
                None => (d_day(&date, today), None),
            };
            Some(Item {
                kind,
                kj: course_key(attr("data-kj")).or_else(|| course_key(arg(0))).unwrap_or_default(),
                course: Some(child_text(todo, ".todo_subjt")).filter(|c| !c.is_empty()).map(cut),
                title: cut(title),
                due,
                due_time,
                url: link(page, attr("href")),
                note: None,
                submitted: false,
                in_todo: true,
            })
        })
        .collect()
}

/// Adds the courses a page links to.
pub fn courses(html: &Html, source: &str, found: &mut Courses) {
    static KJKEY: LazyLock<Regex> = LazyLock::new(|| regex(r"(?i)[?&]KJKEY=([A-Za-z0-9._%-]+)"));
    static CALL: LazyLock<Regex> = LazyLock::new(|| regex(r"goLecture\([^)]*\)"));
    let mut add = |key: &str, name: Option<String>| {
        let Some(key) = course_key(key) else { return };
        let name = name.filter(|n| is_course_name(n)).map(cut);
        let known = found.entry(key).or_default();
        if known.is_none() {
            *known = name;
        }
    };
    for todo in html.select(&select(".todo_wrap")) {
        let args = go_lecture(todo.value().attr("href").unwrap_or_default());
        let key = todo.value().attr("data-kj").or(args.first().map(String::as_str)).unwrap_or_default();
        add(key, Some(child_text(todo, ".todo_subjt")));
    }
    for course in html.select(&select(".my_lecture_container .container_body > div")) {
        let inner = course.html();
        let args = go_lecture(&inner);
        let link = KJKEY.captures(&inner).map(|c| c[1].to_owned());
        let Some(key) = args.first().cloned().or(link) else { continue };
        let named = args.get(1).cloned().filter(|n| is_course_name(n));
        add(&key, named.or_else(|| Some(child_text(course, ".course_name, .courseName, .name, h3, h4, a"))));
    }
    for a in html.select(&select("a[href]")) {
        if let Some(c) = KJKEY.captures(a.value().attr("href").unwrap_or_default()) {
            add(&c[1], Some(text_of(a)));
        }
    }
    for call in CALL.find_iter(source) {
        let args = go_lecture(call.as_str());
        if let Some(key) = args.first() {
            add(key, args.get(1).cloned());
        }
    }
}

/// `goLecture` also passes item types such as "report" where a name could be.
fn is_course_name(text: &str) -> bool {
    (2..=80).contains(&text.chars().count())
        && !text.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
}

/// Rows of a course's assignment or quiz table.
pub fn course_table(
    html: &Html,
    page: &Url,
    kind: Kind,
    kj: &str,
    course: Option<&str>,
    today: NaiveDate,
) -> Vec<Item> {
    static DUE: LazyLock<Regex> = LazyLock::new(|| regex(r"(?i)마감|기한|기간|종료|due"));
    let (row, th, td, table_tag) = (select("tr"), select("th"), select("td"), select("table"));
    let mut items = Vec::new();
    for table in html.select(&table_tag).filter(|t| t.select(&table_tag).next().is_none()) {
        let heads: Vec<String> = table.select(&th).map(text_of).collect();
        for tr in table.select(&row) {
            let cells: Vec<ElementRef> = tr.select(&td).collect();
            if cells.len() < 2 {
                continue;
            }
            let anchor = tr.select(&select("a")).find(|a| !text_of(*a).is_empty());
            let title = anchor.map(text_of).or_else(|| {
                cells.iter().map(|c| text_of(*c)).find(|t| {
                    !t.is_empty() && !t.chars().all(|c| c.is_ascii_digit()) && due(t, today).is_none()
                })
            });
            let Some(title) = title else { continue };

            // Without a column that says so, the deadline is the latest date in the row.
            let due_column = heads.iter().position(|h| DUE.is_match(h)).and_then(|i| cells.get(i));
            let deadline = due_column.and_then(|c| due(&text_of(*c), today)).or_else(|| {
                cells.iter().filter_map(|c| due(&text_of(*c), today)).max_by_key(|(date, _)| *date)
            });
            let submitted = heads
                .iter()
                .position(|h| {
                    matches!(h.as_str(), "제출" | "제출여부" | "제출 여부" | "제출상태" | "제출 상태")
                })
                .and_then(|i| cells.get(i))
                .is_some_and(|c| says_submitted(*c));
            let (due, due_time) = deadline.map_or((None, None), |(date, time)| (Some(date), time));
            items.push(Item {
                kind,
                kj: kj.to_owned(),
                course: course.map(str::to_owned),
                title: cut(title),
                due,
                due_time,
                url: anchor.and_then(|a| link(page, a.value().attr("href")?)),
                note: None,
                submitted,
                in_todo: false,
            });
        }
    }
    items
}

/// The state is shown as text or as an icon with an alternative text.
fn says_submitted(cell: ElementRef<'_>) -> bool {
    let img = select("img");
    let icons = cell.select(&img).flat_map(|i| [i.value().attr("alt"), i.value().attr("title")]);
    let state = icons.flatten().fold(text_of(cell), |all, text| all + " " + text);
    state.contains("제출") && !state.contains("미제출")
}

// ── Merging ─────────────────────────────────────────────────────────────────

/// One entry per piece of work with a key that stays the same between syncs. The same assignment is on the to-do list
/// and in its course's table; the key leaves the deadline out, so moving a deadline moves the task.
pub fn merge(tables: Vec<Item>, todos: Vec<Item>) -> Vec<(String, Item)> {
    let same = |a: &Item, b: &Item| a.kind == b.kind && a.kj == b.kj && a.title == b.title;
    let mut items = tables;
    for todo in todos {
        let twin = items.iter_mut().find(|i| {
            !i.in_todo && same(i, &todo) && (i.due == todo.due || i.due.is_none() || todo.due.is_none())
        });
        match twin {
            Some(item) => {
                item.in_todo = true;
                item.due = item.due.or(todo.due);
                item.due_time = item.due_time.take().or(todo.due_time);
                item.url = item.url.take().or(todo.url);
                item.course = item.course.take().or(todo.course);
            }
            None => items.push(todo),
        }
    }
    items.sort_by_key(|i| (i.due.is_none(), i.due));
    let mut keyed: BTreeMap<String, Item> = BTreeMap::new();
    for item in items {
        let course = if item.kj.is_empty() { item.course.as_deref().unwrap_or_default() } else { &item.kj };
        // An estimated exam date turns into a stated one without becoming another exam.
        let title = item.title.trim_start_matches(super::syllabus::ESTIMATED);
        let mut key = format!("{}:{course}:{title}", item.kind.name());
        if keyed.contains_key(&key) {
            key += &item.due.map_or_else(String::new, |d| format!(":{d}"));
        }
        keyed.entry(key).or_insert(item);
    }
    keyed.into_iter().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(text: &str) -> NaiveDate {
        text.parse().unwrap()
    }

    fn page() -> Url {
        Url::parse("https://eclass.example/ilos/mp/todo_list.acl").unwrap()
    }

    #[test]
    fn deadlines_are_the_end_of_a_period_and_years_are_filled_in() {
        let today = day("2026-12-22");
        let check = |text: &str| due(text, today).map(|(d, t)| (d.to_string(), t.unwrap_or_default()));
        let is = |date: &str, time: &str| Some((date.to_owned(), time.to_owned()));
        assert_eq!(check("제출 기한: 2026년 09월 22일 오후 11:30"), is("2026-09-22", "23:30"));
        assert_eq!(check("2026.09.01 오전 12:00 ~ 2026.09.22 오후 11:59"), is("2026-09-22", "23:59"));
        assert_eq!(check("2026-12-01 09:00 ~ 2026-12-24"), is("2026-12-24", ""));
        assert_eq!(check("2026.12.01 ~ 12.24 24:00"), is("2026-12-24", "23:59"));
        assert_eq!(check("12월 28일"), is("2026-12-28", ""));
        assert_eq!(check("1월 4일 오전 12:05"), is("2027-01-04", "00:05"));
        assert_eq!(check("2026-02-30"), None);
        assert_eq!(check("100점"), None);
        assert_eq!(d_day("D-3", today), Some(day("2026-12-25")));
        assert_eq!(d_day("D + 2", today), Some(day("2026-12-20")));
        assert_eq!(d_day("D-Day", today), Some(today));
    }

    #[test]
    fn the_todo_list_gives_items_and_course_names() {
        let source = r##"
          <a class="todo_wrap" data-id="report" data-kj="A1" href="javascript:goLecture('A1','report','77')">
            <div class="todo_title">[과제] 1주차 강의 요약</div><div class="todo_subjt">운영체제(12345-6789)</div>
            <div class="todo_sub_wrap"><span class="todo_date">D-2 2026년 12월 24일 오후 11:59</span></div></a>
          <a class="todo_wrap" href="javascript:goLecture('B2','lecture_weeks','5')">
            <div class="todo_title">[영상] 과제 안내</div><div class="todo_date">D-1</div></a>
          <a class="todo_wrap" data-id="notice"><div class="todo_title">공지</div></a>
          <a href="/ilos/x.acl?KJKEY=C3">자료구조</a>"##;
        let html = Html::parse_document(source);
        let items = todos(&html, &page(), day("2026-12-22"));
        assert_eq!(items.len(), 2);
        assert_eq!(
            (items[0].kind, items[0].kj.as_str(), items[0].title.as_str()),
            (Kind::Assignment, "A1", "1주차 강의 요약")
        );
        assert_eq!(
            (items[0].due, items[0].due_time.as_deref(), &items[0].url),
            (Some(day("2026-12-24")), Some("23:59"), &None)
        );
        assert_eq!((items[1].kind, items[1].due), (Kind::Lecture, Some(day("2026-12-23"))));

        let mut found = Courses::new();
        courses(&html, source, &mut found);
        let found: Vec<_> = found.iter().map(|(k, n)| (k.as_str(), n.as_deref())).collect();
        assert_eq!(found, [("A1", Some("운영체제(12345-6789)")), ("B2", None), ("C3", Some("자료구조"))]);
    }

    #[test]
    fn tables_use_the_deadline_column_and_the_submission_state() {
        let html = Html::parse_document(
            r#"<table><tr><th>번호</th><th>제목</th><th>제출</th><th>마감일</th><th>등록일</th></tr>
            <tr><td>2</td><td><a href="/ilos/view.acl?id=2">보고서 2</a></td><td><img alt="미제출"></td><td>2026.12.30 오후 6:00</td><td>2026.12.31</td></tr>
            <tr><td>1</td><td><a href="javascript:void(0)">보고서 1</a></td><td><img alt="제출"></td><td>2026.12.28</td><td>2026.12.01</td></tr>
            <tr><td colspan="5">조회할 자료가 없습니다</td></tr></table>"#,
        );
        let items = course_table(&html, &page(), Kind::Assignment, "A1", Some("운영체제"), day("2026-12-22"));
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].title, "보고서 2");
        assert_eq!((items[0].due, items[0].due_time.as_deref()), (Some(day("2026-12-30")), Some("18:00")));
        assert_eq!(items[0].url.as_deref(), Some("https://eclass.example/ilos/view.acl?id=2"));
        assert!(!items[0].submitted);
        assert!(items[1].submitted && items[1].url.is_none());
    }

    #[test]
    fn an_assignment_on_both_pages_is_one_item_and_equal_titles_stay_apart() {
        let item = |due: &str, in_todo| Item {
            kind: Kind::Assignment,
            kj: "A1".into(),
            course: None,
            title: "과제".into(),
            due: Some(day(due)),
            due_time: None,
            url: None,
            note: None,
            submitted: false,
            in_todo,
        };
        let merged =
            merge(vec![item("2026-12-30", false), item("2026-12-24", false)], vec![item("2026-12-30", true)]);
        let seen: Vec<_> = merged.iter().map(|(k, i)| (k.as_str(), i.in_todo)).collect();
        assert_eq!(seen, [("assignment:A1:과제", false), ("assignment:A1:과제:2026-12-30", true)]);
    }
}
