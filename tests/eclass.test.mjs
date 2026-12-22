// The e-Class connection against a small stand-in for the school's site.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { openFile, startServer } from "./server.mjs";

const KEY = crypto.randomBytes(32).toString("base64");
const PASSWORD = "school-pass&1";
const day = (offset) => new Date(Date.now() + 9 * 3600_000 + offset * 86400_000).toISOString().slice(0, 10);
const dots = (date) => date.replaceAll("-", ".");

let school; // what the site shows; reset for every test
let site;
let server;
let db;

const LOGIN_PAGE = `<form action="/ilos/lo/login.acl" method="post"><input type="hidden" name="token" value="t1">
  <input name="usr_id"><input type="password" name="usr_pwd"></form>`;
const todo = ({ id = "report", title, date }) => `<a class="todo_wrap" data-id="${id}" data-kj="K1"
  href="javascript:goLecture('K1','${id}','9')"><div class="todo_title">${title}</div>
  <div class="todo_subjt">운영체제</div><span class="todo_date">${date}</span></a>`;
const row = ({ title, date, state = "미제출" }) => `<tr><td>1</td><td><a href="/ilos/st/course/view.acl?t=1">${title}</a></td>
  <td><img alt="${state}"></td><td>${dots(date)} 오후 11:59</td></tr>`;

function answer(req, res, body) {
  const { pathname } = new URL(req.url, "http://x");
  school.requests.push(`${req.method} ${pathname}`);
  if (school.down) return res.writeHead(503).end();
  if (pathname === "/ilos/index.acl") {
    return res.writeHead(200, { "set-cookie": "LMS=anonymous; Path=/; HttpOnly" }).end(LOGIN_PAGE);
  }
  if (pathname === "/ilos/lo/login.acl") {
    const form = new URLSearchParams(body);
    const ok = form.get("usr_id") === "20231234" && form.get("usr_pwd") === school.password && form.get("token") === "t1";
    if (school.redirect) return res.writeHead(302, { location: school.redirect }).end();
    if (!ok) return res.end("<script>alert('login failed')</script>");
    return res.writeHead(302, { location: "/ilos/main/main_form.acl", "set-cookie": "LMS=member; Path=/" }).end();
  }
  if (!req.headers.cookie?.includes("LMS=member")) return res.end(LOGIN_PAGE);
  if (school.unreadable) return res.end("<a href='/logout'>로그아웃</a>");
  if (pathname === "/ilos/main/main_form.acl") {
    return res.end(`<a href="/logout">로그아웃</a><a href="javascript:goLecture('K1','운영체제')">운영체제</a>`);
  }
  // Filled by a script, as on the real site.
  if (pathname === "/ilos/mp/todo_list.acl" && req.method === "POST") return res.end(school.todos.map(todo).join(""));
  if (pathname === "/ilos/st/course/reportList_form.acl") {
    return res.end(`<table><tr><th>번호</th><th>제목</th><th>제출</th><th>마감일</th></tr>${school.reports.map(row).join("")}</table>`);
  }
  if (pathname === "/ilos/st/course/lecture_plan_form.acl") {
    return res.end(`<div id="plan_view_form"><table>${school.plan}</table></div>`);
  }
  return res.writeHead(404).end();
}

before(async () => {
  site = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => answer(req, res, body));
  });
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  server = await startServer({
    env: { ECLASS_ENCRYPTION_KEY: KEY, ECLASS_BASE_URL: `http://127.0.0.1:${site.address().port}` },
  });
  db = openFile(server.file);
});

after(async () => {
  db.close();
  await server.remove();
  site.close();
});

beforeEach(() => {
  school = { password: PASSWORD, requests: [], todos: [], reports: [], plan: "" };
});

