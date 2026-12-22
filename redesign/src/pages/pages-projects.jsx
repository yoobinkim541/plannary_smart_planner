// Project page.
// Uses the shared React hook aliases initialized by pages-rest.jsx.
/* ===========================================================
   PROJECTS
   =========================================================== */
function ProjectsPage({ tasks, setPage, setTaskFilter }) {
  const { PROJECTS } = window.Planary;
  const [projects, setProjects] = useStateO(PROJECTS);
  const [selected, setSelected] = useStateO(PROJECTS.length ? PROJECTS[0].id : null);
  const [createOpen, setCreateOpen] = useStateO(false);

  // Live-sync projects from firebase-bridge
  useEffectO(() => {
    const onLoaded = (e) => {
      if (!Array.isArray(e.detail)) return;
      setProjects(e.detail);
      setSelected((cur) => e.detail.some((p) => p.id === cur) ? cur : (e.detail[0]?.id || null));
    };
    window.addEventListener("planary:projects-loaded", onLoaded);
    return () => window.removeEventListener("planary:projects-loaded", onLoaded);
  }, []);
  const proj = projects.find((p) => p.id === selected) || projects[0];
  const projPages = useWikiPages().filter((w) => proj && w.projectId === proj.id);
  const projStats = (window.PlanaryVM && window.PlanaryVM.computeProjectStats)
    ? window.PlanaryVM.computeProjectStats(proj, tasks)
    : { openCount: 0, doneCount: 0, progress: 0 };
  const projTasks = tasks.filter((t) => proj && t.project === proj.id);
  const toggleTask = (id) => window.dispatchEvent(new CustomEvent("planary:toggle-task", { detail: id }));

  const handleCreate = (draft) => {
    setCreateOpen(false);
    window.Planary.api.createProject(draft.name, draft.color, draft.icon)
      .then((id) => {
        setSelected(id);
        window.Planary.toast({ type: "ok", title: "프로젝트가 만들어졌어요", sub: draft.name });
      })
      .catch((err) => window.Planary.toast({ type: "err", title: "프로젝트 생성 실패", sub: err.message }));
  };

  const createPage = () => {
    const { api, toast } = window.Planary;
    api.createWikiPage("새 페이지")
      .then((id) => api.updateWikiPageMeta(id, { projectId: proj.id }).then(() => {
        // The bridge reloads the wiki after a write; the new page can be opened from then on.
        window.addEventListener("planary:wiki-loaded", () => openWikiPage(id, setPage), { once: true });
      }))
      .catch((err) => toast({ type: "err", title: "페이지 생성 실패", sub: err.message }));
  };

  return (
    <div className="page-wide">
      <div className="page-head" style={{ display: "flex", alignItems: "end", justifyContent: "space-between" }}>
        <div>
          <div className="page-title">프로젝트</div>
          <div className="page-sub">작업·위키·리마인더가 함께 사는 작업 공간</div>
        </div>
        <button className="btn btn-primary" onClick={() => setCreateOpen(true)}>
          <Icon name="plus" size={14} />새 프로젝트
        </button>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 12, marginBottom: 24 }}>
        {projects.map((p) => {
          const ct = tasks.filter((t) => t.project === p.id);
          const active = p.id === proj.id;
          return (
            <div
              key={p.id}
              className="card card-hover"
              style={{ cursor: "pointer", borderColor: active ? "var(--accent-ring)" : undefined, background: active ? "var(--accent-softer)" : undefined, position: "relative" }}
              onClick={() => setSelected(p.id)}>

              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
                <div className="proj-tile-icon" style={{ background: p.color, width: 36, height: 36, fontSize: 18, borderRadius: 10 }}>{p.icon}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 500, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{p.name}</div>
                  <div style={{ fontSize: 11, color: "var(--text-lo)" }}>
                    {ct.length}개 작업
                  </div>
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
                <div className="bar" style={{ flex: 1 }}>
                  <span style={{ width: `${p.progress}%` }} />
                </div>
                <span style={{ fontSize: 12, fontWeight: 500, color: p.progress >= 80 ? "var(--ok)" : "var(--text-md)" }}>{p.progress}%</span>
              </div>
              <div style={{ display: "flex", gap: 6, marginTop: 10, alignItems: "center" }}>
                <span className="chip" style={{ height: 20, fontSize: 10 }}>{ct.filter((t) => !t.done).length} 진행</span>
                <span className="chip" style={{ height: 20, fontSize: 10 }}>{ct.filter((t) => t.priority === "high").length} 중요</span>
              </div>
            </div>);

        })}
      </div>

      {proj ?
      <div className="card" style={{ padding: 0, overflow: "hidden" }}>
          <div style={{ padding: "22px 26px", borderBottom: "1px solid var(--border-soft)", display: "flex", alignItems: "start", gap: 16 }}>
            <div className="proj-tile-icon" style={{ background: proj.color, width: 56, height: 56, fontSize: 28, borderRadius: 14 }}>{proj.icon}</div>
            <div style={{ flex: 1 }}>
              <div className="kicker">프로젝트</div>
              <div style={{ fontSize: 24, fontWeight: 500, letterSpacing: "-0.02em", marginTop: 4 }}>{proj.name}</div>
              <div style={{ fontSize: 13, color: "var(--text-lo)", marginTop: 4 }}>{projStats.openCount}개 진행 중 · {projStats.doneCount}개 완료 · {projStats.progress}% 진척률</div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <button
                  className="btn btn-sm"
                  style={{ color: "var(--err)" }}
                  title="프로젝트 삭제"
                  onClick={() => {
                    if (confirm(`'${proj.name}' 프로젝트를 삭제할까요?`)) {
                      window.dispatchEvent(new CustomEvent("planary:delete-project", { detail: proj.id }));
                      setProjects(prev => prev.filter(p => p.id !== proj.id));
                      setSelected(null);
                      window.Planary?.toast?.({ type: "ok", title: "프로젝트를 삭제했어요", sub: proj.name });
                    }
                  }}
                >
                  <Icon name="trash" size={13} />삭제
                </button>
              <div className="ring" style={{ "--p": projStats.progress, "--size": "72px", "--stroke": "7px" }}>
                <span className="ring-text">{projStats.progress}%</span>
              </div>
            </div>
          </div>

          <div className="project-detail-grid" style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr", gap: 0 }}>
            <section style={{ padding: 22, borderRight: "1px solid var(--border-soft)" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
                <h3 style={{ fontSize: 14, fontWeight: 500 }}>작업 ({projTasks.length})</h3>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={() => {
                      const title = prompt("새 작업 제목을 입력하세요:");
                      if (title && title.trim()) {
                        window.dispatchEvent(new CustomEvent("planary:create-task", {
                          detail: {
                            id: "t" + Date.now(),
                            title: title.trim(),
                            project: proj.id,
                            priority: "med",
                            done: false
                          }
                        }));
                        window.Planary?.toast?.({ type: "ok", title: "프로젝트에 작업이 추가됐어요", sub: title.trim() });
                      }
                    }}
                  >
                    <Icon name="plus" size={11} />작업 추가
                  </button>
                  <button className="btn btn-sm" onClick={() => {setPage("tasks");setTaskFilter("all");}}>모두 보기 <Icon name="arrowRight" size={12} /></button>
                </div>
              </div>
              <div className="task-list">
                {projTasks.slice(0, 5).map((t) =>
                  <window.Planary.TaskCard key={t.id} task={t} onToggle={toggleTask} projects={projects} />
                )}
                {projTasks.length === 0 && <div className="empty" style={{ padding: 24, fontSize: 12 }}>작업이 없습니다.</div>}
              </div>
            </section>

            <section style={{ padding: 22 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
                <h3 style={{ fontSize: 14, fontWeight: 500 }}>위키 페이지</h3>
                <button className="btn btn-sm" onClick={createPage}>새 페이지 <Icon name="plus" size={12} /></button>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                {projPages.map((w) =>
                  <div key={w.id} className="wiki-tree-item" onClick={() => openWikiPage(w.id, setPage)}>
                    <span className="wiki-tree-icon" style={{ fontSize: 14 }}>{w.icon}</span>
                    <div style={{ flex: 1 }}>
                      <div>{w.title}</div>
                      <div style={{ fontSize: 10, color: "var(--text-faint)", marginTop: 1 }}>{formatAgo(w.updatedAt)}</div>
                    </div>
                    <Icon name="chevronRight" size={12} style={{ color: "var(--text-faint)" }} />
                  </div>
                )}
                {projPages.length === 0 && <div className="empty" style={{ padding: 12, fontSize: 11 }}>이 프로젝트의 노트가 없습니다.</div>}
              </div>

              <div style={{ marginTop: 20, paddingTop: 16, borderTop: "1px solid var(--border-soft)" }}>
                <h3 style={{ fontSize: 14, fontWeight: 500, marginBottom: 12 }}>다가오는 리마인더</h3>
                {projTasks.filter((t) => t.reminder).slice(0, 3).map((t) =>
              <div key={t.id} className="focus-row">
                    <Icon name="bell" size={14} style={{ color: "var(--accent-ink)" }} />
                    <span className="focus-text" style={{ fontSize: 12 }}>{t.title}</span>
                    <span style={{ fontSize: 11, color: "var(--text-lo)" }}>{t.time}</span>
                  </div>
              )}
                {projTasks.filter((t) => t.reminder).length === 0 && <div className="empty" style={{ padding: 12, fontSize: 11 }}>리마인더 없음</div>}
              </div>
            </section>
          </div>
        </div> : <div className="empty" style={{ padding: 48 }}>아직 프로젝트가 없습니다.</div>
      }
      {createOpen && <CreateProjectDialog onClose={() => setCreateOpen(false)} onCreate={handleCreate} />}
    </div>);

}


/* ===========================================================
   CREATE PROJECT DIALOG
   =========================================================== */
function CreateProjectDialog({ onClose, onCreate }) {
  const [name, setName] = useStateO("");
  const [icon, setIcon] = useStateO("🚀");
  const [color, setColor] = useStateO("#7f0df2");

  const COLORS = ["#7f0df2", "#3b82f6", "#10b981", "#f59e0b", "#e11d48", "#0ea5e9", "#8b5cf6", "#475569"];
  const ICONS  = ["🚀", "🎯", "🔬", "✍️", "🎨", "📚", "💼", "🧪", "📊", "🛠️", "💡", "🌱"];

  useEffectO(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [name, icon, color]);

  const canSubmit = name.trim().length > 0;
  const submit = () => {
    if (!canSubmit) return;
    onCreate({ name: name.trim(), icon, color });
  };

  return (
    <div className="dialog-scrim" onClick={onClose}>
      <div className="dialog" onClick={(e) => e.stopPropagation()} style={{ width: "min(540px, 92vw)" }}>
        <div className="dialog-head">
          <div>
            <h3 style={{ fontSize: 16, fontWeight: 500 }}>새 프로젝트</h3>
            <p style={{ fontSize: 12, color: "var(--text-lo)", marginTop: 2 }}>작업·노트·리마인더를 묶을 새 공간을 만들어요</p>
          </div>
          <button className="icon-btn" onClick={onClose}><Icon name="x" size={16} /></button>
        </div>

        <div style={{ padding: "18px 22px" }}>
          {/* Live preview */}
          <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "14px 16px", background: "var(--bg-elev)", border: "1px solid var(--border-soft)", borderRadius: "var(--r-md)", marginBottom: 18 }}>
            <div style={{ width: 44, height: 44, borderRadius: 10, background: color, display: "grid", placeItems: "center", fontSize: 22, flexShrink: 0 }}>{icon}</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 500, color: name ? "var(--text-hi)" : "var(--text-faint)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{name || "프로젝트 이름"}</div>
              <div style={{ fontSize: 11, color: "var(--text-lo)" }}>0개 작업</div>
            </div>
            <span className="chip">미리보기</span>
          </div>

          <div>
            <label className="kicker" style={{ display: "block", marginBottom: 6 }}>이름 <span style={{ color: "var(--err)", fontWeight: 600 }}>*</span></label>
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="예: Planary v3 출시"
              className="form-input"
            />
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginTop: 12 }}>
            <div>
              <label className="kicker" style={{ display: "block", marginBottom: 6 }}>아이콘</label>
              <div className="proj-icon-grid">
                {ICONS.map(i => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setIcon(i)}
                    className={`proj-icon-cell ${icon === i ? "is-active" : ""}`}
                  >
                    {i}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="kicker" style={{ display: "block", marginBottom: 6 }}>컬러</label>
              <div className="proj-color-grid">
                {COLORS.map(c => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setColor(c)}
                    className={`proj-color-cell ${color === c ? "is-active" : ""}`}
                    style={{ background: c }}
                  >
                    {color === c && <Icon name="check" size={11} stroke={3} style={{ color: "white" }} />}
                  </button>
                ))}
              </div>
            </div>
          </div>

        </div>

        <div className="dialog-foot">
          <div style={{ flex: 1 }} />
          <button className="btn btn-sm" onClick={onClose}>취소</button>
          <button
            className="btn btn-sm btn-primary"
            onClick={submit}
            disabled={!canSubmit}
            style={!canSubmit ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
          >
            <Icon name="plus" size={12} />프로젝트 만들기 <span className="kbd" style={{ marginLeft: 4 }}>⌘↵</span>
          </button>
        </div>
      </div>
    </div>
  );
}

window.Planary = Object.assign(window.Planary || {}, { ProjectsPage });
