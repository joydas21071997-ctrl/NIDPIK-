import { Router, Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import dns from 'dns/promises';
import net from 'net';
import multer from 'multer';
import {
  authenticate,
  AuthenticatedRequest,
  extractTokenFromRequest,
  requirePermission,
  requireRole,
  logAudit
} from '../auth';
import {
  deleteDocRest,
  emailToDocId,
  getMergedAuthors,
  getMergedTeamMembers,
  normalizePermissions,
  normalizeRole,
  readAuthorsRuntimeStore,
  readTeamRuntimeStore,
  ROOT_OWNER_EMAIL,
  writeAuthorsRuntimeStore,
  writeDocRest,
  writeTeamRuntimeStore,
  type AuthorRecord,
  type TeamMemberRecord
} from '../teamStore';

function getFirebaseBearer(req: Request): string | null {
  const token = extractTokenFromRequest(req);
  return token && token.split('.').length === 3 ? token : null;
}

export const adminRouter = Router();

const MAX_LOGO_BYTES = 5 * 1024 * 1024; // 5MB
const ALLOWED_RASTER_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif'
};

const uploadMemory = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_LOGO_BYTES },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_RASTER_MIME[file.mimetype.toLowerCase()]) {
      cb(null, true);
    } else {
      cb(new Error('Only PNG, JPG, WebP, or GIF image files are allowed.'));
    }
  }
});

function hasValidImageMagic(buffer: Buffer, ext: string): boolean {
  if (buffer.length < 12) return false;
  if (ext === '.png') {
    return buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
  }
  if (ext === '.jpg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (ext === '.gif') {
    const header = buffer.subarray(0, 6).toString('ascii');
    return header === 'GIF87a' || header === 'GIF89a';
  }
  if (ext === '.webp') {
    return (
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

function isPrivateOrDisallowedIp(ip: string): boolean {
  if (!net.isIP(ip)) return true;
  if (ip === '::1' || ip === '::') return true;

  const lower = ip.toLowerCase();
  if (lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) {
    return true;
  }
  if (lower.startsWith('::ffff:')) {
    return isPrivateOrDisallowedIp(lower.slice(7));
  }

  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  return false;
}

async function validateSafeRemoteImageUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid image URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS image URLs are allowed.');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('Local or internal hostnames are not permitted.');
  }

  if (net.isIP(hostname)) {
    if (isPrivateOrDisallowedIp(hostname)) {
      throw new Error('Private or reserved IP addresses are not permitted.');
    }
    return parsed;
  }

  const resolved = await dns.lookup(hostname, { all: true });
  if (!resolved.length || resolved.some((entry) => isPrivateOrDisallowedIp(entry.address))) {
    throw new Error('Image host resolved to a restricted network address.');
  }

  return parsed;
}

function saveLogoBufferSafely(buffer: Buffer, ext: string): string {
  if (!hasValidImageMagic(buffer, ext)) {
    throw new Error('Uploaded file failed image signature verification.');
  }
  const uploadDir = path.resolve(process.cwd(), 'public', 'uploads');
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }
  const filename = `nidpik_official_logo_${Date.now()}${ext}`;
  const targetPath = path.resolve(uploadDir, filename);
  if (!targetPath.startsWith(uploadDir + path.sep)) {
    throw new Error('Invalid upload path.');
  }
  fs.writeFileSync(targetPath, buffer);
  return `/uploads/${filename}`;
}

const runtimeSettings: Record<string, Record<string, unknown>> = {};

adminRouter.get('/summary', authenticate, async (_req: Request, res: Response) => {
  res.json({
    products: { total: 0, published: 0, draft: 0, archived: 0 },
    counts: {},
    recentProducts: [],
    recentAudits: [],
    popularClicked: []
  });
});

adminRouter.get('/authors', async (req: Request, res: Response) => {
  try {
    const bearer = getFirebaseBearer(req);
    const list = await getMergedAuthors(bearer);
    res.json(list);
  } catch {
    res.json([]);
  }
});

adminRouter.post(
  '/authors',
  authenticate,
  requirePermission('manageAuthors'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const name = String(req.body?.name || '').trim().slice(0, 120);
      if (!name) {
        res.status(400).json({ error: 'Author name is required.' });
        return;
      }

      const rawId = String(req.body?.id || name)
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 128);
      const id = rawId || `author_${Date.now()}`;
      const nowIso = new Date().toISOString();

      const author: AuthorRecord = {
        id,
        name,
        role: String(req.body?.role || 'Editorial Contributor').trim().slice(0, 120),
        avatar: typeof req.body?.avatar === 'string' ? req.body.avatar.trim().slice(0, 1000000) : '',
        bio: typeof req.body?.bio === 'string' ? req.body.bio.trim().slice(0, 1000) : '',
        status: 'ACTIVE',
        createdAt: nowIso,
        updatedAt: nowIso
      };

      const store = readAuthorsRuntimeStore();
      store.authors[id] = author;
      store.deletedIds = store.deletedIds.filter((d) => d !== id);
      writeAuthorsRuntimeStore(store);

      const bearer = getFirebaseBearer(req);
      if (bearer) {
        await writeDocRest('authors', id, author, bearer);
      }

      await logAudit(req.user!.id, req.user!.email, 'AUTHOR_CREATED', 'author', id);
      res.status(201).json(author);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to add author' });
    }
  }
);

