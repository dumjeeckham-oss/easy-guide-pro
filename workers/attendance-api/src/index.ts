export interface Env {
  DB: D1Database;
  FIREBASE_PROJECT_ID: string;
  FIREBASE_CLIENT_EMAIL?: string;
  FIREBASE_PRIVATE_KEY?: string;
  FIREBASE_JWKS_URL?: string;
  FIRESTORE_DATABASE_ID?: string;
  REQUIRE_STAFF_ACCESS?: string;
  ALLOWED_ORIGINS?: string;
}

type FirebaseClaims = {
  sub?: string;
  email?: string;
  email_verified?: boolean;
  role?: string;
  aud?: string;
  iss?: string;
  exp?: number;
};

type AuthContext = FirebaseClaims & { workerId?: string };

const defaultAllowedOrigins = new Set(["https://support.dong100.org", "https://admin.dong100.org", "https://dongbaek-attendance-support-staging.pages.dev", "https://dongbaek-attendance-admin-staging.pages.dev", "https://5558cc07.dongbaek-attendance-support-staging.pages.dev", "https://07daf0ea.dongbaek-attendance-admin-staging.pages.dev", "http://localhost:5173", "http://127.0.0.1:5173"]);
const corsHeaders = (origin: string | null, allowed = defaultAllowedOrigins): HeadersInit => ({
  "content-type": "application/json; charset=utf-8",
  ...(origin && allowed.has(origin) ? { "access-control-allow-origin": origin, "vary": "Origin" } : {}),
});
const json = (body: unknown, status = 200, origin: string | null = null, allowed = defaultAllowedOrigins) =>
  new Response(JSON.stringify(body), { status, headers: corsHeaders(origin, allowed) });

