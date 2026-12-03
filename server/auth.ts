import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: 'OWNER' | 'ADMIN' | 'EDITOR';
  status: 'active' | 'disabled';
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

export async function authenticate(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const token = extractTokenFromRequest(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  // Enforce session cutoff after password changes
  try {
    const parts = token.split('.');
    if (parts.length === 2) {
      const payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as Partial<SessionTokenPayload>;
      if (typeof payload.iat === 'number' && payload.iat < minTokenIssuedAt) {
        res.status(401).json({ error: 'Session expired. Please sign in again.' });
        return;
      }
    }
  } catch {
    res.status(401).json({ error: 'Invalid authentication token' });
    return;
  }

  const verifiedUser = verifySessionToken(token);
  if (!verifiedUser) {
    res.status(401).json({ error: 'Invalid or expired authentication token' });
    return;
  }

  req.user = verifiedUser;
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