adminRouter.put(
  '/authors/:id',
  authenticate,
  requirePermission('manageAuthors'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const targetId = String(req.params.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
      if (!targetId) {
        res.status(400).json({ error: 'Invalid author ID.' });
        return;
      }

      const name = String(req.body?.name || '').trim().slice(0, 120);
      if (!name) {
        res.status(400).json({ error: 'Author name is required.' });
        return;
      }

      const store = readAuthorsRuntimeStore();
      const prev = store.authors[targetId];
      const nowIso = new Date().toISOString();

      const updated: AuthorRecord = {
        id: targetId,
        name,
        role: String(req.body?.role ?? prev?.role ?? 'Editorial Contributor').trim().slice(0, 120),
        avatar: typeof req.body?.avatar === 'string' ? req.body.avatar.trim().slice(0, 1000000) : (prev?.avatar || ''),
        bio: typeof req.body?.bio === 'string' ? req.body.bio.trim().slice(0, 1000) : (prev?.bio || ''),
        status: 'ACTIVE',
        createdAt: prev?.createdAt || nowIso,
        updatedAt: nowIso
      };

      store.authors[targetId] = updated;
      store.deletedIds = store.deletedIds.filter((d) => d !== targetId);
      writeAuthorsRuntimeStore(store);

      const bearer = getFirebaseBearer(req);
      if (bearer) {
        await writeDocRest('authors', targetId, updated, bearer);
      }

      await logAudit(req.user!.id, req.user!.email, 'AUTHOR_UPDATED', 'author', targetId);
      res.json(updated);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to update author' });
    }
  }
);

adminRouter.delete(
  '/authors/:id',
  authenticate,
  requirePermission('manageAuthors'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const targetId = String(req.params.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
      if (!targetId) {
        res.status(400).json({ error: 'Invalid author ID.' });
        return;
      }

      const store = readAuthorsRuntimeStore();
      const prevName = store.authors[targetId]?.name || targetId;
      delete store.authors[targetId];
      if (!store.deletedIds.includes(targetId)) {
        store.deletedIds.push(targetId);
      }
      writeAuthorsRuntimeStore(store);

      const bearer = getFirebaseBearer(req);
      if (bearer) {
        // Persist a DELETED tombstone so bundled seed IDs stay deleted across devices
        await writeDocRest(
          'authors',
          targetId,
          {
            id: targetId,
            name: prevName.slice(0, 120),
            status: 'DELETED',
            updatedAt: new Date().toISOString()
          },
          bearer
        );
      }

      await logAudit(req.user!.id, req.user!.email, 'AUTHOR_DELETED', 'author', targetId);
      res.json({ success: true, id: targetId });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to delete author' });
    }
  }
);

adminRouter.get(
  '/users',
  authenticate,
  requirePermission('manageTeam'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const bearer = getFirebaseBearer(req);
      const list = await getMergedTeamMembers(bearer);
      res.json(list);
    } catch {
      res.json([]);
    }
  }
);

adminRouter.post(
  '/users',
  authenticate,
  requirePermission('manageTeam'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const rawEmail = String(req.body?.email || '').trim().toLowerCase();
      const name = String(req.body?.name || '').trim().slice(0, 100);
      if (!rawEmail || rawEmail.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
        res.status(400).json({ error: 'Valid Google/email address is required.' });
        return;
      }
      if (!name) {
        res.status(400).json({ error: 'Name is required.' });
        return;
      }
      if (rawEmail === ROOT_OWNER_EMAIL) {
        res.status(400).json({ error: 'Primary owner account already has permanent full access.' });
        return;
      }

      const id = emailToDocId(rawEmail);
      const role = normalizeRole(req.body?.role);
      const permissions = normalizePermissions(role, req.body?.permissions);
      const nowIso = new Date().toISOString();

      const member: TeamMemberRecord = {
        id,
        email: rawEmail,
        name,
        role,
        status: req.body?.status === 'disabled' ? 'disabled' : 'active',
        permissions,
        addedBy: req.user!.email,
        createdAt: nowIso,
        updatedAt: nowIso,
        lastLogin: null
      };

      const store = readTeamRuntimeStore();
      store.members[id] = member;
      store.deletedIds = store.deletedIds.filter((d) => d !== id);
      writeTeamRuntimeStore(store);

      const bearer = getFirebaseBearer(req);
      if (bearer) {
        await writeDocRest('team_members', id, member, bearer);
      }

      await logAudit(req.user!.id, req.user!.email, 'TEAM_MEMBER_ADDED', 'team_member', id, { role });
      res.status(201).json(member);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to add team member' });
    }
  }
);

