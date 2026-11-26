"""Builds the term-project report (English, A4) -> docs/report/Planary_SQLite_Report.docx.

Numbers are not typed in by hand: query results come from data/planary.db (run `npm run seed` first)
and the measurements from docs/report/bench-results.md (written by `npm run bench`).

    python docs/report/build_report.py
"""
import re
import sqlite3
from pathlib import Path

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
OUT = HERE / "Planary_SQLite_Report.docx"

# ── measured inputs ─────────────────────────────────────────────────────────

bench = (HERE / "bench-results.md").read_text(encoding="utf-8")
env_line = bench.splitlines()[0].lstrip("# ").strip()
data_line = next(l for l in bench.splitlines() if l.startswith("data:"))
m = re.search(r"\(node (v[\d.]+), SQLite ([\d.]+), (.+?)\s*\)", env_line)
NODE, SQLITE, CPU = m.group(1), m.group(2), re.sub(r"\s+", " ", m.group(3)).strip()


def md_rows(title_prefix):
    block = bench.split(f"## {title_prefix}")[1].split("\n## ")[0]
    rows = [l for l in block.splitlines() if l.startswith("|")][2:]
    return [[c.strip() for c in r.strip("|").split("|")] for r in rows]


E1 = md_rows("E1")
E2 = md_rows("E2")
E3 = re.search(r"median ([\d.]+) ms over (\d+) requests, response ([\d.]+) KiB", bench)


def e1(query, path_prefix):
    return next(r for r in E1 if r[0].startswith(query) and r[1].startswith(path_prefix))


t_list_idx, t_list_scan = e1("Task list of one user", "idx")[2], e1("Task list of one user", "no index")[2]
t_due_idx, t_due_scan = e1("Open tasks due by a date", "idx")[2], e1("Open tasks due by a date", "no index")[2]
t_view_new, t_view_old = e1("Project progress view", "GROUP BY user_id")[2], e1("Project progress view", "GROUP BY project_id")[2]
t_del_idx, t_del_scan = e1("Delete project", "idx")[2], e1("Delete project", "no index")[2]
ratio = lambda a, b: f"{float(b) / float(a):.0f}"
atomic_ok, rmw_ok = E2[0][1], E2[1][1]
counts = re.search(r"data: (\d+) users, (\d+) projects, (\d+) tasks, (\d+) reminders, (\d+) wiki pages", data_line)
N_USERS, N_PROJECTS, N_TASKS, N_REMINDERS, N_PAGES = (int(x) for x in counts.groups())

db = sqlite3.connect(ROOT / "data" / "planary.db")
demo_uid = db.execute("SELECT user_id FROM users WHERE email = 'demo@planary.app'").fetchone()[0]
Q1 = db.execute("""SELECT name, total_tasks, done_tasks, progress || '%' FROM v_project_progress
                   WHERE user_id = ? ORDER BY progress DESC, name""", (demo_uid,)).fetchall()
Q4 = db.execute("""WITH RECURSIVE tree (page_id, depth, path) AS (
                     SELECT page_id, 0, title FROM wiki_pages WHERE user_id = ? AND parent_id IS NULL
                     UNION ALL
                     SELECT w.page_id, t.depth + 1, t.path || ' > ' || w.title
                     FROM wiki_pages w JOIN tree t ON w.parent_id = t.page_id)
                   SELECT depth, path FROM tree ORDER BY path""", (demo_uid,)).fetchall()
