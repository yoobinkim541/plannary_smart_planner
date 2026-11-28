#!/usr/bin/env node
// Imports data/firebase-export/*.json (from firebase-export.js) into the SQLite database.
//   PLANARY_DB_PATH=... node db/migrate/import-firebase.js [exportDir]
// Rows keep their Firestore document ids. Everything uses INSERT OR IGNORE, so running it again with a newer
// export only adds what is missing and never overwrites rows already edited in the new system.
// Not ported: e-Class caches and connections, FCM tokens, archived e-Class course projects.
const fs = require('node:fs');
const path = require('node:path');
const { openDatabase } = require('../../server/db');

const dir = process.argv[2] || path.join(__dirname, '..', '..', 'data', 'firebase-export');
const dbFile = process.env.PLANARY_DB_PATH || path.join(__dirname, '..', '..', 'data', 'planary.db');
const read = (name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
const authUsers = read('auth-users.json');
const store = read('firestore.json');

const iso = (v, fallback = null) => {
  if (v === null || v === undefined || v === '') return fallback;
  const d = new Date(typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v);
  return Number.isNaN(d.getTime()) ? fallback : d.toISOString();
};
const text = (v) => (typeof v === 'string' && v.trim() !== '' ? v : null);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const date = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const bool = (v) => (v ? 1 : 0);

const db = openDatabase(dbFile);
const counts = {};
const bump = (key, result) => { counts[key] = (counts[key] || 0) + (result.changes || 0); };
const skipped = {};
const skippedIds = new Set();
const skip = (key, id) => { skipped[key] = (skipped[key] || 0) + 1; if (id) skippedIds.add(id); };

db.tx(() => {
  // ── users: Auth account + profile document → users / user_settings ─────
  const userIdByUid = new Map();
  const profiles = new Map(store.users.map((d) => [d.id, d.data]));
  for (const a of authUsers) {
    if (!a.email) { skip('user without email', a.localId); continue; }
    const p = profiles.get(a.localId) || {};
    const google = (a.providerUserInfo || []).find((x) => x.providerId === 'google.com');
    const email = a.email.toLowerCase();
    bump('users', db.run(
      `INSERT OR IGNORE INTO users (email, password_hash, display_name, photo_url, school, student_id, bio,
         onboarding_completed, onboarding_step, onboarding_progress, google_sub, created_at, updated_at)
       VALUES ($email, $hash, $name, $photo, $school, $studentId, $bio, $onb, $step, $progress, $sub, $created, $updated)`,
      {
        email,
        hash: a.passwordHash && a.salt ? `firebase$${a.salt}$${a.passwordHash}` : '!',
        name: text(p.displayName) || text(a.displayName) || email.split('@')[0],
        photo: text(p.photoURL) || text(a.photoUrl),
        school: text(p.school),
        studentId: text(p.studentId),
        bio: text(p.bio),
        onb: bool(p.onboardingCompleted),
        step: text(p.onboardingCurrentStep),
        progress: p.onboardingProgress === undefined || p.onboardingProgress === null ? null : JSON.stringify(p.onboardingProgress),
        sub: google ? google.rawId : null,
        created: iso(a.createdAt, iso(p.createdAt, new Date().toISOString())),
        updated: iso(p.updatedAt, new Date().toISOString()),
      }));
    const row = db.get('SELECT user_id FROM users WHERE email = $email', { email });
    // INSERT OR IGNORE also swallows CHECK/NOT NULL violations; make that visible instead of crashing below.
    if (!row) { skip('user rejected by a constraint', a.localId); continue; }
    const userId = row.user_id;
    userIdByUid.set(a.localId, userId);
    for (const [scope, map] of [['preferences', p.preferences], ['notifications', p.notifPrefs]]) {
      for (const [key, value] of Object.entries(map && typeof map === 'object' ? map : {})) {
        if (value === undefined) continue;
        bump('user_settings', db.run(
          `INSERT OR IGNORE INTO user_settings (user_id, scope, setting_key, value_json)
           VALUES ($userId, $scope, $key, $value)`, { userId, scope, key, value: JSON.stringify(value) }));
      }
    }
  }
  const owner = (doc, kind) => {
    const userId = userIdByUid.get(doc.data.uid);
    if (!userId) skip(`${kind} of unknown user`, doc.id);
    return userId;
  };

  // ── projects (archived e-Class course projects are dropped) ────────────
  const projectOwner = new Map();
  for (const d of store.projects) {
    const userId = owner(d, 'project');
    if (!userId) continue;
    if (d.data.archived || d.data.source === 'eclass-course-archived') { skip('archived project', d.id); continue; }
    bump('projects', db.run(
      `INSERT OR IGNORE INTO projects (project_id, user_id, name, color, icon, created_at)
       VALUES ($id, $userId, $name, $color, $icon, $created)`,
      {
        id: d.id, userId,
        name: (text(d.data.name) || '새 프로젝트').slice(0, 100),
        color: text(d.data.color) || '#7f0df2',
        icon: d.data.icon === 'eclass' ? '🎓' : (text(d.data.icon) || '📁'),
        created: iso(d.data.createdAt, iso(d.createTime)),
      }));
    projectOwner.set(d.id, userId);
  }
  const projectFor = (projectId, userId) => (projectId && projectOwner.get(projectId) === userId ? projectId : null);

  // ── tasks + reminder sets ──────────────────────────────────────────────
  for (const d of store.todos) {
    const userId = owner(d, 'task');
    if (!userId) continue;
    if (d.data.deleted) { skip('deleted task', d.id); continue; }
    const t = d.data;
    const completed = bool(t.completed);
    const completedAt = completed ? iso(t.completedAt, iso(d.updateTime)) : null;
    const priority = ['low', 'medium', 'high'].includes(t.priority) ? t.priority : 'medium';
    bump('tasks', db.run(
      `INSERT OR IGNORE INTO tasks (task_id, user_id, project_id, title, memo, due_date, due_time, priority, image_url,
         completed, completed_at, completed_date, archived, order_index, created_at, updated_at)
       VALUES ($id, $userId, $projectId, $title, $memo, $due, $time, $priority, $image,
         $completed, $completedAt, $completedDate, $archived, $order, $created, $updated)`,
      {
        id: d.id, userId, projectId: projectFor(t.projectId, userId),
        title: text(t.text) || '(제목 없음)', memo: text(t.memo), due: date(t.dueDate), time: text(t.dueTime),
        priority, image: text(t.imageUrl), completed, completedAt,
        completedDate: completed ? (date(t.completedDate) || (completedAt && completedAt.slice(0, 10))) : null,
        archived: bool(t.archived), order: num(t.orderIndex) ?? 0,
        created: iso(t.createdAt, iso(d.createTime)), updated: iso(d.updateTime, iso(d.createTime)),
      }));
    const reminders = Array.isArray(t.calendarReminderMinutesList) ? t.calendarReminderMinutesList
      : (Number.isFinite(t.calendarReminderMinutes) ? [t.calendarReminderMinutes] : []);
    for (const m of new Set(reminders.map(Number).filter((v) => Number.isInteger(v) && v >= 0))) {
      bump('task_reminders', db.run('INSERT OR IGNORE INTO task_reminders (task_id, minutes_before) VALUES ($id, $m)', { id: d.id, m }));
    }
  }

  // ── sticky notes ───────────────────────────────────────────────────────
  for (const d of store.notes) {
    const userId = owner(d, 'note');
    if (!userId) continue;
    bump('notes', db.run(
      `INSERT OR IGNORE INTO notes (note_id, user_id, text, color, x, y, archived, created_at)
       VALUES ($id, $userId, $text, $color, $x, $y, $archived, $created)`,
      {
        id: d.id, userId, text: (text(d.data.text) || '(빈 메모)').slice(0, 1500), color: text(d.data.color) || 'yellow',
        x: num(d.data.x) ?? 80, y: num(d.data.y) ?? 80, archived: bool(d.data.archived),
        created: iso(d.data.createdAt, iso(d.createTime)),
      }));
  }

  // ── tags (shared by bookmarks and wiki pages) ──────────────────────────
  const link = (table, column, ownerId, userId, names) => {
    const clean = [...new Set((Array.isArray(names) ? names : []).filter((n) => typeof n === 'string').map((n) => n.trim()).filter(Boolean))];
    clean.forEach((name, position) => {
      db.run('INSERT OR IGNORE INTO tags (user_id, name) VALUES ($userId, $name)', { userId, name: name.slice(0, 50) });
      const { tag_id: tagId } = db.get('SELECT tag_id FROM tags WHERE user_id = $userId AND name = $name', { userId, name: name.slice(0, 50) });
      bump(table, db.run(`INSERT OR IGNORE INTO ${table} (${column}, tag_id, position) VALUES ($ownerId, $tagId, $position)`,
        { ownerId, tagId, position }));
    });
  };

  for (const d of store.bookmarks || []) {
    const userId = owner(d, 'bookmark');
    if (!userId) continue;
    let url = text(d.data.url);
    if (!url) { skip('bookmark without url', d.id); continue; }
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    const result = db.run(
      `INSERT OR IGNORE INTO bookmarks (bookmark_id, user_id, url, title, created_at) VALUES ($id, $userId, $url, $title, $created)`,
      { id: d.id, userId, url, title: text(d.data.title), created: iso(d.data.createdAt, iso(d.createTime)) });
    bump('bookmarks', result);
    if (result.changes) link('bookmark_tags', 'bookmark_id', d.id, userId, d.data.tags);
  }

  // ── wiki pages: parents before children; a parent that was not imported makes the page a root ──
  const pages = new Map(store.wiki_pages.map((d) => [d.id, d]));
  const done = new Set(db.all('SELECT page_id FROM wiki_pages').map((r) => r.page_id));
  const insertPage = (d, trail = new Set()) => {
    if (done.has(d.id)) return;
    const userId = owner(d, 'wiki page');
    if (!userId) return;
    const w = d.data;
    let parentId = text(w.parentId);
    const parent = parentId && pages.get(parentId);
    if (parent && parent.data.uid === w.uid && !trail.has(parentId)) insertPage(parent, new Set([...trail, d.id]));
    if (!parentId || !done.has(parentId)) parentId = null;
    const content = w.content && typeof w.content === 'object' && Array.isArray(w.content.blocks) ? w.content : { blocks: [] };
    const created = iso(w.createdAt, iso(d.createTime));
    bump('wiki_pages', db.run(
      `INSERT OR IGNORE INTO wiki_pages (page_id, user_id, parent_id, project_id, title, icon, cover_url, cover_pos_x,
         cover_pos_y, cover_height, cover_zoom, cover_crop_mode, order_index, content_json, created_at, updated_at)
       VALUES ($id, $userId, $parentId, $projectId, $title, $icon, $cover, $posX, $posY, $height, $zoom, $crop,
         $order, $content, $created, $updated)`,
      {
        id: d.id, userId, parentId, projectId: projectFor(w.projectId, userId),
        title: text(w.title) || '(제목 없음)', icon: text(w.icon) || '📄', cover: text(w.coverUrl),
        posX: num(w.coverPositionX), posY: num(w.coverPosition), height: num(w.coverHeight), zoom: num(w.coverZoom),
        crop: text(w.coverCropMode), order: num(w.orderIndex) ?? (created ? Date.parse(created) : 0),
        content: JSON.stringify(content), created, updated: iso(w.updatedAt, created),
      }));
    done.add(d.id);
    link('wiki_page_tags', 'page_id', d.id, userId, w.tags);
    for (const r of d.revisions || []) {
      bump('wiki_revisions', db.run(
        `INSERT INTO wiki_revisions (page_id, author_id, author_name, blocks_json, saved_at)
         VALUES ($pageId, $userId, $author, $blocks, $saved)`,
        { pageId: d.id, userId, author: text(r.data.authorName) || '사용자',
          blocks: JSON.stringify(Array.isArray(r.data.blocks) ? r.data.blocks : []), saved: iso(r.data.savedAt, created) }));
    }
  };
  for (const d of store.wiki_pages) insertPage(d);

  // Every source document must now be a row or an explicit skip; anything else was dropped by a constraint.
  const tables = { todos: ['tasks', 'task_id'], projects: ['projects', 'project_id'], notes: ['notes', 'note_id'],
    bookmarks: ['bookmarks', 'bookmark_id'], wiki_pages: ['wiki_pages', 'page_id'] };
  const dropped = [];
  for (const [collection, [table, key]] of Object.entries(tables)) {
    for (const d of store[collection] || []) {
      if (skippedIds.has(d.id)) continue;
      if (!db.get(`SELECT 1 AS hit FROM ${table} WHERE ${key} = $id`, { id: d.id })) dropped.push(`${collection}/${d.id}`);
    }
  }
  if (dropped.length) throw new Error(`rows rejected by constraints (nothing committed): ${dropped.join(', ')}`);
});

console.log('imported:', counts);
console.log('skipped:', skipped);
db.close();
