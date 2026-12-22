-- v3: school e-Class. One connection per user; the sync turns e-Class items into ordinary tasks.
CREATE TABLE eclass_connections (
  user_id        INTEGER PRIMARY KEY REFERENCES users (user_id) ON DELETE CASCADE,
  credentials    TEXT    NOT NULL,                       -- AES-256-GCM, key outside the database
  project_id     TEXT    REFERENCES projects (project_id) ON DELETE SET NULL,
  next_sync_at   TEXT,                                   -- NULL: stopped until the user signs in again
  last_synced_at TEXT,
  syllabus_at    TEXT,
  last_error     TEXT,
  course_count   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_eclass_connections_next ON eclass_connections (next_sync_at);

-- What e-Class said last time. The row outlives its task, so a task the user deleted is not created again.
CREATE TABLE eclass_items (
  user_id  INTEGER NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
  item_key TEXT    NOT NULL,
  task_id  TEXT    UNIQUE REFERENCES tasks (task_id) ON DELETE SET NULL,
  kind     TEXT    NOT NULL CHECK (kind IN ('assignment', 'quiz', 'lecture', 'exam')),
  course   TEXT,
  url      TEXT,
  title    TEXT    NOT NULL,
  due_date TEXT,
  due_time TEXT,
  in_todo  INTEGER NOT NULL CHECK (in_todo IN (0, 1)),   -- was on the e-Class to-do list
  closed   INTEGER NOT NULL DEFAULT 0 CHECK (closed IN (0, 1)), -- the sync has completed the task once
  PRIMARY KEY (user_id, item_key)
) WITHOUT ROWID;