const nowIso = () => new Date().toISOString();
const kstDate = (date = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(date);
const hashToken = async (value: string) => {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
};
const readJson = async <T>(request: Request) => await request.json<T>();
let firebaseKeysCache: { keys: Record<string, string>; expiresAt: number } | null = null;

function base64UrlToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(normalized);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function decodeJson<T>(value: string): T {
  return JSON.parse(new TextDecoder().decode(base64UrlToBytes(value))) as T;
}

function derElement(bytes: Uint8Array, offset: number): { tag: number; start: number; end: number; next: number } {
  const tag = bytes[offset]; let length = bytes[offset + 1]; let cursor = offset + 2;
  if (length & 0x80) { const count = length & 0x7f; length = 0; for (let i = 0; i < count; i++) length = length * 256 + bytes[cursor++]; }
  return { tag, start: cursor, end: cursor + length, next: cursor + length };
}

function publicKeyDerFromPem(pem: string): Uint8Array {
  const der = base64UrlToBytes(pem.replace(/-----[^-]+-----/g, "").replace(/\s/g, "").replace(/=/g, ""));
  const outer = derElement(der, 0);
  const first = derElement(der, outer.start);
  // Firebase's X.509 value is a certificate. Its TBSCertificate contains
  // SubjectPublicKeyInfo after version, serial, signature, issuer, validity, subject.
  if (first.tag === 0x30) {
    const children: Array<ReturnType<typeof derElement> & { offset: number }> = [];
    for (let cursor = first.start; cursor < first.end;) { const child = derElement(der, cursor); children.push({ ...child, offset: cursor }); cursor = child.next; }
    const spki = children[6];
    if (spki?.tag === 0x30) return der.slice(spki.offset, spki.end);
  }
  return der;
}

async function verifyFirebaseToken(request: Request, env: Env): Promise<FirebaseClaims> {
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) throw new Error("unauthenticated");
  const [encodedHeader, encodedPayload, encodedSignature] = token.split(".");
  if (!encodedHeader || !encodedPayload || !encodedSignature) throw new Error("invalid-token");
  const header = decodeJson<{ alg?: string; kid?: string }>(encodedHeader);
  const claims = decodeJson<FirebaseClaims>(encodedPayload);
  if (header.alg !== "RS256" || !header.kid || claims.aud !== env.FIREBASE_PROJECT_ID || claims.iss !== `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`) throw new Error("invalid-token");
  if (!claims.sub || !claims.exp || claims.exp <= Math.floor(Date.now() / 1000)) throw new Error("expired-token");

  const keyUrl = env.FIREBASE_PROJECT_ID.startsWith("demo-") && env.FIREBASE_JWKS_URL ? env.FIREBASE_JWKS_URL : "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
  let keys: Record<string, string>;
  if (firebaseKeysCache && firebaseKeysCache.expiresAt > Date.now()) keys = firebaseKeysCache.keys;
  else {
    const response = await fetch(keyUrl);
    keys = await response.json<Record<string, string>>();
    const maxAge = Number(response.headers.get("cache-control")?.match(/max-age=(\d+)/)?.[1] || 3600);
    firebaseKeysCache = { keys, expiresAt: Date.now() + maxAge * 1000 };
  }
  const pem = keys[header.kid];
  if (!pem) throw new Error("unknown-key");
  const der = publicKeyDerFromPem(pem);
  const cryptoKey = await crypto.subtle.importKey("spki", new Uint8Array(der).buffer, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", cryptoKey, new Uint8Array(base64UrlToBytes(encodedSignature)).buffer, new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`));
  if (!valid) throw new Error("invalid-signature");
  return claims;
}

function bearerToken(request: Request): string | null {
  const value = request.headers.get("authorization") || "";
  const token = value.replace(/^Bearer\s+/i, "").trim();
  return token || null;
}

type FirestoreValue = { booleanValue?: boolean; stringValue?: string };
type StaffAccessDocument = { fields?: Record<string, FirestoreValue> };

async function verifyActiveStaffAccess(request: Request, env: Env, claims: FirebaseClaims): Promise<boolean> {
  if (claims.role !== "admin") return false;
  // Production must explicitly opt in to the Firestore gate. Test projects may
  // omit it for synthetic verification; an unknown/production project fails closed.
  if (env.REQUIRE_STAFF_ACCESS !== "true") {
    return env.FIREBASE_PROJECT_ID.startsWith("demo-") || env.FIREBASE_PROJECT_ID === "dongbaek-attendance-test";
  }
  const token = bearerToken(request);
  if (!token || !claims.sub || !claims.email) return false;
  const database = encodeURIComponent(env.FIRESTORE_DATABASE_ID || "(default)");
  const document = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(env.FIREBASE_PROJECT_ID)}/databases/${database}/documents/staffAccess/${encodeURIComponent(claims.sub)}`;
  try {
    const response = await fetch(document, { headers: { authorization: `Bearer ${token}` } });
    if (!response.ok) return false;
    const body = await response.json<StaffAccessDocument>();
    const fields = body.fields || {};
    const email = fields.email?.stringValue?.trim().toLowerCase();
    return fields.active?.booleanValue === true
      && (fields.role?.stringValue === "social_worker" || fields.role?.stringValue === "admin")
      && email === claims.email.trim().toLowerCase();
  } catch {
    return false;
  }
}

async function verifyAttendanceAdminAccess(request: Request, env: Env, claims: FirebaseClaims): Promise<boolean> {
  if (claims.role !== "admin" || !claims.sub || !claims.email) return false;
  const row = await env.DB.prepare("SELECT admin_uid, email, active FROM attendance_admin_access WHERE admin_uid = ?1").bind(claims.sub).first<{ admin_uid: string; email: string; active: number }>();
  return row?.admin_uid === claims.sub && row.active === 1 && row.email.trim().toLowerCase() === claims.email.trim().toLowerCase();
}

const handler = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get("origin");
    const allowedOrigins = new Set([...defaultAllowedOrigins, ...(env.ALLOWED_ORIGINS || "").split(",").map((value) => value.trim()).filter(Boolean)]);
    if (request.method === "OPTIONS") return new Response(null, { headers: { ...corsHeaders(origin, allowedOrigins), "access-control-allow-headers": "authorization,content-type", "access-control-allow-methods": "GET,POST,OPTIONS" } });
    try {
      const url = new URL(request.url);
      if (url.pathname === "/health" && request.method === "GET") return json({ ok: true, service: "attendance-api" }, 200, origin, allowedOrigins);
      let claims: FirebaseClaims;
      try { claims = await verifyFirebaseToken(request, env); }
      catch (error) { return json({ error: error instanceof Error && error.message === "unauthenticated" ? "unauthenticated" : "unauthorized" }, 401, origin); }
      if (url.pathname === "/me" && request.method === "GET") {
        const worker = await env.DB.prepare("SELECT worker_id, active, attendance_enabled FROM workers WHERE firebase_uid = ?1").bind(claims.sub).first();
        const current = worker ? await env.DB.prepare("SELECT record_id, started_at_utc, service_date_kst, break_minutes FROM service_records WHERE worker_id = ?1 AND status = 'open' LIMIT 1").bind((worker as { worker_id: string }).worker_id).first() : null;
        return json({ uid: claims.sub, role: claims.role ?? null, worker: worker ?? null, current: current ?? null }, 200, origin);
      }
      const worker = await env.DB.prepare("SELECT worker_id, active, attendance_enabled FROM workers WHERE firebase_uid = ?1").bind(claims.sub).first<{ worker_id: string; active: number; attendance_enabled: number }>();
      const isAdmin = claims.role === "admin" && await verifyAttendanceAdminAccess(request, env, claims);
      if (claims.role === "admin" && !isAdmin) return json({ error: "admin-attendance-access-required" }, 403, origin);
      const attendanceRoute = url.pathname.startsWith("/attendance/");
      const adminReadRoute = isAdmin && url.pathname === "/attendance/month" && request.method === "GET";
      const invitationAcceptRoute = url.pathname === "/invitations/accept" && request.method === "POST";
      if (attendanceRoute && !adminReadRoute && (!worker || worker.active !== 1 || worker.attendance_enabled !== 1)) return json({ error: "attendance-not-enabled" }, 403, origin);
      if (!attendanceRoute && !invitationAcceptRoute && !isAdmin && (!worker || worker.active !== 1 || worker.attendance_enabled !== 1)) return json({ error: "attendance-not-enabled" }, 403, origin);

      if (url.pathname === "/attendance/start" && request.method === "POST") {
        if (!worker) return json({ error: "worker-not-found" }, 403);
        const open = await env.DB.prepare("SELECT record_id FROM service_records WHERE worker_id = ?1 AND status = 'open' LIMIT 1").bind(worker.worker_id).first();
        if (open) return json({ error: "already-started" }, 409);
        const recordId = crypto.randomUUID();
        const now = nowIso();
        const serviceDate = kstDate(new Date(now));
        try {
          await env.DB.prepare("INSERT INTO service_records(record_id, worker_id, started_at_utc, service_date_kst, status, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, 'open', ?3, ?3)").bind(recordId, worker.worker_id, now, serviceDate).run();
        } catch {
          return json({ error: "already-started" }, 409);
        }
        return json({ recordId, startedAt: now, serviceDate }, 201, origin);
      }

      if (url.pathname === "/attendance/current" && request.method === "GET") {
        if (!worker) return json({ error: "worker-not-found" }, 403);
        const current = await env.DB.prepare("SELECT record_id, started_at_utc, service_date_kst, break_minutes FROM service_records WHERE worker_id = ?1 AND status = 'open' LIMIT 1").bind(worker.worker_id).first();
        return json({ current: current ?? null }, 200, origin);
      }

      if (url.pathname === "/attendance/end" && request.method === "POST") {
        if (!worker) return json({ error: "worker-not-found" }, 403);
        const body = await readJson<{ recordId?: string }>(request);
        if (!body.recordId) return json({ error: "record-id-required" }, 400, origin);
        const breakMinutes = 0;
        const open = await env.DB.prepare("SELECT record_id, started_at_utc FROM service_records WHERE worker_id = ?1 AND record_id = ?2 AND status = 'open'").bind(worker.worker_id, body.recordId).first<{ record_id: string; started_at_utc: string }>();
        if (!open) return json({ error: "not-started" }, 409);
        const ended = nowIso();
        const elapsedMinutes = Math.max(0, Math.floor((Date.parse(ended) - Date.parse(open.started_at_utc)) / 60000));
        const updated = await env.DB.prepare("UPDATE service_records SET ended_at_utc = ?1, break_minutes = ?2, status = 'closed', updated_at = ?1 WHERE record_id = ?3 AND status = 'open'").bind(ended, breakMinutes, open.record_id).run();
        if (updated.meta.changes !== 1) return json({ error: "already-ended" }, 409, origin);
        const holidays = await env.DB.prepare("SELECT holiday_date FROM holidays WHERE active = 1 AND holiday_date BETWEEN ?1 AND ?2").bind(kstDate(new Date(open.started_at_utc)), kstDate(new Date(ended))).all<{ holiday_date: string }>();
        const classification = classifyPremiumMinutes({ startedAtUtc: open.started_at_utc, endedAtUtc: ended }, holidays.results.map((row) => row.holiday_date));
        const rate = await env.DB.prepare("SELECT billing_rate_won FROM yearly_rates WHERE effective_from <= ?1 AND (effective_to IS NULL OR effective_to >= ?1) ORDER BY effective_from DESC LIMIT 1").bind(kstDate(new Date(open.started_at_utc))).first<{ billing_rate_won: number }>();
        return json({ recordId: open.record_id, endedAt: ended, workMinutes: elapsedMinutes, actualMinutes: classification.actualMinutes, generalMinutes: classification.generalMinutes, premiumActualMinutes: classification.premiumActualMinutes, premiumMinutes: classification.premiumMinutes, extensionMinutes: classification.extensionMinutes, overEightHours: classification.overEightHours, claimWon: rate?.billing_rate_won == null ? null : calculateServiceClaim(classification.actualMinutes, classification.premiumMinutes, rate.billing_rate_won) }, 200, origin);
      }

      if (url.pathname === "/attendance/month" && request.method === "GET") {
        const workerId = isAdmin ? url.searchParams.get("workerId") : worker?.worker_id;
        const month = url.searchParams.get("month");
        if (!workerId || !/^\d{4}-\d{2}$/.test(month ?? "")) return json({ error: "invalid-query" }, 400);
        const rows = await env.DB.prepare("SELECT record_id, service_date_kst, started_at_utc, ended_at_utc, break_minutes, status FROM service_records WHERE worker_id = ?1 AND service_date_kst LIKE ?2 || '%' ORDER BY service_date_kst, started_at_utc").bind(workerId, month).all<{ record_id: string; service_date_kst: string; started_at_utc: string; ended_at_utc: string | null; break_minutes: number; status: string }>();
        const holidays = await env.DB.prepare("SELECT holiday_date FROM holidays WHERE active = 1 AND holiday_date LIKE ?1 || '%'").bind(month).all<{ holiday_date: string }>();
        const records = rows.results.map((row) => {
          const classification = row.ended_at_utc ? classifyPremiumMinutes({ startedAtUtc: row.started_at_utc, endedAtUtc: row.ended_at_utc }, holidays.results.map((holiday) => holiday.holiday_date)) : null;
          return { ...row, ...(classification ? { actualMinutes: classification.actualMinutes, generalMinutes: classification.generalMinutes, premiumActualMinutes: classification.premiumActualMinutes, premiumMinutes: classification.premiumMinutes, extensionMinutes: classification.extensionMinutes, overEightHours: classification.overEightHours } : { actualMinutes: 0, generalMinutes: 0, premiumActualMinutes: 0, premiumMinutes: 0, extensionMinutes: 0, overEightHours: false }) };
        });
        const actualMinutes = records.reduce((sum, row) => sum + row.actualMinutes, 0);
        const premiumActualMinutes = records.reduce((sum, row) => sum + row.premiumActualMinutes, 0);
        const premiumMinutes = records.reduce((sum, row) => sum + row.premiumMinutes, 0);
        const generalMinutes = actualMinutes - premiumActualMinutes;
        const monthlyLimitMinutes = 40 * 60;
        return json({ workerId, month, records, totals: { actualMinutes, generalMinutes, premiumActualMinutes, premiumMinutes, extensionMinutes: records.reduce((sum, row) => sum + row.extensionMinutes, 0), monthlyLimitMinutes, remainingMinutes: Math.max(0, monthlyLimitMinutes - premiumMinutes), overMonthlyLimit: premiumMinutes > monthlyLimitMinutes } }, 200, origin);
      }

      if (url.pathname === "/invitations/accept" && request.method === "POST") {
        const body = await readJson<{ token: string }>(request);
        if (!body.token) return json({ error: "invalid-input" }, 400);
        const invitation = await env.DB.prepare("SELECT invitation_id, worker_id, invited_email, expires_at, accepted_at, revoked_at FROM invitations WHERE token_hash = ?1").bind(await hashToken(body.token)).first<{ invitation_id: string; worker_id: string; invited_email: string | null; expires_at: string; accepted_at: string | null; revoked_at: string | null }>();
        if (!invitation || invitation.accepted_at || invitation.revoked_at || Date.parse(invitation.expires_at) <= Date.now()) return json({ error: "invitation-invalid" }, 410);
        const invitedWorker = await env.DB.prepare("SELECT worker_id, firebase_uid, active FROM workers WHERE worker_id = ?1").bind(invitation.worker_id).first<{ worker_id: string; firebase_uid: string | null; active: number }>();
        const invitedEmail = invitation.invited_email?.trim().toLowerCase();
        const claimEmail = claims.email?.trim().toLowerCase();
        if (!invitedWorker || invitedWorker.active !== 1 || (invitedWorker.firebase_uid && invitedWorker.firebase_uid !== claims.sub) || !claimEmail || claims.email_verified !== true || claimEmail !== invitedEmail) return json({ error: "invitation-identity-mismatch" }, 403);
        const acceptedAt = nowIso();
        const tokenHash = await hashToken(body.token);
        const results = await env.DB.batch([
          env.DB.prepare("UPDATE workers SET firebase_uid = ?1, attendance_enabled = 1, updated_at = ?2 WHERE worker_id = ?3 AND active = 1 AND (firebase_uid IS NULL OR firebase_uid = ?1) AND EXISTS (SELECT 1 FROM invitations WHERE invitation_id = ?4 AND token_hash = ?5 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?2)").bind(claims.sub, acceptedAt, invitation.worker_id, invitation.invitation_id, tokenHash),
          env.DB.prepare("UPDATE invitations SET accepted_at = ?1 WHERE invitation_id = ?2 AND token_hash = ?3 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?1 AND EXISTS (SELECT 1 FROM workers WHERE worker_id = invitations.worker_id AND firebase_uid = ?4 AND active = 1 AND attendance_enabled = 1 AND updated_at = ?1)").bind(acceptedAt, invitation.invitation_id, tokenHash, claims.sub),
        ]);
        if (results.some((result) => Number(result.meta.changes) !== 1)) return json({ error: "invitation-already-used" }, 409, origin);
        return json({ accepted: true, workerId: invitation.worker_id }, 200, origin);
      }

      if (url.pathname === "/admin/workers/revoke" && request.method === "POST") {
        if (!isAdmin) return json({ error: "admin-required" }, 403);
        const body = await readJson<{ workerId: string; reason: string }>(request);
        if (!body.workerId) return json({ error: "invalid-input" }, 400);
        const revokedAt = nowIso();
        await env.DB.batch([
          env.DB.prepare("UPDATE workers SET attendance_enabled = 0, updated_at = ?1 WHERE worker_id = ?2").bind(revokedAt, body.workerId),
          env.DB.prepare("UPDATE invitations SET revoked_at = ?1 WHERE worker_id = ?2 AND accepted_at IS NULL AND revoked_at IS NULL").bind(revokedAt, body.workerId),
        ]);
        await env.DB.prepare("INSERT INTO audit_logs(audit_id, actor_uid, action, target_type, target_id, reason, payload_json, created_at) VALUES (?1, ?2, 'attendance_revoked', 'worker', ?3, ?4, ?5, ?6)").bind(crypto.randomUUID(), claims.sub, body.workerId, body.reason || null, JSON.stringify(body), nowIso()).run();
        return json({ revoked: true });
      }
      if (url.pathname === "/admin/attendance/correct" && request.method === "POST") {
        if (!isAdmin) return json({ error: "admin-required" }, 403, origin);
        const body = await readJson<{ recordId?: string; startedAtUtc?: string; endedAtUtc?: string | null; reason?: string }>(request);
        if (!body.recordId || !body.reason?.trim() || !body.startedAtUtc || (body.endedAtUtc && Date.parse(body.endedAtUtc) < Date.parse(body.startedAtUtc))) return json({ error: "record-id-times-reason-required" }, 400, origin);
        const current = await env.DB.prepare("SELECT * FROM service_records WHERE record_id = ?1").bind(body.recordId).first<Record<string, unknown>>();
        if (!current) return json({ error: "record-not-found" }, 404, origin);
        const closedMonth = String(current.service_date_kst || "").slice(0, 7);
        const closure = await env.DB.prepare("SELECT closed_at FROM monthly_closures WHERE worker_id = ?1 AND year_month = ?2 AND closed_at IS NOT NULL").bind(current.worker_id, closedMonth).first();
        if (closure) return json({ error: "month-closed" }, 409, origin);
        const now = nowIso(); const serviceDate = kstDate(new Date(body.startedAtUtc));
        await env.DB.prepare("UPDATE service_records SET started_at_utc = ?1, ended_at_utc = ?2, service_date_kst = ?3, status = 'corrected', correction_reason = ?4, updated_at = ?5 WHERE record_id = ?6").bind(body.startedAtUtc, body.endedAtUtc || null, serviceDate, body.reason.trim(), now, body.recordId).run();
        await env.DB.prepare("INSERT INTO audit_logs(audit_id, actor_uid, action, target_type, target_id, reason, payload_json, created_at) VALUES (?1,?2,'attendance_corrected','service_record',?3,?4,?5,?6)").bind(crypto.randomUUID(), claims.sub, body.recordId, body.reason.trim(), JSON.stringify({ before: current, after: body }), now).run();
        return json({ corrected: true, recordId: body.recordId }, 200, origin);
      }
      if (url.pathname === "/admin/access/grant" && request.method === "POST") {
        if (!isAdmin) return json({ error: "admin-required" }, 403, origin);
        const body = await readJson<{ adminUid?: string; email?: string }>(request);
        if (!body.adminUid || !body.email) return json({ error: "admin-uid-email-required" }, 400, origin);
        const now = nowIso();
        await env.DB.prepare("INSERT INTO attendance_admin_access(admin_uid,email,active,granted_by,granted_at,updated_at) VALUES (?1,?2,1,?3,?4,?4) ON CONFLICT(admin_uid) DO UPDATE SET email=excluded.email,active=1,granted_by=excluded.granted_by,revoked_at=NULL,updated_at=excluded.updated_at").bind(body.adminUid, body.email.trim().toLowerCase(), claims.sub, now).run();
        await env.DB.prepare("INSERT INTO audit_logs(audit_id,actor_uid,action,target_type,target_id,reason,payload_json,created_at) VALUES (?1,?2,'attendance_admin_granted','attendance_admin',?3,?4,?5,?6)").bind(crypto.randomUUID(), claims.sub, body.adminUid, "관리자 근무관리 권한 부여", JSON.stringify({ email: body.email.trim().toLowerCase() }), now).run();
        return json({ ok: true }, 200, origin);
      }
      if (url.pathname === "/admin/access/revoke" && request.method === "POST") {
        if (!isAdmin) return json({ error: "admin-required" }, 403, origin);
        const body = await readJson<{ adminUid?: string; reason?: string }>(request);
        if (!body.adminUid) return json({ error: "admin-uid-required" }, 400, origin);
        const now = nowIso();
        await env.DB.prepare("UPDATE attendance_admin_access SET active=0,revoked_at=?1,updated_at=?1 WHERE admin_uid=?2").bind(now, body.adminUid).run();
        await env.DB.prepare("INSERT INTO audit_logs(audit_id,actor_uid,action,target_type,target_id,reason,payload_json,created_at) VALUES (?1,?2,'attendance_admin_revoked','attendance_admin',?3,?4,?5,?6)").bind(crypto.randomUUID(), claims.sub, body.adminUid, body.reason || "관리자 근무관리 권한 해제", JSON.stringify(body), now).run();
        return json({ ok: true }, 200, origin);
      }

      if (url.pathname === "/admin/rates" && request.method === "GET") {
        if (!isAdmin) return json({ error: "admin-required" }, 403, origin);
        const year = url.searchParams.get("year");
        const rows = await env.DB.prepare("SELECT * FROM yearly_rates WHERE (?1 IS NULL OR effective_from LIKE ?1 || '%') ORDER BY effective_from DESC").bind(year).all();
        return json({ rates: rows.results }, 200, origin);
      }
      if (url.pathname === "/admin/rates" && request.method === "POST") {
        if (!isAdmin) return json({ error: "admin-required" }, 403);
        const body = await readJson<Record<string, unknown>>(request);
        if (typeof body.effectiveFrom !== "string") return json({ error: "effectiveFrom-required" }, 400);
        const numeric = (key: string) => body[key] == null ? null : Number.isInteger(body[key]) ? body[key] : null;
        const rateId = crypto.randomUUID(); const created = nowIso();
        await env.DB.prepare("INSERT INTO yearly_rates(rate_id, effective_from, effective_to, billing_rate_won, base_hourly_wage_won, weekly_holiday_allowance_won, annual_leave_allowance_won, night_holiday_rate_won, monthly_service_limit_minutes, assumptions_note, created_by, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)").bind(rateId, body.effectiveFrom, body.effectiveTo || null, numeric("billingRateWon"), numeric("baseHourlyWageWon"), numeric("weeklyHolidayAllowanceWon"), numeric("annualLeaveAllowanceWon"), numeric("nightHolidayRateWon"), numeric("monthlyServiceLimitMinutes"), String(body.assumptionsNote || ""), claims.sub, created).run();
        return json({ rateId }, 201);
      }

      if (url.pathname === "/admin/monthly-close" && request.method === "POST") {
        if (!isAdmin) return json({ error: "admin-required" }, 403);
        const body = await readJson<{ workerId: string; yearMonth: string }>(request);
        if (!body.workerId || !/^\d{4}-\d{2}$/.test(body.yearMonth)) return json({ error: "invalid-input" }, 400);
        const openRecord = await env.DB.prepare("SELECT record_id FROM service_records WHERE worker_id = ?1 AND status = 'open' AND service_date_kst LIKE ?2 || '%' LIMIT 1").bind(body.workerId, body.yearMonth).first();
        if (openRecord) return json({ error: "open-service-record" }, 409);
        const records = await env.DB.prepare("SELECT record_id, service_date_kst, started_at_utc, ended_at_utc, break_minutes, status FROM service_records WHERE worker_id = ?1 AND service_date_kst LIKE ?2 || '%' ORDER BY service_date_kst, started_at_utc").bind(body.workerId, body.yearMonth).all();
        const rate = await env.DB.prepare("SELECT * FROM yearly_rates WHERE effective_from <= ?1 AND (effective_to IS NULL OR effective_to >= ?1) ORDER BY effective_from DESC LIMIT 1").bind(`${body.yearMonth}-01`).first();
        const holidayRows = await env.DB.prepare("SELECT holiday_date, holiday_name, holiday_type FROM holidays WHERE active = 1 AND holiday_date LIKE ?1 || '%'").bind(body.yearMonth).all();
        const closedAt = nowIso();
        await env.DB.prepare("INSERT INTO monthly_closures(closure_id, worker_id, year_month, closed_at, closed_by, rates_snapshot_json, holidays_snapshot_json, closed_reason, calculation_status) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'reference_only') ON CONFLICT(worker_id, year_month) DO UPDATE SET closed_at = excluded.closed_at, closed_by = excluded.closed_by, rates_snapshot_json = excluded.rates_snapshot_json, holidays_snapshot_json = excluded.holidays_snapshot_json, closed_reason = excluded.closed_reason, calculation_status = 'reference_only'").bind(crypto.randomUUID(), body.workerId, body.yearMonth, closedAt, claims.sub, JSON.stringify(rate || null), JSON.stringify(holidayRows.results), "관리자 월 마감").run();
        await env.DB.prepare("INSERT INTO audit_logs(audit_id, actor_uid, action, target_type, target_id, reason, payload_json, created_at) VALUES (?1, ?2, 'monthly_closed', 'worker_month', ?3, ?4, ?5, ?6)").bind(crypto.randomUUID(), claims.sub, `${body.workerId}:${body.yearMonth}`, "월별 마감", JSON.stringify({ recordCount: records.results.length }), closedAt).run();
        return json({ closed: true, recordCount: records.results.length, rateSnapshot: rate || null, calculationStatus: "reference_only" });
      }
      if (url.pathname === "/admin/monthly-close/reopen" && request.method === "POST") {
        if (!isAdmin) return json({ error: "admin-required" }, 403, origin);
        const body = await readJson<{ workerId?: string; yearMonth?: string; reason?: string }>(request);
        if (!body.workerId || !/^\d{4}-\d{2}$/.test(body.yearMonth || "") || !body.reason?.trim()) return json({ error: "worker-month-reason-required" }, 400, origin);
        const now = nowIso(); await env.DB.prepare("UPDATE monthly_closures SET closed_at = NULL, closed_by = NULL WHERE worker_id = ?1 AND year_month = ?2").bind(body.workerId, body.yearMonth).run();
        await env.DB.prepare("INSERT INTO audit_logs(audit_id, actor_uid, action, target_type, target_id, reason, payload_json, created_at) VALUES (?1,?2,'monthly_reopened','worker_month',?3,?4,?5,?6)").bind(crypto.randomUUID(), claims.sub, `${body.workerId}:${body.yearMonth}`, body.reason.trim(), JSON.stringify(body), now).run();
        return json({ reopened: true }, 200, origin);
      }
      if (url.pathname === "/admin/monthly-close" && request.method === "GET") {
        if (!isAdmin) return json({ error: "admin-required" }, 403, origin);
        const workerId = url.searchParams.get("workerId"); const yearMonth = url.searchParams.get("yearMonth");
        if (!workerId || !/^\d{4}-\d{2}$/.test(yearMonth || "")) return json({ error: "worker-month-required" }, 400, origin);
        const closure = await env.DB.prepare("SELECT * FROM monthly_closures WHERE worker_id = ?1 AND year_month = ?2").bind(workerId, yearMonth).first();
        return json({ closure: closure || null }, 200, origin);
      }
      if (url.pathname === "/admin/audit" && request.method === "GET") {
        if (!isAdmin) return json({ error: "admin-required" }, 403, origin);
        const targetId = url.searchParams.get("targetId");
        const rows = await env.DB.prepare("SELECT audit_id, actor_uid, action, target_type, target_id, reason, payload_json, created_at FROM audit_logs WHERE (?1 IS NULL OR target_id = ?1) ORDER BY created_at DESC LIMIT 100").bind(targetId).all();
        return json({ logs: rows.results }, 200, origin);
      }

      if (url.pathname === "/admin/holidays" && request.method === "GET") {
        if (!isAdmin) return json({ error: "admin-required" }, 403);
        const year = url.searchParams.get("year");
        const rows = await env.DB.prepare("SELECT holiday_id, holiday_date, holiday_name, holiday_type, active FROM holidays WHERE active = 1 AND (?1 IS NULL OR holiday_date LIKE ?1 || '%') ORDER BY holiday_date").bind(year).all();
        return json({ holidays: rows.results });
      }

      if (url.pathname === "/admin/holidays" && request.method === "POST") {
        if (!isAdmin) return json({ error: "admin-required" }, 403);
        const body = await readJson<{ holidayDate: string; holidayName: string; holidayType: "legal" | "substitute" | "temporary" }>(request);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(body.holidayDate) || !body.holidayName || !["legal", "substitute", "temporary"].includes(body.holidayType)) return json({ error: "invalid-input" }, 400);
        const now = nowIso(); await env.DB.prepare("INSERT INTO holidays(holiday_id, holiday_date, holiday_name, holiday_type, created_by, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6) ON CONFLICT(holiday_date) DO UPDATE SET holiday_name = excluded.holiday_name, holiday_type = excluded.holiday_type, active = 1, updated_at = excluded.updated_at").bind(crypto.randomUUID(), body.holidayDate, body.holidayName, body.holidayType, claims.sub, now).run();
        return json({ saved: true });
      }

      if (url.pathname === "/admin/invitations" && request.method === "POST") {
        if (!isAdmin) return json({ error: "admin-required" }, 403);
        const body = await readJson<{ workerId: string; firebaseUid?: string; email: string; expiresAt: string }>(request);
        if (!body.workerId || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email?.trim() || "") || !Number.isFinite(Date.parse(body.expiresAt)) || Date.parse(body.expiresAt) <= Date.now()) return json({ error: "invalid-input" }, 400);
        const token = crypto.randomUUID() + crypto.randomUUID();
        const invitationId = crypto.randomUUID();
        const created = nowIso();
        await env.DB.batch([
          env.DB.prepare("INSERT INTO workers(worker_id, firebase_uid, invited_email, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4) ON CONFLICT(worker_id) DO UPDATE SET firebase_uid = COALESCE(workers.firebase_uid, excluded.firebase_uid), invited_email = excluded.invited_email, updated_at = excluded.updated_at").bind(body.workerId, body.firebaseUid || null, body.email.trim().toLowerCase(), created),
          env.DB.prepare("UPDATE invitations SET revoked_at = ?1 WHERE worker_id = ?2 AND accepted_at IS NULL AND revoked_at IS NULL").bind(created, body.workerId),
          env.DB.prepare("INSERT INTO invitations(invitation_id, worker_id, token_hash, invited_email, expires_at, created_by, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)").bind(invitationId, body.workerId, await hashToken(token), body.email.trim().toLowerCase(), body.expiresAt, claims.sub, created),
        ]);
        return json({ invitationId, token, expiresAt: body.expiresAt }, 201, origin);
      }
      if (url.pathname === "/admin/workers/status" && request.method === "GET") {
        if (!isAdmin) return json({ error: "admin-required" }, 403, origin);
        const workerId = url.searchParams.get("workerId");
        if (!workerId) return json({ error: "worker-id-required" }, 400, origin);
        const workerStatus = await env.DB.prepare("SELECT worker_id, firebase_uid, active, attendance_enabled FROM workers WHERE worker_id = ?1").bind(workerId).first();
        const pending = await env.DB.prepare("SELECT COUNT(*) AS count FROM invitations WHERE worker_id = ?1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?2").bind(workerId, nowIso()).first();
        return json({ worker: workerStatus ?? null, pendingInvitations: Number((pending as { count?: number } | null)?.count ?? 0) }, 200, origin);
      }
      return json({ error: "not-found" }, 404, origin);
    } catch (error) {
      // Auth errors were handled above; never misreport a storage failure as a bad login.
      return json({ error: "server-request-failed" }, 500, request.headers.get("origin"));
    }
  },
};
import { classifyPremiumMinutes, calculateServiceClaim } from "./calculations";

// Apply CORS at one boundary: route-level responses cannot omit the permitted origin.
// The staging Firebase project never accepts the production origins.
const stagingOrigins = new Set([
  "https://dongbaek-attendance-support-staging.pages.dev",
  "https://dongbaek-attendance-admin-staging.pages.dev",
]);
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const configured = (env.ALLOWED_ORIGINS || "").split(",").map(value => value.trim()).filter(Boolean);
    const allowed = env.FIREBASE_PROJECT_ID === "dongbaek-attendance-test"
      ? new Set([...stagingOrigins, ...configured.filter(value =>
          /^https:\/\/[a-z0-9-]+\.dongbaek-attendance-(?:support|admin)-staging\.pages\.dev$/.test(value))])
      : new Set([...defaultAllowedOrigins, ...configured]);
    const origin = request.headers.get("origin");
    if (origin && !allowed.has(origin)) return json({ error: "origin-not-allowed" }, 403, null);
    const response = await handler.fetch(request, env);
    const headers = new Headers(response.headers);
    headers.delete("access-control-allow-origin");
    if (origin) {
      headers.set("access-control-allow-origin", origin);
      headers.append("vary", "Origin");
    }
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  },
};
