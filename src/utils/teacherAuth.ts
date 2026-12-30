// Shared Firebase Authentication helpers for all teacher/staff systems.
import { useEffect, useState } from 'react';
import {
  GoogleAuthProvider,
  getIdTokenResult,
  getRedirectResult,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';

export type Role = 'owner' | 'admin' | 'editor' | 'teacher' | 'super';
export type StaffManageRole = Exclude<Role, 'super'>;

export interface AuthState {
  authed: boolean;
  loading: boolean;
  role: Role;
  name: string;
  email: string;
  suppliesOfficer?: boolean;
}

export type StaffProfile = {
  email: string;
  role: Role;
  name: string;
  active?: boolean;
  suppliesOfficer?: boolean;
};

export const STAFF_USERS_COLLECTION = 'staff_users';
export const STAFF_ROLE_OPTIONS: StaffManageRole[] = ['owner', 'admin', 'editor', 'teacher'];
export const STAFF_ROLE_LABELS: Record<StaffManageRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  editor: 'Editor',
  teacher: 'Teacher',
};

const STAFF_PROFILES: Record<string, StaffProfile> = {
  adminkmd: {
    email: import.meta.env.VITE_KMD_ADMIN_EMAIL || import.meta.env.VITE_KMD_TEACHER_EMAIL || 'adminkmd@web-site-kmd.firebaseapp.com',
    role: 'admin',
    name: 'ครู (Admin)',
  },
  jameskmd: {
    email: import.meta.env.VITE_KMD_SUPER_EMAIL || 'jameskmd@web-site-kmd.firebaseapp.com',
    role: 'owner',
    name: 'ผู้ดูแลระบบ',
  },
};

const DEFAULT_AUTH_STATE: AuthState = {
  authed: false,
  loading: true,
  role: 'teacher',
  name: 'ครู',
  email: '',
  suppliesOfficer: false,
};

const LEGACY_SYNTHETIC_DOMAIN = '@web-site-kmd.firebaseapp.com';

export const STAFF_CACHE_STORAGE_KEYS = [
  'kmd_teacher_auth_v1',
  'kmd_academic_scores_cache_v2_2569',
  'kmd_behavior_logs_v2_dmc',
  'kmd_home_visits_v1',
  'kmd_janitor_tasks_v1',
  'kmd_lunch_duty_meta_v1',
] as const;

export function isLegacySyntheticEmail(email: string | null | undefined): boolean {
  return (email || '').trim().toLowerCase().endsWith(LEGACY_SYNTHETIC_DOMAIN);
}

function hasVerifiedEmailOrLegacy(user: User): boolean {
  return user.emailVerified === true || isLegacySyntheticEmail(user.email);
}

export function clearStaffLocalCache() {
  if (typeof localStorage === 'undefined') return;
  for (const key of STAFF_CACHE_STORAGE_KEYS) {
    try {
      localStorage.removeItem(key);
    } catch { /* ignore */ }
  }
  try {
    const dynamicKeys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith('kmd_academic_scores_cache_')) dynamicKeys.push(k);
    }
    for (const k of dynamicKeys) localStorage.removeItem(k);
  } catch { /* ignore */ }
}

export function resolveStaffEmail(usernameOrEmail: string): string {
  const value = usernameOrEmail.trim();
  if (value.includes('@')) return value.toLowerCase();
  return STAFF_PROFILES[value]?.email || value;
}

export function roleFromClaim(value: unknown): Role | null {
  if (value === 'owner' || value === 'admin' || value === 'editor' || value === 'teacher' || value === 'super') return value;
  return null;
}

export function roleLabel(role: Role | null | undefined): string {
  if (role === 'super') return STAFF_ROLE_LABELS.owner;
  return role ? STAFF_ROLE_LABELS[role] : '';
}

export function canManageStaffUsers(role: Role | null | undefined): boolean {
  return role === 'owner' || role === 'admin' || role === 'super';
}

export function canUseWebsiteAdmin(role: Role | null | undefined): boolean {
  return canManageStaffUsers(role) || role === 'editor';
}

function fallbackProfile(user: User): StaffProfile | null {
  const email = (user.email || '').trim().toLowerCase();
  if (!email || !hasVerifiedEmailOrLegacy(user)) return null;
  return Object.values(STAFF_PROFILES).find(profile => profile.email.trim().toLowerCase() === email) || null;
}

async function listedStaffProfile(user: User): Promise<StaffProfile | null> {
  const rawEmail = user.email?.trim();
  if (!rawEmail) return null;
  const email = rawEmail.toLowerCase();
  if (!hasVerifiedEmailOrLegacy(user)) return null;

  try {
    let snap = await getDoc(doc(db, STAFF_USERS_COLLECTION, email));
    if (!snap.exists() && rawEmail !== email) {
      snap = await getDoc(doc(db, STAFF_USERS_COLLECTION, rawEmail));
    }
    if (!snap.exists()) return null;

    const data = snap.data() as Partial<StaffProfile> & { displayName?: string; suppliesOfficer?: boolean };
    if (data.active === false) return null;

    return {
      email,
      role: roleFromClaim(data.role) || 'teacher',
      name: data.name || data.displayName || user.displayName || email,
      active: data.active,
      suppliesOfficer: Boolean(data.suppliesOfficer),
    };
  } catch (error) {
    console.error('Unable to read staff allowlist profile', error);
    return null;
  }
}