adminRouter.put(
  '/users/:id',
  authenticate,
  requirePermission('manageTeam'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const targetId = String(req.params.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
      if (!targetId) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }

      const bearer = getFirebaseBearer(req);
      const existingList = await getMergedTeamMembers(bearer);
      const existing = existingList.find((m) => m.id === targetId);
      if (!existing) {
        res.status(404).json({ error: 'Team member not found.' });
        return;
      }
      if (existing.email.toLowerCase() === ROOT_OWNER_EMAIL) {
        res.status(403).json({ error: 'Primary Owner role and permissions cannot be modified.' });
        return;
      }

      const nextRole = req.body?.role ? normalizeRole(req.body.role) : existing.role;
      const nextStatus = req.body?.status === 'disabled' ? 'disabled' : req.body?.status === 'active' ? 'active' : existing.status;
      const nextPermissions = normalizePermissions(nextRole, req.body?.permissions || existing.permissions);
      const nextName = typeof req.body?.name === 'string' && req.body.name.trim()
        ? req.body.name.trim().slice(0, 100)
        : existing.name;

      const updated: TeamMemberRecord = {
        ...existing,
        id: targetId,
        name: nextName,
        role: nextRole,
        status: nextStatus,
        permissions: nextPermissions,
        updatedAt: new Date().toISOString()
      };

      const store = readTeamRuntimeStore();
      store.members[targetId] = updated;
      store.deletedIds = store.deletedIds.filter((d) => d !== targetId);
      writeTeamRuntimeStore(store);

      if (bearer) {
        await writeDocRest('team_members', targetId, updated, bearer);
      }

      await logAudit(req.user!.id, req.user!.email, 'TEAM_MEMBER_UPDATED', 'team_member', targetId, { role: nextRole, status: nextStatus });
      res.json(updated);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to update team member' });
    }
  }
);

adminRouter.put(
  '/users/:id/role',
  authenticate,
  requirePermission('manageTeam'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const targetId = String(req.params.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
      const bearer = getFirebaseBearer(req);
      const existingList = await getMergedTeamMembers(bearer);
      const existing = existingList.find((m) => m.id === targetId);
      if (!existing) {
        res.status(404).json({ error: 'Team member not found.' });
        return;
      }
      if (existing.email.toLowerCase() === ROOT_OWNER_EMAIL) {
        res.status(403).json({ error: 'Primary Owner role cannot be changed.' });
        return;
      }

      const nextRole = normalizeRole(req.body?.role);
      const updated: TeamMemberRecord = {
        ...existing,
        role: nextRole,
        permissions: normalizePermissions(nextRole, req.body?.permissions),
        updatedAt: new Date().toISOString()
      };

      const store = readTeamRuntimeStore();
      store.members[targetId] = updated;
      writeTeamRuntimeStore(store);

      if (bearer) {
        await writeDocRest('team_members', targetId, updated, bearer);
      }

      await logAudit(req.user!.id, req.user!.email, 'TEAM_ROLE_UPDATED', 'team_member', targetId, { role: nextRole });
      res.json(updated);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to update role' });
    }
  }
);

adminRouter.put(
  '/users/:id/status',
  authenticate,
  requirePermission('manageTeam'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const targetId = String(req.params.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
      const bearer = getFirebaseBearer(req);
      const existingList = await getMergedTeamMembers(bearer);
      const existing = existingList.find((m) => m.id === targetId);
      if (!existing) {
        res.status(404).json({ error: 'Team member not found.' });
        return;
      }
      if (existing.email.toLowerCase() === ROOT_OWNER_EMAIL) {
        res.status(403).json({ error: 'Primary Owner cannot be disabled.' });
        return;
      }

      const nextStatus = req.body?.status === 'disabled' ? 'disabled' : 'active';
      const updated: TeamMemberRecord = {
        ...existing,
        status: nextStatus,
        updatedAt: new Date().toISOString()
      };

      const store = readTeamRuntimeStore();
      store.members[targetId] = updated;
      writeTeamRuntimeStore(store);

      if (bearer) {
        await writeDocRest('team_members', targetId, updated, bearer);
      }

      await logAudit(req.user!.id, req.user!.email, 'TEAM_STATUS_UPDATED', 'team_member', targetId, { status: nextStatus });
      res.json(updated);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to update status' });
    }
  }
);