TABLES = db.execute("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").fetchone()[0]
TRIGGERS = db.execute("SELECT COUNT(*) FROM sqlite_master WHERE type = 'trigger'").fetchone()[0]
INDEXES = db.execute("SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%'").fetchone()[0]
SCHEMA = []  # (relation, primary key, columns, foreign keys) for Appendix A, read from the live database
for (name,) in db.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid"):
    cols = db.execute(f"PRAGMA table_info({name})").fetchall()  # cid, name, type, notnull, default, pk
    pk = [c[1] for c in sorted(cols, key=lambda c: c[5]) if c[5]]
    col_text = ", ".join(f"{c[1]} {c[2]}" + (" NOT NULL" if c[3] and not c[5] else "") for c in cols)
    fks = db.execute(f"PRAGMA foreign_key_list({name})").fetchall()  # id, seq, table, from, to, on_update, on_delete
    fk_text = "; ".join(f"{f[3]} → {f[2]}" + (f" ({f[6]})" if f[6] != "NO ACTION" else "") for f in fks)
    SCHEMA.append((name, f"PK ({', '.join(pk)})", col_text, fk_text or "—"))
db.close()

# ── document helpers ────────────────────────────────────────────────────────

doc = Document()
sec = doc.sections[0]
sec.page_height, sec.page_width = Cm(29.7), Cm(21.0)
sec.left_margin = sec.right_margin = Cm(2.0)
sec.top_margin = sec.bottom_margin = Cm(1.8)

base = doc.styles["Normal"]
base.font.name = "Times New Roman"
base.font.size = Pt(10.5)
base.element.rPr.rFonts.set(qn("w:eastAsia"), "Batang")
base.paragraph_format.space_after = Pt(4)
base.paragraph_format.line_spacing = 1.08
for name, size in (("Heading 1", 13), ("Heading 2", 11)):
    st = doc.styles[name]
    st.font.name = "Times New Roman"
    st.element.rPr.rFonts.set(qn("w:eastAsia"), "Batang")
    st.font.size = Pt(size)
    st.font.bold = True
    st.font.color.rgb = RGBColor(0, 0, 0)
    st.paragraph_format.space_before = Pt(8 if name == "Heading 1" else 5)
    st.paragraph_format.space_after = Pt(3)


def para(text="", bold_lead=None, align=None, size=None, italic=False, after=None):
    p = doc.add_paragraph()
    if bold_lead:
        r = p.add_run(bold_lead)
        r.bold = True
    for i, chunk in enumerate(re.split(r"`([^`]+)`", text)):
        r = p.add_run(chunk)
        if i % 2:
            r.font.name = "Consolas"
            r.font.size = Pt(9)
        if italic:
            r.italic = True
        if size:
            r.font.size = Pt(size)
    if align:
        p.alignment = align
    else:
        p.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    if after is not None:
        p.paragraph_format.space_after = Pt(after)
    return p


def bullets(items):
    for lead, text in items:
        p = doc.add_paragraph(style="List Bullet")
        p.paragraph_format.space_after = Pt(1)
        if lead:
            p.add_run(lead).bold = True
        for i, chunk in enumerate(re.split(r"`([^`]+)`", text)):
            r = p.add_run(chunk)
            if i % 2:
                r.font.name = "Consolas"
                r.font.size = Pt(9)


def code(text):
    p = doc.add_paragraph()
    p.paragraph_format.space_after = Pt(4)
    p.paragraph_format.left_indent = Cm(0.4)
    pPr = p._p.get_or_add_pPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:fill"), "F3F3F3")
    pPr.append(shd)
    r = p.add_run(text.strip("\n"))
    r.font.name = "Consolas"
    r.font.size = Pt(8)
    return p


def caption(text):
    p = para(text, align=WD_ALIGN_PARAGRAPH.CENTER, size=9, italic=True, after=6)
    return p


def figure(path, width_cm, text):
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_after = Pt(1)
    p.add_run().add_picture(str(path), width=Cm(width_cm))
    caption(text)


def table(header, rows, widths=None, size=8.5):
    t = doc.add_table(rows=1, cols=len(header))
    t.style = "Table Grid"
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    for i, h in enumerate(header):
        cell = t.rows[0].cells[i]
        cell.text = ""
        run = cell.paragraphs[0].add_run(h)
        run.bold = True
        run.font.size = Pt(size)
    for row in rows:
        cells = t.add_row().cells
        for i, v in enumerate(row):
            cells[i].text = ""
            cells[i].paragraphs[0].add_run(str(v)).font.size = Pt(size)
    for row in t.rows:
        for i, cell in enumerate(row.cells):
            cell.paragraphs[0].paragraph_format.space_after = Pt(0)
            if widths:
                cell.width = Cm(widths[i])
    return t


