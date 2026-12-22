// redesign/src/lib/ -- React 바깥의 로직 (서버 API 연동, i18n, 샘플 데이터)
/* Planary — REST/SQLite <-> Redesign bridge.

   Talks to the Rust API in server/src/api/ (SQLite underneath) and keeps the
   redesign's existing event API (planary:create-task, planary:toggle-task, ...).

   Load order (see index.html): data → icons → i18n → components → pages →
   app → sql-bridge. On start the bridge loads everything with one
   GET /api/bootstrap and dispatches `planary:*-loaded` events, which App
   pipes into useState.

   Writes go through one FIFO queue so the server sees them in the order the
   user made them. When the queue drains, every collection a write touched is
   re-read once and re-emitted — the server is the source of truth, the UI's
   optimistic state is replaced by it.
*/

(function () {
  // ────────────────────────────────────────────────────────────────────
  // Field mappings
  // ────────────────────────────────────────────────────────────────────

  const PRIORITY_TO_UI = { low: "low", medium: "med", high: "high" };
  const PRIORITY_TO_DB = { low: "low", med: "medium", high: "high" };

  const _localDateISO = (offset = 0) => {
    const d = new Date();
    if (offset) d.setDate(d.getDate() + offset);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  };
  const todayISO = () => _localDateISO(0);
  const localISODate = () => _localDateISO(0);
  const tomorrowISO = () => _localDateISO(1);
  const offsetISO = (days) => _localDateISO(days);
  const monthLaterISO = () => {
    const d = new Date();
    d.setMonth(d.getMonth() + 1);
    d.setHours(0, 0, 0, 0);
    return d.toISOString().slice(0, 10);
  };
  const toMillis = (iso) => {
    const ms = iso ? Date.parse(iso) : NaN;
    return Number.isFinite(ms) ? ms : 0;
  };
  const memberSinceText = (createdAt) => {
    const joined = createdAt ? new Date(createdAt) : null;
    if (!joined || Number.isNaN(joined.getTime())) return "";
    const start = new Date(joined);
    const today = new Date();
    start.setHours(0, 0, 0, 0);
    today.setHours(0, 0, 0, 0);
    const days = Math.max(1, Math.floor((today - start) / 86400000) + 1);
    return `가입 ${days}일째`;
  };

  function deriveTime(dueDate, dueTime) {
    if (!dueDate) return null;
    const t = todayISO();
    const tm = tomorrowISO();
    if (dueDate === t) return dueTime ? `오늘 ${dueTime}` : "오늘";
    if (dueDate === tm) return "내일";
    try {
      const d = new Date(dueDate);
      const today = new Date(t);
      const diff = Math.round((d - today) / 86400000);
      if (diff < 0) return "어제"; // overdue
      if (diff < 7) {
        const days = ["일","월","화","수","목","금","토"];
        return days[d.getDay()] + "요일";
      }
      return d.toLocaleDateString("ko-KR", { month: "long", day: "numeric" });
    } catch (e) {
      return dueDate;
    }
  }

  function apiTaskToTask(t) {
    const reminderList = Array.isArray(t.reminderMinutes) ? t.reminderMinutes : [];
    return {
      id: t.id,
      title: t.title || "",
      memo: t.memo || null,
      priority: PRIORITY_TO_UI[t.priority] || "med",
      due: t.dueTime || null,
      dueDate: t.dueDate || null,
      time: deriveTime(t.dueDate, t.dueTime),
      project: t.projectId || null,
      reminder: reminderList.length > 0,
      calendarReminderMinutes: reminderList[0] ?? null,
      calendarReminderMinutesList: reminderList,
      done: !!t.completed,
      completedAt: t.completedAt || null,
      archived: !!t.archived,
      tags: [],
      source: null,
      sourceUrl: null,
      eclass: t.eclass || null,
      imageUrl: t.imageUrl || null,
      orderIndex: t.orderIndex ?? 0,
      _raw: t,
    };
  }

  function taskToApiTask(task) {
    // Convert UI time label back to a dueDate (best effort)
    let dueDate = task.dueDate ?? null;
    if (!dueDate && task.time) {
      if (task.time.startsWith("오늘")) dueDate = todayISO();
      else if (task.time === "내일") dueDate = tomorrowISO();
      else if (task.time === "모레") dueDate = offsetISO(2);
      else if (task.time === "1주일 뒤") dueDate = offsetISO(7);
      else if (task.time === "한 달 뒤") dueDate = monthLaterISO();
    }
    const payload = {
      title: (task.title || "").trim() || "(제목 없음)",
      memo: task.memo || null,
      dueDate,
      dueTime: task.due || null,
      priority: PRIORITY_TO_DB[task.priority] || "medium",
      projectId: task.project || null,
      imageUrl: task.imageUrl || null,
      completed: !!task.done,
      completedDate: localISODate(),
      archived: !!task.archived,
      orderIndex: typeof task.orderIndex === "number" ? task.orderIndex : 0,
    };
    // Reminders are only replaced when the dialog actually sent them.
    const hasReminderInput = Array.isArray(task.calendarReminderMinutesList) || task.calendarReminderMinutes !== undefined || task.reminder !== undefined;
    if (hasReminderInput) {
      const rawReminders = Array.isArray(task.calendarReminderMinutesList)
        ? task.calendarReminderMinutesList
        : (task.calendarReminderMinutes == null ? [] : [task.calendarReminderMinutes]);
      payload.reminderMinutes = [...new Set(rawReminders.map(Number).filter(value => Number.isFinite(value) && value >= 0))].sort((a, b) => b - a);
    }
    return payload;
  }

  function apiNoteToNote(n, index = 0) {
    const created = n.createdAt ? new Date(n.createdAt) : null;
    const date = created && !Number.isNaN(created.getTime())
      ? (() => {
          const diff = (Date.now() - created.getTime()) / 86400000;
          if (diff < 1) return "오늘";
          if (diff < 2) return "어제";
          if (diff < 7) return Math.round(diff) + "일 전";
          return created.toLocaleDateString("ko-KR", { month: "long", day: "numeric" });
        })()
      : "방금";
    return {
      id: n.id,
      text: n.text || "",
      color: n.color || "yellow",
      x: typeof n.x === "number" ? n.x : 60 + (index % 4) * 220,
      y: typeof n.y === "number" ? n.y : 60 + Math.floor(index / 4) * 180,
      date,
      rot: ((index * 17) % 7 - 3) * 0.6,
      archived: !!n.archived,
    };
  }

  function apiProjectToProject(p) {
    return {
      id: p.id,
      name: p.name || "(이름 없음)",
      color: p.color || "#7f0df2",
      icon: p.icon || "📁",
      progress: p.progress || 0,
    };
  }

  // ────────────────────────────────────────────────────────────────────
  // Wiki block transforms (Editor.js ⇄ redesign blocks)
  // Page content is stored as { time, blocks: [{type,data}], version }.
  // ────────────────────────────────────────────────────────────────────

  function decodeEditorJSBlock(b) {
    const d = b.data || {};
    const id = b.id || ("b" + Math.random().toString(36).slice(2, 10));
    switch (b.type) {
      case "paragraph":
        return { id, type: "p", content: d.text || "" };
      case "header": {
        const lvl = Math.min(3, Math.max(1, Number(d.level) || 2));
        return { id, type: "h" + lvl, content: d.text || "" };
      }
      case "quote":
        return { id, type: "quote", content: d.text || "" };
      case "delimiter":
        return { id, type: "divider" };
      case "list": {
        const t = d.style === "ordered" ? "ol" : "ul";
        return { id, type: t, items: (d.items || []).map(it => (typeof it === "string" ? it : (it.content || ""))) };
      }
      case "checklist":
        return {
          id, type: "todo",
          items: (d.items || []).map(it => ({ text: it.text || "", checked: !!it.checked })),
        };
      case "code":
        return { id, type: "code", content: d.code || "", language: d.language || "plain" };
      case "math":
      case "latex":
        return { id, type: "math", content: d.formula || d.text || "" };
      case "table":
        return { id, type: "table", rows: Array.isArray(d.content) ? d.content : [] };
      case "image":
        return { id, type: "image", url: (d.file && d.file.url) || d.url || "", caption: d.caption || "" };
      case "attaches":
      case "attach":
        return { id, type: "attach", url: (d.file && d.file.url) || "", name: (d.file && d.file.name) || d.title || "" };
      case "linkTool":
      case "link":
      case "bookmark":
        return {
          id, type: "link",
          url: d.link || d.url || "",
          title: (d.meta && d.meta.title) || d.title || "",
          description: (d.meta && d.meta.description) || d.description || "",
        };
      case "callout":
        return {
          id, type: "callout",
          variant: d.type || d.variant || "ok",
          title: d.title || "포인트",
          body: d.text || d.body || "",
        };
      default:
        // Unknown: keep as paragraph so it stays editable but doesn't crash.
        return { id, type: "p", content: typeof d.text === "string" ? d.text : "" };
    }
  }

  function encodeEditorJSBlock(b) {
    const id = b.id;
    switch (b.type) {
      case "p":      return { id, type: "paragraph", data: { text: b.content || "" } };
      case "h1":     return { id, type: "header",    data: { text: b.content || "", level: 1 } };
      case "h2":     return { id, type: "header",    data: { text: b.content || "", level: 2 } };
      case "h3":     return { id, type: "header",    data: { text: b.content || "", level: 3 } };
      case "quote":  return { id, type: "quote",     data: { text: b.content || "", caption: "", alignment: "left" } };
      case "divider":return { id, type: "delimiter", data: {} };
      case "ul":     return { id, type: "list",      data: { style: "unordered", items: b.items || [] } };
      case "ol":     return { id, type: "list",      data: { style: "ordered",   items: b.items || [] } };
      case "todo":   return { id, type: "checklist", data: { items: (b.items || []).map(it => ({ text: it.text || "", checked: !!(it.checked ?? it.done) })) } };
      case "code":   return { id, type: "code",      data: { code: b.content || "", language: b.language || "plain" } };
      case "math":   return { id, type: "math",      data: { formula: b.content || "" } };
      case "table":  return { id, type: "table",     data: { content: b.rows || [], withHeadings: false } };
      case "image":  return { id, type: "image",     data: { file: { url: b.url || "" }, caption: b.caption || "" } };
      case "attach": return { id, type: "attaches",  data: { file: { url: b.url || "", name: b.name || "" } } };
      case "link":   return { id, type: "linkTool",  data: { link: b.url || "", meta: { title: b.title || "", description: b.description || "" } } };
      case "callout":return { id, type: "callout",   data: { type: b.variant || "ok", title: b.title || "", text: b.body || "" } };
      default:       return { id, type: "paragraph", data: { text: typeof b.content === "string" ? b.content : "" } };
    }
  }

  function apiWikiToEntry(p) {
    const blocksRaw = (p.content && Array.isArray(p.content.blocks)) ? p.content.blocks : [];
    const blocks = blocksRaw.length
      ? blocksRaw.map(decodeEditorJSBlock)
      : [{ id: "b" + Math.random().toString(36).slice(2, 8), type: "p", content: "" }];
    return {
      id: p.id,
      title: p.title || "(제목 없음)",
      parent: p.parentId || null,
      icon: p.icon || "📄",
      cover: p.coverUrl || null,
      coverPosX: typeof p.coverPositionX === "number" ? p.coverPositionX : 50,
      coverPosY: typeof p.coverPosition === "number" ? p.coverPosition : 50,
      coverHeight: typeof p.coverHeight === "number" ? p.coverHeight : 180,
      coverZoom: typeof p.coverZoom === "number" ? p.coverZoom : 100,
      projectId: p.projectId || null,
      tags: Array.isArray(p.tags) ? p.tags : [],
      blocks,
      orderIndex: typeof p.orderIndex === "number" ? p.orderIndex : 0,
      createdAt: toMillis(p.createdAt),
      updatedAt: toMillis(p.updatedAt),
    };
  }

  function apiBookmarkToBookmark(b) {
    let host = b.url || "";
    try { host = new URL(b.url).hostname.replace(/^www\./, ""); } catch (e) {}
    const title = b.title || host.split(".")[0];
    const letter = (title || "?")[0].toUpperCase();
    const palette = ["#7f0df2", "#2563eb", "#10b981", "#f59e0b", "#e11d48", "#0ea5e9"];
    const color = palette[(letter.charCodeAt(0) || 0) % palette.length];
    return {
      id: b.id,
      title,
      url: b.url || "",
      color,
      letter,
      tags: Array.isArray(b.tags) ? b.tags : [],
    };
  }

  function meToUser(me) {
    const name = me.displayName || (me.email || "").split("@")[0] || "사용자";
    return {
      name,
      email: me.email || "",
      avatar: me.photoURL ? `url("${me.photoURL}")` : null,
      handle: me.email || "",
      initials: name.slice(0, 1).toUpperCase(),
      memberSince: memberSinceText(me.createdAt),
      school: me.school || "",
      studentId: me.studentId || "",
      bio: me.bio || "",
    };
  }

  // ────────────────────────────────────────────────────────────────────
  // HTTP + write queue
  // ────────────────────────────────────────────────────────────────────

  async function request(method, path, body) {
    const init = { method, credentials: "same-origin", headers: {} };
    if (body !== undefined) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    const response = await fetch("/api" + path, init);
    if (response.status === 204) return null;
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const err = new Error(data.error || `HTTP ${response.status}`);
      err.status = response.status;
      throw err;
    }
    return data;
  }

  let writeChain = Promise.resolve();
  let pendingWrites = 0;
  const dirty = new Set();

  // `touches`: collections to re-read once the queue is empty.
  function enqueue(touches, fn) {
    pendingWrites++;
    const result = writeChain.then(fn);
    writeChain = result.catch(() => {}).then(() => {
      touches.forEach(c => dirty.add(c));
      pendingWrites--;
      if (pendingWrites === 0) refreshDirty();
    });
    return result;
  }

  // Reads wait for earlier writes so they never see older state.
  const afterWrites = (fn) => writeChain.then(fn);

  const emit = {
    me(me) {
      api.user = meToUser(me);
      window.Planary.USER = api.user;
      window.Planary.NOTIF_PREFS = me.notifPrefs || {};
      window.Planary.FAVORITE_PAGES = me.preferences?.favoritePages || [];
      window.dispatchEvent(new CustomEvent("planary:user-doc-loaded", { detail: me }));
      window.dispatchEvent(new CustomEvent("planary:auth-changed", { detail: api.user }));
    },
    tasks(list) {
      const tasks = list.map(apiTaskToTask);
      window.Planary.TASKS = tasks;
      window.dispatchEvent(new CustomEvent("planary:tasks-loaded", { detail: tasks }));
      window.dispatchEvent(new CustomEvent("planary:tasks-changed-for-projects"));
    },
    projects(list) {
      const projects = list.map(apiProjectToProject);
      window.Planary.PROJECTS = projects;
      window.dispatchEvent(new CustomEvent("planary:projects-loaded", { detail: projects }));
    },
    notes(list) {
      const notes = list.map((n, i) => apiNoteToNote(n, i)).filter(n => !n.archived);
      window.Planary.NOTES = notes;
      window.dispatchEvent(new CustomEvent("planary:notes-loaded", { detail: notes }));
      window.dispatchEvent(new CustomEvent("planary:notes-changed", { detail: notes }));
    },
    bookmarks(list) {
      const bookmarks = list.map(apiBookmarkToBookmark);
      window.Planary.BOOKMARKS = bookmarks;
      window.dispatchEvent(new CustomEvent("planary:bookmarks-loaded", { detail: bookmarks }));
    },
    wiki(list) {
      const pages = list.map(apiWikiToEntry);
      pages.sort((a, b) => {
        const aOrder = a.orderIndex || a.createdAt || a.updatedAt || 0;
        const bOrder = b.orderIndex || b.createdAt || b.updatedAt || 0;
        return aOrder - bOrder || a.title.localeCompare(b.title);
      });
      // Public tree shape for sidebar / WikiPage (id, title, parent, icon)
      const tree = pages.map(p => ({ id: p.id, title: p.title, parent: p.parent, icon: p.icon, tags: p.tags, orderIndex: p.orderIndex }));
      window.Planary.WIKI_TREE = tree;
      // Per-page content + cover info keyed by id (consumed by WikiBlocks)
      const byId = {};
      pages.forEach(p => { byId[p.id] = p; });
      window.Planary.WIKI_PAGES = byId;
      window.dispatchEvent(new CustomEvent("planary:wiki-loaded", { detail: { tree, byId } }));
    },
  };

  const COLLECTION_PATHS = { tasks: "/tasks", projects: "/projects", notes: "/notes", bookmarks: "/bookmarks", wiki: "/wiki" };

  let _lastSyncErrToast = 0;
  function reportSyncError(label, err) {
    console.error(`[Planary] ${label} refresh error:`, err);
    if (err.status === 401) { signedOut(); return; }
    const now = Date.now();
    if (now - _lastSyncErrToast < 60_000) return;
    _lastSyncErrToast = now;
    const isOffline = err instanceof TypeError;
    window.Planary?.toast?.({
      type: "err",
      title: isOffline ? "오프라인 상태예요" : "데이터 동기화 실패",
      sub: isOffline ? "인터넷 연결을 확인해 주세요" : err.message,
      ttl: 6000,
    });
  }

  function refreshDirty() {
    if (!api.uid) { dirty.clear(); return; }
    // Task changes move project progress, which the server computes.
    if (dirty.has("tasks")) dirty.add("projects");
    const names = [...dirty];
    dirty.clear();
    names.forEach(name => {
      request("GET", COLLECTION_PATHS[name])
        .then(list => emit[name](list))
        .catch(err => reportSyncError(name, err));
    });
  }

  // ────────────────────────────────────────────────────────────────────
  // Public API exposed on window.Planary.api
  // ────────────────────────────────────────────────────────────────────

  let resolveAuthReady;
  const authReady = new Promise((resolve) => { resolveAuthReady = resolve; });

  function signedOut() {
    api.uid = null;
    api.user = null;
    resolveAuthReady(null);
    window.dispatchEvent(new CustomEvent("planary:auth-changed", { detail: null }));
  }

  const api = {
    uid: null,
    user: null,

    async waitForAuth() {
      const user = await authReady;
      if (!user || !this.uid) throw new Error("로그인이 필요합니다.");
      return user;
    },

    eclass: {
      status: () => request("GET", "/eclass"),
      connect: (username, password) => request("PUT", "/eclass", { username, password }),
      sync: () => request("POST", "/eclass/sync"),
      disconnect: () => request("DELETE", "/eclass"),
      // The server's sync wrote tasks; read them again.
      reloadTasks: () => enqueue(["tasks"], async () => {}),
    },

    async updateProfile(profile) {
      await this.waitForAuth();
      const hasAvatar = Object.prototype.hasOwnProperty.call(profile || {}, "avatar");
      const avatar = hasAvatar ? profile.avatar : (this.user?.avatar || null);
      const photoURL = avatar && /^url\(".*"\)$/.test(avatar) ? avatar.slice(5, -2) : avatar;
      const me = await enqueue([], () => request("PUT", "/me/profile", {
        name: (profile.name || "").trim() || this.user?.name || "사용자",
        photoURL: photoURL || null,
        school: profile.school || null,
        studentId: profile.studentId || null,
        bio: profile.bio || null,
      }));
      this.user = meToUser(me);
      window.Planary.USER = this.user;
      window.dispatchEvent(new CustomEvent("planary:auth-changed", { detail: this.user }));
    },

    async signOut() {
      await request("POST", "/auth/logout");
      signedOut();
    },

    async changePassword(current, next) {
      await request("POST", "/me/password", { current, next });
    },

    async deleteAccount() {
      await request("DELETE", "/me");
      signedOut();
    },

    async createTask(task) {
      await this.waitForAuth();
      const created = await enqueue(["tasks"], () => request("POST", "/tasks", taskToApiTask(task)));
      return created.id;
    },
    async updateTask(id, task) {
      if (!this.uid) return;
      await enqueue(["tasks"], () => request("PUT", `/tasks/${encodeURIComponent(id)}`, taskToApiTask(task)));
    },
    async toggleTask(id) {
      if (!this.uid) return;
      await enqueue(["tasks"], () => request("POST", `/tasks/${encodeURIComponent(id)}/toggle`, { localDate: localISODate() }));
    },
    async deleteTask(id) {
      if (!this.uid) return;
      await enqueue(["tasks"], () => request("DELETE", `/tasks/${encodeURIComponent(id)}`));
    },
    async archiveTask(id) {
      if (!this.uid) return;
      await enqueue(["tasks"], () => request("PATCH", `/tasks/${encodeURIComponent(id)}`, { archived: true }));
    },
    async unarchiveTask(id) {
      if (!this.uid) return;
      await enqueue(["tasks"], () => request("PATCH", `/tasks/${encodeURIComponent(id)}`, { archived: false }));
    },
    async postponeTask(id, timeLabel) {
      if (!this.uid) return;
      let dueDate = null;
      if (timeLabel === "오늘" || timeLabel.startsWith("오늘")) dueDate = todayISO();
      else if (timeLabel === "내일") dueDate = tomorrowISO();
      await enqueue(["tasks"], () => request("PATCH", `/tasks/${encodeURIComponent(id)}`, { dueDate }));
    },

    async createNote(note) {
      await this.waitForAuth();
      const created = await enqueue(["notes"], () => request("POST", "/notes", {
        id: note.id,
        text: (note.text || "").trim() || "(빈 메모)",
        color: note.color || "yellow",
        x: typeof note.x === "number" ? note.x : 80,
        y: typeof note.y === "number" ? note.y : 80,
      }));
      return created.id;
    },
    async updateNote(id, patch) {
      if (!this.uid) return;
      const updates = {};
      if (patch.text !== undefined) updates.text = patch.text;
      if (patch.color !== undefined) updates.color = patch.color;
      if (typeof patch.x === "number") updates.x = patch.x;
      if (typeof patch.y === "number") updates.y = patch.y;
      if (patch.archived !== undefined) updates.archived = patch.archived;
      if (!Object.keys(updates).length) return;
      await enqueue(["notes"], () => request("PATCH", `/notes/${encodeURIComponent(id)}`, updates));
    },
    async deleteNote(id) {
      if (!this.uid) return;
      await enqueue(["notes"], () => request("DELETE", `/notes/${encodeURIComponent(id)}`));
    },

    async createBookmark(bm) {
      if (!this.uid) return null;
      const url = (bm.url || "").trim();
      if (!url) return null;
      const created = await enqueue(["bookmarks"], () => request("POST", "/bookmarks", {
        url,
        title: bm.title || null,
        tags: Array.isArray(bm.tags) ? bm.tags : [],
      }));
      return created.id;
    },
    async deleteBookmark(id) {
      if (!this.uid) return;
      await enqueue(["bookmarks"], () => request("DELETE", `/bookmarks/${encodeURIComponent(id)}`));
    },
    async updateBookmark(id, patch) {
      if (!this.uid) return;
      const allowed = {};
      if (patch.title !== undefined) allowed.title = patch.title || null;
      if (patch.tags !== undefined) allowed.tags = Array.isArray(patch.tags) ? patch.tags : [];
      await enqueue(["bookmarks"], () => request("PATCH", `/bookmarks/${encodeURIComponent(id)}`, allowed));
    },

    async createProject(name, color = "#7f0df2", icon = "📁") {
      if (!this.uid) return null;
      const created = await enqueue(["projects"], () => request("POST", "/projects", {
        name: (name || "").trim() || "새 프로젝트", color, icon,
      }));
      return created.id;
    },
    async updateProject(id, patch) {
      if (!this.uid) return;
      const allowed = {};
      ["name", "color", "icon"].forEach(k => {
        if (patch[k] !== undefined) allowed[k] = patch[k];
      });
      await enqueue(["projects"], () => request("PATCH", `/projects/${encodeURIComponent(id)}`, allowed));
    },
    async deleteProject(id) {
      if (!this.uid) return;
      // The server's ON DELETE SET NULL detaches the project's tasks and wiki pages.
      await enqueue(["projects", "tasks", "wiki"], () => request("DELETE", `/projects/${encodeURIComponent(id)}`));
    },

    async savePreferences(patch) {
      await this.waitForAuth();
      await enqueue([], () => request("PATCH", "/me/settings/preferences", patch || {}));
    },
    // Favorite wiki pages: ids in window.Planary.FAVORITE_PAGES, stored with the account's preferences.
    async setFavoritePage(id, on) {
      const others = window.Planary.FAVORITE_PAGES.filter(x => x !== id);
      const next = on ? [...others, id] : others;
      window.Planary.FAVORITE_PAGES = next;
      window.dispatchEvent(new CustomEvent("planary:favorites-changed"));
      await this.savePreferences({ favoritePages: next });
    },
    async saveNotifPrefs(patch) {
      await this.waitForAuth();
      await enqueue([], () => request("PATCH", "/me/settings/notifications", patch || {}));
    },
    async saveOnboarding({ progress, currentStep, completed }) {
      await this.waitForAuth();
      await enqueue([], () => request("PUT", "/me/onboarding", { progress, currentStep: currentStep || null, completed: !!completed }));
    },

    async createWikiPage(title = "새 페이지", parentId = null, clientId = null) {
      if (!this.uid) return null;
      const created = await enqueue(["wiki"], () => request("POST", "/wiki", {
        ...(clientId ? { id: clientId } : {}), title, parentId,
      }));
      return created.id;
    },
    async updateWikiPageMeta(id, patch) {
      if (!this.uid) return;
      const allowed = {};
      ["title", "parentId", "projectId", "icon", "coverUrl", "coverPosition", "coverPositionX", "coverHeight", "coverZoom", "coverCropMode", "tags", "orderIndex"].forEach(k => {
        if (patch[k] !== undefined) allowed[k] = patch[k];
      });
      await enqueue(["wiki"], () => request("PATCH", `/wiki/${encodeURIComponent(id)}`, allowed));
    },
    async saveWikiBlocks(id, blocks) {
      if (!this.uid) return;
      const encoded = (blocks || []).map(encodeEditorJSBlock);
      await enqueue(["wiki"], () => request("PUT", `/wiki/${encodeURIComponent(id)}/content`, { blocks: encoded }));
    },
    async loadWikiRevisions(id) {
      if (!this.uid) return [];
      const revisions = await afterWrites(() => request("GET", `/wiki/${encodeURIComponent(id)}/revisions`));
      return revisions.map(r => {
        const authorName = r.authorName || "사용자";
        return {
          id: r.id,
          blocks: (r.blocks || []).map(decodeEditorJSBlock),
          authorName,
          authorInitials: authorName.slice(0, 1).toUpperCase(),
          savedAt: toMillis(r.savedAt),
        };
      });
    },
    async deleteWikiPage(id) {
      if (!this.uid) return;
      await enqueue(["wiki"], () => request("DELETE", `/wiki/${encodeURIComponent(id)}`).catch(err => {
        // The UI deletes a subtree page by page; children already removed by ON DELETE CASCADE answer 404.
        if (err.status !== 404) throw err;
      }));
    },
  };

  window.Planary = window.Planary || {};
  window.Planary.api = api;
  window.Planary.generateId = () => {
    const bytes = new Uint8Array(15);
    crypto.getRandomValues(bytes);
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_");
  };

  // ────────────────────────────────────────────────────────────────────
  // Initial load
  // ────────────────────────────────────────────────────────────────────

  // Favorites used to live in this browser only; move the ones that are real pages to the account.
  function adoptLocalFavorites() {
    const key = "planary.sidebar.favorites";
    let stored = null;
    try { stored = JSON.parse(localStorage.getItem(key)); } catch (_) {}
    if (!Array.isArray(stored)) return;
    const pages = window.Planary.WIKI_PAGES;
    const ids = stored.map(f => f.wikiId).filter(id => pages[id]);
    const next = [...new Set([...window.Planary.FAVORITE_PAGES, ...ids])];
    window.Planary.FAVORITE_PAGES = next;
    window.dispatchEvent(new CustomEvent("planary:favorites-changed"));
    api.savePreferences({ favoritePages: next })
      .then(() => localStorage.removeItem(key))
      .catch(err => console.error("[Planary] moving favorites failed:", err));
  }

  // Guests (POST /api/auth/guest) get a small reminder that their space is temporary and how to keep it.
  function showGuestBanner() {
    if (document.getElementById("planary-guest-banner")) return;
    const bar = document.createElement("div");
    bar.id = "planary-guest-banner";
    bar.setAttribute("role", "status");
    bar.style.cssText = "position:fixed;right:16px;bottom:84px;z-index:9999;max-width:340px;padding:12px 14px;"
      + "border-radius:12px;background:var(--surface,#1c1830);color:var(--text-hi,#fff);border:1px solid var(--border,#3a3550);"
      + "box-shadow:0 8px 24px rgba(0,0,0,.25);font-size:13px;line-height:1.5";
    bar.innerHTML = "<button type=\"button\" aria-label=\"닫기\" style=\"float:right;margin:-4px -4px 0 8px;background:none;border:0;"
      + "color:inherit;font-size:16px;cursor:pointer\">×</button>"
      + "<strong>로그인 없이 둘러보는 중이에요.</strong><br>이 체험 공간은 3일 뒤 지워져요. "
      + "<a href=\"/signup\" style=\"color:var(--accent,#a78bfa);font-weight:600\">회원가입하면 그대로 이어서 쓸 수 있어요 →</a>";
    bar.querySelector("button").addEventListener("click", () => bar.remove());
    document.body.appendChild(bar);
  }

  request("GET", "/bootstrap")
    .then((data) => {
      api.uid = data.me.uid;
      emit.me(data.me);
      resolveAuthReady(api.user);
      emit.tasks(data.tasks);
      emit.projects(data.projects);
      emit.notes(data.notes);
      emit.bookmarks(data.bookmarks);
      emit.wiki(data.wiki);
      adoptLocalFavorites();
      if (data.me.isGuest) showGuestBanner();
    })
    .catch((err) => {
      if (err.status !== 401) reportSyncError("bootstrap", err);
      signedOut();
    });

  // ────────────────────────────────────────────────────────────────────
  // Write-side: hook the existing UI events so user actions persist
  // ────────────────────────────────────────────────────────────────────

  window.addEventListener("planary:create-task", (e) => {
    const task = e.detail;
    if (!task) return;
    api.createTask(task).catch(err => {
      console.error("[Planary] create-task failed:", err);
      window.Planary?.toast?.({ type: "err", title: "작업 추가 실패", sub: err.message });
    });
  });

  window.addEventListener("planary:toggle-task", (e) => {
    const id = e.detail;
    if (!id || typeof id !== "string") return;
    api.toggleTask(id).catch(err => {
      console.error("[Planary] toggle-task failed:", err);
      window.Planary?.toast?.({ type: "err", title: "저장 실패", sub: err.message });
    });
  });

  window.addEventListener("planary:save-task", (e) => {
    const task = e.detail;
    if (!task || !task.id) return;
    api.updateTask(task.id, task).catch(err => {
      console.error("[Planary] save-task failed:", err);
      window.Planary?.toast?.({ type: "err", title: "저장 실패", sub: err.message });
    });
  });

  window.addEventListener("planary:delete-task", (e) => {
    const id = e.detail;
    if (!id) return;
    api.deleteTask(id).catch(err => { console.error("[Planary] delete-task failed:", err); window.Planary?.toast?.({ type: "err", title: "작업 삭제에 실패했어요", sub: "네트워크 연결을 확인해 주세요" }); });
  });

  window.addEventListener("planary:postpone-task", (e) => {
    const { id, time } = e.detail || {};
    if (!id || !time) return;
    api.postponeTask(id, time).catch(err => { console.error("[Planary] postpone failed:", err); window.Planary?.toast?.({ type: "err", title: "날짜 변경에 실패했어요" }); });
  });

  window.addEventListener("planary:archive-task", (e) => {
    const id = e.detail;
    if (!id) return;
    api.archiveTask(id).catch(err => {
      console.error("[Planary] archive-task failed:", err);
      window.Planary?.toast?.({ type: "err", title: "보관 실패", sub: err.message });
    });
  });

  window.addEventListener("planary:unarchive-task", (e) => {
    const id = e.detail;
    if (!id) return;
    api.unarchiveTask(id).catch(err => {
      console.error("[Planary] unarchive-task failed:", err);
      window.Planary?.toast?.({ type: "err", title: "복원 실패", sub: err.message });
    });
  });

  // ── Notes ───────────────────────────────────────────────────────────
  window.addEventListener("planary:create-note", (e) => {
    const note = e.detail || {};
    api.createNote(note).catch(err => {
      console.error("[Planary] create-note failed:", err);
      window.Planary?.toast?.({ type: "err", title: "메모 추가 실패", sub: err.message });
    });
  });
  window.addEventListener("planary:update-note", (e) => {
    const { id, patch } = e.detail || {};
    if (!id || !patch) return;
    api.updateNote(id, patch).catch(err => { console.error("[Planary] update-note failed:", err); window.Planary?.toast?.({ type: "err", title: "포스트잇 저장에 실패했어요" }); });
  });
  window.addEventListener("planary:delete-note", (e) => {
    const id = e.detail;
    if (!id) return;
    api.deleteNote(id).catch(err => console.error("[Planary] delete-note failed:", err));
  });

  // ── Projects ────────────────────────────────────────────────────────
  window.addEventListener("planary:create-project", (e) => {
    const { name, color, icon } = e.detail || {};
    api.createProject(name, color, icon).catch(err => {
      console.error("[Planary] create-project failed:", err);
      window.Planary?.toast?.({ type: "err", title: "프로젝트 생성 실패", sub: err.message });
    });
  });
  window.addEventListener("planary:update-project", (e) => {
    const { id, patch } = e.detail || {};
    if (!id) return;
    api.updateProject(id, patch || {}).catch(err => console.error("[Planary] update-project failed:", err));
  });
  window.addEventListener("planary:delete-project", (e) => {
    const id = e.detail;
    if (!id) return;
    api.deleteProject(id).catch(err => { console.error("[Planary] delete-project failed:", err); window.Planary?.toast?.({ type: "err", title: "프로젝트 삭제에 실패했어요", sub: "네트워크 연결을 확인해 주세요" }); });
  });

  // ── Bookmarks ───────────────────────────────────────────────────────
  window.addEventListener("planary:create-bookmark", (e) => {
    const bm = e.detail || {};
    api.createBookmark(bm).catch(err => {
      console.error("[Planary] create-bookmark failed:", err);
      window.Planary?.toast?.({ type: "err", title: "북마크 추가 실패", sub: err.message });
    });
  });
  window.addEventListener("planary:update-bookmark", (e) => {
    const { id, patch } = e.detail || {};
    if (!id) return;
    api.updateBookmark(id, patch || {}).catch(err => console.error("[Planary] update-bookmark failed:", err));
  });
  window.addEventListener("planary:delete-bookmark", (e) => {
    const id = e.detail;
    if (!id) return;
    api.deleteBookmark(id).catch(err => console.error("[Planary] delete-bookmark failed:", err));
  });

  // ── Wiki ────────────────────────────────────────────────────────────
  window.addEventListener("planary:create-wiki-page", (e) => {
    const { title, parentId, clientId } = e.detail || {};
    api.createWikiPage(title || "새 페이지", parentId || null, clientId || null).catch(err => {
      console.error("[Planary] create-wiki-page failed:", err);
      window.Planary?.toast?.({ type: "err", title: "페이지 생성 실패", sub: err.message });
    });
  });
  window.addEventListener("planary:save-wiki-blocks", (e) => {
    const { id, blocks } = e.detail || {};
    if (!id) return;
    api.saveWikiBlocks(id, blocks || []).catch(err => {
      console.error("[Planary] save-wiki-blocks failed:", err);
      window.Planary?.toast?.({ type: "err", title: "노트 저장 실패", sub: err.message });
    });
  });
  window.addEventListener("planary:update-wiki-page-meta", (e) => {
    const { id, patch } = e.detail || {};
    if (!id) return;
    api.updateWikiPageMeta(id, patch || {}).catch(err => { console.error("[Planary] update-wiki-page-meta failed:", err); window.Planary?.toast?.({ type: "err", title: "위키 페이지 저장에 실패했어요", sub: err.message }); });
  });
  window.addEventListener("planary:delete-wiki-page", (e) => {
    const id = e.detail;
    if (!id) return;
    api.deleteWikiPage(id).catch(err => console.error("[Planary] delete-wiki-page failed:", err));
  });

  // ── Profile / Account ───────────────────────────────────────────────
  window.addEventListener("planary:update-profile", (e) => {
    const profile = e.detail || {};
    api.updateProfile(profile).catch(err => {
      console.error("[Planary] update-profile failed:", err);
      window.Planary?.toast?.({ type: "err", title: "프로필 저장 실패", sub: err.message });
    });
  });
  window.addEventListener("planary:change-password", async (e) => {
    const { current, next, onResult } = e.detail || {};
    try {
      await api.changePassword(current, next);
      onResult && onResult({ ok: true });
      window.Planary?.toast?.({ type: "ok", title: "비밀번호를 변경했어요" });
    } catch (err) {
      console.error("[Planary] change-password failed:", err);
      onResult && onResult({ ok: false, error: err.message });
      window.Planary?.toast?.({ type: "err", title: "비밀번호 변경 실패", sub: err.message });
    }
  });
  window.addEventListener("planary:sign-out", () => {
    api.signOut()
      .then(() => {
        try {
          ["planary.onboarding.done", "planary.note-positions"].forEach(k => localStorage.removeItem(k));
        } catch (_) {}
        try {
          if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
            navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_CACHE' });
          }
        } catch (_) {}
      })
      .catch(err => console.error("[Planary] sign-out failed:", err));
  });
  window.addEventListener("planary:delete-account", async (e) => {
    const { onResult } = e.detail || {};
    try {
      await api.deleteAccount();
      onResult && onResult({ ok: true });
    } catch (err) {
      console.error("[Planary] delete-account failed:", err);
      onResult && onResult({ ok: false, error: err.message });
      window.Planary?.toast?.({ type: "err", title: "계정 삭제 실패", sub: err.message });
    }
  });
  window.addEventListener("planary:save-notif-prefs", (e) => {
    const patch = e.detail || {};
    api.saveNotifPrefs(patch).catch(err => console.error("[Planary] save-notif-prefs failed:", err));
  });
  window.addEventListener("planary:save-preferences", (e) => {
    const patch = e.detail || {};
    api.savePreferences(patch).catch(err => console.error("[Planary] save-preferences failed:", err));
  });

  console.info("[Planary] SQL bridge ready.");
})();
