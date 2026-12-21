// Integration tests for the SQLite-backed REST API (node --test).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createApp, pruneErrorLogs } = require("../server.js");
const { openDatabase } = require("../server/db.js");
const { verifyGoogleIdToken } = require("../server/google.js");
const { pruneGuests } = require("../server/guest.js");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// Sample parameters and account from https://github.com/firebase/scrypt (password "user1password").
process.env.FIREBASE_HASH_CONFIG = JSON.stringify({
  signerKey: "jxspr8Ki0RYycVU8zykbdLGjFQ3McFUH0uiiTvC8pVMXAn210wjLNmdZJzxUECKbm0QsEmYUSDzZvpjeJ9WmXA==",
  saltSeparator: "Bw==", rounds: 8, memoryCost: 14,
});
const FIREBASE_USER_HASH = "firebase$42xEC+ixf3L2lw==$lSrfV15cpx95/sZS2W9c9Kp6i/LVgQNDNC/qzrCnh1SAyZvqmZqAjTdn3aoItz+VHjoZilo78198JAdRuid5lQ==";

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

test("accounts moved from Firebase sign in with their old password and are rehashed to scrypt", async () => {
  db.run("INSERT INTO users (email, password_hash, display_name) VALUES ('moved@example.com', $hash, 'Moved')", { hash: FIREBASE_USER_HASH });
  const call = client();
  assert.equal((await call("POST", "/auth/login", { email: "moved@example.com", password: "wrong-pass" })).status, 401);
  assert.equal((await call("POST", "/auth/login", { email: "moved@example.com", password: "user1password" })).status, 200);
  assert.match(db.get("SELECT password_hash FROM users WHERE email = 'moved@example.com'").password_hash, /^scrypt\$/);
  assert.equal((await client()("POST", "/auth/login", { email: "moved@example.com", password: "user1password" })).status, 200);
});

test("Google-only accounts can set a first password without a current one", async () => {
  const { lastInsertRowid } = db.run("INSERT INTO users (email, password_hash, display_name) VALUES ('google-only@example.com', '!', 'G')");
  assert.equal((await client()("POST", "/auth/login", { email: "google-only@example.com", password: "!" })).status, 401);
  // Stand-in for a Google sign-in: a session row for this account.
  const token = "google-only-session-token";
  db.run("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($hash, $userId, '2999-01-01T00:00:00.000Z')",
    { hash: crypto.createHash("sha256").update(token).digest("hex"), userId: Number(lastInsertRowid) });
  const set = await fetch(`${base}/api/me/password`, {
    method: "POST", headers: { "content-type": "application/json", cookie: `planary_session=${token}` },
    body: JSON.stringify({ next: "first-password" }),
  });
  assert.equal(set.status, 204);
  assert.equal((await client()("POST", "/auth/login", { email: "google-only@example.com", password: "first-password" })).status, 200);
});

test("Google ID tokens are checked for signature, audience and expiry", async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256" };
  const getKeys = async () => [jwk];
  const sign = (payload) => {
    const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const head = `${enc({ alg: "RS256", kid: "k1", typ: "JWT" })}.${enc(payload)}`;
    return `${head}.${crypto.sign("RSA-SHA256", Buffer.from(head), privateKey).toString("base64url")}`;
  };
  const good = { iss: "https://accounts.google.com", aud: "client-1", sub: "123", email: "a@b.c", email_verified: true,
    exp: Math.floor(Date.now() / 1000) + 600 };
  assert.equal((await verifyGoogleIdToken(sign(good), "client-1", getKeys)).sub, "123");
  await assert.rejects(verifyGoogleIdToken(sign(good), "other-client", getKeys), /audience/);
  await assert.rejects(verifyGoogleIdToken(sign({ ...good, exp: 1 }), "client-1", getKeys), /expired/);
  await assert.rejects(verifyGoogleIdToken(sign({ ...good, email_verified: false }), "client-1", getKeys), /verified/);
  const tampered = sign(good).split(".");
  tampered[1] = Buffer.from(JSON.stringify({ ...good, sub: "999" })).toString("base64url");
  await assert.rejects(verifyGoogleIdToken(tampered.join("."), "client-1", getKeys), /signature/);
});

