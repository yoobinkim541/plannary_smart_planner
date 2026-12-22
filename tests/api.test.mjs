// Black-box tests of the REST API: they talk HTTP to the built server and look into its database file.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { openFile, startServer, temporaryDirectory } from "./server.mjs";

// Sample parameters and account from https://github.com/firebase/scrypt (password "user1password"). The salt and hash
// are in the URL-safe alphabet, as in the accounts exported from Firebase.
const FIREBASE_HASH_CONFIG = JSON.stringify({
  signerKey: "jxspr8Ki0RYycVU8zykbdLGjFQ3McFUH0uiiTvC8pVMXAn210wjLNmdZJzxUECKbm0QsEmYUSDzZvpjeJ9WmXA==",
  saltSeparator: "Bw==", rounds: 8, memoryCost: 14,
});
const FIREBASE_USER_HASH = "firebase$42xEC-ixf3L2lw==$lSrfV15cpx95_sZS2W9c9Kp6i_LVgQNDNC_qzrCnh1SAyZvqmZqAjTdn3aoItz-VHjoZilo78198JAdRuid5lQ==";

let db;
let server;
let base;

const one = (sql, ...params) => db.prepare(sql).get(...params);
const run = (sql, ...params) => db.prepare(sql).run(...params);

before(async () => {
  server = await startServer({ env: { FIREBASE_HASH_CONFIG } });
  base = server.base;
  db = openFile(server.file);
});

after(async () => {
  db.close();
  await server.remove();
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
  assert.equal(one("SELECT COUNT(*) AS n FROM wiki_revisions").n, 0);
});