# ── title ───────────────────────────────────────────────────────────────────

p = para("From Documents to Relations: Rebuilding the Planary Workspace on SQLite",
         align=WD_ALIGN_PARAGRAPH.CENTER, size=16, after=2)
p.runs[0].bold = True
para("Yoobin Kim · Database Systems Term Project · Seoul National University of Science and Technology",
     align=WD_ALIGN_PARAGRAPH.CENTER, size=10, after=1)
para("Service: https://planary-db.ybkim.pe.kr", align=WD_ALIGN_PARAGRAPH.CENTER, size=9.5, after=8)

# ── abstract ────────────────────────────────────────────────────────────────

doc.add_heading("Abstract", level=1)
para("Planary is a personal workspace web application for tasks, projects, a block-based wiki, sticky notes and "
     "bookmarks. Its first version stored everything in Google Cloud Firestore, a document database, so references "
     "such as task → project or page → parent page were plain string fields that the browser had to keep consistent "
     "with extra reads and batched writes. This project replaces that data layer with a relational schema on SQLite, "
     f"served by a small Express REST API, while the React interface stays unchanged. The schema has {TABLES} tables, "
     f"one view and {TRIGGERS} triggers; foreign-key actions, CHECK constraints and transactions now enforce what the "
     f"client used to do by hand. On a synthetic data set of {N_USERS:,} users and {N_TASKS:,} tasks, the indexed task "
     f"list of one user takes {t_list_idx} ms, and a single UPDATE keeps a completion toggle correct under 100 "
     f"concurrent requests ({atomic_ok} trials), while the original read-then-write pattern ended correct in "
     f"{rmw_ok}. The service runs as one Docker container behind a Cloudflare Tunnel.")

# ── 1 introduction ──────────────────────────────────────────────────────────

doc.add_heading("1. Introduction", level=1)
para("Personal productivity tools hold small but highly connected data: a task belongs to a project, wiki pages form a "
     "tree, tags are shared between bookmarks and pages, and every row belongs to exactly one user. Users expect this "
     "data to stay consistent when they delete a project, reorganise pages or click a checkbox twice in a hurry, and "
     "they rarely notice the bookkeeping that makes it so until it fails.")
para("Planary was first built on Firestore. A document database has no foreign keys, no joins and no constraints "
     "across documents, so the client implemented them itself. Deleting a project queried all of the user's tasks "
     "that pointed to it, cleared the reference in a batch, and only then deleted the project document. Completing "
     "a task read the document and wrote back the negated flag. Deleting a wiki page removed the page document but "
     "not its revisions subcollection, because Firestore does not delete subcollections with their parent [2]. Each of "
     "these paths costs extra round trips and leaves a window in which a failure or a second request breaks the data.")
para("The usual remedies inside Firestore are security rules, which check ownership one document at a time but cannot "
     "check a reference to another document, client-side batches and transactions, and denormalisation. They move "
     "integrity into application code that every client must repeat correctly.")
para("This project instead moves the data into a relational database. The entities and relationships are modelled "
     "with an E-R diagram, mapped to a normalised SQLite schema, and exposed through a REST API that scopes every "
     "statement to the signed-in user. Referential actions (ON DELETE CASCADE / SET NULL), triggers, a view and "
     "single-statement updates replace the client-side bookkeeping. The existing React UI is kept as it is; only its "
     "data bridge is rewritten. The evaluation measures query plans and latency on a synthetic data set, checks "
     "correctness under concurrent requests, and shows the results of representative queries.")
