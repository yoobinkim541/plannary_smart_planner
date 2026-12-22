//! Signs in to the school's e-Class and collects its pages. Everything stays on the configured origin, so the
//! password and the session cookie cannot be sent elsewhere.

use std::{
    collections::BTreeMap,
    fmt,
    sync::LazyLock,
    time::{Duration, Instant},
};

use chrono::NaiveDate;
use regex::Regex;
use scraper::Html;
use ureq::{Agent, http::StatusCode};
use url::{Url, form_urlencoded};

use super::{
    parse::{self, Courses, Item, Kind, regex, select},
    syllabus,
};

const PAGE_LIMIT: u64 = 4 * 1024 * 1024;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
/// Signing in happens while the user waits, and Cloudflare gives up after 100 seconds.
const LOGIN_TIME: Duration = Duration::from_secs(50);
const COLLECT_TIME: Duration = Duration::from_secs(240);
const MAX_COURSES: usize = 15;

const MAIN: &str = "/ilos/main/main_form.acl";
const TODO_LISTS: [&str; 3] =
    ["/ilos/mp/todo_list_form.acl", "/ilos/mp/todo_list.acl", "/ilos/main/todo_list.acl"];
const COURSE_TABLES: [(Kind, &str); 2] = [
    (Kind::Assignment, "/ilos/st/course/reportList_form.acl"),
    (Kind::Quiz, "/ilos/st/course/quizList_form.acl"),
];
const SYLLABI: [&str; 3] = [
    "/ilos/st/course/lecture_plan_form.acl",
    "/ilos/st/course/lecture_plan_view_form.acl",
    "/ilos/st/course/lecture_plan_pdf_form.acl",
];
const COURSE_FRONT: &str = "/ilos/st/course/submain_form.acl";

#[derive(Debug)]
pub enum Error {
    /// The school refused the id or password.
    Rejected,
    /// No usable answer: down, blocked, too slow or an HTTP error.
    Unreachable(String),
    /// An answer this module does not understand.
    Unreadable(&'static str),
}

/// For the server's log.
impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Rejected => f.write_str("the school refused the password"),
            Self::Unreachable(cause) => write!(f, "no answer: {cause}"),
            Self::Unreadable(what) => write!(f, "not understood: {what}"),
        }
    }
}

pub struct Collected {
    pub items: Vec<(String, Item)>,
    pub courses: usize,
    /// The to-do list was found, so an item missing from it is really gone.
    pub todo_seen: bool,
}

struct Page {
    url: Url,
    source: String,
}

impl Page {
    fn html(&self) -> Html {
        Html::parse_document(&self.source)
    }
}

pub struct Session {
    base: Url,
    agent: Agent,
    cookies: BTreeMap<String, String>,
    deadline: Instant,
}

impl Session {
    pub fn login(base: &Url, username: &str, password: &str) -> Result<Self, Error> {
        let agent = Agent::config_builder()
            .http_status_as_error(false)
            .max_redirects(0)
            .max_redirects_will_error(false)
            .timeout_global(Some(REQUEST_TIMEOUT))
            .user_agent("PlanaryEclassSync/3.0")
            .build()
            .into();
        let deadline = Instant::now() + LOGIN_TIME;
        let mut session = Self { base: base.clone(), agent, cookies: BTreeMap::new(), deadline };

        let front = session.get("/ilos/index.acl")?;
        let (action, mut fields) = login_form(&front.html());
        fields.retain(|(name, _)| name != "usr_id" && name != "usr_pwd");
        fields.push(("usr_id".into(), username.into()));
        fields.push(("usr_pwd".into(), password.into()));
        let action = front.url.join(&action).map_err(|_| Error::Unreadable("로그인 주소"))?;
        session.request(action, Some(&fields))?;

        // The answer to the form differs between versions of e-Class; the main page tells for certain.
        let main = session.get(MAIN)?;
        let html = main.html();
        if parse::is_login_form(&html) {
            return Err(Error::Rejected);
        }
        static SIGNED_IN: LazyLock<Regex> =
            LazyLock::new(|| regex(r"(?i)logout|로그아웃|my_lecture_container|goLecture\(|todo_wrap"));
        if !SIGNED_IN.is_match(&main.source) {
            return Err(Error::Unreadable("로그인 결과"));
        }
        Ok(session)
    }

