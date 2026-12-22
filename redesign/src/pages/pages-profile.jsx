// Profile screen, preferences, and account connection cards.
// Uses the shared React hook aliases initialized by pages-rest.jsx.
/* ===========================================================
   WIDGET VISIBILITY MANAGER
   =========================================================== */
function WidgetVisibilityManager({ t, setTweak }) {
  const defs = window.Planary.WIDGET_DEFS || [];
  const variant = t?.variant || 'balanced';
  const visibleWidgets = window.Planary.computeVisibleWidgets
    ? window.Planary.computeVisibleWidgets(t?.interests || [], t?.widgetVisibility || null)
    : Object.fromEntries(defs.map(w => [w.id, true]));

  const variantDefs = defs.filter(w => w.variants.includes(variant));
  const otherDefs   = defs.filter(w => !w.variants.includes(variant));

  const toggle = (id) => {
    const next = { ...visibleWidgets, [id]: !visibleWidgets[id] };
    setTweak('widgetVisibility', next);
    window.Planary.toast({ type: 'ok', title: `위젯 ${next[id] ? '켜짐' : '꺼짐'}` });
  };

  const variantLabel = { balanced: 'balanced', conservative: 'conservative', bold: 'bold' }[variant] || variant;

  return (
    <>
      {variantDefs.map(w => (
        <ProfileRow key={w.id} label={w.label} sub={`현재 레이아웃(${variantLabel})에서 사용`}>
          <div className={`switch ${visibleWidgets[w.id] ? 'is-on' : ''}`} onClick={() => toggle(w.id)} />
        </ProfileRow>
      ))}
      {otherDefs.length > 0 && (
        <>
          <div style={{ fontSize: 12, color: 'var(--text-lo)', margin: '12px 0 4px', fontWeight: 500 }}>
            다른 레이아웃
          </div>
          {otherDefs.map(w => (
            <ProfileRow key={w.id} label={w.label} sub={w.variants.join(', ') + ' 레이아웃에서 사용됨'}>
              <div className={`switch ${visibleWidgets[w.id] ? 'is-on' : ''}`} onClick={() => toggle(w.id)} />
            </ProfileRow>
          ))}
        </>
      )}
    </>
  );
}

/* ===========================================================
   PROFILE
   =========================================================== */