export async function getAuthorizedStaffProfile(user: User): Promise<StaffProfile | null> {
  // Force-refresh token to pick up new claims; fall back to cached token when offline/flaky network
  let token;
  try {
    token = await getIdTokenResult(user, true);
  } catch {
    token = await getIdTokenResult(user, false);
  }
  const fallback = fallbackProfile(user);
  const listed = await listedStaffProfile(user);
  const role =
    roleFromClaim(token.claims.role) ||
    (token.claims.admin === true ? 'admin' : null) ||
    listed?.role ||
    fallback?.role ||
    null;

  if (!role) return null;

  return {
    email: (user.email || listed?.email || fallback?.email || '').trim().toLowerCase(),
    role,
    name: listed?.name || user.displayName || fallback?.name || user.email || 'ครู',
    active: listed?.active,
    suppliesOfficer: Boolean(listed?.suppliesOfficer),
  };
}

async function stateFromUser(user: User | null): Promise<AuthState> {
  if (!user) return { ...DEFAULT_AUTH_STATE, loading: false };

  const profile = await getAuthorizedStaffProfile(user);
  if (!profile) return { ...DEFAULT_AUTH_STATE, loading: false };

  return {
    authed: true,
    loading: false,
    role: profile.role,
    name: profile.name,
    email: profile.email,
    suppliesOfficer: Boolean(profile.suppliesOfficer),
  };
}

export async function signInTeacher(usernameOrEmail: string, password: string) {
  const credential = await signInWithEmailAndPassword(auth, resolveStaffEmail(usernameOrEmail), password);
  const profile = await getAuthorizedStaffProfile(credential.user);
  if (!profile) {
    await signOut(auth);
    throw new Error('อีเมลนี้ยังไม่อยู่ในรายชื่อครูที่อนุญาต');
  }
}

export async function signInTeacherWithGoogle() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const credential = await signInWithPopup(auth, provider);
    const profile = await getAuthorizedStaffProfile(credential.user);
    if (!profile) {
      await signOut(auth);
      throw new Error('อีเมล Google นี้ยังไม่อยู่ในรายชื่อครูที่อนุญาต');
    }
  } catch (error: any) {
    const code = String(error?.code || '');
    // Mobile browsers often block popups — fall back to full-page redirect.
    if (code === 'auth/popup-blocked' || code === 'auth/cancelled-popup-request' || code === 'auth/operation-not-supported-in-this-environment') {
      await signInWithRedirect(auth, provider);
      return; // page will navigate away; result handled on return by completeRedirectSignIn()
    }
    throw error;
  }
}

// Call once on app load to finish a redirect-based Google sign-in and enforce allowlist.
export async function completeRedirectSignIn(): Promise<void> {
  try {
    const result = await getRedirectResult(auth);
    if (!result?.user) return;
    const profile = await getAuthorizedStaffProfile(result.user);
    if (!profile) {
      await signOut(auth);
    }
  } catch (error) {
    console.error('Redirect sign-in completion failed', error);
  }
}

export const AUTH_CHANGE_EVENT = 'kmd-teacher-auth-changed';

function readDevSession(): AuthState | null {
  if (!import.meta.env.DEV) return null;
  try {
    const raw = localStorage.getItem('kmd_teacher_auth_v1');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.authed) {
      return {
        authed: true,
        loading: false,
        role: parsed.role || 'teacher',
        name: parsed.name || 'ครู',
        email: parsed.email || '',
        suppliesOfficer: Boolean(parsed.suppliesOfficer),
      };
    }
  } catch { /* ignore */ }
  return null;
}

export async function clearAuth() {
  clearStaffLocalCache();
  try {
    await signOut(auth);
  } catch (error) {
    console.error('Firebase signOut error', error);
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(AUTH_CHANGE_EVENT, { detail: { loggedOut: true } }));
  }
}

export function useTeacherAuth(): AuthState & { logout: () => void } {
  const [state, setState] = useState<AuthState>(() => readDevSession() || DEFAULT_AUTH_STATE);

  useEffect(() => {
    let alive = true;

    // Process redirect sign-in result on mount
    void completeRedirectSignIn();

    const unsubscribe = onAuthStateChanged(auth, async user => {
      try {
        if (!user) {
          const fallbackDev = readDevSession();
          if (alive) setState(fallbackDev || { ...DEFAULT_AUTH_STATE, loading: false });
          return;
        }
        const next = await stateFromUser(user);
        if (!next.authed) {
          await signOut(auth);
        }
        if (alive) setState(next);
      } catch (err) {
        console.error('Unable to read Firebase auth state', err);
        if (alive) setState(readDevSession() || { ...DEFAULT_AUTH_STATE, loading: false });
      }
    });

    const onLocalAuthChange = (event: Event) => {
      if (!alive) return;
      const loggedOut = (event as CustomEvent<{ loggedOut?: boolean }>).detail?.loggedOut;
      if (loggedOut) {
        setState({ ...DEFAULT_AUTH_STATE, loading: false });
        return;
      }
      const fallbackDev = readDevSession();
      if (!auth.currentUser && !fallbackDev) {
        setState({ ...DEFAULT_AUTH_STATE, loading: false });
      } else if (fallbackDev) {
        setState(fallbackDev);
      }
    };
    window.addEventListener(AUTH_CHANGE_EVENT, onLocalAuthChange);

    return () => {
      alive = false;
      unsubscribe();
      window.removeEventListener(AUTH_CHANGE_EVENT, onLocalAuthChange);
    };
  }, []);

  return {
    ...state,
    logout: () => {
      clearStaffLocalCache();
      setState({ ...DEFAULT_AUTH_STATE, loading: false });
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(AUTH_CHANGE_EVENT, { detail: { loggedOut: true } }));
      }
      void clearAuth();
    },
  };
}