test("tags are shared between bookmarks and wiki pages and pruned when unused", async () => {
  const { call, uid } = await signedUpClient();
  const { body: bm } = await call("POST", "/bookmarks", { url: "sqlite.org", tags: ["db", "docs"] });
  const page = (await call("POST", "/wiki", { title: "Notes" })).body.id;
  await call("PATCH", `/wiki/${page}`, { tags: ["db"] });

  const [bookmark] = (await call("GET", "/bookmarks")).body;
  assert.equal(bookmark.url, "https://sqlite.org");
  assert.deepEqual(bookmark.tags, ["db", "docs"]);
  const tagCount = () => one("SELECT COUNT(*) AS n FROM tags WHERE user_id = ?", uid).n;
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
    assert.equal(one(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`, uid).n, 0, table);
  }
  assert.equal(one("SELECT COUNT(*) AS n FROM task_reminders").n,
    one("SELECT COUNT(*) AS n FROM task_reminders r JOIN tasks t USING (task_id)").n, "no orphan reminders");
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

test("accounts moved from Firebase sign in with their old password and are rehashed to scrypt", async () => {
  run("INSERT INTO users (email, password_hash, display_name) VALUES ('moved@example.com', ?, 'Moved')", FIREBASE_USER_HASH);
  const call = client();
  assert.equal((await call("POST", "/auth/login", { email: "moved@example.com", password: "wrong-pass" })).status, 401);
  assert.equal((await call("POST", "/auth/login", { email: "moved@example.com", password: "user1password" })).status, 200);
  assert.match(one("SELECT password_hash FROM users WHERE email = 'moved@example.com'").password_hash, /^scrypt\$/);
  assert.equal((await client()("POST", "/auth/login", { email: "moved@example.com", password: "user1password" })).status, 200);
});

test("Google-only accounts can set a first password without a current one", async () => {
  const { lastInsertRowid } = run("INSERT INTO users (email, password_hash, display_name) VALUES ('google-only@example.com', '!', 'G')");
  assert.equal((await client()("POST", "/auth/login", { email: "google-only@example.com", password: "!" })).status, 401);
  // Stand-in for a Google sign-in: a session row for this account.
  const token = "google-only-session-token";
  run("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, '2999-01-01T00:00:00.000Z')",
    crypto.createHash("sha256").update(token).digest("hex"), lastInsertRowid);
  const set = await fetch(`${base}/api/me/password`, {
    method: "POST", headers: { "content-type": "application/json", cookie: `planary_session=${token}` },
    body: JSON.stringify({ next: "first-password" }),
  });
  assert.equal(set.status, 204);
  assert.equal((await client()("POST", "/auth/login", { email: "google-only@example.com", password: "first-password" })).status, 200);
});

test("guests get a private example workspace without signing in", async () => {
  const first = client();
  const second = client();
  const a = await first("POST", "/auth/guest", {});
  const b = await second("POST", "/auth/guest", {});
  assert.equal(a.status, 201);
  assert.equal(a.body.isGuest, true);
  assert.notEqual(a.body.uid, b.body.uid);
  const boot = (await first("GET", "/bootstrap")).body;
  assert.ok(boot.tasks.length > 0 && boot.wiki.length > 0, "example data is there");
  assert.deepEqual(boot.projects.map((p) => p.name), ["데이터베이스 텀프로젝트", "알고리즘 과제", "생활"], "in the same order for everyone");
  await first("POST", "/tasks", { title: "only in guest A" });
  assert.ok(!(await second("GET", "/tasks")).body.some((t) => t.title === "only in guest A"));
  const again = await first("POST", "/auth/guest", {});
  assert.equal(again.body.uid, a.body.uid, "an existing guest keeps the same space");
  assert.equal((await first("POST", "/me/password", { next: "secret123" })).status, 400, "guests convert by signing up");
});

test("signing up from a guest session keeps the guest's data", async () => {
  const call = client();
  const guest = (await call("POST", "/auth/guest", {})).body;
  await call("POST", "/tasks", { title: "made while browsing" });
  const res = await call("POST", "/auth/signup", { email: "converted@example.com", password: "secret123" });
  assert.equal(res.status, 200);
  assert.equal(res.body.uid, guest.uid);
  assert.equal(res.body.isGuest, false);
  const fresh = client();
  assert.equal((await fresh("POST", "/auth/login", { email: "converted@example.com", password: "secret123" })).status, 200);
  assert.ok((await fresh("GET", "/tasks")).body.some((t) => t.title === "made while browsing"));
  assert.equal((await client()("POST", "/auth/signup", { email: "x@guest.planary", password: "secret123" })).status, 400);
});

// ── Android app ──────────────────────────────────────────────────────────────

// Client that behaves like the Android app: no cookie jar, the token from the sign-in body as a bearer header.
function appClient() {
  let token = null;
  const call = async (method, path, body) => {
    const headers = { "x-planary-client": "android" };
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await fetch(`${base}/api${path}`, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    if (json && json.sessionToken) token = json.sessionToken;
    return { status: res.status, body: json, setCookie: res.headers.get("set-cookie") };
  };
  call.token = () => token;
  return call;
}

test("the app signs in with a bearer token and never gets a cookie", async () => {
  const app = appClient();
  const signup = await app("POST", "/auth/signup", { email: "app-user@example.com", password: "secret123" });
  assert.equal(signup.status, 201);
  assert.ok(signup.body.sessionToken, "token in the body");
  assert.equal(signup.setCookie, null, "no cookie for the app");
  assert.equal((await app("GET", "/me")).body.email, "app-user@example.com");
  assert.equal((await app("POST", "/tasks", { title: "from the phone" })).status, 201);

  // Browsers never see the token in a body.
  const web = await client()("POST", "/auth/login", { email: "app-user@example.com", password: "secret123" });
  assert.equal(web.status, 200);
  assert.equal(web.body.sessionToken, undefined);

  const stale = app.token();
  assert.equal((await app("POST", "/auth/logout")).status, 204);
  const after = await fetch(`${base}/api/me`, { headers: { authorization: `Bearer ${stale}` } });
  assert.equal(after.status, 401, "logout deletes the bearer session");
});

test("bearer sessions slide forward when used in the second half of their life", async () => {
  const app = appClient();
  await app("POST", "/auth/guest", {});
  const hash = crypto.createHash("sha256").update(app.token()).digest("hex");
  const soon = new Date(Date.now() + 2 * 86400000).toISOString();
  run("UPDATE sessions SET expires_at = ? WHERE token_hash = ?", soon, hash);
  assert.equal((await app("GET", "/me")).status, 200);
  const expires = Date.parse(one("SELECT expires_at FROM sessions WHERE token_hash = ?", hash).expires_at);
  assert.ok(expires > Date.now() + 25 * 86400000, "pushed back to about 30 days");
});

test("ten wrong passwords lock that account from that address for a while", async () => {
  const { email } = await signedUpClient();
  const call = client();
  for (let i = 0; i < 10; i += 1) {
    assert.equal((await call("POST", "/auth/login", { email, password: "wrong-pass" })).status, 401);
  }
  assert.equal((await call("POST", "/auth/login", { email, password: "secret123" })).status, 429, "even the right password waits");
  const other = await signedUpClient();
  assert.equal((await client()("POST", "/auth/login", { email: other.email, password: "secret123" })).status, 200, "other accounts are unaffected");
});

test("mobile config, app links and Google sign-in come from the environment", async () => {
  const get = async (path) => (await fetch(`${base}${path}`)).json();
  assert.deepEqual(await get("/api/mobile/config"), { minVersionCode: null, latestVersionCode: null, storeUrl: null });
  assert.deepEqual(await get("/api/auth/config"), { googleClientId: null });
  assert.equal((await fetch(`${base}/.well-known/assetlinks.json`)).status, 404, "off until configured");
  assert.equal((await client()("POST", "/auth/google", { credential: "a.b.c" })).status, 404, "off until configured");

  const configured = await startServer({ env: {
    ANDROID_MIN_VERSION_CODE: "3", ANDROID_LATEST_VERSION_CODE: "", GOOGLE_CLIENT_ID: "client-1",
    ANDROID_APP_PACKAGE: "kr.pe.ybkim.planary", ANDROID_CERT_SHA256: "AA:BB, CC:DD",
  } });
  try {
    const fetchJson = async (path, init) => (await fetch(`${configured.base}${path}`, init)).json();
    assert.deepEqual(await fetchJson("/api/mobile/config"), { minVersionCode: 3, latestVersionCode: null, storeUrl: null });
    assert.deepEqual(await fetchJson("/api/auth/config"), { googleClientId: "client-1" });
    const [link] = await fetchJson("/.well-known/assetlinks.json");
    assert.equal(link.target.package_name, "kr.pe.ybkim.planary");
    assert.deepEqual(link.target.sha256_cert_fingerprints, ["AA:BB", "CC:DD"]);
    const forged = await fetch(`${configured.base}/api/auth/google`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ credential: "not-a-token" }),
    });
    assert.equal(forged.status, 401);
  } finally {
    await configured.remove();
  }
});

test("app crash reports are logged with the user, cut to size, and rejected without a message", async () => {
  const app = appClient();
  const { body: guest } = await app("POST", "/auth/guest", {});
  const report = { message: "boom", stack: "x".repeat(20000), fatal: true, appVersion: "1.0.0" };
  assert.equal((await app("POST", "/client-errors", report)).status, 204);
  assert.equal((await app("POST", "/client-errors", {})).status, 400);

  const logs = path.join(server.dir, "logs");
  const [name, ...others] = fs.readdirSync(logs);
  assert.deepEqual(others, []);
  assert.match(name, /^errors-\d{4}-\d{2}-\d{2}\.jsonl$/);
  const entries = fs.readFileSync(path.join(logs, name), "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(entries.length, 1);
  const [entry] = entries;
  assert.equal(entry.source, "app");
  assert.equal(entry.message, "boom");
  assert.equal(entry.stack.length, 8000);
  assert.equal(entry.fatal, true);
  assert.equal(entry.userId, guest.uid);
  assert.equal(entry.app, "1.0.0");
});

// ── Bodies the clients can really send ───────────────────────────────────────

test("a wiki page with half an emoji can be saved, and one already stored that way is not shown as empty", async () => {
  const { call } = await signedUpClient();
  const page = (await call("POST", "/wiki", { title: "Emoji" })).body.id;
  const half = "cut \ud83d here";
  assert.equal((await call("PUT", `/wiki/${page}/content`, { blocks: [{ type: "paragraph", data: { text: half } }] })).status, 204);
  assert.equal((await call("GET", "/wiki")).body[0].content.blocks[0].data.text, "cut \ufffd here");

  run("UPDATE wiki_pages SET content_json = ? WHERE page_id = ?", JSON.stringify({ blocks: [{ data: { text: half } }] }), page);
  assert.equal((await call("GET", "/bootstrap")).body.wiki[0].content.blocks[0].data.text, half);
});

test("moving a wiki page keeps its edit time, editing it does not", async () => {
  const { call } = await signedUpClient();
  const { id: parent } = (await call("POST", "/wiki", { title: "부모" })).body;
  const { id } = (await call("POST", "/wiki", { title: "문서" })).body;
  const read = async () => (await call("GET", "/wiki")).body.find((page) => page.id === id);
  const before = await read();
  await new Promise((done) => setTimeout(done, 5));
  assert.equal((await call("PATCH", `/wiki/${id}`, { parentId: parent, orderIndex: 1 })).status, 204);
  const moved = await read();
  assert.deepEqual([moved.parentId, moved.orderIndex, moved.updatedAt], [parent, 1, before.updatedAt]);
  await call("PATCH", `/wiki/${id}`, { title: "새 이름" });
  assert.notEqual((await read()).updatedAt, before.updatedAt);
});

test("saving a wiki page without a block list is refused instead of emptying it", async () => {
  const { call } = await signedUpClient();
  const page = (await call("POST", "/wiki", { title: "Keep" })).body.id;
  await call("PUT", `/wiki/${page}/content`, { blocks: [{ type: "paragraph", data: { text: "keep me" } }] });
  for (const body of [{}, { blocks: null }, { blocks: "x" }]) {
    assert.equal((await call("PUT", `/wiki/${page}/content`, body)).status, 400);
  }
  assert.equal((await call("GET", "/wiki")).body[0].content.blocks[0].data.text, "keep me");
});

test("page settings keep their types and values of the wrong type are refused", async () => {
  const { call } = await signedUpClient();
  const page = (await call("POST", "/wiki", { title: "Cover" })).body.id;
  const cover = { coverUrl: "https://example.com/a.png", coverPosition: 42.5, coverHeight: 320, orderIndex: 1766000000000 };
  assert.equal((await call("PATCH", `/wiki/${page}`, cover)).status, 204);
  const saved = (await call("GET", "/wiki")).body[0];
  for (const [key, value] of Object.entries(cover)) assert.equal(saved[key], value, key);
  assert.equal((await call("PATCH", `/wiki/${page}`, { coverUrl: null, icon: null, title: " " })).status, 204);
  const cleared = (await call("GET", "/wiki")).body[0];
  assert.deepEqual([cleared.coverUrl, cleared.icon, cleared.title], [null, "📄", "(제목 없음)"]);
  assert.equal((await call("PATCH", `/wiki/${page}`, { coverUrl: true })).status, 400);
});

test("broken and oversized bodies are refused", async () => {
  const post = (body) => fetch(`${base}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" }, body,
  });
  assert.equal((await post("{\"email\":")).status, 400);
  assert.equal((await post("\"text\"")).status, 400);
  assert.equal((await post(JSON.stringify({ email: "x".repeat(6 * 1024 * 1024) }))).status, 413);
});

