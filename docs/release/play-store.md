# Google Play submission — Planary (Android)

Everything Play Console asks for, filled in from what the app and server actually do. Re-check this page whenever the
app starts collecting something new.

## App details

| Field | Value |
|---|---|
| App name | Planary |
| Package | `kr.pe.ybkim.planary` |
| Default language | 한국어 (ko-KR) |
| App or game | App |
| Free or paid | Free, no in-app purchases, no ads |
| Category | Productivity |
| Contact email | yoobinkim2006@gmail.com |
| Website | https://planary.ybkim.pe.kr/landing |
| Privacy policy | https://planary.ybkim.pe.kr/privacy |
| Account deletion URL | https://planary.ybkim.pe.kr/account/delete |

## Store listing (ko-KR)

**Short description** (80자 이내)

> 할 일, 프로젝트, 수업 노트, 포스트잇을 웹과 같은 계정으로 이어서 관리해요.

**Full description**

> Planary는 대학생의 하루를 한 작업 공간에 모으는 앱이에요. 웹(planary.ybkim.pe.kr)과 같은 계정을 쓰기 때문에 노트북에서 적은 작업과 노트를 휴대폰에서 그대로 이어서 볼 수 있어요.
>
> 오늘 할 일
> 홈 화면에서 오늘 마감인 작업과 지난 작업, 다가오는 일주일 일정을 한 번에 확인하고 바로 완료 표시를 할 수 있어요.
>
> 작업과 리마인더
> 마감일, 시간, 중요도, 프로젝트를 정하고 정시·10분 전·1시간 전·하루 전 알림을 받을 수 있어요. 알림은 기기 안에서 예약돼요.
>
> 프로젝트
> 작업과 노트를 프로젝트로 묶으면 진척률이 자동으로 계산돼요.
>
> 노트
> 수업과 회의 내용을 제목, 목록, 체크리스트, 코드 블록으로 정리하는 위키예요. 웹에서 만든 표와 이미지도 그대로 볼 수 있어요.
>
> 포스트잇과 북마크
> 떠오른 생각은 포스트잇에, 자주 여는 링크는 태그를 붙여 북마크에 모아 두세요.
>
> 가입 없이 둘러보기
> 예시 데이터가 채워진 개인 공간에서 먼저 써 볼 수 있어요. 마음에 들면 그 공간 그대로 가입하면 돼요.

**Graphics**

| Asset | File |
|---|---|
| App icon 512×512 | `docs/release/play-icon-512.png` |
| Feature graphic 1024×500 | `docs/release/play-feature-graphic.png` |
| Phone screenshots (min 2, 1080×1920 or similar) | `docs/release/screenshots/` — home, tasks, sticky notes, note page, task editor |

## App access (for review)

Some functionality is restricted behind login. Tell reviewers:

- Tap "로그인 없이 둘러보기" on the first screen. It opens a private workspace filled with example tasks, projects,
  notes and sticky notes, with every feature available, and needs no credentials.
- If an account is required as well, create a dedicated reviewer account on the production server and enter its
  password only in Play Console. Do not give the public demo account (`demo@planary.app`): its password is in the
  repository, so anyone could change or delete it before review.

## Ads

No ads.

## Content rating (IARC questionnaire)

Category: Utility, productivity, communication or other. Answer **No** to violence, sexuality, language, controlled
substances, gambling. User-generated content is private to the account (no sharing between users, no public
profiles, no chat) → answer **No** to "users can interact or exchange content". Expected rating: 전체이용가 / Everyone.

## Target audience

13 and older (university students). Not designed for children; do not opt into the Families program.

## Data safety

Data is encrypted in transit (HTTPS). Users can request deletion (in-app: 더보기 → 계정 삭제; web:
/account/delete). No data is shared with third parties or used for ads. Data is not collected by third-party SDKs.

| Data type (Play category) | Collected | Shared | Optional? | Purpose |
|---|---|---|---|---|
| Personal info → Email address | Yes | No | Required for an account (guests excluded) | Account management |
| Personal info → Name | Yes | No | Optional (defaults to the email name) | Account management, App functionality |
| Personal info → User IDs | Yes (internal account number; Google account id when Google sign-in is used) | No | Required | Account management |
| Personal info → Other info (school, student id, bio) | Yes | No | Optional | App functionality |
| Photos and videos → Photos | No (the app does not upload images; it only displays images already in notes) | — | — | — |
| Messages, contacts, location, calendar, health, financial, audio | No | — | — | — |
| App activity → Other user-generated content (tasks, notes, sticky notes, bookmarks) | Yes | No | Required to use the app | App functionality |
| App info and performance → Crash logs | Yes (error message, stack, app/Android version, screen path, account number) | No | Required (automatic) | Analytics (diagnostics) |
| App info and performance → Diagnostics | No | — | — | — |
| Device or other IDs | No (no advertising id; the session token is a random value, not a device id) | — | — | — |

Retention: account data until the user deletes the account; guest workspaces 3 days; crash logs and server error
logs 90 days.

## Permissions declared

| Permission | Why |
|---|---|
| `INTERNET` | Talk to the Planary server |
| `POST_NOTIFICATIONS` (asked at runtime, Android 13+) | Task reminders |
| `RECEIVE_BOOT_COMPLETED` | Re-schedule reminders after a reboot (expo-notifications) |
| `VIBRATE` | Haptic feedback when a task is completed, notification vibration |

Location, storage, media, microphone and overlay permissions are explicitly removed in `app.config.ts`.

## Release tracks

1. Internal testing (EAS submit puts the AAB here as a draft) → install on 2–3 real devices.
2. Closed testing with at least 12 testers for 14 days (required for new personal developer accounts before production).
3. Production, staged rollout 20% → 50% → 100%, watching `logs/errors-*.jsonl` on the server for `"source":"app"`.
