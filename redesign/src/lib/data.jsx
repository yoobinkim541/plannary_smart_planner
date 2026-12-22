// redesign/src/lib/data.jsx
/* Planary — the empty state the app starts with. sql-bridge.jsx fills it from GET /api/bootstrap. */

window.Planary = {
  PROJECTS: [],
  TASKS: [],
  NOTES: [],
  BOOKMARKS: [],
  WIKI_TREE: [],
  WIKI_PAGES: {},
  FAVORITE_PAGES: [],
  NOTIF_PREFS: {},
  USER: { name: "사용자", email: "", initials: "U", school: "", studentId: "" },
};
