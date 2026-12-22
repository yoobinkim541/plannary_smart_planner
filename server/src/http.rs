//! The HTTP edge: turns requests into `Request`, runs the API on the blocking pool, adds the headers every answer
//! carries and logs failures.

use std::{
    borrow::Cow,
    net::{IpAddr, SocketAddr},
    sync::Arc,
};

use axum::{
    body::{Body as HttpBody, to_bytes},
    extract::{ConnectInfo, State},
    http::{
        HeaderMap, HeaderName, HeaderValue, Method, Request as HttpRequest, StatusCode,
        header::{self, HOST, ORIGIN},
    },
    response::{IntoResponse, Response},
};
use percent_encoding::percent_decode_str;
use serde::Serialize;
use serde_json::json;
use url::Url;

use crate::{App, api, body::Body, db, static_files};

const BODY_LIMIT: usize = 5 * 1024 * 1024;

const SECURITY_HEADERS: [(HeaderName, &str); 4] = [
    (header::STRICT_TRANSPORT_SECURITY, "max-age=31536000; includeSubDomains"),
    (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
    (header::X_FRAME_OPTIONS, "SAMEORIGIN"),
    (header::REFERRER_POLICY, "strict-origin-when-cross-origin"),
];

/// An API request with its body read and parsed.
pub struct Request {
    /// HEAD counts as GET; hyper drops the body of the answer.
    pub method: Method,
    pub headers: HeaderMap,
    pub body: Body,
    peer: IpAddr,
    trust_proxy: bool,
}

impl Request {
    pub fn header(&self, name: impl header::AsHeaderName) -> Option<&str> {
        self.headers.get(name)?.to_str().ok()
    }

    fn forwarded(&self, name: &str) -> Option<&str> {
        let first = self.header(name).filter(|_| self.trust_proxy)?.split(',').next()?.trim();
        (!first.is_empty()).then_some(first)
    }

    /// Whether the visitor's connection is HTTPS.
    pub fn is_secure(&self) -> bool {
        self.forwarded("x-forwarded-proto") == Some("https")
    }

    /// Address of the visitor. Behind Cloudflare every request comes from cloudflared, so prefer the address it
    /// reports. Trusting the header is safe only because the app listens on 127.0.0.1 and is reachable solely through
    /// the Cloudflare Tunnel, which overwrites it; exposing the port directly would let clients pick their own
    /// address and dodge the login lockout.
    pub fn client_address(&self) -> String {
        self.header("cf-connecting-ip")
            .or_else(|| self.forwarded("x-forwarded-for"))
            .map_or_else(|| self.peer.to_string(), str::to_owned)
    }
}

/// What a handler answers when all went well.
pub struct Reply {
    status: StatusCode,
    json: Option<Vec<u8>>,
    pub set_cookie: Option<String>,
}

impl Reply {
    pub fn json(status: StatusCode, value: &impl Serialize) -> Result<Self, ApiError> {
        let json = serde_json::to_vec(value).map_err(|e| ApiError::Internal(e.to_string()))?;
        Ok(Self { status, json: Some(json), set_cookie: None })
    }

    pub fn ok(value: &impl Serialize) -> Result<Self, ApiError> {
        Self::json(StatusCode::OK, value)
    }

    /// 201 with the id of the new row.
    pub fn created(id: &str) -> Result<Self, ApiError> {
        Self::json(StatusCode::CREATED, &json!({ "id": id }))
    }

    pub fn empty() -> Self {
        Self { status: StatusCode::NO_CONTENT, json: None, set_cookie: None }
    }
}

impl IntoResponse for Reply {
    fn into_response(self) -> Response {
        let mut res = match self.json {
            Some(json) => (self.status, [(header::CONTENT_TYPE, JSON)], json).into_response(),
            None => self.status.into_response(),
        };
        if let Some(cookie) = self.set_cookie.and_then(|c| HeaderValue::try_from(c).ok()) {
            res.headers_mut().insert(header::SET_COOKIE, cookie);
        }
        res
    }
}

const JSON: &str = "application/json; charset=utf-8";

#[derive(Debug)]
pub enum ApiError {
    /// A refusal the user gets to read.
    Refused(StatusCode, Cow<'static, str>),
    Db(rusqlite::Error),
    Internal(String),
}

impl From<rusqlite::Error> for ApiError {
    fn from(err: rusqlite::Error) -> Self {
        Self::Db(err)
    }
}

pub fn refuse(status: StatusCode, message: impl Into<Cow<'static, str>>) -> ApiError {
    ApiError::Refused(status, message.into())
}

pub fn not_found() -> ApiError {
    refuse(StatusCode::NOT_FOUND, "Not found")
}

fn json_error(status: StatusCode, body: &serde_json::Value) -> Response {
    (status, [(header::CONTENT_TYPE, JSON)], body.to_string()).into_response()
}

pub fn not_found_response() -> Response {
    json_error(StatusCode::NOT_FOUND, &json!({ "error": "Not found" }))
}

impl ApiError {
    fn into_response(self, app: &App, method: &Method, path: &str) -> Response {
        let internal = match self {
            Self::Refused(status, message) => return json_error(status, &json!({ "error": message })),
            Self::Db(rusqlite::Error::SqliteFailure(code, message))
                if code.code == rusqlite::ErrorCode::ConstraintViolation =>
            {
                let body = json!({ "error": "데이터 제약 조건을 위반했습니다.", "detail": message });
                return json_error(StatusCode::BAD_REQUEST, &body);
            }
            Self::Db(err) => err.to_string(),
            Self::Internal(message) => message,
        };
        log_failure(app, method, path, &internal)
    }
}

/// Logs the cause and answers without it.
pub fn log_failure(app: &App, method: &Method, path: &str, error: &str) -> Response {
    let now = db::now_ms();
    let status = StatusCode::INTERNAL_SERVER_ERROR;
    app.error_log.write(
        now,
        &json!({
            "ts": db::iso(now), "source": "server", "method": method.as_str(), "path": path,
            "status": status.as_u16(), "error": error,
        }),
    );
    json_error(status, &json!({ "error": "Internal server error" }))
}

pub async fn handle(
    State(app): State<Arc<App>>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    req: HttpRequest<HttpBody>,
) -> Response {
    let mut res = match req.uri().path().strip_prefix("/api") {
        Some(rest) if rest.is_empty() || rest.starts_with('/') => handle_api(app, peer.ip(), req).await,
        _ => static_files::serve(&app, req.method(), req.uri().path(), req.headers()).await,
    };
    for (name, value) in SECURITY_HEADERS {
        res.headers_mut().insert(name, HeaderValue::from_static(value));
    }
    res
}

async fn handle_api(app: Arc<App>, peer: IpAddr, req: HttpRequest<HttpBody>) -> Response {
    let (parts, body) = req.into_parts();
    let path = parts.uri.path().to_owned();
    let method = parts.method;
    let bytes = match to_bytes(body, BODY_LIMIT).await {
        Ok(bytes) => bytes,
        Err(_) => {
            let too_large = refuse(StatusCode::PAYLOAD_TOO_LARGE, "요청 본문이 너무 큽니다.");
            return too_large.into_response(&app, &method, &path);
        }
    };

    // SQLite and scrypt block, so handlers are plain functions on the blocking pool. A panic there is a JoinError.
    let task = {
        let (app, path) = (app.clone(), path.clone());
        let mut req = Request {
            method: if method == Method::HEAD { Method::GET } else { method.clone() },
            headers: parts.headers,
            body: Body::default(),
            peer,
            trust_proxy: app.config.trust_proxy,
        };
        tokio::task::spawn_blocking(move || {
            let result = read_body(&mut req, &bytes).and_then(|()| {
                let segments: Vec<Cow<str>> = path["/api".len()..]
                    .split('/')
                    .filter(|s| !s.is_empty())
                    .map(|s| percent_decode_str(s).decode_utf8_lossy())
                    .collect();
                let segments: Vec<&str> = segments.iter().map(AsRef::as_ref).collect();
                api::handle(&app, &req, &segments)
            });
            match result {
                Ok(reply) => reply.into_response(),
                Err(err) => err.into_response(&app, &req.method, &path),
            }
        })
    };
    match task.await {
        Ok(res) => res,
        Err(err) => log_failure(&app, &method, &path, &err.to_string()),
    }
}

/// Parses the body and refuses cross-site writes: with cookie auth, a state-changing request must be same-origin JSON.
fn read_body(req: &mut Request, bytes: &[u8]) -> Result<(), ApiError> {
    let content_type = req.header(header::CONTENT_TYPE);
    let is_json = content_type
        .and_then(|v| v.split(';').next())
        .is_some_and(|v| v.trim().eq_ignore_ascii_case("application/json"));
    let has_type = content_type.is_some();
    if is_json && !bytes.is_empty() {
        req.body = Body::parse(bytes)
            .ok_or_else(|| refuse(StatusCode::BAD_REQUEST, "요청 본문이 올바른 JSON이 아닙니다."))?;
    }
    if req.method == Method::GET {
        return Ok(());
    }
    if let Some(origin) = req.headers.get(ORIGIN) {
        let origin = origin.to_str().ok().and_then(|o| Url::parse(o).ok());
        if !origin.is_some_and(|o| Some(host_of(&o).as_str()) == req.header(HOST)) {
            return Err(refuse(StatusCode::FORBIDDEN, "허용되지 않은 출처입니다."));
        }
    }
    if has_type && !is_json {
        return Err(refuse(StatusCode::UNSUPPORTED_MEDIA_TYPE, "application/json 요청만 받습니다."));
    }
    Ok(())
}

/// "host" or "host:port", leaving out the scheme's default port as browsers do in the Host header.
fn host_of(url: &Url) -> String {
    let host = url.host_str().unwrap_or_default();
    url.port().map_or_else(|| host.to_owned(), |port| format!("{host}:{port}"))
}
