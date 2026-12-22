-- Planary relational schema (SQLite 3.4x+, JSON1 built in).
-- Version 1, applied by server/src/db.rs when PRAGMA user_version = 0; later versions are in db/migrations/.
-- Timestamps are ISO-8601 UTC strings ("2026-11-26T12:34:56.789Z").

PRAGMA foreign_keys = ON;

-- ── Accounts ────────────────────────────────────────────────────────────

CREATE TABLE users (
  user_id              INTEGER PRIMARY KEY,
  email                TEXT    NOT NULL UNIQUE COLLATE NOCASE CHECK (email LIKE '%_@_%'),
  password_hash        TEXT    NOT NULL,                 -- scrypt$<salt>$<hash>
  display_name         TEXT    NOT NULL,
  photo_url            TEXT,
  school               TEXT,
  student_id           TEXT,
  bio                  TEXT,
  onboarding_completed INTEGER NOT NULL DEFAULT 0 CHECK (onboarding_completed IN (0, 1)),
  onboarding_step      TEXT,
  onboarding_progress  TEXT    CHECK (onboarding_progress IS NULL OR json_valid(onboarding_progress)),
  created_at           TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at           TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Only the SHA-256 of the cookie token is stored, so a leaked DB file cannot be replayed as a login.
CREATE TABLE sessions (
  token_hash TEXT    PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT    NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions (user_id);

-- UI preferences (theme, accent, language, ...) and notification toggles, one row per key.
CREATE TABLE user_settings (
  user_id     INTEGER NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
  scope       TEXT    NOT NULL CHECK (scope IN ('preferences', 'notifications')),
  setting_key TEXT    NOT NULL,
  value_json  TEXT    NOT NULL CHECK (json_valid(value_json)),
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, scope, setting_key)
) WITHOUT ROWID;

-- ── Projects and tasks ──────────────────────────────────────────────────

CREATE TABLE projects (
  project_id TEXT    PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
  name       TEXT    NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  color      TEXT    NOT NULL DEFAULT '#7f0df2',
  icon       TEXT    NOT NULL DEFAULT '📁',
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_projects_user ON projects (user_id);

CREATE TABLE tasks (
  task_id        TEXT    PRIMARY KEY,
  user_id        INTEGER NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
  project_id     TEXT    REFERENCES projects (project_id) ON DELETE SET NULL,
  title          TEXT    NOT NULL CHECK (length(title) >= 1),
  memo           TEXT,
  due_date       TEXT    CHECK (due_date IS NULL OR due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  due_time       TEXT,
  priority       TEXT    NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
  image_url      TEXT,
  completed      INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
  completed_at   TEXT,
  completed_date TEXT,
  archived       INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  order_index    REAL    NOT NULL DEFAULT 0,
  created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK ((completed = 1) = (completed_at IS NOT NULL))
);
CREATE INDEX idx_tasks_user_archived_due ON tasks (user_id, archived, due_date);
CREATE INDEX idx_tasks_project ON tasks (project_id);

-- A reminder list ("10 minutes and 1 day before") is a set of values, so it gets its own table (1NF).
CREATE TABLE task_reminders (
  task_id        TEXT    NOT NULL REFERENCES tasks (task_id) ON DELETE CASCADE,
  minutes_before INTEGER NOT NULL CHECK (minutes_before >= 0),
  PRIMARY KEY (task_id, minutes_before)
) WITHOUT ROWID;

-- A task may only point at a project owned by the same user. A composite FK
-- (project_id, user_id) cannot be used because ON DELETE SET NULL would also null user_id.
CREATE TRIGGER trg_tasks_project_owner_insert
BEFORE INSERT ON tasks
WHEN NEW.project_id IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM projects WHERE project_id = NEW.project_id AND user_id = NEW.user_id)
BEGIN
  SELECT RAISE(ABORT, 'task project must belong to the same user');
END;

CREATE TRIGGER trg_tasks_project_owner_update
BEFORE UPDATE OF project_id, user_id ON tasks
WHEN NEW.project_id IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM projects WHERE project_id = NEW.project_id AND user_id = NEW.user_id)
BEGIN
  SELECT RAISE(ABORT, 'task project must belong to the same user');
END;

-- Progress ring on the Projects page: archived tasks do not count.
CREATE VIEW v_project_progress AS
SELECT p.project_id,
       p.user_id,
       p.name,
       p.color,
       p.icon,
       p.created_at,
       COUNT(t.task_id)                AS total_tasks,
       COALESCE(SUM(t.completed), 0)   AS done_tasks,
       CASE WHEN COUNT(t.task_id) = 0 THEN 0
            ELSE CAST(ROUND(100.0 * SUM(t.completed) / COUNT(t.task_id)) AS INTEGER)
       END                             AS progress
FROM projects p
LEFT JOIN tasks t ON t.project_id = p.project_id AND t.archived = 0
-- user_id is in GROUP BY so "WHERE user_id = ?" on the view is pushed down to idx_projects_user.
GROUP BY p.user_id, p.project_id;

-- ── Post-it notes and bookmarks ─────────────────────────────────────────

CREATE TABLE notes (
  note_id    TEXT    PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
  text       TEXT    NOT NULL CHECK (length(text) BETWEEN 1 AND 1500),
  color      TEXT    NOT NULL DEFAULT 'yellow',
  x          REAL    NOT NULL DEFAULT 80,
  y          REAL    NOT NULL DEFAULT 80,
  archived   INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_notes_user ON notes (user_id);

CREATE TABLE bookmarks (
  bookmark_id TEXT    PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
  url         TEXT    NOT NULL CHECK (url LIKE 'http://%' OR url LIKE 'https://%'),
  title       TEXT,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_bookmarks_user ON bookmarks (user_id);

-- ── Tags (shared by bookmarks and wiki pages, M:N) ──────────────────────

CREATE TABLE tags (
  tag_id  INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
  name    TEXT    NOT NULL CHECK (length(name) BETWEEN 1 AND 50),
  UNIQUE (user_id, name)
);

CREATE TABLE bookmark_tags (
  bookmark_id TEXT    NOT NULL REFERENCES bookmarks (bookmark_id) ON DELETE CASCADE,
  tag_id      INTEGER NOT NULL REFERENCES tags (tag_id) ON DELETE CASCADE,
  position    INTEGER NOT NULL,
  PRIMARY KEY (bookmark_id, tag_id)
) WITHOUT ROWID;
CREATE INDEX idx_bookmark_tags_tag ON bookmark_tags (tag_id);

-- ── Wiki ────────────────────────────────────────────────────────────────

CREATE TABLE wiki_pages (
  page_id         TEXT    PRIMARY KEY,
  user_id         INTEGER NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
  parent_id       TEXT    REFERENCES wiki_pages (page_id) ON DELETE CASCADE,
  project_id      TEXT    REFERENCES projects (project_id) ON DELETE SET NULL,
  title           TEXT    NOT NULL,
  icon            TEXT    NOT NULL DEFAULT '📄',
  cover_url       TEXT,
  cover_pos_x     REAL,
  cover_pos_y     REAL,
  cover_height    REAL,
  cover_zoom      REAL,
  cover_crop_mode TEXT,
  order_index     REAL    NOT NULL DEFAULT 0,
  content_json    TEXT    NOT NULL DEFAULT '{"blocks":[]}' CHECK (json_valid(content_json)),
  created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (parent_id IS NULL OR parent_id <> page_id)
);
CREATE INDEX idx_wiki_pages_user ON wiki_pages (user_id);
CREATE INDEX idx_wiki_pages_parent ON wiki_pages (parent_id);
CREATE INDEX idx_wiki_pages_project ON wiki_pages (project_id);

CREATE TRIGGER trg_wiki_owner_insert
BEFORE INSERT ON wiki_pages
WHEN (NEW.parent_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM wiki_pages WHERE page_id = NEW.parent_id AND user_id = NEW.user_id))
  OR (NEW.project_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM projects WHERE project_id = NEW.project_id AND user_id = NEW.user_id))
BEGIN
  SELECT RAISE(ABORT, 'wiki parent/project must belong to the same user');
END;

CREATE TRIGGER trg_wiki_owner_update
BEFORE UPDATE OF parent_id, project_id, user_id ON wiki_pages
WHEN (NEW.parent_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM wiki_pages WHERE page_id = NEW.parent_id AND user_id = NEW.user_id))
  OR (NEW.project_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM projects WHERE project_id = NEW.project_id AND user_id = NEW.user_id))
BEGIN
  SELECT RAISE(ABORT, 'wiki parent/project must belong to the same user');
END;

CREATE TABLE wiki_page_tags (
  page_id  TEXT    NOT NULL REFERENCES wiki_pages (page_id) ON DELETE CASCADE,
  tag_id   INTEGER NOT NULL REFERENCES tags (tag_id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  PRIMARY KEY (page_id, tag_id)
) WITHOUT ROWID;
CREATE INDEX idx_wiki_page_tags_tag ON wiki_page_tags (tag_id);

-- Version history: the server keeps the newest 50 snapshots per page.
CREATE TABLE wiki_revisions (
  revision_id INTEGER PRIMARY KEY,
  page_id     TEXT    NOT NULL REFERENCES wiki_pages (page_id) ON DELETE CASCADE,
  author_id   INTEGER NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
  author_name TEXT    NOT NULL,
  blocks_json TEXT    NOT NULL CHECK (json_valid(blocks_json)),
  saved_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_wiki_revisions_page_saved ON wiki_revisions (page_id, saved_at DESC);
