//! In-memory sliding-window counters. One process serves the app, so memory is the whole picture.

use std::{
    collections::HashMap,
    sync::{Mutex, MutexGuard, PoisonError},
    time::{Duration, Instant},
};

pub struct RateLimiter {
    per_key: usize,
    total: usize,
    window: Duration,
    hits: Mutex<Hits>,
}

#[derive(Default)]
struct Hits {
    by_key: HashMap<String, Vec<Instant>>,
    all: Vec<Instant>,
}

impl RateLimiter {
    pub fn new(per_key: usize, total: usize, window: Duration) -> Self {
        Self { per_key, total, window, hits: Mutex::default() }
    }

    fn hits(&self) -> MutexGuard<'_, Hits> {
        self.hits.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Counts one hit, or returns false when the key or the whole limiter is full.
    pub fn allow(&self, key: &str) -> bool {
        self.allow_at(key, Instant::now())
    }

    fn allow_at(&self, key: &str, now: Instant) -> bool {
        let fresh = |t: &Instant| now.duration_since(*t) < self.window;
        let mut hits = self.hits();
        hits.all.retain(fresh);
        if hits.by_key.len() > 1000 {
            hits.by_key.retain(|_, list| list.iter().any(fresh));
        }
        if hits.all.len() >= self.total {
            return false;
        }
        let recent = hits.by_key.entry(key.to_owned()).or_default();
        recent.retain(fresh);
        if recent.len() >= self.per_key {
            return false;
        }
        recent.push(now);
        hits.all.push(now);
        true
    }

    /// Whether the key is full, without counting.
    pub fn is_full(&self, key: &str) -> bool {
        let now = Instant::now();
        self.hits().by_key.get(key).is_some_and(|list| {
            list.iter().filter(|t| now.duration_since(**t) < self.window).count() >= self.per_key
        })
    }

    pub fn reset(&self, key: &str) {
        self.hits().by_key.remove(key);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn limits_per_key_and_in_total_until_the_window_passes() {
        let limiter = RateLimiter::new(2, 3, Duration::from_secs(60));
        let start = Instant::now();
        assert!(limiter.allow_at("a", start) && limiter.allow_at("a", start));
        assert!(!limiter.allow_at("a", start), "key is full");
        assert!(limiter.is_full("a") && !limiter.is_full("b"));
        assert!(limiter.allow_at("b", start));
        assert!(!limiter.allow_at("c", start), "total is full");
        assert!(limiter.allow_at("a", start + Duration::from_secs(60)));
    }
}
