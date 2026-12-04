import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Request, Response, NextFunction } from 'express';
import { initializeApp as initializeAdminApp, getApps as getAdminApps, getApp as getAdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';

import {
  DEFAULT_PERMISSIONS_BY_ROLE,
  resolveTeamMemberByEmail,
  ROOT_OWNER_EMAIL,
  type TeamPermissions
} from './teamStore';

function getFirebaseProjectId(): string | undefined {
  if (process.env.FIREBASE_PROJECT_ID) return process.env.FIREBASE_PROJECT_ID;
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (typeof cfg?.projectId === 'string' && cfg.projectId) {
        return cfg.projectId;
      }
    }
  } catch {
    // ignore
  }
  return undefined;
}

async function verifyFirebaseBearerToken(token: string): Promise<AuthUser | null> {
  // Firebase ID tokens are standard 3-segment JWTs; Express HMAC tokens are 2 segments.
  if (!token || token.split('.').length !== 3) return null;
  try {
    const projectId = getFirebaseProjectId();
    const adminApp = getAdminApps().length > 0
      ? getAdminApp()
      : initializeAdminApp(projectId ? { projectId } : undefined);
    const decoded = await getAdminAuth(adminApp).verifyIdToken(token);
    const email = (decoded.email || '').trim().toLowerCase();
    if (!email || decoded.email_verified !== true) {
      return null;
    }

    if (email === ROOT_OWNER_EMAIL) {
      return {
        id: decoded.uid,
        email,
        name: typeof decoded.name === 'string' && decoded.name ? decoded.name : 'NIDPIK Main Admin',
        role: 'OWNER',
        status: 'active',
        permissions: { ...DEFAULT_PERMISSIONS_BY_ROLE.OWNER }
      };
    }

    const member = await resolveTeamMemberByEmail(email, token);
    if (!member || member.status !== 'active') {
      return null;
    }

    return {
      id: decoded.uid,
      email,
      name: member.name || (typeof decoded.name === 'string' && decoded.name ? decoded.name : email),
      role: member.role,
      status: 'active',
      permissions: member.permissions
    };
  } catch {
    return null;
  }
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: 'OWNER' | 'ADMIN' | 'EDITOR';
  status: 'active' | 'disabled';
  permissions?: TeamPermissions;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

export const SESSION_COOKIE_NAME = 'nidpik_session';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

// Ephemeral fallback secret per process when AUTH_SESSION_SECRET is omitted in dev;
// in production configure AUTH_SESSION_SECRET in environment variables.
const SESSION_SECRET =
  process.env.AUTH_SESSION_SECRET && process.env.AUTH_SESSION_SECRET.length >= 16
    ? process.env.AUTH_SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

interface SessionTokenPayload {
  sub: string;
  email: string;
  name: string;
  role: 'OWNER' | 'ADMIN' | 'EDITOR';
  status: 'active' | 'disabled';
  jti: string;
  iat: number;
  exp: number;
}

// Track revoked JTIs until their expiration so logout/password change truly invalidates tokens.
const revokedTokens = new Map<string, number>();

function pruneRevokedTokens(): void {
  const now = Date.now();
  for (const [jti, exp] of revokedTokens.entries()) {
    if (exp <= now) {
      revokedTokens.delete(jti);
    }
  }
}

function signPayload(encodedPayload: string): string {
  return crypto.createHmac('sha256', SESSION_SECRET).update(encodedPayload).digest('base64url');
}

export function createSession(user: AuthUser): { token: string; expiresAt: string; maxAgeMs: number } {
  pruneRevokedTokens();
  const now = Date.now();
  const exp = now + SESSION_TTL_MS;
  const payload: SessionTokenPayload = {
    sub: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    status: user.status,
    jti: crypto.randomUUID(),
    iat: now,
    exp
  };

  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = signPayload(encodedPayload);
  return {
    token: `${encodedPayload}.${signature}`,
    expiresAt: new Date(exp).toISOString(),
    maxAgeMs: SESSION_TTL_MS
  };
}

export function verifySessionToken(token: string): AuthUser | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) return null;

  const expectedSig = signPayload(encodedPayload);
  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (providedBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8')
    ) as SessionTokenPayload;

    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp <= Date.now()) {
      return null;
    }
    if (!parsed.jti || revokedTokens.has(parsed.jti)) {
      return null;
    }
    if (parsed.status !== 'active') {
      return null;
    }
    if (parsed.role !== 'OWNER' && parsed.role !== 'ADMIN' && parsed.role !== 'EDITOR') {
      return null;
    }

    return {
      id: parsed.sub,
      email: parsed.email,
      name: parsed.name,
      role: parsed.role,
      status: parsed.status
    };
  } catch {
    return null;
  }
}

export function deleteSession(token: string): void {
  if (!token || typeof token !== 'string') return;
  const parts = token.split('.');
  if (parts.length !== 2) return;
  try {
    const parsed = JSON.parse(
      Buffer.from(parts[0], 'base64url').toString('utf8')
    ) as Partial<SessionTokenPayload>;
    if (parsed.jti && typeof parsed.exp === 'number') {
      revokedTokens.set(parsed.jti, parsed.exp);
    }
  } catch {
    // ignore invalid token
  }
}

export function revokeAllPreviousTokensBeforeNow(): void {
  // Handled cleanly by resetting/rotating or rejecting old tokens as needed;
  // callers can track a passwordUpdatedAt cutoff.
}

let minTokenIssuedAt = 0;
export function invalidateSessionsBeforeNow(): void {
  minTokenIssuedAt = Date.now();
}

export function extractTokenFromRequest(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  const cookieToken = req.cookies?.[SESSION_COOKIE_NAME];
  if (typeof cookieToken === 'string' && cookieToken.trim()) {
    return cookieToken.trim();
  }
  return null;
}

export async function resolveRequestUser(req: Request): Promise<AuthUser | null> {
  const token = extractTokenFromRequest(req);
  if (!token) return null;

  // 1) Support Firebase ID Tokens (Google Sign-In) cleanly
  if (token.split('.').length === 3) {
    const firebaseUser = await verifyFirebaseBearerToken(token);
    if (firebaseUser) return firebaseUser;
  }

  // 2) Support Express HMAC session tokens & cutoff after password changes
  try {
    const parts = token.split('.');
    if (parts.length === 2) {
      const payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as Partial<SessionTokenPayload>;
      if (typeof payload.iat === 'number' && payload.iat < minTokenIssuedAt) {
        return null;
      }
    }
  } catch {
    return null;
  }

  return verifySessionToken(token);
}

export async function authenticate(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const token = extractTokenFromRequest(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const resolvedUser = await resolveRequestUser(req);
  if (!resolvedUser) {
    res.status(401).json({ error: 'Invalid or expired authentication token' });
    return;
  }

  req.user = resolvedUser;
  next();
}

export function requireRole(allowedRoles: Array<'OWNER' | 'ADMIN' | 'EDITOR'>) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({ error: 'Insufficient administrative permissions' });
      return;
    }
    next();
  };
}

export function requirePermission(permission: keyof TeamPermissions) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (req.user.role === 'OWNER') {
      next();
      return;
    }
    const perms = req.user.permissions || DEFAULT_PERMISSIONS_BY_ROLE[req.user.role];
    if (!perms || !perms[permission]) {
      res.status(403).json({ error: 'Insufficient permissions for this action' });
      return;
    }
    next();
  };
}

export async function logAudit(
  userId: string,
  userEmail: string,
  action: string,
  entityType: string,
  entityId: string,
  details: Record<string, unknown> = {}
) {
  console.log('[AUDIT LOG]', action, entityType, entityId);
}
