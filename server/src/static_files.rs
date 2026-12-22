//! The web app and the public pages. Only what is listed here is ever read from disk, so files that happen to sit
//! next to index.html (Dockerfile, package.json, .env, the database) are not reachable.

use std::{io::ErrorKind, path::Path, time::UNIX_EPOCH};

use axum::{
    body::Body,
    http::{HeaderMap, Method, StatusCode, header},
    response::{IntoResponse, Response},
};
use percent_encoding::percent_decode_str;
use serde_json::json;

use crate::{
    App,
    http::{log_failure, not_found_response},
};

const ROOT_FILES: [&str; 5] = ["index.html", "manifest.json", "sw.js", "favicon.ico", "icon.svg"];
const DIRECTORIES: [&str; 4] = ["redesign", "site", "icons", "assets"];

pub async fn serve(app: &App, method: &Method, path: &str, headers: &HeaderMap) -> Response {
    if method != Method::GET && method != Method::HEAD {
        return not_found_response();
    }
    if path == "/.well-known/assetlinks.json" {
        return asset_links(app);
    }
    let decoded = percent_decode_str(path).decode_utf8_lossy();
    if let Some(file) = resolve(&decoded) {
        match send(&app.config.web_root, &file, headers).await {
            Ok(Some(res)) => return res,
            Ok(None) => {}
            Err(err) => return log_failure(app, method, path, &err.to_string()),
        }
    }
    // Old deep links of the app.
    if decoded == "/redesign" || decoded.starts_with("/redesign/") {
        return (StatusCode::MOVED_PERMANENTLY, [(header::LOCATION, "/")]).into_response();
    }
    not_found_response()
}

/// The file under the web root that a URL path stands for.
fn resolve(path: &str) -> Option<String> {
    if path == "/" {
        return Some("index.html".into());
    }
    // People type these: phones capitalize the first letter, and some links end in a slash.
    let page = match path.trim_end_matches('/').to_ascii_lowercase().as_str() {
        "/login" | "/login.html" => "login.html",
        "/signup" | "/signup.html" => "signup.html",
        "/landing" | "/landing.html" => "landing.html",
        "/terms" | "/terms.html" => "terms.html",
        "/privacy" | "/privacy.html" => "privacy.html",
        "/account/delete" => "account-delete.html",
        // These pages load their CSS by relative path, so it is needed at the root too.
        "/landing.css" => "landing.css",
        "/auth.css" => "auth.css",
        _ => {
            let relative = path.strip_prefix('/')?;
            if ROOT_FILES.contains(&relative) {
                return Some(relative.into());
            }
            let (directory, _) = relative.split_once('/')?;
            let safe = relative
                .split('/')
                .all(|part| !part.is_empty() && !part.starts_with('.') && !part.contains(['\\', '\0']));
            return (safe && DIRECTORIES.contains(&directory)).then(|| relative.into());
        }
    };
    Some(format!("site/pages/{page}"))
}

/// None when there is no such file. A path without an extension also finds its `.html`.
async fn send(root: &Path, file: &str, headers: &HeaderMap) -> std::io::Result<Option<Response>> {
    let mut path = root.join(file);
    if path.extension().is_none() {
        path.set_extension("html");
    }
    let meta = match tokio::fs::metadata(&path).await {
        Ok(meta) if meta.is_file() => meta,
        Ok(_) => return Ok(None),
        Err(err) if matches!(err.kind(), ErrorKind::NotFound | ErrorKind::NotADirectory) => return Ok(None),
        Err(err) => return Err(err),
    };
    let modified = meta.modified()?.duration_since(UNIX_EPOCH).unwrap_or_default().as_millis();
    let etag = format!("W/\"{:x}-{modified:x}\"", meta.len());
    // Browsers keep a copy but ask before using it, so a deploy shows up at once. `private` keeps Cloudflare from
    // caching the file: for files it caches, it replaces this header with its own browser TTL of four hours.
    let caching = [(header::CACHE_CONTROL, "private, no-cache".to_owned()), (header::ETAG, etag.clone())];
    let unchanged = headers
        .get(header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.split(',').any(|tag| tag.trim().trim_start_matches("W/") == &etag[2..]));
    if unchanged {
        return Ok(Some((StatusCode::NOT_MODIFIED, caching).into_response()));
    }
    let content = Body::from(tokio::fs::read(&path).await?);
    Ok(Some((caching, [(header::CONTENT_TYPE, content_type(&path))], content).into_response()))
}

fn content_type(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or_default() {
        "html" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "jsx" => "text/jsx; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        _ => "application/octet-stream",
    }
}

/// Android App Links: lets the Play build open links to this site itself.
fn asset_links(app: &App) -> Response {
    let android = &app.config.android;
    let Some(package) = android.app_package.as_ref().filter(|_| !android.cert_sha256.is_empty()) else {
        return not_found_response();
    };
    let links = json!([{
        "relation": ["delegate_permission/common.handle_all_urls"],
        "target": {
            "namespace": "android_app", "package_name": package, "sha256_cert_fingerprints": android.cert_sha256,
        },
    }]);
    ([(header::CONTENT_TYPE, "application/json; charset=utf-8")], links.to_string()).into_response()
}

#[cfg(test)]
mod tests {
    use super::resolve;

    #[test]
    fn only_listed_files_resolve() {
        for (path, file) in [
            ("/", "index.html"),
            ("/login", "site/pages/login.html"),
            ("/Login/", "site/pages/login.html"),
            ("/redesign/dist/app.js", "redesign/dist/app.js"),
            ("/icons/icon-192.png", "icons/icon-192.png"),
        ] {
            assert_eq!(resolve(path).as_deref(), Some(file));
        }
        for path in [
            "/server.js",
            "/package.json",
            "/Dockerfile",
            "/.env",
            "/data/planary.db",
            "/server/src/main.rs",
            "/redesign",
            "/redesign/../.env",
            "/redesign/..",
            "/site//pages",
            "/icons/.hidden",
            "/icons/..\\x",
            "",
        ] {
            assert_eq!(resolve(path), None, "{path}");
        }
    }
}
