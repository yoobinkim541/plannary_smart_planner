#!/usr/bin/env node
// Demo account with realistic data: `npm run seed` (PLANARY_DB_PATH selects the file).
// Login: demo@planary.app / planary123. Re-running replaces only the demo account.
const path = require('node:path');
const { openDatabase, newId } = require('../server/db');
const { hashPassword } = require('../server/auth');

const DEMO_EMAIL = 'demo@planary.app';
const DEMO_PASSWORD = 'planary123';

const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toISOString().slice(0, 10);
};
const at = (offsetDays) => new Date(Date.now() + offsetDays * 86400000).toISOString();

async function main() {
  const file = process.env.PLANARY_DB_PATH || path.join(__dirname, '..', 'data', 'planary.db');
  const db = openDatabase(file);
  const passwordHash = await hashPassword(DEMO_PASSWORD);

  db.tx(() => {
    db.run('DELETE FROM users WHERE email = $email', { email: DEMO_EMAIL });
    const userId = Number(db.run(
      `INSERT INTO users (email, password_hash, display_name, school, student_id, bio, onboarding_completed, created_at)
       VALUES ($email, $passwordHash, '김유빈', '서울과학기술대학교', '24100000', '데이터베이스 텀프로젝트 데모 계정', 1, $createdAt)`,
      { email: DEMO_EMAIL, passwordHash, createdAt: at(-30) }).lastInsertRowid);

    const project = (name, color, icon) => {
      const projectId = newId();
      db.run('INSERT INTO projects (project_id, user_id, name, color, icon, created_at) VALUES ($projectId, $userId, $name, $color, $icon, $createdAt)',
        { projectId, userId, name, color, icon, createdAt: at(-20) });
      return projectId;
    };
    const dbProject = project('데이터베이스 텀프로젝트', '#2563eb', '🗄️');
    const algoProject = project('알고리즘 과제', '#10b981', '🧮');
    const lifeProject = project('생활', '#f59e0b', '🏠');

    let order = 0;
    const task = (title, { projectId = null, due = null, time = null, priority = 'medium', done = false, archived = false, memo = null, reminders = [] } = {}) => {
      const taskId = newId();
      const completedAt = done ? at(-1) : null;
      db.run(
        `INSERT INTO tasks (task_id, user_id, project_id, title, memo, due_date, due_time, priority, completed, completed_at,
                            completed_date, archived, order_index, created_at)
         VALUES ($taskId, $userId, $projectId, $title, $memo, $due, $time, $priority, $done, $completedAt,
                 $completedDate, $archived, $order, $createdAt)`,
        {
          taskId, userId, projectId, title, memo, due, time, priority,
          done: done ? 1 : 0, completedAt, completedDate: done ? completedAt.slice(0, 10) : null,
          archived: archived ? 1 : 0, order: order++, createdAt: at(-10 + order * 0.3),
        });
      for (const m of reminders) {
        db.run('INSERT INTO task_reminders (task_id, minutes_before) VALUES ($taskId, $m)', { taskId, m });
      }
    };
    task('ER 다이어그램 그리기', { projectId: dbProject, due: day(-2), priority: 'high', done: true });
    task('schema.sql 작성', { projectId: dbProject, due: day(-1), priority: 'high', done: true });
    task('REST API 구현', { projectId: dbProject, due: day(0), time: '18:00', priority: 'high', done: true });
    task('대표 SQL 쿼리 실행 결과 캡처', { projectId: dbProject, due: day(1), priority: 'medium', reminders: [60] });
    task('보고서 6쪽 작성', { projectId: dbProject, due: day(5), priority: 'high', reminders: [1440, 60],
      memo: '- [x] Abstract\n- [ ] Design\n- [ ] Evaluation' });
    task('발표 슬라이드', { projectId: dbProject, due: day(6), priority: 'medium' });
    task('동적 계획법 문제 풀이', { projectId: algoProject, due: day(2), priority: 'medium' });
    task('근사 알고리즘 정리', { projectId: algoProject, due: day(4), priority: 'low', done: true });
    task('지난 학기 과제 정리', { projectId: algoProject, priority: 'low', done: true, archived: true });
    task('장보기', { projectId: lifeProject, due: day(0), priority: 'low' });
    task('운동 30분', { due: day(0), time: '07:30', priority: 'medium', reminders: [10] });
    task('도서관 책 반납', { due: day(3), priority: 'medium' });

    const notes = [
      ['인덱스는 WHERE와 ORDER BY에 같이 쓰이는 컬럼 순서대로', 'yellow', 60, 60],
      ['ON DELETE SET NULL vs CASCADE 차이 보고서에 넣기', 'blue', 300, 80],
      ['EXPLAIN QUERY PLAN 캡처 잊지 말기', 'pink', 540, 70],
    ];
    for (const [text, color, x, y] of notes) {
      db.run('INSERT INTO notes (note_id, user_id, text, color, x, y) VALUES ($noteId, $userId, $text, $color, $x, $y)',
        { noteId: newId(), userId, text, color, x, y });
    }

    const tagId = (name) => {
      db.run('INSERT INTO tags (user_id, name) VALUES ($userId, $name) ON CONFLICT (user_id, name) DO NOTHING', { userId, name });
      return db.get('SELECT tag_id FROM tags WHERE user_id = $userId AND name = $name', { userId, name }).tag_id;
    };
    const bookmarks = [
      ['https://www.sqlite.org/lang.html', 'SQLite SQL', ['db', 'docs']],
      ['https://www.sqlite.org/eqp.html', 'EXPLAIN QUERY PLAN', ['db', 'docs']],
      ['https://expressjs.com', 'Express', ['backend']],
    ];
    for (const [url, title, tags] of bookmarks) {
      const bookmarkId = newId();
      db.run('INSERT INTO bookmarks (bookmark_id, user_id, url, title) VALUES ($bookmarkId, $userId, $url, $title)', { bookmarkId, userId, url, title });
      tags.forEach((name, position) => db.run(
        'INSERT INTO bookmark_tags (bookmark_id, tag_id, position) VALUES ($bookmarkId, $tagId, $position)',
        { bookmarkId, tagId: tagId(name), position }));
    }

    const page = (title, icon, parentId, blocks, tags = [], projectId = null) => {
      const pageId = newId();
      db.run(
        `INSERT INTO wiki_pages (page_id, user_id, parent_id, project_id, title, icon, order_index, content_json)
         VALUES ($pageId, $userId, $parentId, $projectId, $title, $icon, $order, $content)`,
        {
          pageId, userId, parentId, projectId, title, icon, order: order++,
          content: JSON.stringify({ time: Date.now(), blocks, version: 'redesign-v1' }),
        });
      tags.forEach((name, position) => db.run(
        'INSERT INTO wiki_page_tags (page_id, tag_id, position) VALUES ($pageId, $tagId, $position)',
        { pageId, tagId: tagId(name), position }));
      db.run(
        `INSERT INTO wiki_revisions (page_id, author_id, author_name, blocks_json, saved_at)
         VALUES ($pageId, $userId, '김유빈', $blocks, $savedAt)`,
        { pageId, userId, blocks: JSON.stringify(blocks), savedAt: at(-2) });
      return pageId;
    };
    const p = (text) => ({ type: 'paragraph', data: { text } });
    const h = (text, level = 2) => ({ type: 'header', data: { text, level } });
    const root = page('데이터베이스', '🗄️', null, [h('데이터베이스 수업 노트', 1), p('정규화, 트랜잭션, 인덱스 정리')], ['db'], dbProject);
    page('정규화', '📐', root, [h('1NF ~ BCNF'), p('반복 그룹 제거 → 부분 종속 제거 → 이행 종속 제거')], ['db']);
    const tx = page('트랜잭션', '🔒', root, [h('ACID'), p('SQLite는 BEGIN IMMEDIATE로 쓰기 잠금을 먼저 잡는다')], ['db']);
    page('WAL 모드', '📝', tx, [p('읽기와 쓰기가 서로 막지 않는다')]);
    page('주간 회고', '📓', null, [h('이번 주'), p('Firestore에서 SQLite로 옮기는 작업을 끝냈다.')]);
  });

  console.log(`[seed] ${DEMO_EMAIL} / ${DEMO_PASSWORD} -> ${file}`);
  db.close();
}

main().catch((err) => { console.error(err); process.exit(1); });
