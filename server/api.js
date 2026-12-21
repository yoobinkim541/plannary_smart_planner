// REST API for the Planary SPA. Every query is scoped by the session's user_id.
const express = require('express');
const { newId, isClientId, nowIso, isConstraintError } = require('./db');
const auth = require('./auth');
const { verifyGoogleIdToken } = require('./google');
const { isGuestEmail, createGuest, guestRateLimiter } = require('./guest');
const { createRateLimiter, clientAddress } = require('./rate-limit');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const wrap = (fn) => (req, res, next) => Promise.resolve().then(() => fn(req, res)).catch(next);
const bool = (value) => (value ? 1 : 0);
const optText = (value) => (typeof value === 'string' && value.trim() !== '' ? value : null);
const optNumber = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const parseJson = (text, fallback) => { try { return JSON.parse(text); } catch (_) { return fallback; } };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const optDate = (value) => (typeof value === 'string' && DATE_RE.test(value) ? value : null);
const PRIORITIES = new Set(['low', 'medium', 'high']);

// ── Row → JSON ─────────────────────────────────────────────────────────────

const TASK_SELECT = `
  SELECT t.*,
         (SELECT json_group_array(minutes_before)
            FROM (SELECT minutes_before FROM task_reminders r
                   WHERE r.task_id = t.task_id ORDER BY minutes_before DESC)) AS reminders_json
  FROM tasks t`;

