import { useEffect, useRef, useState } from "react";
import { Clock3, LogIn, LogOut, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { acceptAttendanceInvitation, getAttendanceMe, getAttendanceMonth, startAttendance, endAttendance } from "@/lib/attendanceApi";
import { loadFirebaseAuth, type FirebaseAttendanceAuth } from "@/lib/firebaseCdnAuth";
import { attendanceError, createAttendanceAccount, isAttendanceEnabled, resolveAttendanceSession, type AttendanceMe, type AttendanceUser } from "@/lib/attendanceAuthFlow";

type RecordRow = { record_id: string; service_date_kst: string; started_at_utc: string; ended_at_utc: string | null; break_minutes: number; actualMinutes?: number; generalMinutes?: number; premiumActualMinutes?: number; premiumMinutes?: number; extensionMinutes?: number; overEightHours?: boolean };
type MonthlyTotals = { actualMinutes: number; generalMinutes: number; premiumActualMinutes: number; premiumMinutes: number; extensionMinutes: number; monthlyLimitMinutes: number; remainingMinutes: number; overMonthlyLimit: boolean };
type SessionStatus = "checking" | "verification-required" | "invitation-required" | "enabled";
const monthNow = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7);
const formatTime = (value: string | null) => value ? new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit" }).format(new Date(value)) : "-";
const minutesOf = (row: RecordRow) => row.ended_at_utc ? Math.max(0, Math.floor((Date.parse(row.ended_at_utc) - Date.parse(row.started_at_utc)) / 60000)) : 0;
const formatMinutes = (minutes: number) => `${Math.floor(minutes / 60)}시간 ${minutes % 60}분`;

