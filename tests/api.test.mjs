// Integration tests for the SQLite-backed REST API (node --test).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createApp } = require("../server.js");
const { openDatabase } = require("../server/db.js");

let db;
let server;
let base;

before(async () => {
  db = openDatabase(":memory:");
  server = createApp(db).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
});

// Minimal cookie-keeping client, one per simulated browser.
function client() {
  let cookie = "";
  return async function call(method, path, body, extraHeaders = {}) {
    const headers = { ...extraHeaders };
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await fetch(`${base}/api${path}`, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
}

let seq = 0;
async function signedUpClient() {
  const call = client();
  const email = `user${++seq}@example.com`;
  const res = await call("POST", "/auth/signup", { email, password: "secret123" });
  assert.equal(res.status, 201);
  return { call, email, uid: res.body.uid };
}

test("signup, login and logout manage the session cookie", async () => {
  const { call, email } = await signedUpClient();
  assert.equal((await call("GET", "/me")).body.email, email);

  const again = await client()("POST", "/auth/signup", { email: email.toUpperCase(), password: "secret123" });
  assert.equal(again.status, 409, "email is unique case-insensitively");

  assert.equal((await call("POST", "/auth/logout")).status, 204);
  assert.equal((await call("GET", "/me")).status, 401);

  assert.equal((await call("POST", "/auth/login", { email, password: "wrong-pass" })).status, 401);
  assert.equal((await call("POST", "/auth/login", { email, password: "secret123" })).status, 200);
  assert.equal((await call("GET", "/me")).status, 200);
});

test("users cannot see or change each other's rows", async () => {
  const alice = await signedUpClient();
  const bob = await signedUpClient();
  const { body: task } = await alice.call("POST", "/tasks", { title: "Alice task" });
  const { body: project } = await alice.call("POST", "/projects", { name: "Alice project" });

  assert.deepEqual((await bob.call("GET", "/tasks")).body, []);
  assert.equal((await bob.call("POST", `/tasks/${task.id}/toggle`)).status, 404);
  assert.equal((await bob.call("DELETE", `/projects/${project.id}`)).status, 404);

  const stolen = await bob.call("POST", "/tasks", { title: "Bob task", projectId: project.id });
  assert.equal(stolen.status, 400, "trigger rejects a project owned by another user");
  assert.equal((await alice.call("GET", "/tasks")).body.length, 1);
});

test("toggle flips completion atomically and keeps completed_at consistent", async () => {
  const { call } = await signedUpClient();
  const { body: task } = await call("POST", "/tasks", { title: "Write report", dueDate: "2026-12-03", priority: "high" });

  const done = (await call("POST", `/tasks/${task.id}/toggle`, { localDate: "2026-11-26" })).body;
  assert.equal(done.completed, true);
  assert.ok(done.completedAt);
  assert.equal(done.completedDate, "2026-11-26");

  const undone = (await call("POST", `/tasks/${task.id}/toggle`, {})).body;
  assert.equal(undone.completed, false);
  assert.equal(undone.completedAt, null);
});

test("task reminders are stored as a set and replaced on edit", async () => {
  const { call } = await signedUpClient();
  const { body: task } = await call("POST", "/tasks", { title: "Exam", reminderMinutes: [10, 1440, 10] });
  assert.deepEqual(task.reminderMinutes, [1440, 10]);

  const edited = (await call("PUT", `/tasks/${task.id}`, { title: "Exam", reminderMinutes: [60] })).body;
  assert.deepEqual(edited.reminderMinutes, [60]);

  const untouched = (await call("PUT", `/tasks/${task.id}`, { title: "Exam (room 101)" })).body;
  assert.deepEqual(untouched.reminderMinutes, [60], "omitting reminderMinutes keeps them");
});

test("project progress comes from the view and deleting a project detaches its tasks", async () => {
  const { call } = await signedUpClient();
  const { body: project } = await call("POST", "/projects", { name: "DB term project" });
  const ids = [];
  for (const title of ["schema", "api", "report", "slides"]) {
    ids.push((await call("POST", "/tasks", { title, projectId: project.id })).body.id);
  }
  await call("POST", `/tasks/${ids[0]}/toggle`, {});
  await call("PATCH", `/tasks/${ids[3]}`, { archived: true });

  const [progress] = (await call("GET", "/projects")).body;
  assert.equal(progress.totalTasks, 3, "archived tasks are excluded");
  assert.equal(progress.doneTasks, 1);
  assert.equal(progress.progress, 33);

  assert.equal((await call("DELETE", `/projects/${project.id}`)).status, 204);
  const tasks = (await call("GET", "/tasks")).body;
  assert.equal(tasks.length, 4);
  assert.ok(tasks.every((t) => t.projectId === null), "ON DELETE SET NULL detached every task");
});

test("wiki tree rejects cycles and deleting a page removes its subtree and revisions", async () => {
  const { call } = await signedUpClient();
  const root = (await call("POST", "/wiki", { title: "Root" })).body.id;
  const child = (await call("POST", "/wiki", { title: "Child", parentId: root })).body.id;
  const grandchild = (await call("POST", "/wiki", { id: "client-made-id", title: "Grandchild", parentId: child })).body.id;
  assert.equal(grandchild, "client-made-id");

  assert.equal((await call("PATCH", `/wiki/${root}`, { parentId: grandchild })).status, 409);
  assert.equal((await call("PATCH", `/wiki/${root}`, { parentId: root })).status, 409);

  for (let i = 0; i < 52; i++) {
    await call("PUT", `/wiki/${child}/content`, { blocks: [{ type: "paragraph", data: { text: `v${i}` } }] });
  }
  const revisions = (await call("GET", `/wiki/${child}/revisions`)).body;
  assert.equal(revisions.length, 50, "only the newest 50 snapshots are kept");
  assert.equal(revisions[0].blocks[0].data.text, "v51");
  const pages = (await call("GET", "/wiki")).body;
  assert.equal(pages.find((p) => p.id === child).content.blocks[0].data.text, "v51");

  assert.equal((await call("DELETE", `/wiki/${root}`)).status, 204);
  assert.deepEqual((await call("GET", "/wiki")).body, []);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM wiki_revisions").n, 0);
});

test("tags are shared between bookmarks and wiki pages and pruned when unused", async () => {
  const { call, uid } = await signedUpClient();
  const { body: bm } = await call("POST", "/bookmarks", { url: "sqlite.org", tags: ["db", "docs"] });
  const page = (await call("POST", "/wiki", { title: "Notes" })).body.id;
  await call("PATCH", `/wiki/${page}`, { tags: ["db"] });

  const [bookmark] = (await call("GET", "/bookmarks")).body;
  assert.equal(bookmark.url, "https://sqlite.org");
  assert.deepEqual(bookmark.tags, ["db", "docs"]);
  const tagCount = () => db.get("SELECT COUNT(*) AS n FROM tags WHERE user_id = $uid", { uid }).n;
  assert.equal(tagCount(), 2);

  await call("DELETE", `/bookmarks/${bm.id}`);
  assert.equal(tagCount(), 1, "'docs' had no other user, 'db' is still on the wiki page");
});

test("deleting the account cascades to every owned row", async () => {
  const { call, uid } = await signedUpClient();
  await call("POST", "/projects", { name: "p" });
  await call("POST", "/tasks", { title: "t", reminderMinutes: [5] });
  await call("POST", "/notes", { text: "n" });
  await call("PATCH", "/me/settings/preferences", { theme: "light" });
  assert.equal((await call("DELETE", "/me")).status, 204);

  for (const table of ["sessions", "projects", "tasks", "notes", "user_settings"]) {
    assert.equal(db.get(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = $uid`, { uid }).n, 0, table);
  }
  assert.equal(db.get("SELECT COUNT(*) AS n FROM task_reminders").n,
    db.get("SELECT COUNT(*) AS n FROM task_reminders r JOIN tasks t USING (task_id)").n, "no orphan reminders");
});

test("settings round-trip through /me as JSON values", async () => {
  const { call } = await signedUpClient();
  await call("PATCH", "/me/settings/preferences", { theme: "light", interests: ["tasks", "wiki"] });
  await call("PATCH", "/me/settings/preferences", { theme: "dark" });
  const me = (await call("GET", "/me")).body;
  assert.deepEqual(me.preferences, { theme: "dark", interests: ["tasks", "wiki"] });
});

test("cross-site and non-JSON writes are refused", async () => {
  const { call } = await signedUpClient();
  const crossSite = await call("POST", "/tasks", { title: "x" }, { origin: "https://evil.example" });
  assert.equal(crossSite.status, 403);
  const res = await fetch(`${base}/api/auth/login`, {
    method: "POST", headers: { "content-type": "text/plain" }, body: "email=a&password=b",
  });
  assert.equal(res.status, 415);
});
