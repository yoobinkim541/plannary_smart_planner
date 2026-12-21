const assert = require("node:assert/strict");
const { createApp } = require("./server");
const { openDatabase } = require("./server/db");

(async () => {
  const db = openDatabase(":memory:");
  const server = createApp(db).listen(0, "127.0.0.1");
  try {
    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });

    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;
    const rootRoute = await fetch(`${base}/`, { redirect: "manual" });
    assert.equal(rootRoute.status, 200);

    const shortRoute = await fetch(`${base}/redesign`, { redirect: "manual" });
    assert.equal(shortRoute.status, 301);
    assert.equal(shortRoute.headers.get("location"), "/");

    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-type") || "", /text\/html/);
    const html = await page.text();
    const pageModules = [
      "/redesign/dist/pages-home-tasks.js",
      "/redesign/dist/pages-rest.js",
      "/redesign/dist/wiki-tools.js",
      "/redesign/dist/pages-library.js",
      "/redesign/dist/pages-projects.js",
      "/redesign/dist/pages-notes.js",
      "/redesign/dist/pages-profile-dialogs.js",
      "/redesign/dist/pages-profile.js",
      "/redesign/dist/pages-wiki.js",
      "/redesign/dist/wiki-blocks.js",
      "/redesign/dist/app.js",
    ];
    const positions = pageModules.map(module => html.indexOf(`src="${module}"`));
    assert.ok(positions.every(position => position >= 0));
    assert.deepEqual(positions, [...positions].sort((a, b) => a - b));

    for (const module of pageModules) {
      const response = await fetch(`${base}${module}`);
      assert.equal(response.status, 200, module);
    }

    const legacyApp = await fetch(`${base}/site/legacy/index.html`);
    assert.equal(legacyApp.status, 404);
    const serviceWorker = await fetch(`${base}/sw.js`);
    assert.equal(serviceWorker.status, 200);
    assert.doesNotMatch(await serviceWorker.text(), /site\/legacy/);

    for (const authPage of ["/site/pages/login.html", "/site/pages/signup.html"]) {
      const response = await fetch(`${base}${authPage}`);
      assert.equal(response.status, 200, authPage);
    }

    for (const privatePath of ["/data/planary.db", "/db/schema.sql", "/server/api.js", "/planary.db-wal", "/mobile/package.json", "/mobile/eas.json", "/.github/workflows/ci.yml"]) {
      const response = await fetch(`${base}${privatePath}`);
      assert.equal(response.status, 404, privatePath);
    }
    console.log("server routing test passed");
  } finally {
    await new Promise(resolve => server.close(resolve));
    db.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