export function AttendancePanel() {
  const [invitationToken, setInvitationToken] = useState(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("invite");
    try {
      if (fromUrl) sessionStorage.setItem("attendance-invite", fromUrl);
      return fromUrl || sessionStorage.getItem("attendance-invite");
    } catch { return fromUrl; }
  });
  const invitationRef = useRef(invitationToken);
  const [newAccount, setNewAccount] = useState(Boolean(invitationToken));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [bundle, setBundle] = useState<FirebaseAttendanceAuth | null>(null);
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<AttendanceUser | null>(null);
  const [me, setMe] = useState<AttendanceMe | null>(null);
  const [status, setStatus] = useState<SessionStatus>("checking");
  const [rows, setRows] = useState<RecordRow[]>([]);
  const [totals, setTotals] = useState<MonthlyTotals>({ actualMinutes: 0, generalMinutes: 0, premiumActualMinutes: 0, premiumMinutes: 0, extensionMinutes: 0, monthlyLimitMinutes: 2400, remainingMinutes: 2400, overMonthlyLimit: false });
  const [month, setMonth] = useState(monthNow);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);
  const [initAttempt, setInitAttempt] = useState(0);
  const locked = useRef(false);
  const live = useRef(true);
  const sessionUid = useRef<string | null>(null);

  const tell = (text: string, error = false) => {
    if (live.current) { setMessage(text); setIsError(error); }
  };

  const applyUser = (next: AttendanceUser | null) => {
    if (!live.current) return;
    const uid = next?.uid ?? null;
    if (sessionUid.current !== uid) {
      sessionUid.current = uid;
      setMe(null);
      setRows([]);
      setStatus("checking");
    }
    setUser(next);
  };

  const assertCurrent = (authBundle: FirebaseAttendanceAuth, account: AttendanceUser) => {
    if (!live.current || authBundle.auth.currentUser?.uid !== account.uid) {
      throw new Error("로그인 계정이 변경되었습니다. 상태를 다시 확인해 주세요.");
    }
  };

  const clearInvite = () => {
    invitationRef.current = null;
    setInvitationToken(null);
    try { sessionStorage.removeItem("attendance-invite"); } catch { /* storage may be blocked */ }
    const url = new URL(window.location.href);
    url.searchParams.delete("invite");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  };

  const syncSession = async (authBundle: FirebaseAttendanceAuth, account: AttendanceUser) => {
    assertCurrent(authBundle, account);
    applyUser(account);
    const token = invitationRef.current;
    setStatus("checking");
    const result = await resolveAttendanceSession(account, token, {
      reload: authBundle.module.reload,
      getMe: getAttendanceMe,
      accept: acceptAttendanceInvitation,
      assertCurrent: () => assertCurrent(authBundle, account),
    });
    setMe(result.me);
    setStatus(result.status);
    if (result.status === "enabled") {
      if (token) clearInvite();
      tell(result.accepted ? "초대 수락 및 근무등록 권한 확인이 완료되었습니다." : "기존 근무등록 권한이 확인되었습니다.");
    } else if (result.status === "verification-required") {
      tell("이메일 인증을 완료하거나 초대받은 Google 계정으로 로그인하세요.");
    } else {
      tell("등록된 근무 권한이 없습니다. 관리자에게 초대 링크를 요청해 주세요.");
    }
  };

  const runAction = async (action: () => Promise<void>) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    tell("");
    try { await action(); }
    catch (error) { tell(attendanceError(error), true); }
    finally {
      locked.current = false;
      if (live.current) setBusy(false);
    }
  };

  useEffect(() => {
    live.current = true;
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    setReady(false);
    loadFirebaseAuth().then((loaded) => {
      if (cancelled) return;
      setBundle(loaded);
      unsubscribe = loaded.module.onAuthStateChanged(loaded.auth, (next) => {
        if (cancelled) return;
        const changed = sessionUid.current !== (next?.uid ?? null);
        applyUser(next);
        setReady(true);
        // An explicit login/create action owns its own refresh; an auth observer must not
        // replace that action or hide its errors midway through account creation.
        if (next && !locked.current && changed) void runAction(() => syncSession(loaded, next));
      }, (error) => {
        if (!cancelled) { setReady(true); tell(attendanceError(error), true); }
      });
    }).catch((error) => {
      if (!cancelled) { setBundle(null); setReady(true); tell(attendanceError(error), true); }
    });
    return () => {
      cancelled = true;
      live.current = false;
      unsubscribe?.();
    };
    // The current invite and session identity are intentionally held in refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initAttempt]);

  const enabled = status === "enabled" && isAttendanceEnabled(me);
  const userUid = user?.uid;
  useEffect(() => {
    let cancelled = false;
    if (!enabled || !userUid) { setRows([]); return; }
    getAttendanceMonth(month).then((result: { records: RecordRow[] }) => {
      if (!cancelled && sessionUid.current === userUid) { setRows(result.records || []); setTotals(result.totals || totals); }
    }).catch((error) => {
      if (!cancelled && sessionUid.current === userUid) { setRows([]); tell(attendanceError(error), true); }
    });
    return () => { cancelled = true; };
  }, [enabled, userUid, month, me]);

  const googleLogin = () => {
    if (!bundle) return;
    // signInWithPopup is invoked directly from the user's click, not after another network request.
    void runAction(async () => {
      const provider = new bundle.module.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      const { user: account } = await bundle.module.signInWithPopup(bundle.auth, provider);
      setPassword("");
      await syncSession(bundle, account);
    });
  };

  const passwordLogin = () => {
    if (!bundle) return;
    void runAction(async () => {
      if (newAccount && invitationRef.current) {
        const result = await createAttendanceAccount({
          create: () => bundle.module.createUserWithEmailAndPassword(bundle.auth, email.trim(), password),
          // Firebase v9+ modular SDK exports this function; it is not a User method.
          sendVerification: bundle.module.sendEmailVerification,
        });
        assertCurrent(bundle, result.user);
        applyUser(result.user);
        setStatus("verification-required");
        setPassword("");
        setNewAccount(false);
        if (result.verificationRequested) {
          tell("계정이 만들어졌고 인증 메일 발송을 요청했습니다. 메일의 링크를 누른 뒤 아래 상태 확인 버튼을 눌러 주세요.");
        } else {
          tell("계정은 만들어졌지만 인증 메일 발송에 실패했습니다: " + attendanceError(result.error), true);
        }
        return;
      }
      const { user: account } = await bundle.module.signInWithEmailAndPassword(bundle.auth, email.trim(), password);
      setPassword("");
      await syncSession(bundle, account);
    });
  };

  const resend = () => {
    if (!bundle?.auth.currentUser) return;
    const account = bundle.auth.currentUser;
    void runAction(async () => {
      await bundle.module.reload(account);
      assertCurrent(bundle, account);
      if (account.emailVerified) { await syncSession(bundle, account); return; }
      await bundle.module.sendEmailVerification(account);
      tell("인증 메일 발송을 요청했습니다. 실제 수신 후 링크를 눌러 주세요.");
    });
  };
  const checkStatus = () => {
    if (bundle?.auth.currentUser) {
      const account = bundle.auth.currentUser;
      void runAction(() => syncSession(bundle, account));
    }
  };
  const logout = () => {
    if (!bundle) return;
    void runAction(async () => {
      await bundle.module.signOut(bundle.auth);
      applyUser(null);
      setPassword("");
      tell("로그아웃되었습니다.");
    });
  };
  const notice = message && <p role={isError ? "alert" : "status"} className={`mt-3 text-sm font-medium ${isError ? "text-destructive" : "text-primary"}`}>{message}</p>;
  const cardClass = "mx-auto max-w-5xl border-2 border-primary/30 bg-primary/5 p-5 md:p-7";

  if (!ready) return <Card className={cardClass}><h2 className="text-xl font-bold">근무기록</h2><p role="status" className="mt-2">로그인 상태를 확인하고 있습니다.</p></Card>;
  if (!bundle) return <Card className={cardClass}><h2 className="text-xl font-bold">근무기록 로그인</h2>{notice}<Button className="mt-3" variant="outline" onClick={() => setInitAttempt(n => n + 1)}>다시 연결</Button></Card>;

  if (!user) return (
    <Card className={cardClass} aria-label="근무기록 로그인">
      <h2 className="text-2xl font-extrabold">{invitationToken ? "근무등록 초대" : "근무기록 로그인"}</h2>
      <details className="mt-4 rounded-lg border-2 border-primary/20 bg-background p-4" open>
        <summary className="cursor-pointer text-lg font-extrabold text-primary">처음 이용하시나요? 이용 방법</summary>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-base leading-relaxed">
          <li>관리자에게 받은 초대 링크를 열고, 초대받은 이메일로 로그인하세요.</li>
          <li>Google 로그인 또는 기존 이메일 계정 로그인을 선택하세요.</li>
          <li>초대 수락과 권한 확인이 끝나면 근무등록 화면이 열립니다.</li>
        </ol>
      </details>
      <p className="mt-2 text-sm text-muted-foreground">{invitationToken ? "초대받은 이메일 계정으로 로그인하세요. Google 계정은 별도 메일 인증 없이 인증된 이메일을 확인합니다." : "지정된 활동지원사만 근무기록을 이용할 수 있습니다."}</p>
      <Button type="button" variant="outline" size="lg" className="mt-4 w-full" disabled={busy} onClick={googleLogin}>Google 계정으로 로그인</Button>
      <form className="mt-4 grid gap-3" onSubmit={event => { event.preventDefault(); passwordLogin(); }}>
        <label htmlFor="attendance-email" className="font-medium">이메일</label>
        <input id="attendance-email" className="rounded-md border bg-background p-3" type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="초대받은 이메일" required disabled={busy}/>
        <label htmlFor="attendance-password" className="font-medium">비밀번호</label>
        <input id="attendance-password" className="rounded-md border bg-background p-3" type="password" autoComplete={newAccount ? "new-password" : "current-password"} minLength={6} value={password} onChange={e => setPassword(e.target.value)} required disabled={busy}/>
        <Button type="submit" size="lg" disabled={busy}>{newAccount && invitationToken ? "최초 계정 만들고 인증 메일 보내기" : "기존 이메일 계정 로그인"}</Button>
        {invitationToken && <Button type="button" variant="outline" disabled={busy} onClick={() => { setNewAccount(v => !v); setPassword(""); }}>{newAccount ? "이미 계정이 있어요" : "최초 계정 만들기"}</Button>}
        <Button type="button" variant="ghost" disabled={busy || !email.trim()} onClick={() => void runAction(async () => {
          await bundle.module.sendPasswordResetEmail(bundle.auth, email.trim());
          tell("비밀번호 재설정 메일 발송을 요청했습니다. 받은편지함을 확인해 주세요.");
        })}>비밀번호 찾기</Button>
      </form>
      {notice}
    </Card>
  );

  if (!enabled) return (
    <Card className={cardClass} aria-label="근무등록 상태 확인">
      <h2 className="text-xl font-extrabold">{status === "verification-required" ? "이메일 인증 대기" : "근무등록 상태 확인"}</h2>
      <details className="mt-4 rounded-lg border-2 border-primary/20 bg-background p-4">
        <summary className="cursor-pointer text-lg font-extrabold text-primary">로그인 후 다음 단계</summary>
        <p className="mt-3 text-base leading-relaxed">이메일 인증을 완료한 뒤 <strong>인증 확인 및 초대 수락</strong>을 누르세요. 관리자에게 지정된 계정만 근무등록 권한이 활성화됩니다.</p>
      </details>
      <p className="mt-2 break-all text-sm text-muted-foreground">{user.email || "로그인된 계정"}</p>
      <p className="mt-2 text-sm">{status === "verification-required" ? "받은 이메일의 인증 링크를 누른 뒤 상태를 확인하세요. 메일을 받지 못했다면 다시 요청하거나 Google 계정으로 로그인할 수 있습니다." : status === "invitation-required" ? "아직 근무등록 권한이 없습니다. 관리자에게 받은 초대 링크를 열어 주세요." : "로그인과 초대 처리 결과를 확인합니다."}</p>
      {notice}
      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        <Button onClick={checkStatus} disabled={busy}>{invitationToken ? "인증 확인 및 초대 수락" : "권한 상태 확인"}</Button>
        {status === "verification-required" && <Button variant="outline" onClick={resend} disabled={busy}>인증 메일 재발송</Button>}
        <Button variant="outline" onClick={googleLogin} disabled={busy}>Google 계정으로 로그인</Button>
        <Button variant="ghost" onClick={logout} disabled={busy}>로그아웃</Button>
      </div>
    </Card>
  );

  const current = me?.current;
  const total = totals.actualMinutes || rows.reduce((sum, row) => sum + minutesOf(row), 0);
  const recordAction = (action: () => Promise<unknown>, success: string) => void runAction(async () => {
    const account = bundle.auth.currentUser;
    if (!account) throw new Error("로그인이 필요합니다.");
    try {
      await action();
    } catch (error) {
      // A lost response is not proof of failure: re-read server state before another click.
      try { await syncSession(bundle, account); } catch { setMe(null); setStatus("checking"); }
      throw error;
    }
    try { await syncSession(bundle, account); tell(success); }
    catch (error) { setMe(null); setStatus("checking"); throw error; }
  });
  return (
    <Card id="attendance-management" className="mx-auto max-w-5xl border-2 border-primary/30 p-5 md:p-7" aria-label="장애인 지역사회 자립지원">
      <details className="mb-5 rounded-lg border-2 border-primary/20 bg-primary/5 p-4" open>
        <summary className="cursor-pointer text-lg font-extrabold text-primary">출퇴근 이용 방법</summary>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-base leading-relaxed">
          <li><strong>서비스 시작</strong>을 누르면 서버에 출근 시각이 저장됩니다.</li>
          <li>화면을 잠그거나 앱을 종료해도 근무 상태는 유지됩니다.</li>
          <li>다시 접속한 뒤 <strong>서비스 종료</strong>를 누르세요. 실제 시간은 서버 기록으로 계산됩니다.</li>
        </ol>
      </details>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><p className="text-sm font-bold text-primary">장애인 지역사회 자립지원</p><h2 className="text-2xl font-extrabold">나의 근무기록 · 서비스 근무 현황</h2></div>
        <div className="flex gap-2"><Button variant="outline" onClick={checkStatus} disabled={busy}><RefreshCw className="mr-2 h-4 w-4"/>새로고침</Button><Button variant="ghost" onClick={logout} disabled={busy}>로그아웃</Button></div>
      </div>
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg bg-muted p-4"><p className="text-sm font-bold text-muted-foreground">현재 상태</p><p className="mt-1 text-xl font-extrabold">{current ? "서비스 진행 중" : "대기 중"}</p>{current && <p className="mt-1">시작 {formatTime(current.started_at_utc)}</p>}</div>
        <div className="rounded-lg bg-muted p-4"><p className="text-sm font-bold text-muted-foreground">선택 월 실제 누적</p><p className="mt-1 text-xl font-extrabold">{formatMinutes(total)}</p><p className="mt-1 text-sm">가산 포함 {formatMinutes(totals.premiumMinutes)} · 잔여 {formatMinutes(totals.remainingMinutes)}</p>{totals.overMonthlyLimit && <p className="mt-1 font-bold text-destructive">월 배정 한도 40시간을 초과했습니다. 기록은 보존됩니다.</p>}</div>
      </div>
      <div className="mt-5 grid grid-cols-2 gap-3">
        <Button size="lg" className="h-16 text-lg font-extrabold" disabled={busy || !!current} onClick={() => recordAction(startAttendance, "서비스 시작이 저장되었습니다.")}><LogIn className="mr-2"/>서비스 시작</Button>
        <Button size="lg" variant="destructive" className="h-16 text-lg font-extrabold" disabled={busy || !current} onClick={() => current && recordAction(() => endAttendance(current.record_id), "서비스 종료가 저장되었습니다.")}><LogOut className="mr-2"/>서비스 종료</Button>
      </div>
      <div className="mt-5 flex items-center gap-3"><Clock3 className="h-5 w-5"/><label className="font-bold" htmlFor="attendance-month">조회 월</label><input id="attendance-month" type="month" value={month} onChange={e => setMonth(e.target.value)} className="rounded-md border p-2" disabled={busy}/></div>
      <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[900px] text-left text-sm"><thead><tr className="border-b"><th className="p-2">날짜</th><th className="p-2">요일</th><th className="p-2">시작</th><th className="p-2">종료</th><th className="p-2">실제</th><th className="p-2">일반</th><th className="p-2">가산</th><th className="p-2">연장</th></tr></thead><tbody>{rows.map(row => <tr key={row.record_id} className="border-b"><td className="p-2">{row.service_date_kst}</td><td className="p-2">{new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", weekday: "short" }).format(new Date(`${row.service_date_kst}T12:00:00+09:00`))}</td><td className="p-2">{formatTime(row.started_at_utc)}</td><td className="p-2">{formatTime(row.ended_at_utc)}</td><td className="p-2 font-bold">{row.ended_at_utc ? formatMinutes(row.actualMinutes ?? minutesOf(row)) : "진행 중"}</td><td className="p-2">{formatMinutes(row.generalMinutes ?? 0)}</td><td className="p-2">{formatMinutes(row.premiumActualMinutes ?? 0)}</td><td className="p-2">{formatMinutes(row.extensionMinutes ?? 0)}{row.overEightHours && <span className="ml-1 text-destructive">⚠</span>}</td></tr>)}{rows.length === 0 && <tr><td colSpan={8} className="p-5 text-center text-muted-foreground">기록이 없습니다.</td></tr>}</tbody></table></div>
      {notice}
    </Card>
  );
}
