//! Finds exam and quiz dates in the weekly table of a course's syllabus.

use std::sync::LazyLock;

use chrono::{Datelike, Days, NaiveDate};
use regex::Regex;
use scraper::Html;
use url::Url;

use super::parse::{Item, Kind, due, regex, select, text_of};

const WEEKS: u32 = 18;
pub const ESTIMATED: &str = "[예상] ";

/// Monday of the first week. Korean semesters start on March 2 and September 1, or the working day after.
fn semester_start(today: NaiveDate) -> NaiveDate {
    let (year, month, day) = match today.month() {
        1 | 2 => (today.year() - 1, 9, 1),
        3..=8 => (today.year(), 3, 2),
        _ => (today.year(), 9, 1),
    };
    let first = NaiveDate::from_ymd_opt(year, month, day).expect("both days exist every year");
    match first.weekday().number_from_monday() {
        weekday @ 1..=5 => first - Days::new(u64::from(weekday - 1)),
        weekday => first + Days::new(u64::from(8 - weekday)),
    }
}

/// Whether the page holds a syllabus rather than an error or a course's front page.
pub fn is_syllabus(html: &Html) -> bool {
    html.select(&select("#plan_view_form")).next().is_some()
}

pub fn exams(html: &Html, page: &Url, kj: &str, course: Option<&str>, today: NaiveDate) -> Vec<Item> {
    static LABELS: LazyLock<[(&str, Kind, Regex); 3]> = LazyLock::new(|| {
        [
            ("중간고사", Kind::Exam, regex(r"(?i)중간\s*(고사|시험)|mid-?\s*term")),
            ("기말고사", Kind::Exam, regex(r"(?i)기말\s*(고사|시험)|final\s*exam")),
            ("퀴즈", Kind::Quiz, regex(r"(?i)퀴즈|quiz")),
        ]
    });
    static WEEK: LazyLock<Regex> =
        LazyLock::new(|| regex(r"(?i)^(\d{1,2})\s*(?:주차?)?$|(\d{1,2})\s*주차|week\s*(\d{1,2})"));
    let start = semester_start(today);
    let end = start + Days::new(u64::from(WEEKS) * 7);
    let (td, table) = (select("td, th"), select("table"));
    let mut items: Vec<Item> = Vec::new();
    for row in html.select(&select("#plan_view_form tr")).filter(|r| r.select(&table).next().is_none()) {
        let cells: Vec<String> = row.select(&td).map(text_of).collect();
        let text = cells.join(" ");
        for (label, kind, pattern) in LABELS.iter() {
            // The first mention of an exam is the exam; later rows talk about its results.
            if !pattern.is_match(&text)
                || (*kind == Kind::Exam && items.iter().any(|i| i.title.contains(label)))
            {
                continue;
            }
            let week = cells
                .iter()
                .find_map(|c| WEEK.captures(c))
                .and_then(|c| c.iter().skip(1).flatten().next()?.as_str().parse::<u32>().ok())
                .filter(|week| (1..=WEEKS).contains(week));
            let stated = cells.iter().find_map(|c| due(c, today)).map(|(date, _)| date);
            let guessed = || week.map(|w| start + Days::new(u64::from(w - 1) * 7));
            let Some(date) = stated.or_else(guessed).filter(|d| (start..=end).contains(d)) else { continue };
            let course_name = course.unwrap_or("e-Class");
            items.push(Item {
                kind: *kind,
                kj: kj.to_owned(),
                course: course.map(str::to_owned),
                title: format!("{}{label} - {course_name}", if stated.is_some() { "" } else { ESTIMATED }),
                due: Some(date),
                due_time: None,
                url: Some(page.to_string()),
                note: stated
                    .is_none()
                    .then(|| format!("강의계획서 {}주차 기준으로 추정한 날짜", week.unwrap_or_default())),
                submitted: false,
                in_todo: false,
            });
        }
    }
    items
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semesters_start_on_the_monday_of_the_first_week() {
        for (today, monday) in [
            ("2026-12-22", "2026-08-31"),
            ("2027-01-10", "2026-08-31"),
            ("2026-04-01", "2026-03-02"),
            ("2025-05-01", "2025-03-03"),
        ] {
            assert_eq!(semester_start(today.parse().unwrap()).to_string(), monday);
        }
    }

    #[test]
    fn exams_come_from_a_stated_date_or_the_week() {
        let html = Html::parse_document(
            r#"<div id="plan_view_form">
            <table><tr><td>중간고사</td><td>30%</td></tr></table>
            <table><tr><td>주차</td><td>내용</td></tr>
            <tr><td>8주차</td><td>중간고사</td></tr><tr><td>9</td><td>중간고사 풀이, 퀴즈</td></tr>
            <tr><td>16</td><td>2026.12.17 기말고사</td></tr></table></div>"#,
        );
        let page = Url::parse("https://eclass.example/plan").unwrap();
        let found = exams(&html, &page, "A1", Some("운영체제"), "2026-10-01".parse().unwrap());
        let found: Vec<_> = found.iter().map(|i| (i.title.as_str(), i.due.unwrap().to_string())).collect();
        let expected = [
            ("[예상] 중간고사 - 운영체제", "2026-10-19"),
            ("[예상] 퀴즈 - 운영체제", "2026-10-26"),
            ("기말고사 - 운영체제", "2026-12-17"),
        ];
        assert_eq!(found, expected.map(|(title, date)| (title, date.to_owned())));
    }
}
