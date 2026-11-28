-- v2: accounts that sign in with Google (and accounts moved over from Firebase Auth).
-- password_hash may now also be 'firebase$<salt>$<hash>' (rehashed to scrypt on the first login) or '!' (no password).
ALTER TABLE users ADD COLUMN google_sub TEXT;
CREATE UNIQUE INDEX idx_users_google_sub ON users (google_sub);
