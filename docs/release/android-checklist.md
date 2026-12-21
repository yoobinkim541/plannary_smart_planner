# Android release checklist

Tick every line before promoting a build past internal testing.

## Server first

- [ ] Server deployed with the mobile endpoints (`/api/mobile/config`, `/api/client-errors`, bearer sessions, `/account/delete`).
- [ ] `curl -s https://planary.ybkim.pe.kr/api/mobile/config` answers JSON.
- [ ] `ANDROID_APP_PACKAGE` and `ANDROID_CERT_SHA256` set; `/.well-known/assetlinks.json` lists the Play app signing SHA-256.
- [ ] `ANDROID_LATEST_VERSION_CODE` / `ANDROID_STORE_URL` updated after the release goes live (and `ANDROID_MIN_VERSION_CODE` only when an old build must stop working).

## Build

- [ ] `cd mobile && npm run check` passes (typecheck, lint, unit tests) and `npx expo-doctor` is clean.
- [ ] Root `npm test` passes (server API tests include the app's auth flow).
- [ ] `version` in `app.config.ts` bumped for a user-visible release.
- [ ] `eas build --profile production` produced an AAB; versionCode incremented on EAS.

## On a real device (internal track)

- [ ] Fresh install → sign in with email; sign out clears lists; sign in again.
- [ ] "로그인 없이 둘러보기" → example data → 더보기 → 이 공간으로 가입하기 keeps the data.
- [ ] Google sign-in (if configured) completes and lands on home.
- [ ] Add, edit, complete, archive and delete a task; the web app shows the same state after refresh.
- [ ] Reminder: task due in 5 minutes with "정시" fires a notification; tapping it opens the task.
- [ ] Airplane mode: cached lists still show; actions show the offline message; back online, pull-to-refresh recovers.
- [ ] Sticky note create, recolor, delete. Wiki page edit; web formatting in untouched blocks survives (check on the web).
- [ ] Dark and light system theme; font size at the largest system setting keeps screens usable.
- [ ] TalkBack reads tab names, task rows ("…, 완료") and icon buttons.
- [ ] Account deletion from 더보기 removes the account (web login fails afterwards).
- [ ] Kill the server or force an error: the app shows an error state with "다시 시도", and a report appears in `logs/errors-*.jsonl`.

## Play Console

- [ ] Store listing, graphics and screenshots from `docs/release/`.
- [ ] Data safety, content rating, target audience, ads, app access filled per `play-store.md`.
- [ ] Privacy policy and account deletion URLs open.
- [ ] Closed test (12 testers × 14 days) done for a new personal developer account.
- [ ] Staged rollout started; watch crash reports for 48 hours before widening.