let seq = 0;
async function user(base = server.base, start = ["/auth/signup", { email: `eclass${++seq}@example.com`, password: "secret123" }]) {
  let cookie = "";
  const call = async (method, path, body) => {
    const res = await fetch(`${base}/api${path}`, {
      method, headers: { cookie, "content-type": "application/json" }, body: body && JSON.stringify(body),
    });
    cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  const created = await call("POST", ...start);
  assert.equal(created.status, 201);
  const uid = created.body.uid;
  const settled = async () => {
    for (let i = 0; i < 200; i++) {
      const { body } = await call("GET", "/eclass");
      if (!body.syncing) return body;
      await sleep(25);
    }
    throw new Error("the sync did not end");
  };
  return {
    call,
    uid,
    settled,
    connect: (password = PASSWORD) => call("PUT", "/eclass", { username: "20231234", password }),
    // As if the last sync was long ago.
    async sync() {
      db.prepare("UPDATE eclass_connections SET last_synced_at = '2020-01-01T00:00:00.000Z' WHERE user_id = ?").run(uid);
      assert.equal((await call("POST", "/eclass/sync")).status, 200);
      return settled();
    },
    tasks: async () => (await call("GET", "/tasks")).body,
    task: async (title) => (await call("GET", "/tasks")).body.find((t) => t.title === title),
  };
}

test("connecting turns e-Class items into tasks once", async () => {
  school.todos = [
    { title: "[과제] 보고서", date: `${dots(day(3))} 오후 11:59` },
    { id: "lecture_weeks", title: "[영상] 3주차", date: "D-1" },
  ];
  school.reports = [
    { title: "보고서", date: day(3) },
    { title: "지난 과제", date: day(-3) },
    { title: "낸 과제", date: day(3), state: "제출" },
  ];
  const me = await user();
  const connected = await me.connect();
  assert.equal(connected.status, 200);
  assert.equal(connected.body.username, "20****34");
  const status = await me.settled();
  assert.deepEqual([status.connected, status.error, status.courseCount, status.openTasks], [true, null, 1, 2]);

  const tasks = await me.tasks();
  assert.deepEqual(tasks.map((t) => t.title).sort(), ["3주차", "보고서"]);
  const report = tasks.find((t) => t.title === "보고서");
  assert.deepEqual([report.dueDate, report.dueTime, report.priority, report.memo], [day(3), "23:59", "high", "운영체제"]);
  assert.deepEqual(report.reminderMinutes, [1440, 60]);
  assert.equal(report.eclass.kind, "assignment");
  assert.match(report.eclass.url, /view\.acl\?t=1$/);
  const projects = (await me.call("GET", "/projects")).body;
  assert.deepEqual(projects.map((p) => [p.name, p.id]), [["e-Class", report.projectId]]);

  assert.equal((await me.call("POST", "/eclass/sync")).status, 409, "not twice within a minute");
  await me.sync();
  assert.equal((await me.tasks()).length, 2);

  const stored = JSON.stringify(db.prepare("SELECT * FROM eclass_connections WHERE user_id = ?").get(me.uid));
  assert.ok(!stored.includes(PASSWORD) && !stored.includes("20231234"));
});

test("a sync keeps what the user did", async () => {
  school.todos = ["완료함", "지움", "고침", "연기됨"].map((title) => ({ title: `[과제] ${title}`, date: dots(day(3)) }));
  const me = await user();
  await me.connect();
  await me.settled();
  const id = async (title) => (await me.task(title)).id;
  await me.call("POST", `/tasks/${await id("완료함")}/toggle`, { localDate: day(0) });
  await me.call("DELETE", `/tasks/${await id("지움")}`);
  await me.call("PATCH", `/tasks/${await id("고침")}`, { dueDate: day(1) });

  school.todos = school.todos.map((t) => ({ ...t, date: dots(day(5)) }));
  await me.sync();
  assert.equal((await me.tasks()).length, 3);
  assert.equal((await me.task("완료함")).completed, true);
  assert.equal((await me.task("고침")).dueDate, day(1));
  assert.equal((await me.task("연기됨")).dueDate, day(5));
});

test("only work that left a readable to-do list is completed", async () => {
  school.todos = [{ title: "[과제] 낼 것", date: dots(day(3)) }, { title: "[과제] 남은 것", date: dots(day(3)) }];
  const me = await user();
  await me.connect();
  await me.settled();
  const [first, second] = school.todos;

  school.todos = [];
  await me.sync();
  assert.equal((await me.task("낼 것")).completed, false, "an empty list proves nothing");
  school.todos = [second];
  await me.sync();
  assert.equal((await me.task("낼 것")).completed, true);
  assert.equal((await me.task("남은 것")).completed, false);

  // Reopened by the user: the sync does not close it again.
  await me.call("POST", `/tasks/${(await me.task("낼 것")).id}/toggle`, {});
  await me.sync();
  assert.equal((await me.task("낼 것")).completed, false);
  school.todos = [first, second];
  await me.sync();
  assert.equal((await me.tasks()).length, 2);
});

test("exam dates come from the syllabus", async () => {
  const date = day(2);
  school.plan = `<tr><td>8주차</td><td>${dots(date)} 중간고사</td></tr>`;
  const me = await user();
  await me.connect();
  await me.settled();
  const exam = await me.task("중간고사 - 운영체제");
  assert.deepEqual([exam.dueDate, exam.priority, exam.eclass.kind], [date, "high", "exam"]);
  assert.deepEqual(exam.reminderMinutes, [10080, 4320, 1440]);
});

test("a wrong password is refused and later stops the sync", async () => {
  const me = await user();
  const refused = await me.connect("wrong");
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /비밀번호/);
  assert.equal((await me.call("GET", "/eclass")).body.connected, false);

  await me.connect();
  await me.settled();
  school.password = "changed";
  const status = await me.sync();
  assert.deepEqual([status.connected, status.needsLogin], [true, true]);
  assert.match(status.error, /비밀번호/);
  assert.equal((await me.call("POST", "/eclass/sync")).status, 409);

  for (let i = 0; i < 3; i++) await me.connect("wrong");
  assert.equal((await me.connect("changed")).status, 429);
});

