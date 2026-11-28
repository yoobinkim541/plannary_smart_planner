#!/usr/bin/env node
// Demo account with realistic data: `npm run seed` (PLANARY_DB_PATH selects the file).
// Login: demo@planary.app / planary123. Re-running replaces only the demo account.
const path = require('node:path');
const { openDatabase } = require('../server/db');
const { hashPassword } = require('../server/auth');
const { insertSampleData } = require('../server/sample-data');

const DEMO_EMAIL = 'demo@planary.app';
const DEMO_PASSWORD = 'planary123';

async function main() {
  const file = process.env.PLANARY_DB_PATH || path.join(__dirname, '..', 'data', 'planary.db');
  const db = openDatabase(file);
  const passwordHash = await hashPassword(DEMO_PASSWORD);

  db.tx(() => {
    db.run('DELETE FROM users WHERE email = $email', { email: DEMO_EMAIL });
    const userId = Number(db.run(
      `INSERT INTO users (email, password_hash, display_name, school, student_id, bio, onboarding_completed, created_at)
       VALUES ($email, $passwordHash, '김유빈', '서울과학기술대학교', '24100000', '데이터베이스 텀프로젝트 데모 계정', 1, $createdAt)`,
      { email: DEMO_EMAIL, passwordHash, createdAt: new Date(Date.now() - 30 * 86400000).toISOString() }).lastInsertRowid);
    insertSampleData(db, userId, '김유빈');
  });

  console.log(`[seed] ${DEMO_EMAIL} / ${DEMO_PASSWORD} -> ${file}`);
  db.close();
}

main().catch((err) => { console.error(err); process.exit(1); });