test("concurrent toggles all count", async () => {
  const { call } = await signedUpClient();
  const { body: task } = await call("POST", "/tasks", { title: "race" });
  const results = await Promise.all(Array.from({ length: 50 }, () => call("POST", `/tasks/${task.id}/toggle`, {})));
  assert.ok(results.every((r) => r.status === 200));
  assert.equal((await call("GET", "/tasks")).body[0].completed, false, "an even number of flips");
});

test("changing the password signs out other devices only", async () => {
  const { call, email } = await signedUpClient();
  const other = client();
  await other("POST", "/auth/login", { email, password: "secret123" });
  assert.equal((await call("POST", "/me/password", { current: "wrong", next: "another123" })).status, 400);
  assert.equal((await call("POST", "/me/password", { current: "secret123", next: "short" })).status, 400);
  assert.equal((await call("POST", "/me/password", { current: "secret123", next: "another123" })).status, 204);
  assert.equal((await call("GET", "/me")).status, 200);
  assert.equal((await other("GET", "/me")).status, 401);
  assert.equal((await other("POST", "/auth/login", { email, password: "another123" })).status, 200);
});

// ── Process ──────────────────────────────────────────────────────────────────

test("the session cookie is HttpOnly, and Secure behind a TLS proxy only", async () => {
  const proxied = await startServer({ env: { TRUST_PROXY: "1" } });
  try {
    const guestCookie = async (at, headers = {}) => (await fetch(`${at}/api/auth/guest`, { method: "POST", headers })).headers.get("set-cookie");
    const secure = await guestCookie(proxied.base, { "x-forwarded-proto": "https" });
    assert.match(secure, /^planary_session=[\w-]{43}; Path=\/; Expires=[^;]+ GMT; HttpOnly; Secure; SameSite=Lax$/);
    assert.doesNotMatch(await guestCookie(proxied.base), /Secure/);
    assert.doesNotMatch(await guestCookie(base, { "x-forwarded-proto": "https" }), /Secure/, "the header counts only with TRUST_PROXY");
  } finally {
    await proxied.remove();
  }
});

