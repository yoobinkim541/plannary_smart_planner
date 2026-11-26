#!/usr/bin/env node
// Evaluation experiments for the report: `npm run bench`.
//   E1  index / view-definition effect on the queries the API runs (synthetic data set)
//   E2  completion toggle under concurrent requests: one UPDATE vs read-modify-write
//   E3  GET /api/bootstrap latency for one user of the synthetic data set
// Uses a throwaway database in the OS temp directory; prints Markdown tables.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase, newId } = require('../server/db');
const { hashPassword } = require('../server/auth');
const { createApp } = require('../server');

const USERS = Number(process.env.BENCH_USERS) || 1000;
const PROJECTS_PER_USER = 10;
const TASKS_PER_USER = 200;
const PAGES_PER_USER = 30;
const RUNS = Number(process.env.BENCH_RUNS) || 300;

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const timeMs = (fn) => { const t = process.hrtime.bigint(); fn(); return Number(process.hrtime.bigint() - t) / 1e6; };
const fmt = (ms) => ms.toFixed(3);
let seed = 42;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (n) => Math.floor(rand() * n);

function populate(db) {
  const insUser = db.raw.prepare('INSERT INTO users (email, password_hash, display_name) VALUES (?, ?, ?)');
  const insProject = db.raw.prepare('INSERT INTO projects (project_id, user_id, name) VALUES (?, ?, ?)');
  const insTask = db.raw.prepare(`INSERT INTO tasks (task_id, user_id, project_id, title, due_date, priority, completed,
    completed_at, completed_date, archived, order_index) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insReminder = db.raw.prepare('INSERT INTO task_reminders (task_id, minutes_before) VALUES (?, ?)');
  const insPage = db.raw.prepare('INSERT INTO wiki_pages (page_id, user_id, parent_id, title, order_index) VALUES (?, ?, ?, ?, ?)');
  db.tx(() => {
    for (let u = 1; u <= USERS; u++) {
      insUser.run(`user${u}@bench.test`, 'scrypt$x$y', `User ${u}`);
      const projects = [];
      for (let p = 0; p < PROJECTS_PER_USER; p++) {
        const id = newId();
        projects.push(id);
        insProject.run(id, u, `Project ${p}`);
      }
      for (let t = 0; t < TASKS_PER_USER; t++) {
        const id = newId();
        const done = rand() < 0.4 ? 1 : 0;
        const day = `2026-${String(1 + pick(12)).padStart(2, '0')}-${String(1 + pick(28)).padStart(2, '0')}`;
        insTask.run(id, u, rand() < 0.7 ? projects[pick(projects.length)] : null, `Task ${t}`, day,
          ['low', 'medium', 'high'][pick(3)], done, done ? `${day}T09:00:00.000Z` : null, done ? day : null,
          rand() < 0.1 ? 1 : 0, t);
        if (rand() < 0.3) insReminder.run(id, [10, 60, 1440][pick(3)]);
      }
      const pages = [];
      for (let w = 0; w < PAGES_PER_USER; w++) {
        const id = newId();
        insPage.run(id, u, pages.length && rand() < 0.6 ? pages[pick(pages.length)] : null, `Page ${w}`, w);
        pages.push(id);
      }
    }
  });
}

const TASK_LIST = `
  SELECT t.*, (SELECT json_group_array(minutes_before)
                 FROM (SELECT minutes_before FROM task_reminders r
                        WHERE r.task_id = t.task_id ORDER BY minutes_before DESC)) AS reminders_json
  FROM tasks t WHERE t.user_id = ? ORDER BY t.order_index, t.created_at`;
const TODAY = `SELECT task_id FROM tasks WHERE user_id = ? AND archived = 0 AND completed = 0 AND due_date <= '2026-06-30'`;
const PROGRESS_NEW = 'SELECT * FROM v_project_progress WHERE user_id = ?';
const PROGRESS_OLD = 'SELECT * FROM v_progress_old WHERE user_id = ?';

function measure(db, sql) {
  const started = Date.now();
  const stmt = db.raw.prepare(sql);
  const times = [];
  for (let i = 0; i < RUNS; i++) {
    const userId = 1 + pick(USERS);
    times.push(timeMs(() => stmt.all(userId)));
  }
  process.stderr.write(`  measured in ${Date.now() - started} ms: ${sql.replace(/\s+/g, ' ').slice(0, 60)}\n`);
  return median(times);
}
const plan = (db, sql) => db.raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(1).map((r) => r.detail).join('; ');

function e1(db) {
  db.raw.exec(`CREATE TEMP VIEW v_progress_old AS
    SELECT p.project_id, p.user_id, COUNT(t.task_id) AS total_tasks, COALESCE(SUM(t.completed), 0) AS done_tasks
    FROM projects p LEFT JOIN tasks t ON t.project_id = p.project_id AND t.archived = 0
    GROUP BY p.project_id`);
  const rows = [];
  rows.push(['Task list of one user', 'idx_tasks_user_archived_due', fmt(measure(db, TASK_LIST)), plan(db, TASK_LIST)]);
  rows.push(['Open tasks due by a date', 'idx_tasks_user_archived_due', fmt(measure(db, TODAY)), plan(db, TODAY)]);
  db.raw.exec('DROP INDEX idx_tasks_user_archived_due');
  rows.push(['Task list of one user', 'no index', fmt(measure(db, TASK_LIST)), plan(db, TASK_LIST)]);
  rows.push(['Open tasks due by a date', 'no index', fmt(measure(db, TODAY)), plan(db, TODAY)]);
  db.raw.exec('CREATE INDEX idx_tasks_user_archived_due ON tasks (user_id, archived, due_date)');
  rows.push(['Project progress view', 'GROUP BY user_id, project_id', fmt(measure(db, PROGRESS_NEW)), plan(db, PROGRESS_NEW)]);
  rows.push(['Project progress view', 'GROUP BY project_id (first version)', fmt(measure(db, PROGRESS_OLD)), plan(db, PROGRESS_OLD)]);

  // Deleting a project makes SQLite find the child rows for ON DELETE SET NULL.
  const victims = db.raw.prepare('SELECT project_id FROM projects ORDER BY rowid LIMIT 100').all().map((r) => r.project_id);
  const del = db.raw.prepare('DELETE FROM projects WHERE project_id = ?');
  const deleteTimes = (ids) => ids.map((id) => timeMs(() => db.tx(() => del.run(id))));
  rows.push(['Delete project (FK SET NULL)', 'idx_tasks_project', fmt(median(deleteTimes(victims.slice(0, 50)))), '']);
  db.raw.exec('DROP INDEX idx_tasks_project');
  rows.push(['Delete project (FK SET NULL)', 'no index on tasks.project_id', fmt(median(deleteTimes(victims.slice(50)))), '']);
  db.raw.exec('CREATE INDEX idx_tasks_project ON tasks (project_id)');

  console.log(`\n## E1. Query time, median of ${RUNS} runs (ms)\n`);
  console.log('| Query | Access path | Median ms | Plan |');
  console.log('|---|---|---:|---|');
  for (const r of rows) console.log(`| ${r.join(' | ')} |`);
}

async function e2() {
  const db = openDatabase(':memory:');
  const server = createApp(db).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const signup = await fetch(`${base}/auth/signup`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'race@bench.test', password: 'secret123' }),
  });
  const cookie = signup.headers.get('set-cookie').split(';')[0];
  const headers = { cookie, 'content-type': 'application/json' };
  const call = async (method, p, body) => (await fetch(`${base}${p}`, { method, headers, body: body && JSON.stringify(body) })).json();

  const CLIENTS = 100;
  const TRIALS = 20;
  const result = {};
  for (const mode of ['atomic', 'readModifyWrite']) {
    let correct = 0;
    for (let trial = 0; trial < TRIALS; trial++) {
      const task = await call('POST', '/tasks', { title: `race ${mode} ${trial}` });
      await Promise.all(Array.from({ length: CLIENTS }, async () => {
        if (mode === 'atomic') return call('POST', `/tasks/${task.id}/toggle`, {});
        // The Firestore bridge did get() and then update({ completed: !old }) with no transaction.
        const current = (await call('GET', '/tasks')).find((t) => t.id === task.id);
        return call('PUT', `/tasks/${task.id}`, { title: current.title, completed: !current.completed });
      }));
      const final = (await call('GET', '/tasks')).find((t) => t.id === task.id);
      // An even number of flips must leave the task open.
      if (final.completed === false) correct++;
    }
    result[mode] = { correct, trials: TRIALS };
  }
  server.close();
  db.close();
  console.log(`\n## E2. ${CLIENTS} concurrent "toggle" requests on one task (expected final state: open)\n`);
  console.log('| Method | Trials ending in the correct state |');
  console.log('|---|---:|');
  console.log(`| One UPDATE (completed = 1 - completed) | ${result.atomic.correct} / ${result.atomic.trials} |`);
  console.log(`| Read, then write !old (Firestore bridge pattern) | ${result.readModifyWrite.correct} / ${result.readModifyWrite.trials} |`);
}