test("a version-1 database file is migrated in place", () => {
  const file = path.join(os.tmpdir(), `planary-migrate-${process.pid}.db`);
  const { DatabaseSync } = require("node:sqlite");
  const v1 = new DatabaseSync(file);
  v1.exec(fs.readFileSync(path.join(import.meta.dirname, "..", "db", "schema.sql"), "utf8"));
  v1.exec("PRAGMA user_version = 1");
  v1.exec("INSERT INTO users (email, password_hash, display_name) VALUES ('old@example.com', 'scrypt$a$b', 'Old')");
  v1.close();
  const migrated = openDatabase(file);
  assert.equal(migrated.get("PRAGMA user_version").user_version, 2);
  assert.equal(migrated.get("SELECT google_sub FROM users WHERE email = 'old@example.com'").google_sub, null);
  migrated.close();
  for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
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

test("expired guests are deleted, members and fresh guests are kept", async () => {
  const fresh = (await client()("POST", "/auth/guest", {})).body;
  const old = (await client()("POST", "/auth/guest", {})).body;
  db.run("UPDATE users SET created_at = '2000-01-01T00:00:00.000Z' WHERE user_id = $id", { id: old.uid });
  const { uid: member } = await signedUpClient();
  db.run("UPDATE users SET created_at = '2000-01-01T00:00:00.000Z' WHERE user_id = $id", { id: member });
  assert.ok(pruneGuests(db) >= 1);
  const ids = db.all("SELECT user_id FROM users").map((r) => r.user_id);
  assert.ok(!ids.includes(old.uid));
  assert.ok(ids.includes(fresh.uid) && ids.includes(member));
  assert.equal(db.get("SELECT COUNT(*) AS n FROM tasks WHERE user_id = $id", { id: old.uid }).n, 0);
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
  db.run("UPDATE sessions SET expires_at = $soon WHERE token_hash = $hash", { soon, hash });
  assert.equal((await app("GET", "/me")).status, 200);
  const expires = Date.parse(db.get("SELECT expires_at FROM sessions WHERE token_hash = $hash", { hash }).expires_at);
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

test("mobile config and app links come from the environment", async () => {
  process.env.ANDROID_MIN_VERSION_CODE = "3";
  delete process.env.ANDROID_LATEST_VERSION_CODE;
  const config = await (await fetch(`${base}/api/mobile/config`)).json();
  assert.deepEqual(config, { minVersionCode: 3, latestVersionCode: null, storeUrl: null });
  delete process.env.ANDROID_MIN_VERSION_CODE;

  assert.equal((await fetch(`${base}/.well-known/assetlinks.json`)).status, 404, "off until configured");
  process.env.ANDROID_APP_PACKAGE = "kr.pe.ybkim.planary";
  process.env.ANDROID_CERT_SHA256 = "AA:BB, CC:DD";
  const links = await (await fetch(`${base}/.well-known/assetlinks.json`)).json();
  assert.equal(links[0].target.package_name, "kr.pe.ybkim.planary");
  assert.deepEqual(links[0].target.sha256_cert_fingerprints, ["AA:BB", "CC:DD"]);
  delete process.env.ANDROID_APP_PACKAGE;
  delete process.env.ANDROID_CERT_SHA256;

  assert.equal((await fetch(`${base}/account/delete`)).status, 200);
});

test("app crash reports are logged with the user, cut to size, and rejected without a message", async () => {
  const logged = [];
  const reportDb = openDatabase(":memory:");
  const reportServer = createApp(reportDb, { logClientError: (e) => logged.push(e) }).listen(0, "127.0.0.1");
  await new Promise((resolve) => reportServer.once("listening", resolve));
  const reportBase = `http://127.0.0.1:${reportServer.address().port}/api`;
  const post = (body, headers = {}) => fetch(`${reportBase}/client-errors`, {
    method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body),
  });
  try {
    const guest = await (await fetch(`${reportBase}/auth/guest`, {
      method: "POST", headers: { "content-type": "application/json", "x-planary-client": "android" }, body: "{}",
    })).json();
    const res = await post({ message: "boom", stack: "x".repeat(20000), fatal: true, appVersion: "1.0.0" },
      { authorization: `Bearer ${guest.sessionToken}` });
    assert.equal(res.status, 204);
    assert.equal((await post({})).status, 400);
    assert.equal(logged.length, 1);
    assert.equal(logged[0].message, "boom");
    assert.equal(logged[0].stack.length, 8000);
    assert.equal(logged[0].userId, guest.uid);
    assert.equal(logged[0].app, "1.0.0");
  } finally {
    await new Promise((resolve) => reportServer.close(resolve));
    reportDb.close();
  }
});

test("error logs older than 90 days are deleted", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "planary-logs-"));
  for (const name of ["errors-2026-01-01.jsonl", "errors-2026-12-01.jsonl", "errors.jsonl", "other.txt"]) {
    fs.writeFileSync(path.join(dir, name), "{}\n");
  }
  const removed = pruneErrorLogs(dir, Date.parse("2026-12-20T00:00:00Z"));
  assert.equal(removed, 2);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["errors-2026-12-01.jsonl", "other.txt"]);
  fs.rmSync(dir, { recursive: true });
});
