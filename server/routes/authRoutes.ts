import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import {
  authenticate,
  AuthenticatedRequest,
  createSession,
  deleteSession,
  extractTokenFromRequest,
  invalidateSessionsBeforeNow,
  SESSION_COOKIE_NAME
} from '../auth';
import { hashPassword, verifyPassword } from '../crypto';

export const authRouter = Router();

interface RuntimeOwnerRecord {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  salt: string;
}

let runtimeOwner: RuntimeOwnerRecord | null = null;
let initializedFromEnv = false;

function getConfiguredOwner(): RuntimeOwnerRecord | null {
  if (runtimeOwner) return runtimeOwner;
  if (initializedFromEnv) return null;
  initializedFromEnv = true;

  const envEmail = process.env.ADMIN_OWNER_EMAIL?.trim().toLowerCase();
  const envPassword = process.env.ADMIN_OWNER_PASSWORD?.trim();
  if (!envEmail || !envPassword) {
    return null;
  }

  const { hash, salt } = hashPassword(envPassword);
  runtimeOwner = {
    id: 'owner_primary',
    email: envEmail,
    name: 'NIDPIK Site Administrator',
    passwordHash: hash,
    salt
  };
  return runtimeOwner;
}

function timingSafeEmailEquals(inputEmail: string, expectedEmail: string): boolean {
  const a = crypto.createHash('sha256').update(inputEmail).digest();
  const b = crypto.createHash('sha256').update(expectedEmail).digest();
  return crypto.timingSafeEqual(a, b);
}

// Simple per-IP brute-force protection for /login
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const MAX_LOGIN_ATTEMPTS = 15;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const record = loginAttempts.get(ip);
  if (!record || record.resetAt <= now) {
    loginAttempts.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    return true;
  }
  if (record.count >= MAX_LOGIN_ATTEMPTS) {
    return false;
  }
  record.count += 1;
  return true;
}

function setSessionCookie(res: Response, token: string, maxAgeMs: number): void {
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: maxAgeMs,
    path: '/'
  });
}

authRouter.post('/login', async (req: Request, res: Response) => {
  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
  if (!checkRateLimit(clientIp)) {
    res.status(429).json({ error: 'Too many login attempts. Please try again later.' });
    return;
  }

  const owner = getConfiguredOwner();
  if (!owner) {
    res.status(503).json({
      error: 'Server admin credentials are not configured. Use Firebase authentication or configure environment variables.'
    });
    return;
  }

  const { email, password } = req.body || {};
  if (typeof email !== 'string' || typeof password !== 'string') {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }

  const normalizedEmail = email.trim().toLowerCase();
  const trimmedPassword = password.trim();

  const emailMatches = timingSafeEmailEquals(normalizedEmail, owner.email);
  const passwordMatches = verifyPassword(trimmedPassword, owner.passwordHash, owner.salt);

  if (!emailMatches || !passwordMatches) {
    res.status(401).json({ error: 'Invalid email or password. Please verify credentials.' });
    return;
  }

  loginAttempts.delete(clientIp);

  const authUser = {
    id: owner.id,
    email: owner.email,
    name: owner.name,
    role: 'OWNER' as const,
    status: 'active' as const
  };

  const session = createSession(authUser);
  setSessionCookie(res, session.token, session.maxAgeMs);

  res.json({
    token: session.token,
    user: {
      ...authUser,
      lastLogin: new Date().toISOString()
    }
  });
});

authRouter.post('/logout', async (req: Request, res: Response) => {
  const token = extractTokenFromRequest(req);
  if (token) {
    deleteSession(token);
  }
  res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
  res.json({ success: true });
});

authRouter.get('/me', authenticate, (req: AuthenticatedRequest, res: Response) => {
  res.json({ user: req.user });
});

authRouter.put('/profile', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  const { name } = req.body || {};
  if (typeof name === 'string' && name.trim().length > 0 && name.trim().length <= 100 && runtimeOwner && req.user?.id === runtimeOwner.id) {
    runtimeOwner.name = name.trim();
  }
  res.json({
    message: 'Profile updated successfully',
    user: {
      ...req.user,
      name: runtimeOwner?.name || req.user?.name
    }
  });
});

authRouter.post('/change-password', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  const owner = getConfiguredOwner();
  if (!owner) {
    res.status(503).json({ error: 'Admin account not configured on server.' });
    return;
  }

  const { currentPassword, newPassword } = req.body || {};
  if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') {
    res.status(400).json({ error: 'Current password and new password are required.' });
    return;
  }

  if (newPassword.trim().length < 8) {
    res.status(400).json({ error: 'New password must be at least 8 characters long.' });
    return;
  }

  if (!verifyPassword(currentPassword.trim(), owner.passwordHash, owner.salt)) {
    res.status(401).json({ error: 'Current password is incorrect.' });
    return;
  }

  const { hash, salt } = hashPassword(newPassword.trim());
  owner.passwordHash = hash;
  owner.salt = salt;
  invalidateSessionsBeforeNow();

  const authUser = {
    id: owner.id,
    email: owner.email,
    name: owner.name,
    role: 'OWNER' as const,
    status: 'active' as const
  };
  const session = createSession(authUser);
  setSessionCookie(res, session.token, session.maxAgeMs);

  res.json({
    success: true,
    token: session.token,
    message: 'Password changed successfully'
  });
});
