import { attendanceApiUrl, loadFirebaseAuth } from "./firebaseCdnAuth";

const API_URL = attendanceApiUrl;

async function request(path: string, init?: RequestInit) {
  const { auth } = await loadFirebaseAuth();
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error("로그인이 필요합니다.");
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...(init?.headers || {}) },
  });
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || "근무관리 서버에 연결하지 못했습니다.");
  return response.json();
}

export const getAttendanceMe = () => request("/me");
export const getCurrentAttendance = () => request("/attendance/current");
export const startAttendance = () => request("/attendance/start", { method: "POST", body: "{}" });
export const endAttendance = (recordId: string) => request("/attendance/end", { method: "POST", body: JSON.stringify({ recordId }) });
export const getAttendanceMonth = (month: string) => request(`/attendance/month?month=${encodeURIComponent(month)}`);
export const acceptAttendanceInvitation = (token: string) => request("/invitations/accept", { method: "POST", body: JSON.stringify({ token }) });