    pub fn collect(&mut self, today: NaiveDate, with_syllabi: bool) -> Result<Collected, Error> {
        self.deadline = Instant::now() + COLLECT_TIME;
        let main = self.get(MAIN)?;
        let mut courses = Courses::new();
        parse::courses(&main.html(), &main.source, &mut courses);

        let mut todos = parse::todos(&main.html(), &main.url, today);
        let mut paths = todo_paths(&main.source);
        paths.extend(TODO_LISTS.map(str::to_owned));
        // The page may answer a plain visit with an empty frame that a script fills with a POST.
        'search: for path in paths {
            for form in [None, Some(&[][..])] {
                if !todos.is_empty() {
                    break 'search;
                }
                let Ok(url) = self.base.join(&path) else { continue };
                let Some(page) = optional(self.request(url, form))? else { continue };
                parse::courses(&page.html(), &page.source, &mut courses);
                todos = parse::todos(&page.html(), &page.url, today);
            }
        }
        if courses.is_empty() && todos.is_empty() {
            return Err(Error::Unreadable("강의와 할 일 목록"));
        }

        let mut tables = Vec::new();
        for (kj, name) in courses.iter().take(MAX_COURSES) {
            for (kind, path) in COURSE_TABLES {
                let Some(page) = optional(self.get_course(path, kj))? else { continue };
                let found = parse::course_table(&page.html(), &page.url, kind, kj, name.as_deref(), today);
                tables.extend(found);
            }
            if with_syllabi {
                tables.extend(self.exams(kj, name.as_deref(), today)?);
            }
        }
        Ok(Collected {
            todo_seen: !todos.is_empty(),
            items: parse::merge(tables, todos),
            courses: courses.len(),
        })
    }

    /// Tries the addresses a syllabus may have until one holds it.
    fn exams(&mut self, kj: &str, course: Option<&str>, today: NaiveDate) -> Result<Vec<Item>, Error> {
        let front = optional(self.get_course(COURSE_FRONT, kj))?;
        let linked = front.iter().flat_map(syllabus_links);
        let mut urls: Vec<Url> = linked.collect();
        urls.extend(SYLLABI.iter().filter_map(|path| self.course_url(path, kj)));
        for url in urls {
            let Some(page) = optional(self.request(url, None))? else { continue };
            let html = page.html();
            if syllabus::is_syllabus(&html) {
                return Ok(syllabus::exams(&html, &page.url, kj, course, today));
            }
        }
        Ok(Vec::new())
    }

    fn course_url(&self, path: &str, kj: &str) -> Option<Url> {
        let mut url = self.base.join(path).ok()?;
        url.query_pairs_mut().append_pair("KJKEY", kj);
        Some(url)
    }

    fn get(&mut self, path: &str) -> Result<Page, Error> {
        let url = self.base.join(path).map_err(|_| Error::Unreadable("주소"))?;
        self.request(url, None)
    }

    fn get_course(&mut self, path: &str, kj: &str) -> Result<Page, Error> {
        let url = self.course_url(path, kj).ok_or(Error::Unreadable("주소"))?;
        self.request(url, None)
    }

    /// GET, or POST when a form is given. Follows redirects itself to keep the cookies and stay on the origin.
    fn request(&mut self, mut url: Url, form: Option<&[(String, String)]>) -> Result<Page, Error> {
        let mut body =
            form.map(|fields| form_urlencoded::Serializer::new(String::new()).extend_pairs(fields).finish());
        for _ in 0..6 {
            // Behind a TLS proxy a server may name itself with http.
            if url.scheme() == "http" && self.base.scheme() == "https" && url.host() == self.base.host() {
                let _ = url.set_scheme("https");
            }
            if url.origin() != self.base.origin() {
                return Err(Error::Unreadable("다른 사이트로 이동하는 응답"));
            }
            if Instant::now() > self.deadline {
                return Err(Error::Unreachable("too slow".into()));
            }
            let cookies: Vec<String> = self.cookies.iter().map(|(k, v)| format!("{k}={v}")).collect();
            let cookies = cookies.join("; ");
            let sent = match &body {
                None => self.agent.get(url.as_str()).header("Cookie", &cookies).call(),
                Some(body) => self
                    .agent
                    .post(url.as_str())
                    .header("Cookie", &cookies)
                    .header("Content-Type", "application/x-www-form-urlencoded")
                    .header("Referer", self.base.as_str())
                    .header("X-Requested-With", "XMLHttpRequest")
                    .send(body.as_str()),
            };
            let mut res = sent.map_err(|e| Error::Unreachable(e.to_string()))?;
            for cookie in res.headers().get_all("set-cookie").iter().filter_map(|v| v.to_str().ok()) {
                if let Some((name, value)) = cookie.split(';').next().and_then(|c| c.split_once('=')) {
                    self.cookies.insert(name.trim().to_owned(), value.trim().to_owned());
                }
            }
            if res.status().is_redirection() {
                let target = res.headers().get("location").and_then(|v| v.to_str().ok());
                url = target.and_then(|t| url.join(t).ok()).ok_or(Error::Unreadable("이동 주소"))?;
                body = None;
                continue;
            }
            if res.status() != StatusCode::OK {
                return Err(Error::Unreachable(format!("HTTP {}", res.status().as_u16())));
            }
            let bytes = res
                .body_mut()
                .with_config()
                .limit(PAGE_LIMIT)
                .read_to_vec()
                .map_err(|e| Error::Unreachable(e.to_string()))?;
            return Ok(Page { url, source: String::from_utf8_lossy(&bytes).into_owned() });
        }
        Err(Error::Unreadable("끝나지 않는 이동"))
    }
}

