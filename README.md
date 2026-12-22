# Planary — 생각을 정리하는 워크스페이스 (Rust + SQLite)

할 일·프로젝트·위키·포스트잇·북마크를 한 곳에서 관리하는 웹 워크스페이스. **https://planary.ybkim.pe.kr**

2026-11 데이터 계층을 **Firebase(Firestore + Auth)에서 SQLite(관계형)로 옮기고** 서비스를 Hermes 서버로 이전했다.
2026-12에는 Express 서버를 **Rust(axum + rusqlite)로 다시 썼다**. 화면(React), REST API, 데이터베이스 파일은 그대로다.
데이터베이스 수업 텀프로젝트 보고서는 `docs/report/`에 있다.

- Firebase 시절의 마지막 코드: `877cdab` (2026-11-20). 보고서가 설명하는 Express 서버의 마지막 코드: `1b6164e`
- 옮기지 않은 것: FCM 푸시, OG 이미지, Vercel/Firebase 배포 설정
- 기존 계정: 이메일 계정은 예전 비밀번호로 로그인하면 scrypt로 다시 해시되고, Google 계정은 "Google로 계속하기"로 들어온다.
- 로그인 없이 둘러보기: 랜딩의 버튼을 누르면 예시 데이터가 채워진 개인 게스트 공간이 생긴다(`server/src/guest.rs`).
  게스트 상태에서 회원가입하면 그 공간이 그대로 회원 계정이 되고, 가입하지 않은 게스트는 3일 뒤 지워진다.

## 구조

```mermaid
flowchart LR
  B["브라우저<br/>React SPA (redesign/)"] -->|"fetch /api/* (JSON, 세션 쿠키)"| S["Rust 서버<br/>axum (server/)"]
  S -->|"rusqlite (연결 1개)"| D[("SQLite<br/>data/planary.db (WAL)")]
```

| 경로 | 내용 |
|---|---|
| `db/schema.sql` | 정본 스키마: 테이블 13개, 뷰 1개, 트리거 4개, 인덱스. e-Class 테이블 2개는 `db/migrations/`에 있다 |
| `db/queries.sql`, `db/queries.js` | 대표 SQL 8개와 실행 결과·실행 계획 출력 |
| `server/src/main.rs` | 시작·종료, 매시간 정리, 하위 명령(`seed`, `healthcheck`) |
| `server/src/http.rs` | 요청 해석, 동일 출처 검사, 오류 응답과 로그, 보안 헤더 |
| `server/src/api/` | REST API. 모든 쿼리를 세션의 `user_id`로 한정 |
| `server/src/db.rs` | 연결, PRAGMA, 스키마 적용, 트랜잭션 헬퍼 |
| `server/src/password.rs`, `session.rs` | scrypt 비밀번호 해시(옛 Firebase 해시 검증 포함), 세션(토큰의 SHA-256만 저장) |
| `server/src/static_files.rs` | 화면 파일. 목록에 있는 파일과 폴더만 내보낸다 |
| `server/src/sample_data.rs`, `seed.rs` | 게스트와 데모 계정(`demo@planary.app` / `planary123`)의 표본 데이터 |
| `server/src/google.rs` | Google 로그인 ID 토큰 검증 (서명·발급자·대상·만료) |
| `server/src/eclass/` | 학교 e-Class 연동: 접속(`site.rs`), 화면 해석(`parse.rs`, `syllabus.rs`), 저장과 주기 동기화(`mod.rs`) |
| `db/migrations/` | 스키마 v2부터의 마이그레이션 (서버 시작 시 `PRAGMA user_version` 기준으로 적용) |
| `db/migrate/` | Firebase 내보내기(`firebase-export.js`)와 SQLite 가져오기(`import-firebase.js`) |
| `redesign/src/lib/sql-bridge.jsx` | 화면의 `planary:*` 이벤트를 API 호출로 바꾸는 브리지 |
| `tests/` | 서버를 실제로 띄워 HTTP로 확인하는 테스트 (`node --test`) |

## 스키마

```mermaid
erDiagram
  users ||--o{ sessions : has
  users ||--o{ user_settings : has
  users ||--o{ projects : owns
  users ||--o{ tasks : owns
  users ||--o{ notes : owns
  users ||--o{ bookmarks : owns
  users ||--o{ tags : owns
  users ||--o{ wiki_pages : owns
  projects |o--o{ tasks : "groups (SET NULL)"
  projects |o--o{ wiki_pages : "links (SET NULL)"
  tasks ||--o{ task_reminders : has
  users ||--o| eclass_connections : connects
  users ||--o{ eclass_items : has
  tasks |o--o| eclass_items : "made from (SET NULL)"
  wiki_pages |o--o{ wiki_pages : "parent (CASCADE)"
  wiki_pages ||--o{ wiki_revisions : has
  bookmarks ||--o{ bookmark_tags : ""
  tags ||--o{ bookmark_tags : ""
  wiki_pages ||--o{ wiki_page_tags : ""
  tags ||--o{ wiki_page_tags : ""
```

설계 규칙:

