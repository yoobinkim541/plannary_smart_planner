# Planary benchmark  (node v22.23.2, SQLite 3.51.3, AMD Ryzen 5 5600H with Radeon Graphics         )
data: 1000 users, 10000 projects, 200000 tasks, 62865 reminders, 30000 wiki pages; built in 16.1 s, file 53.5 MiB

## E1. Query time, median of 300 runs (ms)

| Query | Access path | Median ms | Plan |
|---|---|---:|---|
| Task list of one user | idx_tasks_user_archived_due | 2.660 | SEARCH t USING INDEX idx_tasks_user_archived_due (user_id=?); CORRELATED SCALAR SUBQUERY 2; CO-ROUTINE (subquery-1); SEARCH r USING PRIMARY KEY (task_id=?); SCAN (subquery-1); USE TEMP B-TREE FOR ORDER BY |
| Open tasks due by a date | idx_tasks_user_archived_due | 0.199 | SEARCH tasks USING INDEX idx_tasks_user_archived_due (user_id=? AND archived=? AND due_date<?) |
| Task list of one user | no index | 33.333 | SCAN t; CORRELATED SCALAR SUBQUERY 2; CO-ROUTINE (subquery-1); SEARCH r USING PRIMARY KEY (task_id=?); SCAN (subquery-1); USE TEMP B-TREE FOR ORDER BY |
| Open tasks due by a date | no index | 32.306 | SCAN tasks |
| Project progress view | GROUP BY user_id, project_id | 0.368 | CO-ROUTINE v_project_progress; SEARCH p USING INDEX idx_projects_user (user_id=?); SEARCH t USING INDEX idx_tasks_project (project_id=?) LEFT-JOIN; USE TEMP B-TREE FOR GROUP BY; SCAN v_project_progress |
| Project progress view | GROUP BY project_id (first version) | 234.790 | CO-ROUTINE v_progress_old; SCAN p USING INDEX sqlite_autoindex_projects_1; SEARCH t USING INDEX idx_tasks_project (project_id=?) LEFT-JOIN; SCAN v_progress_old |
| Delete project (FK SET NULL) | idx_tasks_project | 1.828 |  |
| Delete project (FK SET NULL) | no index on tasks.project_id | 75.217 |  |

## E3. GET /api/bootstrap for one user (200 tasks, 10 projects, 30 wiki pages)

median 15.754 ms over 100 requests, response 79.7 KiB

## E2. 100 concurrent "toggle" requests on one task (expected final state: open)

| Method | Trials ending in the correct state |
|---|---:|
| One UPDATE (completed = 1 - completed) | 20 / 20 |
| Read, then write !old (Firestore bridge pattern) | 0 / 20 |