para("The contributions of this work are:", after=1)
bullets([
    ("Analysis. ", "The data paths of the Firestore version are traced and their integrity gaps listed (Section 2)."),
    ("Design and implementation. ", f"An E-R model, a {TABLES}-table relational schema with referential actions, "
     "triggers and a view, and an Express + SQLite API that serves the unchanged UI (Section 3)."),
    ("Evaluation. ", "Index and view-definition effects with EXPLAIN QUERY PLAN, a concurrency experiment, "
     "end-to-end latency and an automated test suite (Section 4)."),
])
para("Section 2 gives the background, Section 3 the design and implementation, Section 4 the evaluation, and "
     "Section 5 concludes. Appendix A lists every relation with its columns and foreign keys.")

# ── 2 background ────────────────────────────────────────────────────────────

doc.add_heading("2. Background and Motivation", level=1)
doc.add_heading("2.1 Planary", level=2)
para("Planary combines a task list with priorities, due dates and reminders, projects with a progress ring, a "
     "Notion-style wiki with nested pages and version history, a sticky-note board, and bookmarks with tags (Fig. 1). "
     "The UI is a React application that talks to its data layer only through browser events such as "
     "`planary:create-task` and `planary:tasks-loaded`; this boundary is what made it possible to swap the database "
     "without rewriting the screens.")
figure(HERE / "screen_projects.png", 13.5, "Fig. 1. Projects page of the SQLite version; the progress rings come from the view v_project_progress.")

doc.add_heading("2.2 What the document model left to the client", level=2)
para("Reading the Firestore version (bridge file, 1,254 lines) gives the following list. Each row is a rule that a "
     "relational database can enforce itself.", after=3)
table(["Operation", "Firestore version", "Problem"], [
    ["Delete project", "query tasks with projectId → batch update → delete project", "3 round trips; project delete is outside the batch"],
    ["Complete task", "get() then update({completed: !old})", "two clicks can read the same old value (lost update)"],
    ["Edit task", "get() then set()", "extra read on every save"],
    ["Delete wiki page", "delete page document", "revisions subcollection is left behind"],
    ["Save wiki page", "update page, then add revision (best effort)", "page and history can disagree"],
    ["Archived tasks", "listener filters archived == false", "archived tasks vanish from the Archive page after a reload"],
    ["Tags, reminders", "arrays inside documents", "no shared tag list, no query by tag"],
    ["Project progress", "computed in the browser from loaded tasks", "every client repeats the aggregation"],
], widths=[2.8, 6.4, 7.8])
caption("Table 1. Integrity rules the Firestore version (commit 877cdab) implemented, or missed, in the client.")

doc.add_heading("2.3 SQLite", level=2)
para("SQLite is an in-process, self-contained, serverless, zero-configuration and transactional SQL engine [1]. The "
     "database is one file that the server process reads and writes directly. For a single web server that owns its "
     "data this removes the operational cost of a database server, and it makes the project easy to reproduce: the "
     "schema file and the database file are the whole database. Node.js 22 ships a built-in binding (`node:sqlite`), "
     "so the server needs no native add-on.")

# ── 3 design ────────────────────────────────────────────────────────────────

doc.add_heading("3. Design and Implementation", level=1)
doc.add_heading("3.1 Overall architecture", level=2)
para("The goal is to make the database the single source of truth for integrity while leaving the user interface "
     "untouched. The browser keeps its optimistic updates, but every change is sent to the server, and after the "
     "write queue drains the affected collections are read back and replace the optimistic state (Fig. 2). The "
     "server is the only component that opens the database, and every statement it runs is restricted by the "
     "session's user_id.")
