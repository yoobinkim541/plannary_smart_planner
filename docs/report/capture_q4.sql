.headers on
.mode box
.width 5 40
.echo on
WITH RECURSIVE tree (page_id, depth, path) AS (
  SELECT page_id, 0, title FROM wiki_pages
  WHERE user_id = (SELECT user_id FROM users WHERE email = 'demo@planary.app') AND parent_id IS NULL
  UNION ALL
  SELECT w.page_id, t.depth + 1, t.path || ' > ' || w.title
  FROM wiki_pages w JOIN tree t ON w.parent_id = t.page_id
)
SELECT depth, path FROM tree ORDER BY path;