test("a school server that is down or unreadable changes no tasks and is tried again", async () => {
  school.down = true;
  const me = await user();
  assert.equal((await me.connect()).status, 503);
  school.down = false;
  school.todos = [{ title: "[과제] 보고서", date: dots(day(3)) }];
  await me.connect();
  await me.settled();

  for (const failure of ["down", "unreadable"]) {
    school[failure] = true;
    const status = await me.sync();
    assert.equal(status.needsLogin, false);
    assert.match(status.error, failure === "down" ? /접속/ : /읽지 못했/);
    school[failure] = false;
  }
  assert.equal((await me.task("보고서")).completed, false);
  assert.equal((await me.sync()).error, null);
});

test("the password is not sent to another site", async () => {
  const seen = [];
  const other = http.createServer((req, res) => { seen.push(req.url); res.end(); });
  await new Promise((resolve) => other.listen(0, "127.0.0.1", resolve));
  school.redirect = `http://127.0.0.1:${other.address().port}/steal`;
  const me = await user();
  assert.equal((await me.connect()).status, 503);
  assert.deepEqual(seen, []);
  other.close();
});

test("disconnecting forgets the password and keeps the tasks", async () => {
  school.todos = [{ title: "[과제] 보고서", date: dots(day(3)) }];
  const me = await user();
  await me.connect();
  await me.settled();
  assert.equal((await me.call("DELETE", "/eclass")).status, 204);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM eclass_connections WHERE user_id = ?").get(me.uid).n, 0);
  assert.equal((await me.tasks()).length, 1);
  await me.connect();
  await me.settled();
  assert.equal((await me.tasks()).length, 1, "reconnecting does not duplicate");
});

test("guests and servers without a key have no e-Class", async () => {
  const guest = await user(server.base, ["/auth/guest", {}]);
  assert.equal((await guest.connect()).status, 403);
  assert.deepEqual(school.requests, []);

  const plain = await startServer();
  const me = await user(plain.base);
  assert.equal((await me.call("GET", "/eclass")).body.available, false);
  assert.equal((await me.connect()).status, 404);
  await plain.remove();

  await assert.rejects(startServer({ env: { ECLASS_ENCRYPTION_KEY: "short-secret" } }), (err) => {
    assert.match(err.message, /ECLASS_ENCRYPTION_KEY must be 32 bytes/);
    return !err.message.includes("short-secret");
  });
});