async function e3(db) {
  db.run('UPDATE users SET password_hash = $h WHERE user_id = 1', { h: await hashPassword('secret123') });
  const server = createApp(db).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const login = await fetch(`${base}/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'user1@bench.test', password: 'secret123' }),
  });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const times = [];
  let bytes = 0;
  for (let i = 0; i < 100; i++) {
    const t = process.hrtime.bigint();
    const res = await fetch(`${base}/bootstrap`, { headers: { cookie } });
    bytes = (await res.arrayBuffer()).byteLength;
    times.push(Number(process.hrtime.bigint() - t) / 1e6);
  }
  server.close();
  console.log('\n## E3. GET /api/bootstrap for one user (200 tasks, 10 projects, 30 wiki pages)\n');
  console.log(`median ${fmt(median(times))} ms over 100 requests, response ${(bytes / 1024).toFixed(1)} KiB`);
}

async function main() {
  const file = path.join(os.tmpdir(), `planary-bench-${process.pid}.db`);
  const db = openDatabase(file);
  db.raw.exec('PRAGMA cache_size = -262144'); // 256 MiB, so the whole data set stays in SQLite's page cache
  const build = timeMs(() => populate(db));
  db.raw.exec('ANALYZE');
  const count = (t) => db.get(`SELECT COUNT(*) AS n FROM ${t}`).n;
  console.log(`# Planary benchmark  (node ${process.version}, SQLite ${db.get('SELECT sqlite_version() AS v').v}, ${os.cpus()[0].model})`);
  console.log(`data: ${count('users')} users, ${count('projects')} projects, ${count('tasks')} tasks, ` +
    `${count('task_reminders')} reminders, ${count('wiki_pages')} wiki pages; built in ${(build / 1000).toFixed(1)} s, ` +
    `file ${(fs.statSync(file).size / 1048576).toFixed(1)} MiB`);
  e1(db);
  await e3(db);
  db.close();
  for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
  await e2();
}

main().catch((err) => { console.error(err); process.exit(1); });
