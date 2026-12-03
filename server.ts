import express from 'express';
import path from 'path';
import fs from 'fs';
import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';

dotenv.config();

import { authRouter } from './server/routes/authRoutes';
import { productRouter } from './server/routes/productRoutes';
import { categoryRouter } from './server/routes/categoryRoutes';
import { contentRouter } from './server/routes/contentRoutes';
import { merchantRouter } from './server/routes/merchantRoutes';
import { mediaRouter } from './server/routes/mediaRoutes';
import { adminRouter } from './server/routes/adminRoutes';
import { publicRouter } from './server/routes/publicRoutes';
import { aiRouter } from './server/routes/aiRoutes';
import { authenticate } from './server/auth';

async function startServer() {
  const app = express();
  const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

  app.disable('x-powered-by');
  console.log('[NIDPIK] Database Mode: Firestore Only');

  // Middleware
  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true, limit: '5mb' }));
  app.use(cookieParser());

  // Security Headers for Production
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  // Static uploads directory
  const uploadsDir = path.resolve(process.cwd(), 'public', 'uploads');
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }
  app.use('/uploads', express.static(uploadsDir));

  // Public SEO routes
  app.use('/', publicRouter);

  // API endpoints
  app.use('/api/auth', authRouter);
  app.use('/api/products', productRouter);
  app.use('/api/categories', categoryRouter);
  app.use('/api', contentRouter);
  app.use('/api', merchantRouter);
  app.use('/api/media', mediaRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/public', publicRouter);
  app.use('/api/ai', aiRouter);

  app.post('/api/analytics/clicks', (_req, res) => {
    res.status(202).json({ accepted: true });
  });
  app.get('/api/analytics/clicks', authenticate, (_req, res) => {
    res.json({ total: 0, clicks: [] });
  });

  // Health check
  app.get('/api/health', async (_req, res) => {
    res.json({
      status: 'ok',
      service: 'nidpik-backend',
      database: 'Firestore',
      databaseConnected: true,
      time: new Date().toISOString()
    });
  });

  // Vite middleware in dev or static files in production
  if (process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve(process.cwd(), 'dist'))) {
    app.use(express.static(path.resolve(process.cwd(), 'dist')));
    app.get('*', (req, res) => {
      res.sendFile(path.resolve(process.cwd(), 'dist', 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[NIDPIK] Express server running at http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[NIDPIK] Failed to start server:', err);
  process.exit(1);
});
