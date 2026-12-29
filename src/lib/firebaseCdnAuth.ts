// Official modular Firebase CDN. No compat methods and no production fallback.
import { validateAttendanceConfig, type AttendanceUser } from "./attendanceAuthFlow";
const FIREBASE_VERSION = "12.12.0";
const FIREBASE_APP_URL = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-app.js`;
const FIREBASE_AUTH_URL = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-auth.js`;

type FirebaseAppModule = { initializeApp: (options: Record<string, string>, name?: string) => unknown };
export type AuthLike = { currentUser: AttendanceUser | null };
type GoogleProvider = { setCustomParameters: (parameters: Record<string, string>) => void };
export type FirebaseAuthModule = {
  getAuth: (app: unknown) => AuthLike;
  signInWithEmailAndPassword: (auth: AuthLike, email: string, password: string) => Promise<{ user: AttendanceUser }>;
  signInWithPopup: (auth: AuthLike, provider: GoogleProvider) => Promise<{ user: AttendanceUser }>;
  GoogleAuthProvider: new () => GoogleProvider;
  createUserWithEmailAndPassword: (auth: AuthLike, email: string, password: string) => Promise<{ user: AttendanceUser }>;
  sendEmailVerification: (user: AttendanceUser) => Promise<void>;
  reload: (user: AttendanceUser) => Promise<void>;
  sendPasswordResetEmail: (auth: AuthLike, email: string) => Promise<void>;
  signOut: (auth: AuthLike) => Promise<void>;
  onAuthStateChanged: (auth: AuthLike, callback: (user: AttendanceUser | null) => void, onError?: (error: unknown) => void) => () => void;
};
export type FirebaseAttendanceAuth = { auth: AuthLike; module: FirebaseAuthModule };

const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "",
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "",
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "",
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "",
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "",
  appId: import.meta.env.VITE_FIREBASE_APP_ID || "",
};

export const attendanceApiUrl = (import.meta.env.VITE_ATTENDANCE_API_URL || "").replace(/\/+$/, "");
let authPromise: Promise<FirebaseAttendanceAuth> | null = null;

export function loadFirebaseAuth() {
  if (!authPromise) {
    authPromise = Promise.resolve().then(() => {
      validateAttendanceConfig(config, attendanceApiUrl, window.location.hostname);
      return Promise.all([
        import(/* @vite-ignore */ FIREBASE_APP_URL) as Promise<FirebaseAppModule>,
        import(/* @vite-ignore */ FIREBASE_AUTH_URL) as Promise<FirebaseAuthModule>,
      ]);
    }).then(([appModule, authModule]) => {
      const app = appModule.initializeApp(config, "attendance-cdn");
      return { auth: authModule.getAuth(app), module: authModule };
    }).catch((error) => {
      authPromise = null;
      throw error;
    });
  }
  return authPromise;
}
export { FIREBASE_VERSION };
