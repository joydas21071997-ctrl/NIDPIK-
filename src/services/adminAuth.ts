import { auth } from '../firebase/config';
import {
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User
} from 'firebase/auth';
import type { TeamPermissions, TeamRole } from '../types';
import {
  DEFAULT_PERMISSIONS_BY_ROLE,
  fetchTeamMemberByEmailFromFirestore,
  ROOT_OWNER_EMAIL
} from './firebaseSync';
import { api, setApiAuthToken } from './api';

export type AdminRole = TeamRole;

export interface AdminProfile {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
  status: 'active' | 'disabled';
  permissions: TeamPermissions;
  lastLogin?: string;
}

function isValidEmailFormat(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  return normalized.length > 3 && normalized.includes('@') && normalized.includes('.');
}

const FRIENDLY_ERRORS: Record<string, string> = {
  'auth/invalid-credential': 'Invalid email or password. Please verify credentials.',
  'auth/wrong-password': 'Invalid email or password. Please verify credentials.',
  'auth/user-not-found': 'Invalid email or password. Please verify credentials.',
  'auth/invalid-email': 'Please enter a valid email address.',
  'auth/too-many-requests': 'Too many attempts. Please wait a moment and try again.',
  'auth/network-request-failed': 'Network error. Please check your connection and try again.',
  'auth/operation-not-allowed': 'Email/password sign-in is not enabled. Please use Google Sign-In or contact the administrator.',
  'auth/user-disabled': 'This account has been disabled. Please contact the administrator.',
  'auth/popup-closed-by-user': 'Google sign-in window was closed before completing.'
};

function friendlyMessage(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  return FRIENDLY_ERRORS[code] || (err as Error)?.message || 'Login failed. Please verify credentials.';
}

export async function resolveFirebaseAdminProfile(user: User): Promise<AdminProfile> {
  const email = (user.email || '').trim().toLowerCase();
  if (!email) {
    await signOut(auth).catch(() => {});
    throw new Error('Google account has no verified email address.');
  }

  if (email === ROOT_OWNER_EMAIL) {
    return {
      id: user.uid,
      email,
      name: user.displayName || 'NIDPIK Main Admin',
      role: 'OWNER',
      status: 'active',
      permissions: { ...DEFAULT_PERMISSIONS_BY_ROLE.OWNER },
      lastLogin: new Date().toISOString()
    };
  }

  // 1) Check Firestore team_members/{emailDocId}
  const cloudMember = await fetchTeamMemberByEmailFromFirestore(email);
  if (cloudMember) {
    if (cloudMember.status !== 'active') {
      await signOut(auth).catch(() => {});
      throw new Error('আপনার অ্যাকাউন্টটি অ্যাডমিন দ্বারা নিষ্ক্রিয় (disabled) করা হয়েছে।');
    }
    return {
      id: user.uid,
      email,
      name: cloudMember.name || user.displayName || email,
      role: cloudMember.role,
      status: 'active',
      permissions: cloudMember.permissions,
      lastLogin: new Date().toISOString()
    };
  }

  // 2) Fallback check via Express /api/auth/me using Firebase ID Token
  try {
    const idToken = await user.getIdToken();
    setApiAuthToken(idToken);
    const res = await api.auth.me();
    if (res?.user && res.user.status === 'active') {
      const role: TeamRole = res.user.role === 'OWNER' || res.user.role === 'ADMIN' ? res.user.role : 'EDITOR';
      return {
        id: user.uid,
        email,
        name: res.user.name || user.displayName || email,
        role,
        status: 'active',
        permissions: res.user.permissions || { ...DEFAULT_PERMISSIONS_BY_ROLE[role] },
        lastLogin: new Date().toISOString()
      };
    }
  } catch {
    // Reject below
  }

  setApiAuthToken(null);
  await signOut(auth).catch(() => {});
  throw new Error(
    `এই ইমেইলটি (${email}) অ্যাডমিন বা এডিটর হিসেবে অনুমোদিত নয়। মূল অ্যাডমিনের মাধ্যমে "Team & Permissions" সেকশনে ইমেইলটি যোগ করুন।`
  );
}

export async function firebaseAdminLogin(
  email: string,
  password: string
): Promise<{ token: string; user: AdminProfile }> {
  const normalized = email.trim().toLowerCase();
  if (!isValidEmailFormat(normalized)) {
    throw new Error('Please enter a valid email address.');
  }

  try {
    const credential = await signInWithEmailAndPassword(auth, normalized, password);
    const token = await credential.user.getIdToken();
    const profile = await resolveFirebaseAdminProfile(credential.user);
    return { token, user: profile };
  } catch (err) {
    await signOut(auth).catch(() => {});
    throw new Error(friendlyMessage(err));
  }
}

export async function firebaseAdminGoogleLogin(): Promise<{ token: string; user: AdminProfile }> {
  try {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const credential = await signInWithPopup(auth, provider);
    const token = await credential.user.getIdToken();
    const profile = await resolveFirebaseAdminProfile(credential.user);
    return { token, user: profile };
  } catch (err) {
    await signOut(auth).catch(() => {});
    throw new Error(friendlyMessage(err));
  }
}

/** Sign out of Firebase Authentication (safe to call even when not signed in). */
export async function firebaseAdminLogout(): Promise<void> {
  try {
    await signOut(auth);
  } catch {
    // Ignore — local session cleanup proceeds regardless.
  }
}

/**
 * Whether a restored Firebase Authentication session exists (used to validate
 * an existing admin session on page load when the Express API is unavailable).
 */
export async function isFirebaseSessionActive(): Promise<boolean> {
  try {
    await auth.authStateReady();
    return Boolean(auth.currentUser);
  } catch {
    return false;
  }
}
