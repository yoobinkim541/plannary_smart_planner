//! Settings from the environment, with `.env` in the working directory filling in what is not set.

use std::{collections::HashMap, env, fs, path::PathBuf};

use crate::{eclass, password::FirebaseHash};

pub struct Config {
    pub host: String,
    pub port: u16,
    /// Behind a TLS-terminating proxy: believe X-Forwarded-Proto and X-Forwarded-For.
    pub trust_proxy: bool,
    pub db_path: PathBuf,
    pub error_log_dir: PathBuf,
    /// Directory holding index.html, redesign/, site/, icons/ and assets/.
    pub web_root: PathBuf,
    pub google_client_id: Option<String>,
    pub firebase_hash: Option<FirebaseHash>,
    pub eclass: Option<eclass::Settings>,
    pub android: Android,
}

pub struct Android {
    pub min_version_code: Option<i64>,
    pub latest_version_code: Option<i64>,
    pub store_url: Option<String>,
    pub app_package: Option<String>,
    pub cert_sha256: Vec<String>,
}

impl Config {
    pub fn load() -> Result<Self, String> {
        let file = parse_env_file(&fs::read_to_string(".env").unwrap_or_default());
        Self::from_lookup(|name| {
            env::var(name)
                .ok()
                .filter(|v| !v.is_empty())
                .or_else(|| file.get(name).cloned())
                .filter(|v| !v.is_empty())
        })
    }

    fn from_lookup(var: impl Fn(&str) -> Option<String>) -> Result<Self, String> {
        let path = |name, default: &str| PathBuf::from(var(name).unwrap_or_else(|| default.into()));
        let version_code = |name| var(name).and_then(|v| v.trim().parse().ok());
        Ok(Self {
            host: var("API_HOST").unwrap_or_else(|| "127.0.0.1".into()),
            port: match var("API_PORT") {
                Some(v) => v.parse().map_err(|_| format!("API_PORT is not a port: {v}"))?,
                None => 3000,
            },
            trust_proxy: var("TRUST_PROXY").as_deref() == Some("1"),
            db_path: path("PLANARY_DB_PATH", "data/planary.db"),
            error_log_dir: path("ERROR_LOG_DIR", "logs"),
            web_root: path("PLANARY_WEB_ROOT", "."),
            google_client_id: var("GOOGLE_CLIENT_ID"),
            // The value is secret, so the error must not echo it.
            firebase_hash: var("FIREBASE_HASH_CONFIG")
                .map(|v| FirebaseHash::parse(&v).ok_or("FIREBASE_HASH_CONFIG is not valid".to_string()))
                .transpose()?,
            eclass: var("ECLASS_ENCRYPTION_KEY")
                .map(|key| {
                    let base = var("ECLASS_BASE_URL");
                    eclass::Settings::new(&key, base.as_deref().unwrap_or("https://eclass.seoultech.ac.kr"))
                })
                .transpose()?,
            android: Android {
                min_version_code: version_code("ANDROID_MIN_VERSION_CODE"),
                latest_version_code: version_code("ANDROID_LATEST_VERSION_CODE"),
                store_url: var("ANDROID_STORE_URL"),
                app_package: var("ANDROID_APP_PACKAGE"),
                cert_sha256: var("ANDROID_CERT_SHA256")
                    .unwrap_or_default()
                    .split(',')
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .collect(),
            },
        })
    }
}

fn parse_env_file(text: &str) -> HashMap<String, String> {
    text.lines()
        .map(str::trim)
        .filter(|line| !line.starts_with('#'))
        .filter_map(|line| line.split_once('='))
        .map(|(key, value)| {
            let value = value.trim();
            let unquoted =
                ['"', '\''].iter().find_map(|&q| value.strip_prefix(q)?.strip_suffix(q)).unwrap_or(value);
            (key.trim().to_string(), unquoted.to_string())
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn env_file_skips_comments_and_strips_matching_quotes() {
        let env = parse_env_file("# A=1\nB = two \nC=\"x=y\"\nD='{\"k\":1}'\nE=\"\n\nnoise");
        assert_eq!(env.len(), 4);
        assert_eq!(env["B"], "two");
        assert_eq!(env["C"], "x=y");
        assert_eq!(env["D"], "{\"k\":1}");
        assert_eq!(env["E"], "\"");
    }
}
