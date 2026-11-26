-- Representative queries over the Planary schema. Run with `npm run queries`
-- (db/queries.js binds $userId to the demo account and prints each result and its query plan).

-- name: 1. 프로젝트별 진척률 (뷰 v_project_progress)
SELECT name, total_tasks, done_tasks, progress || '%' AS progress
FROM v_project_progress
WHERE user_id = $userId
ORDER BY progress DESC, name;

-- name: 2. 오늘 할 일과 지난 마감 (LEFT JOIN 프로젝트, 우선순위 정렬)
SELECT t.title,
       COALESCE(p.name, '-') AS project,
       t.priority,
       t.due_date,
       CASE WHEN t.due_date < date('now', 'localtime') THEN '지연' ELSE '오늘' END AS state
FROM tasks t
LEFT JOIN projects p ON p.project_id = t.project_id
WHERE t.user_id = $userId
  AND t.archived = 0
  AND t.completed = 0
  AND t.due_date <= date('now', 'localtime')
ORDER BY CASE t.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, t.due_date;

-- name: 3. 태그 사용 횟수 (북마크 + 위키, UNION ALL 후 GROUP BY)
SELECT g.name AS tag,
       SUM(u.kind = 'bookmark') AS bookmarks,
       SUM(u.kind = 'wiki')     AS wiki_pages,
       COUNT(*)                 AS total
FROM tags g
JOIN (SELECT tag_id, 'bookmark' AS kind FROM bookmark_tags
      UNION ALL
      SELECT tag_id, 'wiki' FROM wiki_page_tags) u ON u.tag_id = g.tag_id
WHERE g.user_id = $userId
GROUP BY g.tag_id
ORDER BY total DESC, tag;

-- name: 4. 위키 페이지 트리 경로 (WITH RECURSIVE)
WITH RECURSIVE tree (page_id, depth, path) AS (
  SELECT page_id, 0, title
  FROM wiki_pages
  WHERE user_id = $userId AND parent_id IS NULL
  UNION ALL
  SELECT w.page_id, t.depth + 1, t.path || ' > ' || w.title
  FROM wiki_pages w
  JOIN tree t ON w.parent_id = t.page_id
)
SELECT depth, path
FROM tree
ORDER BY path;

-- name: 5. 최근 7일 일별 완료 수 (GROUP BY 날짜)
SELECT completed_date, COUNT(*) AS completed
FROM tasks
WHERE user_id = $userId
  AND completed = 1
  AND completed_date >= date('now', 'localtime', '-6 days')
GROUP BY completed_date
ORDER BY completed_date;

-- name: 6. 다른 모든 프로젝트보다 남은 작업이 많은 프로젝트 (> ALL 을 MAX 로 표현)
-- SQLite에는 "> ALL (subquery)"가 없다. x > ALL(S)는 S가 비어 있지 않을 때 x > MAX(S)와 같다.
WITH open_counts AS (
  SELECT p.project_id, p.name, COUNT(t.task_id) AS open_tasks
  FROM projects p
  LEFT JOIN tasks t ON t.project_id = p.project_id AND t.completed = 0 AND t.archived = 0
  WHERE p.user_id = $userId
  GROUP BY p.project_id
)
SELECT a.name, a.open_tasks
FROM open_counts a
WHERE a.open_tasks > (SELECT MAX(b.open_tasks) FROM open_counts b WHERE b.project_id <> a.project_id);

-- name: 7. 다가오는 알림 시각 (task_reminders 1:N, 날짜 계산)
SELECT t.title,
       t.due_date || ' ' || COALESCE(t.due_time, '09:00') AS due_at,
       r.minutes_before,
       datetime(t.due_date || ' ' || COALESCE(t.due_time, '09:00'), '-' || r.minutes_before || ' minutes') AS remind_at
FROM tasks t
JOIN task_reminders r ON r.task_id = t.task_id
WHERE t.user_id = $userId AND t.completed = 0 AND t.due_date IS NOT NULL
ORDER BY remind_at;

-- name: 8. 위키 페이지별 블록 수와 버전 수 (JSON 함수 + 상관 서브쿼리)
SELECT w.title,
       json_array_length(w.content_json, '$.blocks') AS blocks,
       (SELECT COUNT(*) FROM wiki_revisions r WHERE r.page_id = w.page_id) AS revisions,
       w.updated_at
FROM wiki_pages w
WHERE w.user_id = $userId
ORDER BY revisions DESC, w.title;