function ProfilePage({ tasks, t, setTweak }) {
  const { USER, PROJECTS } = window.Planary;
  const [user, setUser] = useStateO(USER);
  const [editOpen, setEditOpen] = useStateO(false);
  const [signOutOpen, setSignOutOpen] = useStateO(false);
  const [sessionsOpen, setSessionsOpen] = useStateO(false);
  const [openMenu, setOpenMenu] = useStateO(null); // "font" | "sidebar" | "density" | "lang" | null
  const [lang, setLangState] = useStateO(() => window.PlanaryI18n?.getLang?.() || "ko");
  const [notifs, setNotifs] = useStateO(() => window.Planary.NOTIF_PREFS || {});

  // Sync user doc from firebase-bridge
  useEffectO(() => {
    const onUserDoc = (e) => {
      const d = e.detail || {};
      setUser((prev) => ({
        ...prev,
        name: d.displayName || prev.name,
        email: d.email || prev.email,
        avatar: d.photoURL ? `url("${d.photoURL}")` : prev.avatar,
        initials: (d.displayName || prev.name || "U").slice(0, 1).toUpperCase(),
        school: d.school || prev.school || "",
        studentId: d.studentId || prev.studentId || "",
        bio: d.bio || prev.bio || "",
      }));
      if (d.notifPrefs && typeof d.notifPrefs === "object") {
        setNotifs((prev) => ({ ...prev, ...d.notifPrefs }));
      }
    };
    window.addEventListener("planary:user-doc-loaded", onUserDoc);
    return () => window.removeEventListener("planary:user-doc-loaded", onUserDoc);
  }, []);
  const done = tasks.filter((x) => x.done).length;
  const pct = tasks.length ? Math.round(done / tasks.length * 100) : 0;
  const isImage = user.avatar && typeof user.avatar === "string" && user.avatar.startsWith("url(");
  const theme = t ? t.theme : "dark";
  const setTheme = (v) => setTweak && setTweak("theme", v);
  const fontOpts = [
    { id: "nanum-gothic", label: "Nanum Gothic" },
    { id: "nanum-myeongjo", label: "Nanum Myeongjo" },
    { id: "jakarta", label: "Plus Jakarta Sans" },
    { id: "pretendard", label: "Pretendard" },
    { id: "inter", label: "Inter" }
  ];
  const sidebarOpts = [{ id: "full", label: "풀 너비" }, { id: "compact", label: "컴팩트" }, { id: "icons", label: "아이콘만" }];
  const densityOpts = [{ id: "compact", label: "촘촘하게" }, { id: "regular", label: "보통" }, { id: "comfortable", label: "여유롭게" }];
  const langOpts = [
    { id: "ko", label: "한국어", flag: "🇰🇷" },
    { id: "en", label: "English", flag: "🇺🇸" },
    { id: "ja", label: "日本語", flag: "🇯🇵" },
    { id: "zh", label: "中文", flag: "🇨🇳" },
    { id: "es", label: "Español", flag: "🇪🇸" },
  ];
  const fontLabel = (fontOpts.find((o) => o.id === (t && t.font)) || fontOpts[0]).label;
  const sidebarLabel = (sidebarOpts.find((o) => o.id === (t && t.sidebar)) || sidebarOpts[0]).label;
  const densityLabel = (densityOpts.find((o) => o.id === (t && t.density)) || densityOpts[1]).label;
  const saveProfile = (draft) => {
    setUser(draft);
    window.Planary.USER = { ...window.Planary.USER, ...draft };
    window.dispatchEvent(new CustomEvent("planary:auth-changed", { detail: window.Planary.USER }));
    setEditOpen(false);
    window.dispatchEvent(new CustomEvent("planary:update-profile", {
      detail: {
        name: draft.name || null,
        avatar: draft.avatar || null,
        school: draft.school || null,
        studentId: draft.studentId || null,
        bio: draft.bio || null,
      },
    }));
    window.Planary.toast({ type: "ok", title: "프로필이 업데이트됐어요" });
  };

  return (
    <div className="page-wide">
      <div className="page-head">
        <div className="page-title">설정 & 통계</div>
        <div className="page-sub">개인 설정과 활동 요약</div>
      </div>

      <div className="profile-grid">
        <div>
          <div className="profile-card">
            <div
              className="profile-avatar"
              style={{
                background: isImage ? `${user.avatar} center/cover no-repeat` : "var(--accent-soft)",
                color: "var(--accent-ink)",
                boxShadow: "none"
              }}>
              
              {!isImage && user.initials}
            </div>
            <div className="profile-name-big">{user.name}</div>
            <div className="profile-email-md">{user.email}</div>
            <div style={{ marginTop: 16, display: "flex", justifyContent: "center", gap: 6, flexWrap: "wrap" }}>
              {user.memberSince && <span className="chip"><Icon name="clock" size={10} />{user.memberSince}</span>}
            </div>
            {user.bio && <p style={{ fontSize: 12, color: "var(--text-md)", marginTop: 14, lineHeight: 1.5 }}>{user.bio}</p>}
            <button className="btn btn-ghost" style={{ marginTop: 16, width: "100%" }} onClick={() => setEditOpen(true)}>
              <Icon name="edit" size={12} />프로필 편집
            </button>
          </div>

          <div className="card" style={{ marginTop: 12 }}>
            <div className="kicker" style={{ marginBottom: 12 }}>이번 주 활동</div>
            <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 14 }}>
              <div className="ring" style={{ "--p": pct, "--size": "64px", "--stroke": "6px" }}>
                <span className="ring-text">{pct}%</span>
              </div>
              <div>
                <div style={{ fontSize: 12, color: "var(--text-lo)" }}>완료율</div>
                <div style={{ fontSize: 14, fontWeight: 500, marginTop: 2 }}>{done}/{tasks.length} 작업</div>
              </div>
            </div>
            {[
            { label: "포스트잇", val: window.Planary.NOTES.length, icon: "note" },
            { label: "노트 페이지", val: window.Planary.WIKI_TREE.length, icon: "book" },
            { label: "북마크", val: window.Planary.BOOKMARKS.length, icon: "bookmark" },
            { label: "활성 프로젝트", val: PROJECTS.length, icon: "layers" }].
            map((s) =>
            <div key={s.label} className="field-row">
                <span className="field-label" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <Icon name={s.icon} size={14} style={{ color: "var(--text-lo)" }} />{s.label}
                </span>
                <span className="field-value" style={{ fontWeight: 600, color: "var(--text-hi)" }}>{s.val}</span>
              </div>
            )}
          </div>
        </div>

        <div>
          <div className="card" style={{ padding: 0, marginTop: 12 }}>
            <div style={{ padding: "18px 22px", borderBottom: "1px solid var(--border-soft)" }}>
              <h3 style={{ fontSize: 15, fontWeight: 500 }}>외관</h3>
              <p style={{ fontSize: 12, color: "var(--text-lo)", marginTop: 2 }}>테마와 글꼴, 사이드바 형태를 바꿔보세요</p>
            </div>
            <div style={{ padding: "4px 22px 22px" }}>
              <ProfileRow label="테마" sub={theme === "dark" ? "다크 모드" : "라이트 모드"}>
                <button className="btn btn-sm btn-ghost" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
                  <Icon name={theme === "dark" ? "sun" : "moon"} size={12} />{theme === "dark" ? "라이트로" : "다크로"}
                </button>
              </ProfileRow>
              <ProfileDropdownRow label="글꼴" value={fontLabel} options={fontOpts} selected={t && t.font}
              onSelect={(v) => setTweak("font", v)} open={openMenu === "font"}
              onOpen={() => setOpenMenu("font")} onClose={() => setOpenMenu(null)} />
              <ProfileDropdownRow label="사이드바" value={sidebarLabel} options={sidebarOpts} selected={t && t.sidebar}
              onSelect={(v) => setTweak("sidebar", v)} open={openMenu === "sidebar"}
              onOpen={() => setOpenMenu("sidebar")} onClose={() => setOpenMenu(null)} />
              <ProfileDropdownRow label="정보 밀도" value={densityLabel} options={densityOpts} selected={t && t.density}
              onSelect={(v) => setTweak("density", v)} open={openMenu === "density"}
              onOpen={() => setOpenMenu("density")} onClose={() => setOpenMenu(null)} />
              <ProfileDropdownRow
                label="언어 / Language"
                value={(langOpts.find(o => o.id === lang) || langOpts[0]).flag + " " + (langOpts.find(o => o.id === lang) || langOpts[0]).label}
                options={langOpts.map(o => ({ id: o.id, label: `${o.flag}  ${o.label}` }))}
                selected={lang}
                onSelect={(v) => {
                  setLangState(v);
                  window.PlanaryI18n?.setLang?.(v);
                  window.dispatchEvent(new CustomEvent("planary:save-preferences", { detail: { lang: v } }));
                  const msg = window.PlanaryI18n?.t?.("toast.langChanged") || "Language changed";
                  window.Planary.toast({ type: "ok", title: msg });
                }}
                open={openMenu === "lang"}
                onOpen={() => setOpenMenu("lang")}
                onClose={() => setOpenMenu(null)} />
              <ProfileRow label="키보드 단축키" sub="⌘K · ⌘N · / 등">
                <span className="chip chip-ok"><Icon name="check" size={9} stroke={3} />활성</span>
              </ProfileRow>
              <ProfileRow label="온보딩 다시 보기" sub="Planary 시작 가이드를 다시 실행합니다">
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    try { localStorage.removeItem("planary.onboarding.done"); } catch (_) {}
                    window.dispatchEvent(new CustomEvent("planary:open-onboarding"));
                  }}
                >
                  <Icon name="info" size={12} />다시 보기
                </button>
              </ProfileRow>
              <ProfileRow label="사용자 가이드" sub="기능 사용법을 정리한 문서">
                <button
                  className="btn btn-sm"
                  onClick={() => window.dispatchEvent(new CustomEvent("planary:open-guide"))}
                >
                  <Icon name="book" size={12} />열기
                </button>
              </ProfileRow>
            </div>
          </div>

          <EclassCard />

          <PasswordCard />

          {/* HOME WIDGETS */}
          <div className="card" style={{ marginTop: 12, padding: 0 }}>
            <div style={{ padding: "18px 22px", borderBottom: "1px solid var(--border-soft)" }}>
              <h3 style={{ fontSize: 15, fontWeight: 500 }}>홈 위젯</h3>
              <p style={{ fontSize: 12, color: "var(--text-lo)", marginTop: 2 }}>홈 화면에 표시할 위젯을 선택하세요</p>
            </div>
            <div style={{ padding: "4px 22px 22px" }}>
              <WidgetVisibilityManager t={t} setTweak={setTweak} />
            </div>
          </div>

          <div className="card" style={{ marginTop: 12, padding: 0 }}>
            <div style={{ padding: "18px 22px", borderBottom: "1px solid var(--border-soft)" }}>
              <h3 style={{ fontSize: 15, fontWeight: 500 }}>캘린더</h3>
            </div>
            <div style={{ padding: "4px 22px 22px" }}>
              <ProfileRow label="Apple Calendar" sub="작업을 캘린더 파일(.ics)로 내보내는 버튼을 표시합니다">
                <button
                  type="button"
                  role="switch"
                  aria-checked={!!notifs.apple}
                  aria-label="Apple Calendar"
                  className={`switch ${notifs.apple ? "is-on" : ""}`}
                  onClick={() => {
                    const detail = { apple: !notifs.apple };
                    setNotifs((prev) => ({ ...prev, ...detail }));
                    window.Planary.NOTIF_PREFS = { ...window.Planary.NOTIF_PREFS, ...detail };
                    window.dispatchEvent(new CustomEvent("planary:save-notif-prefs", { detail }));
                    window.dispatchEvent(new CustomEvent("planary:notif-prefs-changed", { detail }));
                    window.Planary.toast({ type: "ok", title: `Apple Calendar ${detail.apple ? "켜짐" : "꺼짐"}` });
                  }}
                />
              </ProfileRow>
            </div>
          </div>

          <div className="card" style={{ marginTop: 12, padding: 0 }}>
            <div style={{ padding: "18px 22px", borderBottom: "1px solid var(--border-soft)" }}>
              <h3 style={{ fontSize: 15, fontWeight: 500 }}>로그인 세션</h3>
            </div>
            <div style={{ padding: "4px 22px 22px" }}>
              <div className="field-row" style={{ borderBottom: 0 }}>
                <div>
                  <div className="field-label" style={{ fontWeight: 600, color: "var(--text-hi)" }}>활성 세션</div>
                  <div style={{ fontSize: 11, color: "var(--text-lo)" }}>현재 이 기기 포함 1개 이상 기기에서 로그인됨</div>
                </div>
                <button className="btn btn-sm" onClick={() => setSessionsOpen(true)}>전체 보기</button>
              </div>
            </div>
          </div>

          <div className="card" style={{ marginTop: 12, padding: 22, display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
            <div>
              <div style={{ fontSize: 14, fontWeight: 500 }}>로그아웃 / 계정 관리</div>
              <div style={{ fontSize: 12, color: "var(--text-lo)" }}>이 기기에서 로그아웃하거나 계정을 탈퇴합니다</div>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button className="btn btn-ghost" style={{ color: "var(--err)" }} onClick={() => setSignOutOpen(true)}>
                <Icon name="logout" size={14} />로그아웃
              </button>
            </div>
          </div>
        </div>
      </div>

      {editOpen && <ProfileEditDialog user={user} onClose={() => setEditOpen(false)} onSave={saveProfile} />}
      {signOutOpen && <SignOutDialog onClose={() => setSignOutOpen(false)} user={user} />}
      {sessionsOpen && <SessionsDialog onClose={() => setSessionsOpen(false)} />}
    </div>);

}

