import { Router, Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import dns from 'dns/promises';
import net from 'net';
import multer from 'multer';
import { authenticate, AuthenticatedRequest, requireRole, logAudit } from '../auth';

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

adminRouter.get('/authors', async (_req: Request, res: Response) => {
  res.json([]);
});

adminRouter.post('/authors', authenticate, requireRole(['OWNER', 'ADMIN']), async (_req: Request, res: Response) => {
  res.status(501).json({ error: 'Managed via Firestore' });
});

adminRouter.put('/authors/:id', authenticate, requireRole(['OWNER', 'ADMIN']), async (_req: Request, res: Response) => {
  res.status(501).json({ error: 'Managed via Firestore' });
});

adminRouter.delete('/authors/:id', authenticate, requireRole(['OWNER', 'ADMIN']), async (_req: Request, res: Response) => {
  res.status(501).json({ error: 'Managed via Firestore' });
});

adminRouter.get('/users', authenticate, requireRole(['OWNER', 'ADMIN']), async (_req: Request, res: Response) => {
  res.json([]);
});

adminRouter.post('/users', authenticate, requireRole(['OWNER', 'ADMIN']), async (_req: Request, res: Response) => {
  res.status(501).json({ error: 'Managed via Firebase Auth' });
});

adminRouter.put('/users/:id/role', authenticate, requireRole(['OWNER']), async (_req: Request, res: Response) => {
  res.status(501).json({ error: 'Managed via Firebase Auth' });
});

adminRouter.put('/users/:id/status', authenticate, requireRole(['OWNER', 'ADMIN']), async (_req: Request, res: Response) => {
  res.status(501).json({ error: 'Managed via Firebase Auth' });
});

adminRouter.delete('/users/:id', authenticate, requireRole(['OWNER']), async (_req: Request, res: Response) => {
  res.status(501).json({ error: 'Managed via Firebase Auth' });
});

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