figure(HERE / "arch_diagram.png", 16.5, "Fig. 2. Overall architecture.")
para("Every user action follows the same procedure:", after=1)
for step in [
    "The React component updates its own state at once and dispatches an event such as planary:toggle-task.",
    "sql-bridge.jsx turns the event into a REST call and appends it to a FIFO write queue, so requests reach the "
    "server in the order the user made them.",
    "The server checks the session cookie (sessions ⨝ users) and rejects cross-origin or non-JSON writes.",
    "The route runs its statements, scoped by user_id, in one transaction; constraint or trigger violations roll "
    "back and return HTTP 400/409.",
    "When the queue is empty, the bridge re-reads each collection a write touched (tasks also refresh projects, "
    "whose progress comes from the view) and dispatches planary:*-loaded, which replaces the optimistic state.",
]:
    p = doc.add_paragraph(style="List Number")
    p.paragraph_format.space_after = Pt(1)
    p.add_run(step)

doc.add_heading("3.2 E-R model", level=2)
para("Fig. 3 shows the E-R diagram in the textbook notation [3]. user owns every content entity; each of those "
     "participates totally in its owns relationship (double line), and the arrow marks the one side. task and "
     "wiki_page may belong to a project (partial participation). wiki_page has a recursive parent_of relationship "
     "with the roles parent and child. reminder, revision and setting are weak entities: a reminder exists only for "
     "its task and is identified by minutes_before. Tags are linked to bookmarks and wiki pages through two "
     "many-to-many tagged relationships that carry the attribute position (the tag order). progress ( ) on project is "
     "a derived attribute.")
figure(HERE / "er_diagram.png", 17.0, "Fig. 3. E-R diagram of Planary.")

doc.add_heading("3.3 Relational schema and integrity rules", level=2)
para(f"The E-R model maps to {TABLES} tables, one view, {TRIGGERS} triggers and {INDEXES} secondary indexes "
     "(db/schema.sql). Table 2 lists the mapping decisions that are not one-to-one; Appendix A lists every column.", after=3)
table(["E-R construct", "Relation", "Key / rule"], [
    ["owns (1:N, total)", "user_id column in every content table", "NOT NULL, FK → users ON DELETE CASCADE"],
    ["belongs_to, links (N:1, partial)", "tasks.project_id, wiki_pages.project_id", "nullable FK ON DELETE SET NULL"],
    ["parent_of (recursive)", "wiki_pages.parent_id", "FK → wiki_pages ON DELETE CASCADE, CHECK parent ≠ self"],
    ["reminder (weak)", "task_reminders(task_id, minutes_before)", "composite PK, CASCADE with the task"],
    ["setting (weak)", "user_settings(user_id, scope, setting_key)", "composite PK, WITHOUT ROWID, value is JSON"],
    ["revision (weak)", "wiki_revisions(revision_id, page_id, …)", "surrogate PK for ordering, CASCADE, newest 50 kept"],
    ["tagged (M:N + position)", "bookmark_tags, wiki_page_tags", "PK (owner_id, tag_id), position column"],
    ["progress ( ) (derived)", "view v_project_progress", "COUNT / SUM over non-archived tasks"],
], widths=[4.0, 6.0, 7.0])
caption("Table 2. Mapping from the E-R model to relations.")
bullets([
    ("Same-owner references. ", "A task must not point at another user's project. A composite FK (project_id, user_id) "
     "cannot express this together with ON DELETE SET NULL, because SET NULL would also clear user_id, so "
     "BEFORE INSERT/UPDATE triggers check the owner and RAISE(ABORT)."),
    ("Domain rules. ", "CHECK constraints for priority values, ISO dates (GLOB), note length ≤ 1500, URL scheme, JSON "
     "validity (json_valid), and (completed = 1) = (completed_at IS NOT NULL)."),
    ("Uniqueness. ", "users.email is UNIQUE COLLATE NOCASE; tags are UNIQUE (user_id, name)."),
])

doc.add_heading("3.4 Implementation", level=2)
para("The server opens one synchronous connection, turns on WAL journaling and foreign keys, applies the schema once "
     "(tracked with PRAGMA user_version) and caches prepared statements. Multi-statement writes go through a small "
     "transaction helper:", after=2)