- Firestore 문서 안의 배열(알림 분 목록, 태그 목록)은 별도 테이블로 뺐다(`task_reminders`, `tags` + 연결 테이블).
- 작업·위키가 다른 사용자의 프로젝트나 부모 페이지를 가리키지 못하게 트리거로 막는다. 복합 FK `(project_id, user_id)`는 `ON DELETE SET NULL`이 `user_id`까지 지우므로 쓰지 않았다.
- 프로젝트를 지우면 FK `ON DELETE SET NULL`이 작업·위키의 연결을 끊는다. Firestore 버전은 이 일을 클라이언트 배치 쓰기로 했다.
- 진척률은 뷰 `v_project_progress`가 계산한다. `GROUP BY`에 `user_id`를 넣어 `WHERE user_id = ?`가 뷰 안으로 내려가 인덱스를 탄다.
- 완료 토글은 `UPDATE ... SET completed = 1 - completed` 한 문장이라, 두 번 빠르게 눌러도 같은 옛 값을 읽지 않는다.
- 위키 본문 저장과 버전 기록은 한 트랜잭션이고, 페이지마다 최신 50개만 남긴다. 부모를 옮길 때는 `WITH RECURSIVE`로 순환을 검사한다.
- ID는 서버가 만드는 20자 문자열이다. 포스트잇·위키는 낙관적 UI를 위해 클라이언트가 만든 ID도 받는다.

## 실행

Rust 1.88 이상(C 컴파일러 포함)과, 화면 빌드·테스트·DB 도구용으로 Node.js 22.13 이상이 필요하다.

```sh
npm install
npm run seed      # data/planary.db 생성 + 데모 계정
npm start         # http://127.0.0.1:3000  (demo@planary.app / planary123)
npm run queries   # 대표 SQL 실행 결과와 EXPLAIN QUERY PLAN
npm test          # Rust 단위 테스트 + HTTP 통합 테스트
npm run bench     # 인덱스·동시성·응답 시간 측정
```

화면 소스(`redesign/src/`)를 고쳤으면 `npm run build:redesign`으로 `redesign/dist/`와 `index.html`을 다시 만든다.

## API

| 메서드 · 경로 | 내용 |
|---|---|
| `POST /api/auth/signup` · `login` · `logout` · `google` · `guest`, `GET /api/auth/config` | 계정, Google 로그인, 게스트 체험, 세션 쿠키 |
| `GET /api/bootstrap` | 사용자·작업·프로젝트·포스트잇·북마크·위키를 한 번에 |
| `GET/PUT/DELETE /api/me` 계열 | 프로필, 설정(`/me/settings/:scope`), 온보딩, 비밀번호, 탈퇴 |
| `/api/tasks` | 목록·생성, `PUT` 편집, `PATCH` 보관·연기, `POST /:id/toggle`, `DELETE` |
| `/api/projects` | 목록(진척률 포함)·생성·수정·삭제 |
| `/api/notes`, `/api/bookmarks` | 목록·생성·수정·삭제 |
| `/api/wiki` | 목록·생성·메타 수정, `PUT /:id/content`, `GET /:id/revisions`, `DELETE` |
| `/api/eclass` | `GET` 상태, `PUT` 연결, `POST /sync` 지금 동기화, `DELETE` 해제 |
| `GET /api/health` | 서버와 DB 상태 (로그인 없이) |

## e-Class 연동

마이페이지에서 학번과 비밀번호로 연결하면 서버가 3시간마다 서울과기대 e-Class를 읽어 과제·퀴즈·강의·시험을 작업으로 만든다.
`ECLASS_ENCRYPTION_KEY`가 없는 서버에서는 기능이 보이지 않는다.

- 학번과 비밀번호는 AES-256-GCM으로 암호화해 저장하고 키는 DB 밖(`.env`)에 둔다. 키를 잃거나 바꾸면 사용자가 다시 연결해야 한다.
- 비밀번호가 거부되면 학교 계정이 잠기지 않도록 자동 시도를 멈춘다. 접속 오류는 1시간 뒤에 다시 시도한다.
- 작업은 사용자 것이다. 동기화는 끝낸 작업을 되살리거나, 지운 작업을 다시 만들거나, 직접 고친 제목·마감을 덮어쓰지 않는다.
- 시험은 강의계획서 화면의 주차표에서 찾는다. 날짜 없이 주차만 있으면 제목에 `[예상]`을 붙인다. PDF 강의계획서는 읽지 않는다.

## 배포 (Hermes)

```sh
docker compose up -d --build                     # 127.0.0.1:3010, DB는 볼륨 planary-data, 설정은 .env
docker compose exec planary planary seed         # 데모 계정
```

`.env`에 `GOOGLE_CLIENT_ID`, `FIREBASE_HASH_CONFIG`, `ECLASS_ENCRYPTION_KEY`를 둔다(`.env.example` 참고). Google OAuth 클라이언트의
승인된 JavaScript 원본에 `https://planary.ybkim.pe.kr`이 있어야 한다.
TLS는 앞단 Cloudflare Tunnel(`ybkim-personal`, `planary.ybkim.pe.kr` → `127.0.0.1:3010`)이 끝내고,
컨테이너는 `TRUST_PROXY=1`로 세션 쿠키에 `Secure`를 붙인다.

예전 주소 `yourplanary.vercel.app`(Vercel 프로젝트 `planary`, Git 연결 해제)와 `planary-a2f6b.web.app` ·
`planary-a2f6b.firebaseapp.com`(Firebase Hosting)에는 경로를 유지한 채 이 주소로 보내는 영구 리디렉트만 배포되어 있다.

## Firebase에서 데이터 옮기기

```sh
node db/migrate/firebase-export.js planary-a2f6b      # Firebase CLI 로그인으로 Auth 사용자·해시 설정·Firestore를 data/firebase-export/에
PLANARY_DB_PATH=... node db/migrate/import-firebase.js  # SQLite로. INSERT OR IGNORE라 다시 돌려도 이미 있는 행은 그대로
```

내보낸 파일에는 개인정보와 비밀번호 해시가 들어 있으니 저장소에 넣지 않는다(`data/`는 `.gitignore`).