/* ===========================================================
   SCHOOL E-CLASS
   =========================================================== */
function EclassCard() {
  const eclass = window.Planary.api.eclass;
  const [status, setStatus] = useStateO(null);
  const [username, setUsername] = useStateO("");
  const [password, setPassword] = useStateO("");
  const [busy, setBusy] = useStateO(false);
  const [error, setError] = useStateO("");

  useEffectO(() => {
    let alive = true;
    window.Planary.api.waitForAuth().then(eclass.status).then((s) => alive && setStatus(s)).catch(() => {});
    return () => { alive = false; };
  }, []);

  // Follows a running sync, then shows its tasks.
  useEffectO(() => {
    if (!status?.syncing) return;
    const timer = setTimeout(async () => {
      try {
        const next = await eclass.status();
        setStatus(next);
        if (!next.syncing) eclass.reloadTasks();
      } catch (_) {
        setStatus((s) => ({ ...s })); // offline: look again
      }
    }, 2500);
    return () => clearTimeout(timer);
  }, [status]);

  if (!status?.available) return null;

  const act = async (action) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  };
  const connect = (e) => {
    e.preventDefault();
    act(async () => {
      setStatus(await eclass.connect(username.trim(), password));
      setPassword("");
    });
  };
  const disconnect = () => act(async () => {
    await eclass.disconnect();
    setStatus(await eclass.status());
    window.Planary.toast({ type: "ok", title: "e-Class 연결을 끊었어요", sub: "만들어진 작업은 그대로 남아 있어요" });
  });
  const message = error || status.error;

  return (
    <div className="card" style={{ marginTop: 12, padding: 0 }}>
      <div style={{ padding: "18px 22px", borderBottom: "1px solid var(--border-soft)" }}>
        <h3 style={{ fontSize: 15, fontWeight: 500 }}>e-Class 연동</h3>
        <p style={{ fontSize: 12, color: "var(--text-lo)", marginTop: 2 }}>서울과학기술대학교 e-Class의 과제, 퀴즈, 강의, 시험 일정을 작업으로 가져옵니다</p>
      </div>
      <div style={{ padding: "4px 22px 22px" }}>
        {status.connected && (
          <>
            <ProfileRow label="연결된 계정" sub={status.username}>
              <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={disconnect}>연결 끊기</button>
            </ProfileRow>
            {!status.needsLogin && (
              <ProfileRow
                label="마지막 동기화"
                sub={status.lastSyncedAt ? new Date(status.lastSyncedAt).toLocaleString() : "아직 없어요"}
              >
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy || status.syncing}
                  onClick={() => act(async () => setStatus(await eclass.sync()))}
                >
                  {status.syncing ? "동기화 중…" : "지금 동기화"}
                </button>
              </ProfileRow>
            )}
            <ProfileRow label="남은 e-Class 작업" sub="3시간마다 자동으로 확인합니다">
              <span className="chip">{status.openTasks}</span>
            </ProfileRow>
          </>
        )}
        {message && <p role="alert" style={{ fontSize: 12, color: "var(--err)", marginTop: 12 }}>{message}</p>}
        {(!status.connected || status.needsLogin) && (
          <form onSubmit={connect} style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 14 }}>
            <label style={{ fontSize: 11, fontWeight: 500, color: "var(--text-lo)" }}>
              <span style={{ display: "block", marginBottom: 5 }}>학번</span>
              <input className="form-input" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} required />
            </label>
            <label style={{ fontSize: 11, fontWeight: 500, color: "var(--text-lo)" }}>
              <span style={{ display: "block", marginBottom: 5 }}>e-Class 비밀번호</span>
              <input className="form-input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" required />
            </label>
            <p style={{ fontSize: 11, color: "var(--text-lo)", lineHeight: 1.5 }}>
              학번과 비밀번호는 암호화해 저장하고 e-Class 로그인에만 씁니다. 연결을 끊으면 바로 삭제합니다.
            </p>
            <button type="submit" className="btn btn-primary" style={{ alignSelf: "flex-start" }} disabled={busy || !username.trim() || !password}>
              {busy ? "확인 중…" : "연결"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

/* ===========================================================
   PASSWORD CHANGE CARD
   =========================================================== */
function PasswordCard() {
  const [current, setCurrent] = useStateO("");
  const [next, setNext] = useStateO("");
  const [confirm, setConfirm] = useStateO("");
  const [showCurrent, setShowCurrent] = useStateO(false);
  const [showNext, setShowNext] = useStateO(false);
  const [submitting, setSubmitting] = useStateO(false);

  // Validation
  const hasLength = next.length >= 8;
  const hasLetter = /[a-zA-Z]/.test(next);
  const hasNumber = /[0-9]/.test(next);
  const hasSymbol = /[^a-zA-Z0-9]/.test(next);
  const score = [hasLength, hasLetter, hasNumber, hasSymbol].filter(Boolean).length;
  const matches = next.length > 0 && next === confirm;
  const canSubmit = current.length >= 1 && hasLength && (hasLetter && hasNumber) && matches && !submitting;

  const strengthLabel = ["", "매우 약함", "약함", "보통", "강함", "매우 강함"][score];
  const strengthColor =
    score <= 1 ? "var(--err)" :
    score === 2 ? "var(--warn)" :
    score === 3 ? "var(--info)" :
    "var(--ok)";

  const submit = (e) => {
    e?.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    window.dispatchEvent(new CustomEvent("planary:change-password", {
      detail: {
        current,
        next,
        onResult: (res) => {
          setSubmitting(false);
          if (res && res.ok) {
            setCurrent("");
            setNext("");
            setConfirm("");
          }
        },
      },
    }));
  };

  const inputWrap = {
    position: "relative",
  };
  const eyeBtn = {
    position: "absolute",
    right: 8, top: "50%", transform: "translateY(-50%)",
    width: 26, height: 26,
    display: "grid", placeItems: "center",
    color: "var(--text-lo)",
    background: "transparent", border: 0,
    borderRadius: 6, cursor: "pointer",
  };

  return (
    <div className="card" style={{ marginTop: 12, padding: 0 }}>
      <div style={{ padding: "18px 22px", borderBottom: "1px solid var(--border-soft)" }}>
        <h3 style={{ fontSize: 15, fontWeight: 500 }}>비밀번호</h3>
        <p style={{ fontSize: 12, color: "var(--text-lo)", marginTop: 2 }}>
          정기적으로 변경하면 더 안전해요
        </p>
      </div>
      <form onSubmit={submit} style={{ padding: "16px 22px 18px" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {/* Current */}
          <div>
            <label style={{ fontSize: 11, fontWeight: 500, color: "var(--text-lo)", display: "block", marginBottom: 5 }}>
              현재 비밀번호
            </label>
            <div style={inputWrap}>
              <input
                type={showCurrent ? "text" : "password"}
                value={current}
                onChange={e => setCurrent(e.target.value)}
                placeholder="현재 비밀번호 입력"
                autoComplete="current-password"
                className="form-input"
                style={{ paddingRight: 38 }}
              />
              <button type="button" onClick={() => setShowCurrent(!showCurrent)} style={eyeBtn} title={showCurrent ? "감추기" : "보이기"} tabIndex={-1}>
                <Icon name={showCurrent ? "lock" : "eye"} size={13} />
              </button>
            </div>
          </div>

          {/* New */}
          <div>
            <label style={{ fontSize: 11, fontWeight: 500, color: "var(--text-lo)", display: "block", marginBottom: 5 }}>
              새 비밀번호
            </label>
            <div style={inputWrap}>
              <input
                type={showNext ? "text" : "password"}
                value={next}
                onChange={e => setNext(e.target.value)}
                placeholder="8자 이상, 영문 + 숫자 조합"
                autoComplete="new-password"
                className="form-input"
                style={{ paddingRight: 38 }}
              />
              <button type="button" onClick={() => setShowNext(!showNext)} style={eyeBtn} title={showNext ? "감추기" : "보이기"} tabIndex={-1}>
                <Icon name={showNext ? "lock" : "eye"} size={13} />
              </button>
            </div>
            {next.length > 0 && (
              <>
                <div style={{ display: "flex", gap: 3, marginTop: 8 }}>
                  {[1, 2, 3, 4].map(i => (
                    <div
                      key={i}
                      style={{
                        flex: 1,
                        height: 3,
                        borderRadius: 999,
                        background: i <= score ? strengthColor : "var(--surface-2)",
                        transition: "var(--tr-fast)",
                      }}
                    />
                  ))}
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", marginTop: 6, fontSize: 11 }}>
                  <span style={{ color: strengthColor, fontWeight: 600 }}>{strengthLabel}</span>
                  <span style={{ color: "var(--text-faint)" }}>{next.length}자</span>
                </div>
                <div style={{ marginTop: 8, display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {[
                    { ok: hasLength, label: "8자 이상" },
                    { ok: hasLetter, label: "영문 포함" },
                    { ok: hasNumber, label: "숫자 포함" },
                    { ok: hasSymbol, label: "특수문자 (권장)", optional: true },
                  ].map((req, i) => (
                    <div
                      key={i}
                      style={{
                        display: "inline-flex", alignItems: "center", gap: 4,
                        fontSize: 10, fontWeight: 500,
                        color: req.ok ? "var(--ok)" : req.optional ? "var(--text-faint)" : "var(--text-lo)",
                      }}
                    >
                      <Icon name={req.ok ? "check" : "x"} size={10} stroke={3} />
                      {req.label}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>

          {/* Confirm */}
          <div>
            <label style={{ fontSize: 11, fontWeight: 500, color: "var(--text-lo)", display: "block", marginBottom: 5 }}>
              새 비밀번호 확인
            </label>
            <input
              type={showNext ? "text" : "password"}
              value={confirm}
              onChange={e => setConfirm(e.target.value)}
              placeholder="새 비밀번호를 다시 입력"
              autoComplete="new-password"
              className="form-input"
              style={confirm.length > 0 ? {
                borderColor: matches ? "color-mix(in oklab, var(--ok) 40%, var(--border))" : "color-mix(in oklab, var(--err) 40%, var(--border))",
              } : undefined}
            />
            {confirm.length > 0 && !matches && (
              <div style={{ fontSize: 11, color: "var(--err)", marginTop: 5, display: "flex", alignItems: "center", gap: 4 }}>
                <Icon name="x" size={10} stroke={3} />비밀번호가 일치하지 않아요
              </div>
            )}
            {confirm.length > 0 && matches && (
              <div style={{ fontSize: 11, color: "var(--ok)", marginTop: 5, display: "flex", alignItems: "center", gap: 4 }}>
                <Icon name="check" size={10} stroke={3} />일치합니다
              </div>
            )}
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 18, paddingTop: 14, borderTop: "1px solid var(--border-soft)" }}>
          <div style={{ flex: 1 }} />
          <button
            type="submit"
            className="btn btn-sm btn-primary"
            disabled={!canSubmit}
            style={{ opacity: canSubmit ? 1 : 0.5, cursor: canSubmit ? "pointer" : "not-allowed" }}
          >
            <Icon name={submitting ? "refresh" : "lock"} size={12} style={{ animation: submitting ? "spin 1s linear infinite" : "none" }} />
            {submitting ? "변경 중…" : "비밀번호 변경"}
          </button>
        </div>
      </form>
    </div>
  );
}

function ProfileRow({ label, sub, children }) {
  return (
    <div className="field-row">
      <div>
        <div className="field-label" style={{ fontWeight: 600, color: "var(--text-hi)" }}>{label}</div>
        <div style={{ fontSize: 11, color: "var(--text-lo)" }}>{sub}</div>
      </div>
      {children}
    </div>);

}

function ProfileDropdownRow({ label, value, options, selected, onSelect, open, onOpen, onClose }) {
  return (
    <div style={{ position: "relative" }}>
      <ProfileRow label={label} sub={value}>
        <button className="btn btn-sm btn-ghost" onClick={() => open ? onClose() : onOpen()}>
          변경 <Icon name="chevronDown" size={11} />
        </button>
      </ProfileRow>
      {open && (
        <>
          <div style={{ position: "fixed", inset: 0, zIndex: 49 }} onClick={onClose} />
          <div
            className="tool-popover"
            style={{ position: "absolute", top: "100%", right: 0, left: "auto", bottom: "auto", minWidth: 220, zIndex: 50, marginTop: -4 }}
            onClick={(e) => e.stopPropagation()}
          >
            {options.map((o) => (
              <button
                key={o.id}
                className={`tool-popover-item ${selected === o.id ? "is-active" : ""}`}
                onClick={() => { onSelect(o.id); onClose(); }}
                type="button"
              >
                <span style={{ flex: 1 }}>{o.label}</span>
                {selected === o.id && <Icon name="check" size={12} stroke={3} style={{ color: "var(--accent-ink)" }} />}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

window.Planary = Object.assign(window.Planary || {}, { ProfilePage });
