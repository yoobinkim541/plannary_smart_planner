//! Planary server: the web app and its REST API over one SQLite file.
//!
//!   planary              serve (settings: .env.example)
//!   planary seed         create or reset the demo account
//!   planary healthcheck  exit 0 when the server on API_PORT answers

mod api;
mod body;
mod config;
mod db;
mod eclass;
mod error_log;
mod google;
mod guest;
mod http;
mod password;
mod rate_limit;
mod sample_data;
mod seed;
mod session;
mod static_files;
mod tags;

use std::{
    net::SocketAddr,
    process::ExitCode,
    sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError},
    thread::Thread,
    time::Duration,
};

use axum::Router;
use rusqlite::Connection;
use tokio::{
    net::TcpListener,
    signal::unix::{SignalKind, signal},
};

use config::Config;
use error_log::ErrorLog;
use google::GoogleKeys;
use rate_limit::RateLimiter;

const HOUR: Duration = Duration::from_secs(3600);
/// Each blocking thread may hold 16 MiB for scrypt, so this also bounds memory during a burst of sign-ins.
const BLOCKING_THREADS: usize = 16;

pub struct App {
    config: Config,
    db: Mutex<Connection>,
    error_log: ErrorLog,
    google_keys: GoogleKeys,
    eclass_worker: OnceLock<Thread>,
    eclass_logins: RateLimiter,
    client_error_limit: RateLimiter,
    guest_limit: RateLimiter,
    login_failures: RateLimiter,
}

impl App {
    fn new(config: Config, db: Connection) -> Self {
        Self {
            error_log: ErrorLog::new(config.error_log_dir.clone()),
            config,
            db: Mutex::new(db),
            google_keys: GoogleKeys::default(),
            eclass_worker: OnceLock::new(),
            eclass_logins: RateLimiter::new(5, usize::MAX, Duration::from_secs(15 * 60)),
            client_error_limit: RateLimiter::new(30, 2000, HOUR),
            // Per visitor and overall, so the button cannot be used to fill the disk.
            guest_limit: RateLimiter::new(20, 300, HOUR),
            // Only wrong passwords count, so people who sign in often are never slowed down.
            login_failures: RateLimiter::new(10, usize::MAX, Duration::from_secs(15 * 60)),
        }
    }

    /// The one connection. After a panic it is still sound: an open transaction rolled back while unwinding.
    fn db(&self) -> MutexGuard<'_, Connection> {
        self.db.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Deletes what has outlived its retention period.
    fn prune(&self) {
        let now = db::now_ms();
        match guest::prune(&self.db(), now) {
            Ok(0) => {}
            Ok(removed) => println!("[planary] removed {removed} expired guest account(s)"),
            Err(err) => eprintln!("[planary] guest cleanup failed: {err}"),
        }
        if let Err(err) = self.error_log.prune(now) {
            eprintln!("[planary] error log cleanup failed: {err}");
        }
    }
}

fn main() -> ExitCode {
    let command = std::env::args().nth(1);
    let result = Config::load().and_then(|config| match command.as_deref() {
        None => serve(config),
        Some("seed") => seed::run(&config),
        Some("healthcheck") => healthcheck(&config),
        Some(other) => Err(format!("unknown command {other}; use seed, healthcheck or nothing")),
    });
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("[planary] {err}");
            ExitCode::FAILURE
        }
    }
}

fn serve(config: Config) -> Result<(), String> {
    let db = db::open(&config.db_path)?;
    let app = Arc::new(App::new(config, db));
    app.prune();
    tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .max_blocking_threads(BLOCKING_THREADS)
        .build()
        .map_err(|e| format!("cannot start the runtime: {e}"))?
        .block_on(listen(app))
}

async fn listen(app: Arc<App>) -> Result<(), String> {
    let Config { host, port, db_path, .. } = &app.config;
    let listener = TcpListener::bind((host.as_str(), *port))
        .await
        .map_err(|e| format!("cannot listen on {host}:{port}: {e}"))?;
    let address = listener.local_addr().map_err(|e| e.to_string())?;
    println!("[planary] listening on {address}, db {}", db_path.display());
    eclass::start_worker(&app);

    let mut terminate = signal(SignalKind::terminate()).map_err(|e| e.to_string())?;
    let mut interrupt = signal(SignalKind::interrupt()).map_err(|e| e.to_string())?;
    let shutdown = async move {
        tokio::select! { _ = terminate.recv() => {}, _ = interrupt.recv() => {} }
    };

    tokio::spawn({
        let app = app.clone();
        async move {
            loop {
                tokio::time::sleep(HOUR).await;
                let app = app.clone();
                let _ = tokio::task::spawn_blocking(move || app.prune()).await;
            }
        }
    });

    let service = Router::new()
        .fallback(http::handle)
        .with_state(app)
        .into_make_service_with_connect_info::<SocketAddr>();
    axum::serve(listener, service)
        .with_graceful_shutdown(shutdown)
        .await
        .map_err(|e| format!("server failed: {e}"))
}

fn healthcheck(config: &Config) -> Result<(), String> {
    ureq::get(format!("http://127.0.0.1:{}/api/health", config.port))
        .config()
        .timeout_global(Some(Duration::from_secs(4)))
        .build()
        .call()
        .map(drop)
        .map_err(|e| format!("unhealthy: {e}"))
}