code("""
const db = new DatabaseSync(file);
db.exec('PRAGMA journal_mode = WAL'); db.exec('PRAGMA foreign_keys = ON'); db.exec('PRAGMA busy_timeout = 5000');
tx(fn) { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; }
         catch (e) { db.exec('ROLLBACK'); throw e; } }
""")
para("The statements below replace the client logic of Table 1. Completing a task is one UPDATE whose SET clause reads "
     "the old row, so it cannot lose a concurrent flip; deleting a project is one DELETE, and the FK actions detach its "
     "tasks and pages; moving a wiki page first walks the subtree with a recursive CTE to reject cycles:", after=2)
code("""
UPDATE tasks SET completed = 1 - completed,
       completed_at = CASE WHEN completed = 0 THEN $now ELSE NULL END
 WHERE task_id = $taskId AND user_id = $userId;

DELETE FROM projects WHERE project_id = $projectId AND user_id = $userId;   -- tasks/pages: SET NULL

WITH RECURSIVE subtree(page_id) AS (
  SELECT $pageId UNION SELECT w.page_id FROM wiki_pages w JOIN subtree s ON w.parent_id = s.page_id)
SELECT 1 FROM subtree WHERE page_id = $newParentId;                          -- found → 409 Conflict
""")
para("Saving a wiki page updates content_json, inserts a revision and deletes revisions beyond the newest 50 in one "
     "transaction. Sticky notes use INSERT … ON CONFLICT DO UPDATE … WHERE notes.user_id = excluded.user_id, so a "
     "client-generated id can be re-posted but can never overwrite another user's note. In the browser, sql-bridge.jsx "
     "listens to the same planary:* events as before, sends writes through one FIFO queue so the server sees them in "
     "order, and re-reads each touched collection once the queue is empty. Passwords are hashed with scrypt and a "
     "per-user salt; the session cookie is HttpOnly and SameSite=Lax, only its SHA-256 is stored, and state-changing "
     "requests must be same-origin JSON.")

doc.add_heading("3.5 Stability, robustness and overhead", level=2)
para("One connection serialises all statements, so there are no lock conflicts inside the process; WAL lets readers "
     "continue during a write if more processes are added. Because node:sqlite is synchronous, a query blocks the "
     "event loop for its duration; the per-request queries measured in Section 4 take about a millisecond, so this "
     "is acceptable at the target scale, but long analytical queries would have to move to a worker. Constraint "
     "violations surface as HTTP 400 instead of corrupt rows, and an unknown schema version stops the server at "
     "start-up. The price of the design is extra reads: after each burst of writes the bridge re-fetches the changed "
     "collections, and the cross-device live updates that Firestore listeners provided are not reproduced.")

doc.add_heading("3.6 Reproducing the system", level=2)
para("The source code, schema and all scripts used in this report are in one repository. With Node.js 22.13 or "
     "newer (for the built-in node:sqlite module) the system is reproduced with:", after=2)
code("""
npm install
npm run seed      # creates data/planary.db from db/schema.sql and a demo account
npm start         # http://127.0.0.1:3000, login demo@planary.app / planary123
npm run queries   # runs db/queries.sql and prints every result with EXPLAIN QUERY PLAN (Section 4.1)
npm run bench     # synthetic data set and the measurements of Sections 4.3-4.5
npm test          # API integration tests and static routing test
docker compose up -d --build   # the deployment used for https://planary-db.ybkim.pe.kr
""")
para("The figures in this report are generated by docs/report/er_diagram.py and arch_diagram.py, and the report "
     "itself by docs/report/build_report.py, which reads the query results from the database and the measurements "
     "from the benchmark output instead of copying numbers by hand.")

# ── 4 evaluation ────────────────────────────────────────────────────────────

