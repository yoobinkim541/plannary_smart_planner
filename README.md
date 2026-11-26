# Planary — SQLite 버전 (데이터베이스 텀프로젝트)

할 일·프로젝트·위키·포스트잇·북마크를 한 곳에서 관리하는 웹 워크스페이스 [Planary](https://github.com/yoobinkim541/plannary_smart_planner)의
데이터 계층을 **Firebase Firestore(NoSQL)에서 SQLite(관계형)로 옮긴 버전**이다. 화면(React)은 그대로 두고,
Express 서버가 SQLite 파일 하나를 정본으로 삼아 REST API를 제공한다.

- 기준 코드: `plannary_smart_planner` origin/main `877cdab` (2026-11-20)
- 이 버전에서 뺀 것: 학교 e-Class 연동, FCM 푸시, OG 이미지, Google 로그인, Vercel/Firebase 배포 설정

## 구조

```mermaid
flowchart LR
  B["브라우저<br/>React SPA (redesign/)"] -->|"fetch /api/* (JSON, 세션 쿠키)"| S["Express<br/>server.js · server/api.js"]
  S -->|"node:sqlite (동기 연결 1개)"| D[("SQLite<br/>data/planary.db (WAL)")]
```

| 경로 | 내용 |
|---|---|
| `db/schema.sql` | 정본 스키마: 테이블 13개, 뷰 1개, 트리거 4개, 인덱스 |
| `db/seed.js` | 데모 계정과 표본 데이터 (`demo@planary.app` / `planary123`) |
| `db/queries.sql`, `db/queries.js` | 대표 SQL 8개와 실행 결과·실행 계획 출력 |
| `server/db.js` | 연결, PRAGMA, 스키마 적용, 트랜잭션 헬퍼 |
| `server/auth.js` | scrypt 비밀번호 해시, 세션 쿠키(토큰의 SHA-256만 저장), 동일 출처 검사 |
| `server/api.js` | REST API. 모든 쿼리를 세션의 `user_id`로 한정 |
| `redesign/src/lib/sql-bridge.jsx` | 화면의 `planary:*` 이벤트를 API 호출로 바꾸는 브리지 |
| `tests/api.test.mjs` | API 통합 테스트 (`node --test`) |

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

Node.js 22.13 이상(내장 `node:sqlite`)이 필요하다.

```sh
npm install
npm run seed      # data/planary.db 생성 + 데모 계정
npm start         # http://127.0.0.1:3000  (demo@planary.app / planary123)
npm run queries   # 대표 SQL 실행 결과와 EXPLAIN QUERY PLAN
npm test          # API 통합 테스트 + 정적 라우팅 테스트
```

화면 소스(`redesign/src/`)를 고쳤으면 `npm run build:redesign`으로 `redesign/dist/`와 `index.html`을 다시 만든다.

## API

| 메서드 · 경로 | 내용 |
|---|---|
| `POST /api/auth/signup` · `login` · `logout` | 계정, 세션 쿠키 |
| `GET /api/bootstrap` | 사용자·작업·프로젝트·포스트잇·북마크·위키를 한 번에 |
| `GET/PUT/DELETE /api/me` 계열 | 프로필, 설정(`/me/settings/:scope`), 온보딩, 비밀번호, 탈퇴 |
| `/api/tasks` | 목록·생성, `PUT` 편집, `PATCH` 보관·연기, `POST /:id/toggle`, `DELETE` |
| `/api/projects` | 목록(진척률 포함)·생성·수정·삭제 |
| `/api/notes`, `/api/bookmarks` | 목록·생성·수정·삭제 |
| `/api/wiki` | 목록·생성·메타 수정, `PUT /:id/content`, `GET /:id/revisions`, `DELETE` |

## 배포 (Hermes)

```sh
docker compose up -d --build                     # 127.0.0.1:3010, DB는 볼륨 planary-data
docker compose exec planary node db/seed.js      # 데모 계정
```

TLS는 앞단 Cloudflare Tunnel(`ybkim-personal`, `planary-db.ybkim.pe.kr` → `127.0.0.1:3010`)이 끝내고,
컨테이너는 `TRUST_PROXY=1`로 세션 쿠키에 `Secure`를 붙인다. 공개 주소: https://planary-db.ybkim.pe.kr
