.headers on
.mode box
.width 24 11 10 8
.echo on
SELECT name, total_tasks, done_tasks, progress || '%' AS progress
FROM v_project_progress
WHERE user_id = (SELECT user_id FROM users WHERE email = 'demo@planary.app')
ORDER BY progress DESC, name;