doc.add_heading("4. Evaluation", level=1)
para(f"All measurements ran on one laptop ({CPU}, Node.js {NODE}, SQLite {SQLITE}). The synthetic data set "
     f"(db/bench.js) has {N_USERS:,} users with {N_PROJECTS // N_USERS} projects, {N_TASKS // N_USERS} tasks and "
     f"{N_PAGES // N_USERS} wiki pages each ({N_TASKS:,} tasks, {N_REMINDERS:,} reminders in total). Query times are "
     "medians over 300 runs with a random user each time.")

doc.add_heading("4.1 Executing queries", level=2)
para("db/queries.sql holds eight representative queries (joins, GROUP BY, UNION ALL, recursive CTE, JSON functions, "
     "date arithmetic); `npm run queries` prints each result and its query plan for the demo account. Two results:",
     after=3)
table(["project", "total", "done", "progress"], [list(r) for r in Q1], widths=[6, 2, 2, 2.4])
caption("Table 3. SELECT … FROM v_project_progress WHERE user_id = ? (demo account).")
table(["depth", "path (WITH RECURSIVE)"], [list(r) for r in Q4], widths=[1.6, 10])
caption("Table 4. Wiki tree paths built with a recursive CTE.")
para("SQLite has no '> ALL (subquery)'; query 6 (\"the project with more open tasks than every other project\") is "
     "written with MAX, which is equivalent when the subquery is not empty.")

doc.add_heading("4.2 Round trips per user action", level=2)
table(["Action", "Firestore version", "SQLite version"], [
    ["Open the app", "7 snapshot listeners", "1 request (GET /api/bootstrap)"],
    ["Complete a task", "2 (get, update), not atomic", "1 write (single UPDATE) + re-read"],
    ["Edit a task", "2 (get, set)", "1 write (PUT) + re-read"],
    ["Delete a project", "3 (query, batch, delete)", "1 write (DELETE, FK actions) + re-read"],
    ["Save a wiki page", "2 separate writes", "1 write (one transaction) + re-read"],
], widths=[3.6, 6.2, 7.2])
caption("Table 5. Network round trips per action, counted from the source of both versions.")
para("Every write in the SQLite version is one request and one transaction. The re-read after the write queue drains is "
     "the cost of keeping the server authoritative (Section 3.5); writes in a burst share one re-read.")

doc.add_heading("4.3 Indexes and view definition", level=2)
table(["Query", "Access path", "Median (ms)"], [
    ["Task list of one user (API query)", "idx_tasks_user_archived_due", t_list_idx],
    ["", "no index (SCAN tasks)", t_list_scan],
    ["Open tasks due by a date", "idx_tasks_user_archived_due", t_due_idx],
    ["", "no index (SCAN tasks)", t_due_scan],
    ["Project progress for one user", "view GROUP BY user_id, project_id", t_view_new],
    ["", "view GROUP BY project_id (first version)", t_view_old],
    ["Delete one project (FK SET NULL)", "idx_tasks_project", t_del_idx],
    ["", "no index on tasks.project_id", t_del_scan],
], widths=[5.6, 7.4, 2.6])
caption(f"Table 6. Query time on {N_TASKS:,} tasks.")
para(f"The composite index (user_id, archived, due_date) turns a full table scan into a range search on one user's "
     f"rows: the due-date query becomes {ratio(t_due_idx, t_due_scan)}× faster and the full task list "
     f"{ratio(t_list_idx, t_list_scan)}× faster (the latter also sorts and runs a correlated subquery per row, which "
     f"the index does not remove). The largest gain came from the view. In its first version the view grouped only "
     f"by project_id, so SQLite could not push WHERE user_id = ? into it and aggregated all {N_PROJECTS:,} projects "
     "on every call (plan: SCAN p, then filter). Adding user_id to GROUP BY lets the optimiser push the predicate "
     f"down and use idx_projects_user (plan: SEARCH p USING INDEX idx_projects_user), {ratio(t_view_new, t_view_old)}× "
     "faster. Finally, ON DELETE SET NULL has to find the child rows; without an index on tasks.project_id each "
     f"project delete scans the tasks table ({ratio(t_del_idx, t_del_scan)}× slower).")