/// Pages that not every version of e-Class has: an HTTP error or a strange answer skips the page. Running out of time
/// or losing the connection ends the sync, so a half-read list is never taken for the whole.
fn optional(result: Result<Page, Error>) -> Result<Option<Page>, Error> {
    match result {
        Ok(page) if parse::is_login_form(&page.html()) => Ok(None),
        Ok(page) => Ok(Some(page)),
        Err(Error::Unreachable(cause)) if !cause.starts_with("HTTP ") => Err(Error::Unreachable(cause)),
        Err(_) => Ok(None),
    }
}

/// The form's address and its prefilled fields, such as a CSRF token.
fn login_form(html: &Html) -> (String, Vec<(String, String)>) {
    let forms = select(r#"form[action*="login"], form#myform"#);
    let Some(form) = html.select(&forms).next() else { return ("/ilos/lo/login.acl".into(), Vec::new()) };
    let fields = form
        .select(&select("input[name]:not([type=checkbox]):not([type=submit]):not([type=button])"))
        .map(|input| {
            let attr = |name| input.value().attr(name).unwrap_or_default().to_owned();
            (attr("name"), attr("value"))
        })
        .collect();
    let action = form.value().attr("action").filter(|a| a.contains("login")).unwrap_or("/ilos/lo/login.acl");
    (action.to_owned(), fields)
}

/// Addresses of the to-do list named in the main page's scripts.
fn todo_paths(source: &str) -> Vec<String> {
    static PATH: LazyLock<Regex> =
        LazyLock::new(|| regex(r#"(?i)['"]([^'"\s]*todo[^'"\s]*\.acl[^'"\s]*)['"]"#));
    let mut paths: Vec<String> = PATH.captures_iter(source).map(|c| c[1].replace("&amp;", "&")).collect();
    paths.sort();
    paths.dedup();
    // Only lists: a script also names addresses that change something.
    paths.retain(|p| p.to_lowercase().contains("list"));
    paths.truncate(4);
    paths
}

/// Links to the syllabus on a course's front page, whose buttons open it in a new window.
fn syllabus_links(page: &Page) -> Vec<Url> {
    static ADDRESS: LazyLock<Regex> =
        LazyLock::new(|| regex(r#"['"]([^'"\s]*(?i:plan|syllabus)[^'"\s]*)['"]"#));
    let mut urls: Vec<Url> = ADDRESS
        .captures_iter(&page.source)
        .filter(|c| c[1].contains(".acl"))
        .filter_map(|c| page.url.join(&c[1].replace("&amp;", "&")).ok())
        .collect();
    urls.dedup();
    urls.truncate(3);
    urls
}
