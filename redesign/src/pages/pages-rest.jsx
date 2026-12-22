// Shared page hooks and task dialogs used across the app.

const { useState: useStateO, useRef: useRefO, useEffect: useEffectO, useMemo: useMemoO } = React;

/* ===========================================================
   TASK EDIT DIALOG
   =========================================================== */
function TaskEditDialog({ task, onClose, onSave, onDelete }) {
  const { PROJECTS } = window.Planary;
  const parsedMemo = (window.PlanaryVM && window.PlanaryVM.parseMemoSubtasks)
    ? window.PlanaryVM.parseMemoSubtasks(task.memo)
    : { cleanMemo: task.memo || "", subtasks: [] };
  const [memoText, setMemoText] = useStateO(parsedMemo.cleanMemo);
  const [subtasks, setSubtasks] = useStateO(parsedMemo.subtasks || []);
  const [newSubtask, setNewSubtask] = useStateO("");
  const [tagInput, setTagInput] = useStateO("");
  const [draft, setDraft] = useStateO({ ...task, tags: task.tags || [] });
  const [datePopover, setDatePopover] = useStateO(false);
  const [priorityPopover, setPriorityPopover] = useStateO(false);
  const [projectPopover, setProjectPopover] = useStateO(false);

  const projectsList = (window.Planary && Array.isArray(window.Planary.PROJECTS)) ? window.Planary.PROJECTS : PROJECTS;
  const update = (k, v) => setDraft((prev) => ({ ...prev, [k]: v }));
  const proj = projectsList.find((p) => p.id === draft.project);

  const handleSave = () => {
    const finalMemo = (window.PlanaryVM && window.PlanaryVM.serializeMemoSubtasks)
      ? window.PlanaryVM.serializeMemoSubtasks(memoText, subtasks)
      : memoText;
    onSave({ ...draft, memo: finalMemo || null });
  };
  useEffectO(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && draft.title?.trim()) handleSave();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [draft]);

  const priorityMeta = {
    high: { label: "높음", color: "var(--err)" },
    med: { label: "보통", color: "var(--warn)" },
    low: { label: "낮음", color: "var(--info)" }
  };
  const p = priorityMeta[draft.priority] || priorityMeta.med;

  const dateLabel = draft.time || "날짜 없음";

  return (
    <div className="dialog-scrim" onClick={onClose}>
      <div className="dialog" onClick={(e) => e.stopPropagation()} style={{ width: "min(580px, 92vw)" }}>
        <div className="dialog-head">
          <div style={{ display: "flex", alignItems: "center", gap: 10, flex: 1, minWidth: 0 }}>
            <button
              className={`checkbox ${draft.done ? "is-checked" : ""}`}
              onClick={() => update("done", !draft.done)}>
              
              {draft.done && <Icon name="check" size={12} stroke={3} />}
            </button>
            <input
              autoFocus
              value={draft.title}
              onChange={(e) => update("title", e.target.value)}
              placeholder="작업 제목"
              style={{
                flex: 1, minWidth: 0,
                fontSize: 18, fontWeight: 500,
                background: "transparent", border: 0, outline: "none",
                color: "var(--text-hi)",
                textDecoration: draft.done ? "line-through" : "none"
              }} />
            
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="닫기"><Icon name="x" size={16} /></button>
        </div>

        <div style={{ padding: "12px 22px 18px" }}>
          {/* Memo */}
          <textarea
            value={memoText}
            onChange={(e) => setMemoText(e.target.value)}
            placeholder="메모 추가… (선택)"
            rows={3}
            style={{
              width: "100%",
              background: "transparent",
              border: 0, outline: "none",
              color: "var(--text-md)",
              fontSize: 14, lineHeight: 1.6,
              fontFamily: "var(--font-display)",
              resize: "vertical",
              padding: 0
            }} />

          {/* Subtasks checklist */}
          <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--border-soft)" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
              <div style={{ fontSize: 12, fontWeight: 500, color: "var(--text-lo)", display: "flex", alignItems: "center", gap: 6 }}>
                <Icon name="check" size={12} />
                <span>체크리스트 ({subtasks.filter(s => s.done).length}/{subtasks.length})</span>
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {subtasks.map((sub, idx) => (
                <div key={sub.id || idx} style={{ display: "flex", alignItems: "center", gap: 8, padding: "3px 0" }}>
                  <button
                    type="button"
                    className={`checkbox ${sub.done ? "is-checked" : ""}`}
                    style={{ width: 16, height: 16, minWidth: 16 }}
                    onClick={() => {
                      setSubtasks(prev => prev.map((s, i) => i === idx ? { ...s, done: !s.done } : s));
                    }}
                  >
                    {sub.done && <Icon name="check" size={10} stroke={3} />}
                  </button>
                  <input
                    type="text"
                    value={sub.text}
                    onChange={(e) => {
                      const txt = e.target.value;
                      setSubtasks(prev => prev.map((s, i) => i === idx ? { ...s, text: txt } : s));
                    }}
                    style={{
                      flex: 1, minWidth: 0, fontSize: 13, background: "transparent", border: "none", outline: "none",
                      color: sub.done ? "var(--text-lo)" : "var(--text-hi)",
                      textDecoration: sub.done ? "line-through" : "none"
                    }}
                  />
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 20, height: 20, padding: 0 }}
                    onClick={() => {
                      setSubtasks(prev => prev.filter((_, i) => i !== idx));
                    }}
                  >
                    <Icon name="x" size={11} />
                  </button>
                </div>
              ))}
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6 }}>
              <input
                type="text"
                placeholder="+ 세부 할 일 추가 (Enter)"
                value={newSubtask}
                onChange={e => setNewSubtask(e.target.value)}
                onKeyDown={e => {
                  if (e.key === "Enter" && newSubtask.trim()) {
                    e.preventDefault();
                    const item = { id: "st_" + Date.now(), text: newSubtask.trim(), done: false };
                    setSubtasks(prev => [...prev, item]);
                    setNewSubtask("");
                  }
                }}
                style={{
                  width: "100%", height: 28, fontSize: 12, padding: "3px 8px",
                  background: "var(--surface-2)", border: "1px dashed var(--border)",
                  borderRadius: "var(--r-sm)", color: "var(--text-hi)", outline: "none"
                }}
              />
            </div>
          </div>

          {draft.imageUrl && (
            <div className="task-attachment-preview">
              <div className="task-attachment-head">
                <div>
                  <div className="task-attachment-title">
                    <Icon name="image" size={13} />첨부 이미지
                  </div>
                  <div className="task-attachment-sub">작업에 연결된 사진</div>
                </div>
                <a className="btn btn-sm" href={draft.imageUrl} target="_blank" rel="noreferrer">
                  <Icon name="arrowUpRight" size={12} />열기
                </a>
              </div>
              <a href={draft.imageUrl} target="_blank" rel="noreferrer" className="task-attachment-image-link">
                <img src={draft.imageUrl} alt="첨부 이미지" className="task-attachment-image" />
              </a>
            </div>
          )}

          {/* Property rows */}
          <div style={{ marginTop: 18, display: "flex", flexDirection: "column", gap: 0, borderTop: "1px solid var(--border-soft)" }}>
            {/* Date */}
            <PropRow icon="calendar" label="날짜" value={dateLabel} onClick={() => {setDatePopover(true);setPriorityPopover(false);setProjectPopover(false);}}>
              {datePopover &&
              <PropPopover onClose={() => setDatePopover(false)}>
                  {[
                { label: "오늘", value: "오늘" },
                { label: "내일", value: "내일" },
                { label: "이번 주", value: "수요일" },
                { label: "다음 주", value: "다음주 월요일" },
                { label: "없음", value: null }].
                map((opt) =>
                <button
                  key={opt.label}
                  className={`tool-popover-item ${draft.time === opt.value ? "is-active" : ""}`}
                  onClick={() => {update("time", opt.value);setDatePopover(false);}}
                  type="button">
                  
                      <Icon name="calendar" size={12} />
                      <span>{opt.label}</span>
                    </button>
                )}
                </PropPopover>
              }
            </PropRow>

            {/* Time / Reminder */}
            <PropRow
              icon="bell"
              label="리마인더"
              value={draft.reminder ? "알림 켜짐" : "없음"}
              onClick={() => update("reminder", !draft.reminder)}
              chip={draft.reminder && <span className="chip chip-accent" style={{ height: 22 }}>활성</span>} />
            

            {/* Priority */}
            <PropRow icon="flag" label="우선순위" valueColor={p.color} value={p.label} onClick={() => {setPriorityPopover(true);setDatePopover(false);setProjectPopover(false);}}>
              {priorityPopover &&
              <PropPopover onClose={() => setPriorityPopover(false)}>
                  {Object.entries(priorityMeta).map(([k, v]) =>
                <button
                  key={k}
                  className={`tool-popover-item ${draft.priority === k ? "is-active" : ""}`}
                  onClick={() => {update("priority", k);setPriorityPopover(false);}}
                  type="button">
                  
                      <span className="dot" style={{ background: v.color, width: 9, height: 9, borderRadius: 2 }} />
                      <span>{v.label}</span>
                    </button>
                )}
                </PropPopover>
              }
            </PropRow>

            {/* Project */}
            <PropRow
              icon="folder"
              label="프로젝트"
              value={proj ? proj.name : "프로젝트 없음"}
              onClick={() => {setProjectPopover(true);setDatePopover(false);setPriorityPopover(false);}}>
              
              {projectPopover &&
              <PropPopover onClose={() => setProjectPopover(false)}>
                  <button
                  className={`tool-popover-item ${!draft.project ? "is-active" : ""}`}
                  onClick={() => {update("project", null);setProjectPopover(false);}}
                  type="button">
                  
                    <span className="proj-color" style={{ background: "var(--text-faint)" }} />
                    <span>프로젝트 없음</span>
                  </button>
                  {PROJECTS.map((p) =>
                <button
                  key={p.id}
                  className={`tool-popover-item ${draft.project === p.id ? "is-active" : ""}`}
                  onClick={() => {update("project", p.id);setProjectPopover(false);}}
                  type="button">
                  
                      <span className="proj-color" style={{ background: p.color }} />
                      <span>{p.name}</span>
                    </button>
                )}
                </PropPopover>
              }
            </PropRow>

            {/* Tags with add/remove */}
            <div style={{ padding: "10px 4px", borderBottom: "1px solid var(--border-soft)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: (draft.tags && draft.tags.length > 0) ? 8 : 0 }}>
                <div style={{ width: 24, color: "var(--text-lo)", display: "grid", placeItems: "center" }}>
                  <Icon name="hash" size={14} />
                </div>
                <div style={{ flex: 1, fontSize: 13, color: "var(--text-lo)", fontWeight: 500 }}>태그</div>
                <input
                  type="text"
                  placeholder="+ 태그 추가 (Enter)"
                  value={tagInput}
                  onChange={e => setTagInput(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      const val = tagInput.trim().replace(/^#/, "");
                      if (val && !(draft.tags || []).includes(val)) {
                        update("tags", [...(draft.tags || []), val]);
                      }
                      setTagInput("");
                    }
                  }}
                  style={{
                    height: 26, fontSize: 11, padding: "2px 8px",
                    background: "var(--surface-2)", border: "1px solid var(--border-soft)",
                    borderRadius: "var(--r-sm)", color: "var(--text-hi)", outline: "none", width: 140
                  }}
                />
              </div>
              {draft.tags && draft.tags.length > 0 && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 4, paddingLeft: 36 }}>
                  {draft.tags.map(tag => (
                    <span key={tag} className="tag" style={{ cursor: "pointer" }} onClick={() => update("tags", draft.tags.filter(x => x !== tag))}>
                      #{tag} <Icon name="x" size={9} style={{ marginLeft: 3, opacity: 0.6 }} />
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="dialog-foot">
          <button
            className="btn btn-sm"
            style={{ color: "var(--err)" }}
            onClick={() => {if (window.confirm("이 작업을 삭제할까요?")) onDelete(task.id);}}>
            
            <Icon name="trash" size={12} />삭제
          </button>
          <div style={{ flex: 1 }} />
          <button className="btn btn-sm" onClick={onClose}>취소</button>
          <button className="btn btn-primary btn-sm" disabled={!draft.title?.trim()} onClick={handleSave}>
            저장 <span className="kbd" style={{ marginLeft: 4 }}>⌘↵</span>
          </button>
        </div>
      </div>
    </div>);

}

function PropRow({ icon, label, value, valueColor, onClick, children, chip }) {
  return (
    <div style={{ position: "relative" }}>
      <button
        type="button"
        onClick={onClick}
        disabled={!onClick}
        style={{
          width: "100%",
          display: "flex", alignItems: "center", gap: 12,
          padding: "12px 4px",
          borderBottom: "1px solid var(--border-soft)",
          background: "transparent",
          cursor: onClick ? "pointer" : "default",
          textAlign: "left",
          transition: "background var(--dur-fast)"
        }}
        onMouseEnter={(e) => onClick && (e.currentTarget.style.background = "var(--hover)")}
        onMouseLeave={(e) => e.currentTarget.style.background = "transparent"}>
        
        <div style={{ width: 24, color: "var(--text-lo)", display: "grid", placeItems: "center" }}>
          <Icon name={icon} size={14} />
        </div>
        <div style={{ flex: 1, fontSize: 13, color: "var(--text-lo)", fontWeight: 500 }}>{label}</div>
        {chip}
        {value &&
        <div style={{ fontSize: 13, color: valueColor || "var(--text-hi)", fontWeight: 500 }}>{value}</div>
        }
        {onClick && <Icon name="chevronRight" size={11} style={{ color: "var(--text-faint)" }} />}
      </button>
      {children}
    </div>);

}

function PropPopover({ children, onClose }) {
  useEffectO(() => {
    let listener = null;
    const timer = setTimeout(() => {
      listener = () => onClose();
      window.addEventListener("click", listener);
    }, 0);
    return () => {
      clearTimeout(timer);
      if (listener) window.removeEventListener("click", listener);
    };
  }, []);
  return (
    <div
      className="tool-popover"
      style={{ position: "absolute", top: "100%", right: 4, left: "auto", bottom: "auto", minWidth: 180 }}
      onClick={(e) => e.stopPropagation()}>
      
      {children}
    </div>);

}

function FocusMode({ task, onClose, onDone }) {
  const [elapsed, setElapsed] = React.useState(0);
  React.useEffect(() => {
    const t = setInterval(() => setElapsed(s => s + 1), 1000);
    return () => clearInterval(t);
  }, []);
  React.useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const fmt = (s) => {
    const h = Math.floor(s / 3600);
    const m = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
    const sec = String(s % 60).padStart(2, "0");
    return h ? `${h}:${m}:${sec}` : `${m}:${sec}`;
  };
  const priority = task.priority || "med";
  const priorityColor = priority === "high" ? "var(--err)" : priority === "low" ? "var(--info)" : "var(--warn)";
  return (
    <div
      className="focus-mode-overlay"
      onClick={onClose}
    >
      <div className="focus-mode-card" onClick={(e) => e.stopPropagation()}>
        <div className="focus-mode-label">
          <Icon name="zap" size={13} style={{ color: "var(--accent-ink)" }} />
          <span>집중 모드</span>
        </div>
        <div className="focus-mode-timer">{fmt(elapsed)}</div>
        <div className="focus-mode-title">{task.title || "(제목 없음)"}</div>
        {task.time && <div className="focus-mode-due"><Icon name="clock" size={12} />{task.time}</div>}
        {task.priority && task.priority !== "med" && (
          <div className="focus-mode-priority" style={{ color: priorityColor }}>
            <Icon name="flag" size={12} />
            {priority === "high" ? "높은 우선순위" : "낮은 우선순위"}
          </div>
        )}
        <div className="focus-mode-actions">
          <button
            className="btn btn-primary"
            onClick={() => { onDone(task); onClose(); }}
          >
            <Icon name="check" size={15} />완료로 표시
          </button>
          <button className="btn btn-ghost" onClick={onClose}>나가기 (Esc)</button>
        </div>
      </div>
    </div>
  );
}
window.Planary = Object.assign(window.Planary || {}, {
  TaskEditDialog, FocusMode
});