const toTask = (r) => ({
  id: r.task_id,
  title: r.title,
  memo: r.memo,
  priority: r.priority,
  dueDate: r.due_date,
  dueTime: r.due_time,
  projectId: r.project_id,
  imageUrl: r.image_url,
  completed: r.completed === 1,
  completedAt: r.completed_at,
  completedDate: r.completed_date,
  archived: r.archived === 1,
  orderIndex: r.order_index,
  reminderMinutes: parseJson(r.reminders_json, []),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const toProject = (r) => ({
  id: r.project_id,
  name: r.name,
  color: r.color,
  icon: r.icon,
  totalTasks: r.total_tasks,
  doneTasks: r.done_tasks,
  progress: r.progress,
  createdAt: r.created_at,
});

const toNote = (r) => ({
  id: r.note_id, text: r.text, color: r.color, x: r.x, y: r.y, archived: r.archived === 1, createdAt: r.created_at,
});

const tagsSubquery = (linkTable, keyColumn, outerKey) => `
  (SELECT json_group_array(name)
     FROM (SELECT g.name FROM ${linkTable} l JOIN tags g ON g.tag_id = l.tag_id
            WHERE l.${keyColumn} = ${outerKey} ORDER BY l.position)) AS tags_json`;

const BOOKMARK_SELECT = `SELECT b.*, ${tagsSubquery('bookmark_tags', 'bookmark_id', 'b.bookmark_id')} FROM bookmarks b`;
const toBookmark = (r) => ({
  id: r.bookmark_id, url: r.url, title: r.title, tags: parseJson(r.tags_json, []), createdAt: r.created_at,
});

const WIKI_SELECT = `SELECT w.*, ${tagsSubquery('wiki_page_tags', 'page_id', 'w.page_id')} FROM wiki_pages w`;
const toWikiPage = (r) => ({
  id: r.page_id,
  title: r.title,
  parentId: r.parent_id,
  projectId: r.project_id,
  icon: r.icon,
  coverUrl: r.cover_url,
  coverPositionX: r.cover_pos_x,
  coverPosition: r.cover_pos_y,
  coverHeight: r.cover_height,
  coverZoom: r.cover_zoom,
  coverCropMode: r.cover_crop_mode,
  orderIndex: r.order_index,
  content: parseJson(r.content_json, { blocks: [] }),
  tags: parseJson(r.tags_json, []),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

// options.logClientError(entry): where crash reports from the apps go (server.js appends them to the error log).
function createApi(db, options = {}) {
  const router = express.Router();
  router.use(express.json({ limit: '5mb' }));
  router.use(auth.sameOriginJson);
  const requireUser = auth.requireUser(db);

  // ── Queries shared by list endpoints and /bootstrap ──────────────────────

  const listTasks = (userId) =>
    db.all(`${TASK_SELECT} WHERE t.user_id = $userId ORDER BY t.order_index, t.created_at`, { userId }).map(toTask);
  const listProjects = (userId) =>
    db.all('SELECT * FROM v_project_progress WHERE user_id = $userId ORDER BY created_at', { userId }).map(toProject);
  const listNotes = (userId) =>
    db.all('SELECT * FROM notes WHERE user_id = $userId AND archived = 0 ORDER BY created_at', { userId }).map(toNote);
  const listBookmarks = (userId) =>
    db.all(`${BOOKMARK_SELECT} WHERE b.user_id = $userId ORDER BY b.created_at DESC`, { userId }).map(toBookmark);
  const listWiki = (userId) =>
    db.all(`${WIKI_SELECT} WHERE w.user_id = $userId ORDER BY w.order_index, w.created_at`, { userId }).map(toWikiPage);

  function me(userId) {
    const u = db.get('SELECT * FROM users WHERE user_id = $userId', { userId });
    const settings = db.all(
      `SELECT scope, json_group_object(setting_key, json(value_json)) AS values_json
         FROM user_settings WHERE user_id = $userId GROUP BY scope`, { userId });
    const byScope = Object.fromEntries(settings.map((s) => [s.scope, parseJson(s.values_json, {})]));
    return {
      uid: u.user_id,
      email: u.email,
      displayName: u.display_name,
      photoURL: u.photo_url,
      school: u.school,
      studentId: u.student_id,
      bio: u.bio,
      onboardingCompleted: u.onboarding_completed === 1,
      onboardingCurrentStep: u.onboarding_step,
      onboardingProgress: parseJson(u.onboarding_progress, null),
      preferences: byScope.preferences || {},
      notifPrefs: byScope.notifications || {},
      createdAt: u.created_at,
      isGuest: isGuestEmail(u.email),
    };
  }

  // Tags: upsert names, relink in the given order, then drop tags nothing points at.
  function setTags(linkTable, keyColumn, ownerId, userId, names) {
    const clean = [...new Set((Array.isArray(names) ? names : [])
      .filter((n) => typeof n === 'string').map((n) => n.trim()).filter(Boolean))];
    db.run(`DELETE FROM ${linkTable} WHERE ${keyColumn} = $ownerId`, { ownerId });
    clean.forEach((name, position) => {
      db.run('INSERT INTO tags (user_id, name) VALUES ($userId, $name) ON CONFLICT (user_id, name) DO NOTHING', { userId, name });
      const { tag_id: tagId } = db.get('SELECT tag_id FROM tags WHERE user_id = $userId AND name = $name', { userId, name });
      db.run(`INSERT INTO ${linkTable} (${keyColumn}, tag_id, position) VALUES ($ownerId, $tagId, $position)`, { ownerId, tagId, position });
    });
  }
  const pruneTags = (userId) => db.run(
    `DELETE FROM tags WHERE user_id = $userId
       AND NOT EXISTS (SELECT 1 FROM bookmark_tags b WHERE b.tag_id = tags.tag_id)
       AND NOT EXISTS (SELECT 1 FROM wiki_page_tags w WHERE w.tag_id = tags.tag_id)`, { userId });

  const ensureFound = (result) => { if (result.changes === 0) throw new HttpError(404, '항목을 찾을 수 없습니다.'); };

  // After sign-in: browsers got the cookie; native apps also get the token to keep in the keystore.
  const sendSignedIn = (res, status, userId, token) =>
    res.status(status).json(token ? { ...me(userId), sessionToken: token } : me(userId));

  // Public, before any session: lets old app builds tell the user to update.
  router.get('/mobile/config', (req, res) => {
    const int = (value) => (Number.isInteger(Number(value)) && value !== undefined && value !== '' ? Number(value) : null);
    res.json({
      minVersionCode: int(process.env.ANDROID_MIN_VERSION_CODE),
      latestVersionCode: int(process.env.ANDROID_LATEST_VERSION_CODE),
      storeUrl: process.env.ANDROID_STORE_URL || null,
    });
  });

  // Crash reports from the apps. Anyone may send one, so each field is cut short and each address is capped.
  const allowClientError = createRateLimiter({ perKey: 30, total: 2000, windowMs: 3600000 });
  router.post('/client-errors', (req, res) => {
    if (!allowClientError(clientAddress(req))) throw new HttpError(429, '잠시 후 다시 시도해 주세요.');
    const b = req.body || {};
    const cut = (value, max) => (typeof value === 'string' ? value.slice(0, max) : null);
    const message = cut(b.message, 1000);
    if (!message) throw new HttpError(400, 'message가 필요합니다.');
    const user = auth.sessionUser(db, req);
    if (options.logClientError) {
      options.logClientError({
        message,
        stack: cut(b.stack, 8000),
        componentStack: cut(b.componentStack, 4000),
        fatal: b.fatal === true,
        route: cut(b.route, 200),
        app: cut(b.appVersion, 40),
        build: cut(b.buildNumber, 20),
        platform: cut(b.platform, 40),
        userId: user ? user.user_id : null,
      });
    }
    res.status(204).end();
  });

  // ── Auth ─────────────────────────────────────────────────────────────────

  // From a guest session the guest account itself becomes the member account, so what the visitor did is kept.
  router.post('/auth/signup', wrap(async (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    if (!/^[^\s@]+@[^\s@]+$/.test(email) || isGuestEmail(email)) throw new HttpError(400, '이메일 형식이 올바르지 않습니다.');
    if (password.length < 6) throw new HttpError(400, '비밀번호는 6자 이상이어야 합니다.');
    if (db.get('SELECT 1 AS hit FROM users WHERE email = $email', { email })) {
      throw new HttpError(409, '이미 가입된 이메일입니다.');
    }
    const passwordHash = await auth.hashPassword(password);
    const displayName = optText(req.body.displayName) || email.split('@')[0];
    const current = auth.sessionUser(db, req);
    if (current && isGuestEmail(current.email)) {
      db.run(
        `UPDATE users SET email = $email, password_hash = $passwordHash, display_name = $displayName, updated_at = $now
          WHERE user_id = $userId`,
        { email, passwordHash, displayName, now: nowIso(), userId: current.user_id });
      return res.json(me(current.user_id));
    }
    const userId = db.tx(() => Number(db.run(
      'INSERT INTO users (email, password_hash, display_name) VALUES ($email, $passwordHash, $displayName)',
      { email, passwordHash, displayName }).lastInsertRowid));
    sendSignedIn(res, 201, userId, auth.createSession(db, res, req, userId));
  }));

  // "로그인 없이 둘러보기": a private guest account with the example workspace.
  const allowGuest = guestRateLimiter();
  router.post('/auth/guest', (req, res) => {
    // A visitor who is already a guest keeps their space instead of getting a second one.
    const current = auth.sessionUser(db, req);
    if (current && isGuestEmail(current.email)) return res.json(me(current.user_id));
    // Behind Cloudflare every request comes from cloudflared, so key on the visitor address Cloudflare reports.
    if (!allowGuest(clientAddress(req))) throw new HttpError(429, '잠시 후 다시 시도해 주세요.');
    const userId = createGuest(db);
    sendSignedIn(res, 201, userId, auth.createSession(db, res, req, userId));
  });

  // Password guessing: 10 wrong passwords per address and account in 15 minutes, then refuse until the window
  // passes. Only failures count, so people who sign in often are never slowed down.
  const loginFailures = createRateLimiter({ perKey: 10, windowMs: 15 * 60000 });
  router.post('/auth/login', wrap(async (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const failureKey = `${clientAddress(req)}|${email}`;
    if (!loginFailures.peek(failureKey)) {
      throw new HttpError(429, '로그인 시도가 너무 많아요. 15분 뒤에 다시 시도해 주세요.');
    }
    const user = db.get('SELECT user_id, password_hash FROM users WHERE email = $email', { email });
    if (!user || !(await auth.verifyPassword(password, user.password_hash))) {
      loginFailures(failureKey);
      throw new HttpError(401, '이메일 또는 비밀번호가 올바르지 않습니다.');
    }
    loginFailures.reset(failureKey);
    if (auth.needsRehash(user.password_hash)) {
      db.run('UPDATE users SET password_hash = $hash WHERE user_id = $userId',
        { hash: await auth.hashPassword(password), userId: user.user_id });
    }
    db.run('DELETE FROM sessions WHERE user_id = $userId AND expires_at <= $now', { userId: user.user_id, now: nowIso() });
    sendSignedIn(res, 200, user.user_id, auth.createSession(db, res, req, user.user_id));
  }));

  // Public settings the sign-in pages need.
  router.get('/auth/config', (req, res) => res.json({ googleClientId: process.env.GOOGLE_CLIENT_ID || null }));

  // Google sign-in: find the account by Google subject, else link the account with the same verified email,
  // else create one without a password.
  router.post('/auth/google', wrap(async (req, res) => {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!clientId) throw new HttpError(404, 'Google 로그인이 설정되지 않았습니다.');
    let profile;
    try {
      profile = await verifyGoogleIdToken(req.body.credential, clientId);
    } catch (err) {
      throw new HttpError(401, `Google 로그인에 실패했습니다: ${err.message}`);
    }
    const email = String(profile.email).toLowerCase();
    const userId = db.tx(() => {
      const bySub = db.get('SELECT user_id FROM users WHERE google_sub = $sub', { sub: profile.sub });
      if (bySub) return bySub.user_id;
      const byEmail = db.get('SELECT user_id FROM users WHERE email = $email', { email });
      if (byEmail) {
        db.run('UPDATE users SET google_sub = $sub WHERE user_id = $userId', { sub: profile.sub, userId: byEmail.user_id });
        return byEmail.user_id;
      }
      const name = profile.name || email.split('@')[0];
      const photo = profile.picture || null;
      const current = auth.sessionUser(db, req);
      if (current && isGuestEmail(current.email)) {
        db.run(
          `UPDATE users SET email = $email, display_name = $name, photo_url = $photo, google_sub = $sub, updated_at = $now
            WHERE user_id = $userId`,
          { email, name, photo, sub: profile.sub, now: nowIso(), userId: current.user_id });
        return current.user_id;
      }
      return Number(db.run(
        `INSERT INTO users (email, password_hash, display_name, photo_url, google_sub)
         VALUES ($email, '!', $name, $photo, $sub)`,
        { email, name, photo, sub: profile.sub }).lastInsertRowid);
    });
    sendSignedIn(res, 200, userId, auth.createSession(db, res, req, userId));
  }));

  router.post('/auth/logout', (req, res) => {
    auth.destroySession(db, req, res);
    res.status(204).end();
  });

  // ── Everything below needs a session ─────────────────────────────────────

  router.use(requireUser);

  router.get('/bootstrap', (req, res) => {
    const userId = req.user.user_id;
    res.json({
      me: me(userId),
      tasks: listTasks(userId),
      projects: listProjects(userId),
      notes: listNotes(userId),
      bookmarks: listBookmarks(userId),
      wiki: listWiki(userId),
    });
  });

  router.get('/me', (req, res) => res.json(me(req.user.user_id)));

  router.put('/me/profile', (req, res) => {
    const b = req.body;
    db.run(
      `UPDATE users SET display_name = $name, photo_url = $photo, school = $school, student_id = $studentId,
              bio = $bio, updated_at = $now WHERE user_id = $userId`,
      {
        name: optText(b.name) || req.user.display_name,
        photo: optText(b.photoURL),
        school: optText(b.school),
        studentId: optText(b.studentId),
        bio: optText(b.bio),
        now: nowIso(),
        userId: req.user.user_id,
      });
    res.json(me(req.user.user_id));
  });

  router.patch('/me/settings/:scope', (req, res) => {
    const scope = req.params.scope;
    if (scope !== 'preferences' && scope !== 'notifications') throw new HttpError(404, '알 수 없는 설정입니다.');
    const userId = req.user.user_id;
    db.tx(() => {
      for (const [key, value] of Object.entries(req.body || {})) {
        if (value === undefined) continue;
        db.run(
          `INSERT INTO user_settings (user_id, scope, setting_key, value_json, updated_at)
           VALUES ($userId, $scope, $key, $value, $now)
           ON CONFLICT (user_id, scope, setting_key)
           DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
          { userId, scope, key, value: JSON.stringify(value), now: nowIso() });
      }
    });
    res.status(204).end();
  });

  router.put('/me/onboarding', (req, res) => {
    const b = req.body;
    db.run(
      `UPDATE users SET onboarding_step = $step, onboarding_completed = $completed,
              onboarding_progress = COALESCE($progress, onboarding_progress), updated_at = $now
        WHERE user_id = $userId`,
      {
        step: optText(b.currentStep),
        completed: bool(b.completed),
        progress: b.progress === undefined ? null : JSON.stringify(b.progress),
        now: nowIso(),
        userId: req.user.user_id,
      });
    res.status(204).end();
  });

  router.post('/me/password', wrap(async (req, res) => {
    const next = String(req.body.next || '');
    // Guests become members through sign-up, not by giving the temporary account a password.
    if (isGuestEmail(req.user.email)) throw new HttpError(400, '회원가입으로 계정을 만들어 주세요.');
    // Google-only accounts have no password yet ('!'); they may set one without the current password.
    if (req.user.password_hash !== '!' && !(await auth.verifyPassword(String(req.body.current || ''), req.user.password_hash))) {
      throw new HttpError(400, '현재 비밀번호가 올바르지 않습니다.');
    }
    if (next.length < 6) throw new HttpError(400, '비밀번호는 6자 이상이어야 합니다.');
    const passwordHash = await auth.hashPassword(next);
    const userId = req.user.user_id;
    db.tx(() => {
      db.run('UPDATE users SET password_hash = $passwordHash, updated_at = $now WHERE user_id = $userId',
        { passwordHash, now: nowIso(), userId });
      // Sign out every other device; keep the session that made the change.
      db.run('DELETE FROM sessions WHERE user_id = $userId AND token_hash <> $keep',
        { userId, keep: auth.currentSessionHash(req) });
    });
    res.status(204).end();
  }));

  // ON DELETE CASCADE removes sessions, settings, projects, tasks, notes, bookmarks, tags, wiki pages.
  router.delete('/me', (req, res) => {
    db.run('DELETE FROM users WHERE user_id = $userId', { userId: req.user.user_id });
    auth.destroySession(db, req, res);
    res.status(204).end();
  });

  // ── Tasks ────────────────────────────────────────────────────────────────

  router.get('/tasks', (req, res) => res.json(listTasks(req.user.user_id)));

  function taskFields(b) {
    const title = String(b.title || '').trim();
    if (!title) throw new HttpError(400, '제목을 입력해 주세요.');
    return {
      title,
      memo: optText(b.memo),
      dueDate: optDate(b.dueDate),
      dueTime: optText(b.dueTime),
      priority: PRIORITIES.has(b.priority) ? b.priority : 'medium',
      projectId: optText(b.projectId),
      imageUrl: optText(b.imageUrl),
      completed: bool(b.completed),
      completedDate: optDate(b.completedDate),
      archived: bool(b.archived),
      orderIndex: optNumber(b.orderIndex) ?? 0,
    };
  }

  function replaceReminders(taskId, minutes) {
    if (!Array.isArray(minutes)) return;
    db.run('DELETE FROM task_reminders WHERE task_id = $taskId', { taskId });
    for (const m of new Set(minutes.map(Number).filter((v) => Number.isInteger(v) && v >= 0))) {
      db.run('INSERT INTO task_reminders (task_id, minutes_before) VALUES ($taskId, $m)', { taskId, m });
    }
  }

  const getTask = (taskId, userId) => {
    const row = db.get(`${TASK_SELECT} WHERE t.task_id = $taskId AND t.user_id = $userId`, { taskId, userId });
    if (!row) throw new HttpError(404, '작업을 찾을 수 없습니다.');
    return toTask(row);
  };

  router.post('/tasks', (req, res) => {
    const f = taskFields(req.body);
    const taskId = newId();
    const userId = req.user.user_id;
    const now = nowIso();
    db.tx(() => {
      db.run(
        `INSERT INTO tasks (task_id, user_id, project_id, title, memo, due_date, due_time, priority, image_url,
                            completed, completed_at, completed_date, archived, order_index)
         VALUES ($taskId, $userId, $projectId, $title, $memo, $dueDate, $dueTime, $priority, $imageUrl,
                 $completed, $completedAt, $completedDate, $archived, $orderIndex)`,
        {
          taskId, userId, ...f,
          completedAt: f.completed ? now : null,
          completedDate: f.completed ? (f.completedDate || now.slice(0, 10)) : null,
        });
      replaceReminders(taskId, req.body.reminderMinutes);
    });
    res.status(201).json(getTask(taskId, userId));
  });

  // Full edit from the task dialog. completed_at is kept while the task stays done.
  router.put('/tasks/:id', (req, res) => {
    const f = taskFields(req.body);
    const userId = req.user.user_id;
    const taskId = req.params.id;
    db.tx(() => {
      ensureFound(db.run(
        `UPDATE tasks SET project_id = $projectId, title = $title, memo = $memo, due_date = $dueDate,
                due_time = $dueTime, priority = $priority, image_url = $imageUrl, archived = $archived,
                order_index = $orderIndex,
                completed_at = CASE WHEN $completed = 0 THEN NULL ELSE COALESCE(completed_at, $now) END,
                completed_date = CASE WHEN $completed = 0 THEN NULL
                                      ELSE COALESCE(completed_date, $completedDate, substr($now, 1, 10)) END,
                completed = $completed, updated_at = $now
          WHERE task_id = $taskId AND user_id = $userId`,
        { ...f, now: nowIso(), taskId, userId }));
      replaceReminders(taskId, req.body.reminderMinutes);
    });
    res.json(getTask(taskId, userId));
  });

  // One UPDATE flips the flag, so two quick clicks can never both read the same old value.
  router.post('/tasks/:id/toggle', (req, res) => {
    const now = nowIso();
    ensureFound(db.run(
      `UPDATE tasks
          SET completed = 1 - completed,
              completed_at = CASE WHEN completed = 0 THEN $now ELSE NULL END,
              completed_date = CASE WHEN completed = 0 THEN COALESCE($localDate, substr($now, 1, 10)) ELSE NULL END,
              updated_at = $now
        WHERE task_id = $taskId AND user_id = $userId`,
      { now, localDate: optDate(req.body && req.body.localDate), taskId: req.params.id, userId: req.user.user_id }));
    res.json(getTask(req.params.id, req.user.user_id));
  });

  // Archive / restore / postpone.
  router.patch('/tasks/:id', (req, res) => {
    const b = req.body;
    const sets = [];
    const params = { taskId: req.params.id, userId: req.user.user_id, now: nowIso() };
    if (b.archived !== undefined) { sets.push('archived = $archived'); params.archived = bool(b.archived); }
    if (b.dueDate !== undefined) { sets.push('due_date = $dueDate'); params.dueDate = optDate(b.dueDate); }
    if (!sets.length) throw new HttpError(400, '바꿀 항목이 없습니다.');
    ensureFound(db.run(
      `UPDATE tasks SET ${sets.join(', ')}, updated_at = $now WHERE task_id = $taskId AND user_id = $userId`, params));
    res.json(getTask(req.params.id, req.user.user_id));
  });

  router.delete('/tasks/:id', (req, res) => {
    ensureFound(db.run('DELETE FROM tasks WHERE task_id = $taskId AND user_id = $userId',
      { taskId: req.params.id, userId: req.user.user_id }));
    res.status(204).end();
  });

  // ── Projects ─────────────────────────────────────────────────────────────

  router.get('/projects', (req, res) => res.json(listProjects(req.user.user_id)));

  router.post('/projects', (req, res) => {
    const projectId = newId();
    db.run(
      'INSERT INTO projects (project_id, user_id, name, color, icon) VALUES ($projectId, $userId, $name, $color, $icon)',
      {
        projectId,
        userId: req.user.user_id,
        name: String(req.body.name || '').trim() || '새 프로젝트',
        color: optText(req.body.color) || '#7f0df2',
        icon: optText(req.body.icon) || '📁',
      });
    res.status(201).json({ id: projectId });
  });

  router.patch('/projects/:id', (req, res) => {
    const b = req.body;
    ensureFound(db.run(
      `UPDATE projects SET name = COALESCE($name, name), color = COALESCE($color, color), icon = COALESCE($icon, icon)
        WHERE project_id = $projectId AND user_id = $userId`,
      {
        name: optText(b.name), color: optText(b.color), icon: optText(b.icon),
        projectId: req.params.id, userId: req.user.user_id,
      }));
    res.status(204).end();
  });

  // tasks.project_id and wiki_pages.project_id are ON DELETE SET NULL, so no cleanup pass is needed.
  router.delete('/projects/:id', (req, res) => {
    ensureFound(db.run('DELETE FROM projects WHERE project_id = $projectId AND user_id = $userId',
      { projectId: req.params.id, userId: req.user.user_id }));
    res.status(204).end();
  });

  // ── Notes ────────────────────────────────────────────────────────────────

  router.get('/notes', (req, res) => res.json(listNotes(req.user.user_id)));

  // Client may pick the id (optimistic UI). Re-posting the same id overwrites the user's own note only.
  router.post('/notes', (req, res) => {
    const b = req.body;
    const noteId = b.id === undefined ? newId() : b.id;
    if (!isClientId(noteId)) throw new HttpError(400, '잘못된 id입니다.');
    const result = db.run(
      `INSERT INTO notes (note_id, user_id, text, color, x, y)
       VALUES ($noteId, $userId, $text, $color, $x, $y)
       ON CONFLICT (note_id) DO UPDATE
          SET text = excluded.text, color = excluded.color, x = excluded.x, y = excluded.y, archived = 0
        WHERE notes.user_id = excluded.user_id`,
      {
        noteId,
        userId: req.user.user_id,
        text: String(b.text || '').trim() || '(빈 메모)',
        color: optText(b.color) || 'yellow',
        x: optNumber(b.x) ?? 80,
        y: optNumber(b.y) ?? 80,
      });
    if (result.changes === 0) throw new HttpError(409, '이미 사용 중인 id입니다.');
    res.status(201).json({ id: noteId });
  });

  router.patch('/notes/:id', (req, res) => {
    const b = req.body;
    ensureFound(db.run(
      `UPDATE notes SET text = COALESCE($text, text), color = COALESCE($color, color),
              x = COALESCE($x, x), y = COALESCE($y, y), archived = COALESCE($archived, archived)
        WHERE note_id = $noteId AND user_id = $userId`,
      {
        text: typeof b.text === 'string' ? b.text : null,
        color: optText(b.color),
        x: optNumber(b.x),
        y: optNumber(b.y),
        archived: b.archived === undefined ? null : bool(b.archived),
        noteId: req.params.id,
        userId: req.user.user_id,
      }));
    res.status(204).end();
  });

  router.delete('/notes/:id', (req, res) => {
    ensureFound(db.run('DELETE FROM notes WHERE note_id = $noteId AND user_id = $userId',
      { noteId: req.params.id, userId: req.user.user_id }));
    res.status(204).end();
  });

  // ── Bookmarks ────────────────────────────────────────────────────────────

  router.get('/bookmarks', (req, res) => res.json(listBookmarks(req.user.user_id)));

  router.post('/bookmarks', (req, res) => {
    let url = String(req.body.url || '').trim();
    if (!url) throw new HttpError(400, 'URL을 입력해 주세요.');
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    let host;
    try { host = new URL(url).hostname.replace(/^www\./, ''); } catch (_) { throw new HttpError(400, '올바른 URL이 아닙니다.'); }
    const bookmarkId = newId();
    const userId = req.user.user_id;
    db.tx(() => {
      db.run('INSERT INTO bookmarks (bookmark_id, user_id, url, title) VALUES ($bookmarkId, $userId, $url, $title)',
        { bookmarkId, userId, url, title: optText(req.body.title) || host.split('.')[0] });
      setTags('bookmark_tags', 'bookmark_id', bookmarkId, userId, req.body.tags);
    });
    res.status(201).json({ id: bookmarkId });
  });

  router.patch('/bookmarks/:id', (req, res) => {
    const userId = req.user.user_id;
    const bookmarkId = req.params.id;
    db.tx(() => {
      if (!db.get('SELECT 1 AS hit FROM bookmarks WHERE bookmark_id = $bookmarkId AND user_id = $userId', { bookmarkId, userId })) {
        throw new HttpError(404, '북마크를 찾을 수 없습니다.');
      }
      if (req.body.title !== undefined) {
        db.run('UPDATE bookmarks SET title = $title WHERE bookmark_id = $bookmarkId', { title: optText(req.body.title), bookmarkId });
      }
      if (req.body.tags !== undefined) {
        setTags('bookmark_tags', 'bookmark_id', bookmarkId, userId, req.body.tags);
        pruneTags(userId);
      }
    });
    res.status(204).end();
  });

  router.delete('/bookmarks/:id', (req, res) => {
    const userId = req.user.user_id;
    db.tx(() => {
      ensureFound(db.run('DELETE FROM bookmarks WHERE bookmark_id = $bookmarkId AND user_id = $userId',
        { bookmarkId: req.params.id, userId }));
      pruneTags(userId);
    });
    res.status(204).end();
  });

  // ── Wiki ─────────────────────────────────────────────────────────────────

  router.get('/wiki', (req, res) => res.json(listWiki(req.user.user_id)));

  router.post('/wiki', (req, res) => {
    const b = req.body;
    const pageId = b.id === undefined ? newId() : b.id;
    if (!isClientId(pageId)) throw new HttpError(400, '잘못된 id입니다.');
    if (db.get('SELECT 1 AS hit FROM wiki_pages WHERE page_id = $pageId', { pageId })) {
      throw new HttpError(409, '이미 사용 중인 id입니다.');
    }
    db.run(
      `INSERT INTO wiki_pages (page_id, user_id, parent_id, title, order_index)
       VALUES ($pageId, $userId, $parentId, $title, $orderIndex)`,
      {
        pageId,
        userId: req.user.user_id,
        parentId: optText(b.parentId),
        title: optText(b.title) || '새 페이지',
        orderIndex: Date.now(),
      });
    res.status(201).json({ id: pageId });
  });

  // Would making `parentId` the parent of `pageId` close a loop?
  const createsCycle = (pageId, parentId) => !!db.get(
    `WITH RECURSIVE subtree (page_id) AS (
       SELECT $pageId
       UNION
       SELECT w.page_id FROM wiki_pages w JOIN subtree s ON w.parent_id = s.page_id
     )
     SELECT 1 AS hit FROM subtree WHERE page_id = $parentId`, { pageId, parentId });

  const WIKI_META_COLUMNS = {
    title: 'title', parentId: 'parent_id', projectId: 'project_id', icon: 'icon', coverUrl: 'cover_url',
    coverPosition: 'cover_pos_y', coverPositionX: 'cover_pos_x', coverHeight: 'cover_height',
    coverZoom: 'cover_zoom', coverCropMode: 'cover_crop_mode', orderIndex: 'order_index',
  };

  router.patch('/wiki/:id', (req, res) => {
    const userId = req.user.user_id;
    const pageId = req.params.id;
    const b = req.body;
    db.tx(() => {
      if (!db.get('SELECT 1 AS hit FROM wiki_pages WHERE page_id = $pageId AND user_id = $userId', { pageId, userId })) {
        throw new HttpError(404, '페이지를 찾을 수 없습니다.');
      }
      if (b.parentId && createsCycle(pageId, b.parentId)) {
        throw new HttpError(409, '페이지를 자기 하위 페이지 아래로 옮길 수 없습니다.');
      }
      const sets = [];
      const params = { pageId, now: nowIso() };
      for (const [key, column] of Object.entries(WIKI_META_COLUMNS)) {
        if (b[key] === undefined) continue;
        sets.push(`${column} = $${key}`);
        params[key] = typeof b[key] === 'string' && key !== 'title' ? optText(b[key]) : b[key];
      }
      if (params.title !== undefined) params.title = optText(params.title) || '(제목 없음)';
      if (params.icon !== undefined) params.icon = params.icon || '📄';
      if (params.orderIndex !== undefined) params.orderIndex = optNumber(params.orderIndex) ?? 0;
      db.run(`UPDATE wiki_pages SET ${[...sets, 'updated_at = $now'].join(', ')} WHERE page_id = $pageId`, params);
      if (b.tags !== undefined) {
        setTags('wiki_page_tags', 'page_id', pageId, userId, b.tags);
        pruneTags(userId);
      }
    });
    res.status(204).end();
  });

  const REVISIONS_KEPT = 50;

  // Content save and its revision snapshot commit together; old snapshots beyond 50 are pruned.
  router.put('/wiki/:id/content', (req, res) => {
    const blocks = Array.isArray(req.body.blocks) ? req.body.blocks : [];
    const userId = req.user.user_id;
    const pageId = req.params.id;
    const now = nowIso();
    const blocksJson = JSON.stringify(blocks);
    db.tx(() => {
      ensureFound(db.run(
        'UPDATE wiki_pages SET content_json = $content, updated_at = $now WHERE page_id = $pageId AND user_id = $userId',
        { content: JSON.stringify({ time: Date.now(), blocks, version: 'redesign-v1' }), now, pageId, userId }));
      db.run(
        `INSERT INTO wiki_revisions (page_id, author_id, author_name, blocks_json, saved_at)
         VALUES ($pageId, $userId, $authorName, $blocksJson, $now)`,
        { pageId, userId, authorName: req.user.display_name, blocksJson, now });
      db.run(
        `DELETE FROM wiki_revisions
          WHERE page_id = $pageId
            AND revision_id NOT IN (SELECT revision_id FROM wiki_revisions WHERE page_id = $pageId
                                     ORDER BY saved_at DESC, revision_id DESC LIMIT ${REVISIONS_KEPT})`,
        { pageId });
    });
    res.status(204).end();
  });

  router.get('/wiki/:id/revisions', (req, res) => {
    const rows = db.all(
      `SELECT r.revision_id, r.author_name, r.blocks_json, r.saved_at
         FROM wiki_revisions r JOIN wiki_pages w ON w.page_id = r.page_id
        WHERE r.page_id = $pageId AND w.user_id = $userId
        ORDER BY r.saved_at DESC, r.revision_id DESC LIMIT ${REVISIONS_KEPT}`,
      { pageId: req.params.id, userId: req.user.user_id });
    res.json(rows.map((r) => ({
      id: String(r.revision_id), authorName: r.author_name, blocks: parseJson(r.blocks_json, []), savedAt: r.saved_at,
    })));
  });

  // Child pages, tag links and revisions go with it (ON DELETE CASCADE).
  router.delete('/wiki/:id', (req, res) => {
    const userId = req.user.user_id;
    db.tx(() => {
      ensureFound(db.run('DELETE FROM wiki_pages WHERE page_id = $pageId AND user_id = $userId',
        { pageId: req.params.id, userId }));
      pruneTags(userId);
    });
    res.status(204).end();
  });

  router.use((req, res) => res.status(404).json({ error: 'Not found' }));

  // eslint-disable-next-line no-unused-vars
  router.use((err, req, res, next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: '요청 본문이 올바른 JSON이 아닙니다.' });
    if (isConstraintError(err)) return res.status(400).json({ error: '데이터 제약 조건을 위반했습니다.', detail: err.message });
    next(err);
  });

  return router;
}

module.exports = { createApi };