test("health answers without a session", async () => {
  const res = await fetch(`${base}/api/health`);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).status, "ok");
});

test("a version-1 database file is migrated in place", async () => {
  const dir = temporaryDirectory();
  const v1 = openFile(path.join(dir, "planary.db"));
  v1.exec(fs.readFileSync(path.join(import.meta.dirname, "..", "db", "schema.sql"), "utf8"));
  v1.exec("PRAGMA user_version = 1");
  v1.exec("INSERT INTO users (email, password_hash, display_name) VALUES ('old@example.com', 'scrypt$a$b', 'Old')");
  v1.close();
  const upgraded = await startServer({ dir });
  const file = openFile(upgraded.file);
  assert.equal(file.prepare("PRAGMA user_version").get().user_version, 3);
  assert.equal(file.prepare("SELECT google_sub FROM users WHERE email = 'old@example.com'").get().google_sub, null);
  file.close();
  await upgraded.remove();
});

test("a restart keeps members and fresh guests, and deletes expired guests and old logs", async () => {
  const first = await startServer();
  const post = async (path, body) => (await fetch(`${first.base}/api${path}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  })).json();
  const fresh = await post("/auth/guest", {});
  const expired = await post("/auth/guest", {});
  const member = await post("/auth/signup", { email: "member@example.com", password: "secret123" });
  assert.equal(await first.stop(), 0, "SIGTERM is a clean exit");

  const file = openFile(first.file);
  file.prepare("UPDATE users SET created_at = '2000-01-01T00:00:00.000Z' WHERE user_id IN (?, ?)").run(expired.uid, member.uid);
  const logs = path.join(first.dir, "logs");
  fs.mkdirSync(logs, { recursive: true });
  const today = new Date().toISOString().slice(0, 10);
  for (const name of ["errors-2020-01-01.jsonl", `errors-${today}.jsonl`, "errors.jsonl", "other.txt"]) {
    fs.writeFileSync(path.join(logs, name), "{}\n");
  }

  const second = await startServer({ dir: first.dir });
  assert.deepEqual(file.prepare("SELECT user_id FROM users ORDER BY user_id").all().map((r) => r.user_id), [fresh.uid, member.uid]);
  assert.equal(file.prepare("SELECT COUNT(*) AS n FROM tasks WHERE user_id = ?").get(expired.uid).n, 0);
  assert.deepEqual(fs.readdirSync(logs).sort(), [`errors-${today}.jsonl`, "other.txt"]);
  file.close();
  await second.remove();
});
