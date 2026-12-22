// What the server hands out besides the API, and what it must not.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "./server.mjs";

let server;
const get = (path, headers = {}) => fetch(`${server.base}${path}`, { redirect: "manual", headers });

before(async () => { server = await startServer(); });
after(() => server.remove());

test("the app loads with every script it names, in order", async () => {
  const page = await get("/");
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type"), /text\/html/);
  const html = await page.text();
  const scripts = [...html.matchAll(/src="(\/redesign\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(scripts.length > 10);
  assert.deepEqual(scripts.slice(-2), ["/redesign/dist/app.js", "/redesign/dist/sql-bridge.js"], "pages come before the app that uses them");
  const styles = [...html.matchAll(/href="(\/[^/"][^"]*)"/g)].map((m) => m[1]);
  for (const path of [...scripts, ...styles]) {
    const res = await get(path);
    assert.equal(res.status, 200, path);
    if (path.endsWith(".js")) assert.match(res.headers.get("content-type"), /javascript/, path);
    if (path.endsWith(".css")) assert.match(res.headers.get("content-type"), /text\/css/, path);
  }
});

test("everything the service worker caches exists", async () => {
  const source = await (await get("/sw.js")).text();
  const list = /urlsToCache = \[([^\]]+)\]/.exec(source)[1];
  const paths = [...list.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(paths.length > 5);
  for (const path of paths) assert.equal((await get(path)).status, 200, path);
});

test("public pages have short addresses and old app links lead home", async () => {
  for (const path of ["/login", "/Login/", "/signup.html", "/landing", "/terms", "/privacy", "/account/delete", "/landing.css", "/auth.css",
    "/site/pages/login", "/site/pages/landing.js?v=1", "/assets/social-preview.png"]) {
    assert.equal((await get(path)).status, 200, path);
  }
  for (const path of ["/redesign", "/redesign/", "/redesign/tasks"]) {
    const res = await get(path);
    assert.equal(res.status, 301, path);
    assert.equal(res.headers.get("location"), "/");
  }
});

test("source, settings and data next to the app are not reachable", async () => {
  for (const path of ["/server/src/main.rs", "/server/Cargo.toml", "/package.json", "/Dockerfile", "/compose.yaml", "/README.md",
    "/.env", "/.env.example", "/.git/HEAD", "/data/planary.db", "/planary.db", "/db/schema.sql", "/mobile/eas.json",
    "/.github/workflows/ci.yml", "/redesign/%2e%2e/package.json", "/redesign/..%2fpackage.json", "/%2e%2e/etc/passwd"]) {
    const res = await get(path);
    assert.ok([301, 404].includes(res.status), `${path} answered ${res.status}`);
    assert.equal(res.headers.get("location") ?? "/", "/", path);
  }
});

test("answers carry security headers and files revalidate", async () => {
  for (const path of ["/", "/api/me", "/nothing-here"]) {
    const { headers } = await get(path);
    assert.match(headers.get("strict-transport-security"), /max-age=31536000/);
    assert.equal(headers.get("x-content-type-options"), "nosniff");
    assert.equal(headers.get("x-frame-options"), "SAMEORIGIN");
    assert.equal(headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  }
  const first = await get("/redesign/dist/app.js");
  assert.equal(first.headers.get("cache-control"), "private, no-cache");
  const again = await get("/redesign/dist/app.js", { "if-none-match": first.headers.get("etag") });
  assert.equal(again.status, 304);
  const head = await fetch(`${server.base}/redesign/dist/app.js`, { method: "HEAD" });
  assert.equal(head.headers.get("content-length"), String((await first.arrayBuffer()).byteLength));
});
