import { auth } from '../firebase/config';
import {
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut
} from 'firebase/auth';

export type AdminRole = 'OWNER' | 'ADMIN' | 'EDITOR';

export interface AdminProfile {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
  status: 'active' | 'disabled';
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
    return {
      token,
      user: {
        id: credential.user.uid,
        email: credential.user.email || normalized,
        name: credential.user.displayName || 'Site Administrator',
        role: 'OWNER',
        status: 'active',
        lastLogin: new Date().toISOString()
      }
    };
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
    return {
      token,
      user: {
        id: credential.user.uid,
        email: credential.user.email || '',
        name: credential.user.displayName || 'Site Administrator',
        role: 'OWNER',
        status: 'active',
        lastLogin: new Date().toISOString()
      }
    };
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
