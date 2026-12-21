# Planary Android — design plan

Planary is a personal workspace for university students: today's tasks, project progress, class notes (wiki), sticky
notes and saved links. The phone app is the version you open between classes: check what is due, tick it off, jot a
thought, read a note. It is a quieter sibling of the web app at planary.ybkim.pe.kr and shares its tokens.

## Direction

- **Character**: calm, exact, a little warm. A student's desk, not a dashboard.
- **World**: paper and pencil on a desk. Graphite surfaces, the teal of the app icon for ink, real paper colors only
  where paper exists (sticky notes).
- **The one bold thing**: the sticky-note board. Notes are paper: flat pastel fills from the web board, dark ink,
  a slight per-note tilt (±1.5°, derived from the id so it never jumps), a soft shadow underneath. Everything else is
  quiet so the board reads instantly.
- **Signature**: the check stroke from the logo. Completing a task fills the box with teal and draws the white check;
  the same check marks done items everywhere. Nothing else animates on its own.

## Tokens (src/ui/theme.ts)

| Role | Dark | Light |
|---|---|---|
| Background | `#121415` | `#f7f7f6` |
| Surface (sheets, inputs) | `#17191b` / `#1d2022` | `#ffffff` / `#f3f4f3` |
| Text primary / secondary / muted | `#eceff0` / `#c4c9cc` / `#80878c` | `#17191a` / `#3d4245` / `#757c80` |
| Accent (fills) | `#0f7a6a` | `#0f7a6a` |
| Accent ink (text, icons) | `#4cc3a8` | `#0b5f53` |

- One accent, used for: the primary button, the selected tab, checked boxes, progress. Never for decoration.
- Semantic red only for destructive actions and overdue dates. Priority uses a small dot, not colored text.
- Borders are hairlines (`border` token). No shadows on dark except under sticky notes and floating sheets.

## Type

- **Pretendard** (the web app's face) for everything, bundled at build time. One family; hierarchy from size and color.
- Scale: 12 caption, 13 small, 15 body, 17 large body, 22 title, 28 display. Weights 400, 500, 600 only.
- Sentence case everywhere. No all-caps labels, no letter-spaced eyebrows, no monospace meta, no exclamation marks,
  no emoji in chrome (project icons are the user's own content and may be emoji).
- Meta lines are short phrases separated by a comma or a line break, not chains of middle dots.
- Buttons say what happens ("작업 추가", "저장", "로그아웃"); no trailing arrows.

## Layout

- 4px grid. Screen padding 20. Row height 52 minimum (touch). Gap inside a group 0–8, between groups 24–32.
- Lists over cards. A screen is a stack of grouped lists with section headings (15/600, primary text) — not a grid of
  identical rounded boxes. Cards are reserved for the home "today" block and sticky notes.
- Radius by hierarchy: inputs/buttons 10, sheets 18, sticky notes 4 (paper has nearly square corners), chips full.
- Left aligned. Titles sit at the top-left of each screen (large title, 28/600) and scroll away with content.

```
Home                         Tasks                        Sticky notes
┌────────────────────────┐   ┌────────────────────────┐   ┌────────────────────────┐
│ 12월 20일 토요일         │   │ 작업                    │   │ 포스트잇                 │
│ 오늘 할 일 3개 중 1개     │   │ [오늘][예정][전체][완료] │   │ ┌────────┐ ┌────────┐  │
│ ◔ ring   남은 일 2개     │   │ 오늘                    │   │ │ paper  │ │ paper  │  │
│ ─ 오늘 ───────────────  │   │ ☐ 장보기          •     │   │ │ tilted │ │        │  │
│ ☐ 장보기                 │   │ ☑ REST API 구현         │   │ └────────┘ └────────┘  │
│ ☐ 운동 30분   07:30      │   │ 내일                    │   │ ┌────────┐ ┌────────┐  │
│ ─ 다가오는 일 ──────────  │   │ ☐ SQL 쿼리 캡처          │   │ │        │ │        │  │
│ 내일  SQL 쿼리 캡처        │   │                        │   │ └────────┘ └────────┘  │
│ 수요일 보고서 6쪽          │   │ [ + 새 작업 입력…     ] │   │            (+) 새 메모  │
└────────────────────────┘   └────────────────────────┘   └────────────────────────┘
```

## Motion

- Only in answer to a touch: checkbox fill (120ms), sheet open, press feedback (opacity 0.6 or surface step).
- Haptics: light impact on completing a task, nothing else.
- Respect reduced motion (`AccessibilityInfo.isReduceMotionEnabled`): skip the check animation.

## Copy

- Korean, plain, active. Empty states invite the next action ("오늘 마감인 작업이 없어요. 아래에서 새 작업을 추가하세요").
- Errors say what happened and what to do ("인터넷에 연결되어 있지 않아요. 연결되면 다시 시도해 주세요"), never apologize.
- Same verb through a flow: "삭제" button → "삭제했어요" toast.

## Accessibility floor

- Every touchable has `accessibilityRole` and a Korean `accessibilityLabel` when it has no visible text.
- Hit targets ≥ 44×44 (use `hitSlop` on small icons).
- Text respects the system font scale (no `allowFontScaling={false}`).
- Contrast: body text ≥ 4.5:1 on its surface in both themes.