doc.add_heading("4.4 Concurrent toggles", level=2)
para("100 clients send a toggle for the same task at the same time, 20 trials. After an even number of flips the task "
     "must end open. The second row replays the Firestore bridge's pattern (read the task, then write the negated "
     "value) against the same server.", after=3)
table(["Method", "Trials ending in the correct state"], [[E2[0][0], atomic_ok], [E2[1][0], rmw_ok]], widths=[10, 5])
caption("Table 7. Correctness under 100 concurrent toggles.")
para("With read-then-write, most clients read the same old value before any write lands, so the writes overwrite each "
     "other and flips are lost. The single UPDATE evaluates 1 - completed on the current row inside the statement, so "
     "every request flips exactly once regardless of interleaving. Firestore could also avoid the race with a "
     "client-side transaction, but that costs at least two round trips and is retried whenever a write conflicts; "
     "the relational version needs one statement.")

doc.add_heading("4.5 End-to-end latency and tests", level=2)
para(f"GET /api/bootstrap, which returns all data of one user (200 tasks, 10 projects, 30 wiki pages), took a median "
     f"of {E3.group(1)} ms over {E3.group(2)} requests and returned {E3.group(3)} KiB. The API has an automated "
     "integration suite (tests/api.test.mjs, node --test) covering sign-up and sessions, isolation between users, "
     "the atomic toggle, reminder sets, the progress view and SET NULL, wiki cycle rejection and cascading delete with "
     "the 50-revision limit, tag sharing and pruning, account deletion cascades and the cross-site request guard; all "
     "10 tests pass. The UI flows (sign-up, login, tasks, wiki editing, notes, projects, logout) were also checked "
     "in a real browser against the deployed service.")

# ── 5 conclusion ────────────────────────────────────────────────────────────

doc.add_heading("5. Conclusion", level=1)
para("Moving Planary from Firestore to SQLite turned client-side bookkeeping into declarative rules: foreign-key "
     "actions detach or delete dependent rows, triggers keep references within one user, a view computes progress, "
     "and single statements or transactions replace read-then-write sequences. Every user action became one request "
     "and one transaction, queries use indexes, and the toggle stays correct under concurrent requests where the old "
     "pattern failed in every trial. The main things learned were that a view's GROUP BY decides whether a WHERE "
     "clause can reach an index, and that every foreign key needs an index on the child column for its ON DELETE "
     "action. The limits are a single writer process, no live push to other devices, and the school e-Class "
     "integration, which was not ported. Server-sent events for live updates, and MySQL if the service ever needs "
     "several application servers, are natural next steps.")

doc.add_heading("References", level=1)
for ref in [
    "[1] SQLite documentation: About SQLite; Foreign Key Support; EXPLAIN QUERY PLAN; The WITH Clause. https://www.sqlite.org/docs.html",
    "[2] Google Cloud, Firestore documentation: Delete data (deleting a document does not delete its subcollections). https://firebase.google.com/docs/firestore/manage-data/delete-data",
    "[3] A. Silberschatz, H. F. Korth, S. Sudarshan, Database System Concepts, 7th ed., McGraw-Hill, 2019.",
]:
    para(ref, size=9, align=WD_ALIGN_PARAGRAPH.LEFT, after=1)

# ── appendix ────────────────────────────────────────────────────────────────

doc.add_page_break()
doc.add_heading("Appendix A. Relational schema", level=1)
para("Generated from the database (PRAGMA table_info / foreign_key_list). FK actions other than NO ACTION are shown in "
     "parentheses. CHECK constraints, triggers and indexes are in db/schema.sql.", size=9, after=3)
table(["Relation", "Primary key", "Columns", "Foreign keys"], [list(r) for r in SCHEMA],
      widths=[2.4, 2.8, 8.2, 3.6], size=7.5)

doc.save(OUT)
print("wrote", OUT)
