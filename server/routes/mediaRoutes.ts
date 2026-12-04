import { Router, Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import multer from 'multer';
import { authenticate, AuthenticatedRequest, requireRole, logAudit } from '../auth';

export const mediaRouter = Router();

const MAX_MEDIA_BYTES = 10 * 1024 * 1024; // 10MB (supports 1920x1080 & 800x600 assets)
const ALLOWED_RASTER_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif'
};

const EXT_TO_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif'
};

const uploadMemory = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_MEDIA_BYTES },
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

function getUploadsDir(): string {
  const uploadDir = path.resolve(process.cwd(), 'public', 'uploads');
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }
  return uploadDir;
}

mediaRouter.get(
  '/',
  authenticate,
  requireRole(['OWNER', 'ADMIN', 'EDITOR']),
  async (req: Request, res: Response) => {
    try {
      const uploadDir = getUploadsDir();
      const search = String(req.query.search || '').trim().toLowerCase();
      const entries = fs.readdirSync(uploadDir, { withFileTypes: true });
      const files = entries
        .filter((entry) => entry.isFile())
        .map((entry) => {
          const ext = path.extname(entry.name).toLowerCase();
          if (!EXT_TO_MIME[ext]) return null;
          const fullPath = path.resolve(uploadDir, entry.name);
          if (!fullPath.startsWith(uploadDir + path.sep)) return null;
          const stats = fs.statSync(fullPath);
          return {
            id: entry.name,
            url: `/uploads/${entry.name}`,
            filename: entry.name,
            originalName: entry.name,
            mimeType: EXT_TO_MIME[ext],
            size: stats.size,
            sizeBytes: stats.size,
            createdAt: stats.mtime.toISOString(),
            source: 'server'
          };
        })
        .filter((item): item is NonNullable<typeof item> => Boolean(item))
        .filter((item) => !search || item.filename.toLowerCase().includes(search))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      res.json(files);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to load media files' });
    }
  }
);

mediaRouter.post(
  '/',
  authenticate,
  requireRole(['OWNER', 'ADMIN', 'EDITOR']),
  uploadMemory.single('file'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'Please select an image file to upload.' });
        return;
      }

      const ext = ALLOWED_RASTER_MIME[req.file.mimetype.toLowerCase()];
      if (!ext) {
        res.status(400).json({ error: 'Only PNG, JPG, WebP, or GIF image files are allowed.' });
        return;
      }

      if (!hasValidImageMagic(req.file.buffer, ext)) {
        res.status(400).json({ error: 'Uploaded file failed image signature verification.' });
        return;
      }

      const uploadDir = getUploadsDir();
      const baseName = path
        .basename(req.file.originalname, path.extname(req.file.originalname))
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .replace(/_+/g, '_')
        .slice(0, 48)
        .toLowerCase() || 'image';
      const filename = `${Date.now()}_${baseName}${ext}`;
      const targetPath = path.resolve(uploadDir, filename);

      if (!targetPath.startsWith(uploadDir + path.sep)) {
        res.status(400).json({ error: 'Invalid upload destination path.' });
        return;
      }

      fs.writeFileSync(targetPath, req.file.buffer);
      await logAudit(req.user!.id, req.user!.email, 'MEDIA_UPLOADED', 'media', filename);

      res.status(201).json({
        id: filename,
        url: `/uploads/${filename}`,
        filename,
        originalName: req.file.originalname,
        mimeType: req.file.mimetype.toLowerCase(),
        size: req.file.size,
        sizeBytes: req.file.size,
        createdAt: new Date().toISOString(),
        source: 'server'
      });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to upload image' });
    }
  }
);

mediaRouter.delete(
  '/:id',
  authenticate,
  requireRole(['OWNER', 'ADMIN', 'EDITOR']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const rawId = String(req.params.id || '');
      const safeName = path.basename(rawId).replace(/[^a-zA-Z0-9._-]/g, '');
      if (!safeName || safeName !== rawId) {
        res.status(400).json({ error: 'Invalid media identifier.' });
        return;
      }

      const uploadDir = getUploadsDir();
      const targetPath = path.resolve(uploadDir, safeName);
      if (!targetPath.startsWith(uploadDir + path.sep)) {
        res.status(400).json({ error: 'Invalid file path.' });
        return;
      }

      if (!fs.existsSync(targetPath)) {
        res.status(404).json({ error: 'Media file not found.' });
        return;
      }

      fs.unlinkSync(targetPath);
      await logAudit(req.user!.id, req.user!.email, 'MEDIA_DELETED', 'media', safeName);
      res.json({ success: true, id: safeName });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to delete media file' });
    }
  }
);
