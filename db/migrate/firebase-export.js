#!/usr/bin/env node
// One-off export of the old Firebase project (Auth users, password-hash config, every Firestore document)
// into data/firebase-export/*.json, for db/migrate/import-firebase.js.
//
// Uses the Firebase CLI's own login (`firebase login`, project owner), so no service-account key is needed.
//   node db/migrate/firebase-export.js [projectId]
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execSync } = require('node:child_process');

const PROJECT = process.argv[2] || 'planary-a2f6b';
const OUT = path.join(__dirname, '..', '..', 'data', 'firebase-export');

const firebaseTools = path.join(execSync('npm root -g').toString().trim(), 'firebase-tools', 'lib');
const api = require(path.join(firebaseTools, 'api.js'));

async function accessToken() {
  const store = path.join(os.homedir(), '.config', 'configstore', 'firebase-tools.json');
  const refreshToken = JSON.parse(fs.readFileSync(store, 'utf8')).tokens.refresh_token;
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token', refresh_token: refreshToken, client_id: api.clientId(), client_secret: api.clientSecret(),
    }),
  });
  if (!res.ok) throw new Error(`token refresh failed: ${res.status} ${await res.text()}`);
  return (await res.json()).access_token;
}

let TOKEN;
async function call(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', 'x-goog-user-project': PROJECT },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${await res.text()}`);
  return res.json();
}

// Firestore REST values -> plain JSON (timestamps become ISO strings).
function plain(v) {
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('stringValue' in v) return v.stringValue;
  if ('referenceValue' in v) return v.referenceValue;
  if ('geoPointValue' in v) return v.geoPointValue;
  if ('bytesValue' in v) return v.bytesValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(plain);
  if ('mapValue' in v) return fields(v.mapValue.fields || {});
  return undefined;
}
const fields = (f) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, plain(v)]));

const DOCS = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;

async function listDocs(collectionPath) {
  const docs = [];
  let pageToken = '';
  do {
    const page = await call('GET', `${DOCS}/${collectionPath}?pageSize=300${pageToken ? `&pageToken=${pageToken}` : ''}`);
    for (const d of page.documents || []) docs.push({ id: d.name.split('/').pop(), data: fields(d.fields || {}), createTime: d.createTime, updateTime: d.updateTime });
    pageToken = page.nextPageToken || '';
  } while (pageToken);
  return docs;
}

async function collectionIds(parent) {
  const ids = [];
  let pageToken = '';
  do {
    const page = await call('POST', `${parent}:listCollectionIds`, { pageSize: 100, pageToken });
    ids.push(...(page.collectionIds || []));
    pageToken = page.nextPageToken || '';
  } while (pageToken);
  return ids;
}

// Only what import-firebase.js uses; e-Class caches are the bulk of the reads and are not ported.
const COLLECTIONS = ['users', 'todos', 'projects', 'notes', 'bookmarks', 'wiki_pages'];

// Write next to the target and rename, so a failed run never leaves a half-written file behind.
function save(name, value) {
  const file = path.join(OUT, name);
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 1));
  fs.renameSync(`${file}.tmp`, file);
}

async function main() {
  const authOnly = process.argv.includes('--auth-only');
  TOKEN = await accessToken();
  fs.mkdirSync(OUT, { recursive: true });

  const users = [];
  let next = '';
  do {
    const page = await call('GET', `https://identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:batchGet?maxResults=1000${next ? `&nextPageToken=${next}` : ''}`);
    users.push(...(page.users || []));
    next = page.nextPageToken || '';
  } while (next);
  save('auth-users.json', users);

  const config = await call('GET', `https://identitytoolkit.googleapis.com/admin/v2/projects/${PROJECT}/config`);
  save('auth-hash-config.json', config.signIn && config.signIn.hashConfig);
  const google = await call('GET', `https://identitytoolkit.googleapis.com/admin/v2/projects/${PROJECT}/defaultSupportedIdpConfigs/google.com`);
  save('google-client.json', { clientId: google.clientId });

  const providers = {};
  for (const u of users) for (const p of (u.providerUserInfo || [])) providers[p.providerId] = (providers[p.providerId] || 0) + 1;
  console.log(`auth users: ${users.length}, with password hash: ${users.filter((u) => u.passwordHash).length}, providers:`, providers);
  console.log('hash config:', config.signIn && config.signIn.hashConfig ? config.signIn.hashConfig.algorithm : 'missing');
  console.log('google client id:', google.clientId ? 'present' : 'missing');
  if (authOnly) return;

  const firestore = {};
  for (const id of COLLECTIONS) firestore[id] = await listDocs(id);
  for (const page of firestore.wiki_pages) {
    for (const sub of await collectionIds(`${DOCS}/wiki_pages/${page.id}`)) {
      page[sub] = await listDocs(`wiki_pages/${page.id}/${sub}`);
    }
  }
  save('firestore.json', firestore);
  console.log('firestore:', Object.fromEntries(Object.entries(firestore).map(([k, v]) => [k, v.length])));
  console.log('wiki revisions:', firestore.wiki_pages.reduce((n, p) => n + ((p.revisions || []).length), 0));
}

main().catch((err) => { console.error(err.message); process.exit(1); });
