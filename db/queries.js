#!/usr/bin/env node
// Runs every "-- name:" block in db/queries.sql for one user and prints the rows and the query plan.
//   npm run queries                     (demo@planary.app)
//   npm run queries -- someone@mail.com
const fs = require('node:fs');
const path = require('node:path');
const { openDatabase } = require('../server/db');

const file = process.env.PLANARY_DB_PATH || path.join(__dirname, '..', 'data', 'planary.db');
const email = process.argv[2] || 'demo@planary.app';
const db = openDatabase(file);
const user = db.get('SELECT user_id FROM users WHERE email = $email', { email });
if (!user) {
  console.error(`No user ${email} in ${file}. Run \`npm run seed\` first.`);
  process.exit(1);
}

const source = fs.readFileSync(path.join(__dirname, 'queries.sql'), 'utf8');
const blocks = source.split(/^-- name: /m).slice(1);
for (const block of blocks) {
  const [title, ...rest] = block.split('\n');
  const sql = rest.filter((line) => !line.startsWith('--')).join('\n').trim().replace(/;\s*$/, '');
  console.log(`\n=== ${title.trim()} ===`);
  console.table(db.raw.prepare(sql).all({ userId: user.user_id }));
  const plan = db.raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all({ userId: user.user_id });
  console.log('plan:');
  for (const step of plan) console.log(`  ${step.detail}`);
}
db.close();