adminRouter.delete(
  '/users/:id',
  authenticate,
  requirePermission('manageTeam'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const targetId = String(req.params.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
      if (!targetId) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }
      if (targetId === emailToDocId(ROOT_OWNER_EMAIL)) {
        res.status(403).json({ error: 'Primary Owner account cannot be deleted.' });
        return;
      }

      const store = readTeamRuntimeStore();
      delete store.members[targetId];
      if (!store.deletedIds.includes(targetId)) {
        store.deletedIds.push(targetId);
      }
      writeTeamRuntimeStore(store);

      const bearer = getFirebaseBearer(req);
      if (bearer) {
        await deleteDocRest('team_members', targetId, bearer);
      }

      await logAudit(req.user!.id, req.user!.email, 'TEAM_MEMBER_DELETED', 'team_member', targetId);
      res.json({ success: true, id: targetId });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to delete team member' });
    }
  }
);

adminRouter.get('/settings', authenticate, requireRole(['OWNER', 'ADMIN']), async (_req: Request, res: Response) => {
  res.json(runtimeSettings);
});

adminRouter.put('/settings/:key', authenticate, requireRole(['OWNER', 'ADMIN']), async (req: AuthenticatedRequest, res: Response) => {
  const key = String(req.params.key || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!key || !req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    res.status(400).json({ error: 'Invalid settings payload' });
    return;
  }
  runtimeSettings[key] = { ...req.body };
  await logAudit(req.user!.id, req.user!.email, 'SETTINGS_UPDATED', 'settings', key);
  res.json({ success: true, [key]: runtimeSettings[key] });
});

adminRouter.post(
  '/upload-logo',
  authenticate,
  requireRole(['OWNER', 'ADMIN']),
  uploadMemory.single('file'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      let logoUrl = '';
      const resetDefault = req.body?.resetDefault === 'true' || req.body?.resetDefault === true;

      if (resetDefault) {
        logoUrl = '/logo.svg';
      } else if (req.file) {
        const ext = ALLOWED_RASTER_MIME[req.file.mimetype.toLowerCase()];
        if (!ext) {
          res.status(400).json({ error: 'Unsupported image format. Please use PNG, JPG, WebP, or GIF.' });
          return;
        }
        logoUrl = saveLogoBufferSafely(req.file.buffer, ext);
      } else if (typeof req.body?.dataUrl === 'string') {
        const match = req.body.dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/i);
        if (!match) {
          res.status(400).json({ error: 'Invalid base64 image format. Only PNG, JPG, WebP, and GIF are permitted.' });
          return;
        }
        const ext = ALLOWED_RASTER_MIME[match[1].toLowerCase()];
        const buffer = Buffer.from(match[2], 'base64');
        if (buffer.length > MAX_LOGO_BYTES) {
          res.status(400).json({ error: 'Image size exceeds 5MB limit.' });
          return;
        }
        logoUrl = saveLogoBufferSafely(buffer, ext);
      } else if (typeof req.body?.logoUrl === 'string') {
        const safeRemoteUrl = await validateSafeRemoteImageUrl(req.body.logoUrl.trim());
        const fetchRes = await fetch(safeRemoteUrl.toString(), {
          redirect: 'error',
          signal: AbortSignal.timeout(5000)
        });
        if (!fetchRes.ok) {
          res.status(400).json({ error: 'Could not download remote logo image.' });
          return;
        }
        const contentType = (fetchRes.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        const ext = ALLOWED_RASTER_MIME[contentType];
        if (!ext) {
          res.status(400).json({ error: 'Remote URL did not return a supported PNG, JPG, WebP, or GIF image.' });
          return;
        }
        const buffer = Buffer.from(await fetchRes.arrayBuffer());
        if (buffer.length > MAX_LOGO_BYTES) {
          res.status(400).json({ error: 'Remote image exceeds 5MB limit.' });
          return;
        }
        logoUrl = saveLogoBufferSafely(buffer, ext);
      }

      if (!logoUrl) {
        res.status(400).json({ error: 'Please provide an image file or a valid HTTPS image URL.' });
        return;
      }

      runtimeSettings.general = {
        ...(runtimeSettings.general || {}),
        logoUrl
      };
      await logAudit(req.user!.id, req.user!.email, 'LOGO_UPDATED', 'settings', 'general');

      res.json({
        success: true,
        logoUrl,
        settings: runtimeSettings.general
      });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to update logo' });
    }
  }
);

adminRouter.get('/audit-logs', authenticate, requireRole(['OWNER', 'ADMIN']), async (_req: Request, res: Response) => {
  res.json([]);
});

adminRouter.get('/subscribers', authenticate, requireRole(['OWNER', 'ADMIN']), async (_req: Request, res: Response) => {
  res.json({ total: 0, active: 0, subscribers: [] });
});

adminRouter.delete('/subscribers/:id', authenticate, requireRole(['OWNER', 'ADMIN']), async (_req: Request, res: Response) => {
  res.status(501).json({ error: 'Managed via Firestore' });
});
