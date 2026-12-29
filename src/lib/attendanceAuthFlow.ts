/** Pure session orchestration; the Worker remains the authority for every permission. */
export type AttendanceUser = {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  getIdToken(forceRefresh?: boolean): Promise<string>;
};
export type AttendanceMe = {
  worker?: { attendance_enabled: number; active: number } | null;
  current?: { record_id: string; started_at_utc: string } | null;
};
export type AuthSessionDeps = {
  reload: (user: AttendanceUser) => Promise<void>;
  getMe: () => Promise<AttendanceMe>;
  accept: (token: string) => Promise<unknown>;
  assertCurrent: () => void;
};
export const isAttendanceEnabled = (me: AttendanceMe | null | undefined) =>
  me?.worker?.active === 1 && me.worker.attendance_enabled === 1;

export async function resolveAttendanceSession(user: AttendanceUser, token: string | null, deps: AuthSessionDeps) {
  await deps.reload(user);
  deps.assertCurrent();
  // Refresh the signed token after reload: user.emailVerified alone does not update the JWT.
  await user.getIdToken(true);
  deps.assertCurrent();
  const me = await deps.getMe();
  deps.assertCurrent();
  if (isAttendanceEnabled(me)) return { status: "enabled" as const, me, accepted: false };
  if (!user.emailVerified) return { status: "verification-required" as const, me };
  if (!token) return { status: "invitation-required" as const, me };
  await deps.accept(token);
  deps.assertCurrent();
  const updated = await deps.getMe();
  deps.assertCurrent();
  if (!isAttendanceEnabled(updated)) throw new Error("초대를 수락했지만 근무등록 권한을 확인하지 못했습니다. 상태 확인을 눌러 주세요.");
  return { status: "enabled" as const, me: updated, accepted: true };
}

export async function createAttendanceAccount<T extends AttendanceUser>(deps: {
  create: () => Promise<{ user: T }>;
  sendVerification: (user: T) => Promise<void>;
}) {
  // Account creation may succeed even if the email request fails. Never hide this distinction.
  const { user } = await deps.create();
  try {
    await deps.sendVerification(user);
    return { user, verificationRequested: true as const };
  } catch (error) {
    return { user, verificationRequested: false as const, error };
  }
}

export function attendanceError(error: unknown) {
  const e = error as { code?: string; message?: string } | null;
  const code = e?.code || e?.message || "";
  const mapped: Record<string, string> = {
    "auth/email-already-in-use": "이미 등록된 이메일입니다. 기존 계정 로그인 또는 Google 로그인을 이용하세요.",
    "auth/invalid-credential": "이메일 또는 비밀번호를 확인하세요.",
    "auth/wrong-password": "비밀번호를 확인하세요.",
    "auth/operation-not-allowed": "이 로그인 방식이 테스트 Firebase에서 아직 활성화되지 않았습니다.",
    "auth/unauthorized-domain": "현재 주소가 Firebase 승인 도메인에 등록되지 않았습니다. 관리자에게 문의하세요.",
    "auth/popup-blocked": "팝업이 차단되었습니다. Safari 또는 Chrome에서 팝업을 허용하고 다시 시도하세요.",
    "auth/popup-closed-by-user": "Google 로그인이 취소되었습니다. 다시 시도할 수 있습니다.",
    "auth/account-exists-with-different-credential": "이 이메일은 다른 로그인 방식으로 등록되어 있습니다. 기존 계정으로 로그인하거나 관리자에게 계정 연결을 문의하세요.",
    "auth/too-many-requests": "요청이 너무 많습니다. 잠시 뒤 다시 시도하세요.",
    "auth/network-request-failed": "인터넷 연결을 확인한 뒤 다시 시도하세요.",
    "auth/invalid-action-code": "인증 링크가 유효하지 않습니다. 새 인증 메일을 요청하세요.",
    "invitation-invalid": "초대 링크가 만료되었거나 이미 사용되었습니다. 관리자에게 새 초대를 요청하세요.",
    "invitation-already-used": "초대가 이미 처리되었습니다. 상태 확인을 눌러 주세요.",
    "invitation-identity-mismatch": "인증된 이메일이 초대 이메일과 일치하지 않습니다. 초대받은 계정으로 다시 로그인하세요.",
    "server-request-failed": "서버에서 요청을 처리하지 못했습니다. 상태를 확인한 뒤 다시 시도하세요.",
    "attendance-not-enabled": "관리자가 근무등록 권한을 지정하지 않았거나 해제했습니다.",
  };
  return mapped[code] || e?.message || "요청을 완료하지 못했습니다.";
}

export function isStagingSupportHost(hostname: string) {
  return hostname === "dongbaek-attendance-support-staging.pages.dev" ||
    hostname.endsWith(".dongbaek-attendance-support-staging.pages.dev");
}

export function validateAttendanceConfig(config: Record<string, string>, api: string, hostname: string) {
  for (const field of ["apiKey", "authDomain", "projectId", "appId"]) {
    if (!config[field]) throw new Error("근무관리 Firebase 설정 누락: " + field);
  }
  if (!api) throw new Error("근무관리 API 주소가 설정되지 않았습니다.");
  const url = new URL(api);
  if (isStagingSupportHost(hostname)) {
    if (config.projectId !== "dongbaek-attendance-test" ||
        config.authDomain !== "dongbaek-attendance-test.firebaseapp.com" ||
        config.apiKey !== "AIzaSyDQeHvSQ_kxW6T8DgSE9c1tLprC_xQubfQ" ||
        config.appId !== "1:945428600433:web:7055d034ed506c5f27edd0" ||
        url.origin !== "https://dongbaek-attendance-staging-api.dong100center.workers.dev" ||
        url.pathname !== "/" || url.search || url.hash) {
      throw new Error("테스트 환경에 운영 또는 잘못된 Firebase/API 설정이 섞여 있습니다. 인증을 중단했습니다.");
    }
  }
  if (hostname === "support.dong100.org" && config.projectId !== "dong100-51735") {
    throw new Error("운영 환경의 Firebase 프로젝트가 일치하지 않습니다. 인증을 중단했습니다.");
  }
  return config;
}
