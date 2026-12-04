import { Router, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import firebaseConfig from '../../firebase-applet-config.json';
import { articles as initialArticles, LEGACY_REMOVED_ARTICLE_IDS, SEED_ARTICLE_IDS } from '../../src/data/articles';
import { isArticleLive, getEffectiveArticleStatus, sortArticlesNewestFirst } from '../../src/utils/articleVisibility';
import {
  authenticate,
  AuthenticatedRequest,
  extractTokenFromRequest,
  logAudit,
  requirePermission,
  requireRole,
  resolveRequestUser
} from '../auth';

export const contentRouter = Router();

interface RuntimeArticleStore {
  articles: Record<string, any>;
  deletedIds: string[];
}

const RUNTIME_DIR = path.resolve(process.cwd(), '.data');
const RUNTIME_ARTICLES_PATH = path.resolve(RUNTIME_DIR, 'articles-runtime.json');

function ensureRuntimeDir(): void {
  if (!fs.existsSync(RUNTIME_DIR)) {
    fs.mkdirSync(RUNTIME_DIR, { recursive: true });
  }
}

export function readRuntimeArticleStore(): RuntimeArticleStore {
  try {
    if (fs.existsSync(RUNTIME_ARTICLES_PATH)) {
      const raw = fs.readFileSync(RUNTIME_ARTICLES_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Partial<RuntimeArticleStore>;
      return {
        articles: parsed?.articles && typeof parsed.articles === 'object' ? parsed.articles : {},
        deletedIds: Array.isArray(parsed?.deletedIds) ? parsed.deletedIds : []
      };
    }
  } catch {
    // Fallback cleanly if runtime file is corrupted or absent
  }
  return { articles: {}, deletedIds: [] };
}

function writeRuntimeArticleStore(store: RuntimeArticleStore): void {
  try {
    ensureRuntimeDir();
    fs.writeFileSync(RUNTIME_ARTICLES_PATH, JSON.stringify(store, null, 2), 'utf8');
  } catch (err) {
    console.warn('[ContentRoutes] Unable to write runtime store:', err);
  }
}

function decodeFirestoreValue(val: any): any {
  if (!val || typeof val !== 'object') return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('nullValue' in val) return null;
  if ('arrayValue' in val) {
    return (val.arrayValue?.values || []).map(decodeFirestoreValue).filter((v: any) => v !== undefined);
  }
  if ('mapValue' in val) {
    const out: Record<string, any> = {};
    const fields = val.mapValue?.fields || {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  return undefined;
}

function encodeFirestoreValue(value: any): any {
  if (value === null) return { nullValue: null };
  if (value === undefined) return undefined;
  if (typeof value === 'string') return { stringValue: value };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { integerValue: '0' };
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (Array.isArray(value)) {
    return {
      arrayValue: {
        values: value.map(encodeFirestoreValue).filter((v) => v !== undefined)
      }
    };
  }
  if (typeof value === 'object') {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      const encoded = encodeFirestoreValue(v);
      if (encoded !== undefined) {
        fields[k] = encoded;
      }
    }
    return { mapValue: { fields } };
  }
  return undefined;
}

function getFirestoreArticlesUrl(docId?: string): string {
  const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(firebaseConfig.firestoreDatabaseId)}/documents/articles`;
  return docId ? `${base}/${encodeURIComponent(docId)}` : `${base}?pageSize=200`;
}

function getFirebaseBearerIfPresent(req: Request): string | null {
  const token = extractTokenFromRequest(req);
  if (token && token.split('.').length === 3) {
    return token;
  }
  return null;
}

async function fetchFirestoreArticlesRest(bearerToken?: string | null): Promise<any[]> {
  try {
    const headers: Record<string, string> = {};
    if (bearerToken) {
      headers['Authorization'] = `Bearer ${bearerToken}`;
    }
    const res = await fetch(getFirestoreArticlesUrl(), {
      headers,
      signal: AbortSignal.timeout(4000)
    });
    if (!res.ok) return [];
    const json: any = await res.json();
    const docs = Array.isArray(json?.documents) ? json.documents : [];
    const list: any[] = [];
    for (const docItem of docs) {
      const fields = docItem?.fields;
      if (!fields) continue;
      const parsed: Record<string, any> = {};
      for (const [k, v] of Object.entries(fields)) {
        parsed[k] = decodeFirestoreValue(v);
      }
      const docId = String(docItem.name || '').split('/').pop() || parsed.id;
      if (docId) {
        list.push({ id: docId, ...parsed });
      }
    }
    return list;
  } catch {
    return [];
  }
}

async function writeArticleToFirestoreRest(article: Record<string, any>, bearerToken: string | null): Promise<boolean> {
  if (!bearerToken || !article?.id) return false;
  try {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(article)) {
      const encoded = encodeFirestoreValue(v);
      if (encoded !== undefined) {
        fields[k] = encoded;
      }
    }
    const res = await fetch(getFirestoreArticlesUrl(String(article.id)), {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${bearerToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ fields }),
      signal: AbortSignal.timeout(5000)
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function deleteArticleFromFirestoreRest(id: string, bearerToken: string | null): Promise<boolean> {
  if (!bearerToken || !id) return false;
  try {
    const res = await fetch(getFirestoreArticlesUrl(id), {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${bearerToken}` },
      signal: AbortSignal.timeout(4000)
    });
    return res.ok;
  } catch {
    return false;
  }
}

function normalizeStatus(raw: any): 'DRAFT' | 'PUBLISHED' | 'SCHEDULED' | 'ARCHIVED' {
  const s = String(raw || 'PUBLISHED').trim().toUpperCase();
  if (s === 'DRAFT' || s === 'SCHEDULED' || s === 'ARCHIVED') return s;
  return 'PUBLISHED';
}

function sanitizeArticlePayload(body: any, existing?: any, forcedId?: string): any {
  const title = String(body?.title ?? existing?.title ?? '').trim().slice(0, 300);
  const rawSlug = String(body?.slug ?? existing?.slug ?? title)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  const slug = (rawSlug || forcedId || `article-${Date.now()}`).slice(0, 200);
  const id = String(forcedId || body?.id || existing?.id || slug)
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 128) || `article_${Date.now()}`;

  const status = normalizeStatus(body?.status ?? existing?.status);
  const nowIso = new Date().toISOString();
  const todayStr = nowIso.split('T')[0];

  let scheduledAt: string | undefined;
  let scheduleBatchId: string | undefined;
  if (status === 'SCHEDULED') {
    const candidate = body?.scheduledAt ?? existing?.scheduledAt;
    if (typeof candidate === 'string' && !Number.isNaN(Date.parse(candidate))) {
      scheduledAt = new Date(candidate).toISOString();
    } else {
      const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
      tomorrow.setHours(9, 0, 0, 0);
      scheduledAt = tomorrow.toISOString();
    }
    const batch = body?.scheduleBatchId ?? existing?.scheduleBatchId;
    if (typeof batch === 'string' && batch.trim()) {
      scheduleBatchId = batch.trim().slice(0, 128);
    }
  }

  const publishedAt =
    status === 'SCHEDULED' && scheduledAt
      ? scheduledAt.split('T')[0]
      : String(body?.publishedAt || existing?.publishedAt || todayStr).slice(0, 64);

  const createdAt = String(body?.createdAt || existing?.createdAt || nowIso).slice(0, 64);
  const publishedTimestamp =
    typeof body?.publishedTimestamp === 'number' && Number.isFinite(body.publishedTimestamp)
      ? body.publishedTimestamp
      : (status === 'SCHEDULED' && scheduledAt
          ? Date.parse(scheduledAt)
          : (typeof existing?.publishedTimestamp === 'number' && existing?.status === 'PUBLISHED' && status === 'PUBLISHED'
              ? existing.publishedTimestamp
              : Date.now()));

  const sanitized: Record<string, any> = {
    ...(existing || {}),
    ...(body || {}),
    id,
    slug,
    title,
    status,
    publishedAt,
    createdAt,
    publishedTimestamp,
    updatedAt: todayStr
  };

  if (status === 'SCHEDULED' && scheduledAt) {
    sanitized.scheduledAt = scheduledAt;
    if (scheduleBatchId) {
      sanitized.scheduleBatchId = scheduleBatchId;
    } else {
      delete sanitized.scheduleBatchId;
    }
  } else {
    delete sanitized.scheduledAt;
    delete sanitized.scheduleBatchId;
  }

  return sanitized;
}

async function getMergedArticles(bearerToken?: string | null): Promise<{
  list: any[];
  store: RuntimeArticleStore;
}> {
  const store = readRuntimeArticleStore();
  const deletedSet = new Set<string>([...store.deletedIds, ...LEGACY_REMOVED_ARTICLE_IDS]);
  const merged = new Map<string, any>();

  for (const a of initialArticles) {
    if (!deletedSet.has(a.id)) {
      merged.set(a.id, a);
    }
  }

  const firestoreList = await fetchFirestoreArticlesRest(bearerToken);
  for (const a of firestoreList) {
    if (!a?.id || deletedSet.has(a.id)) continue;
    if (String(a.status || '').toUpperCase() === 'DELETED') {
      deletedSet.add(a.id);
      merged.delete(a.id);
      continue;
    }
    merged.set(a.id, a);
  }

  for (const [id, art] of Object.entries(store.articles)) {
    if (deletedSet.has(id) || !art) continue;
    if (String(art.status || '').toUpperCase() === 'DELETED') {
      deletedSet.add(id);
      merged.delete(id);
      continue;
    }
    const prev = merged.get(id);
    if (!prev || String(art.updatedAt || '') >= String(prev.updatedAt || '')) {
      merged.set(id, { ...prev, ...art, id });
    }
  }

  // Auto-promote any SCHEDULED article whose scheduledAt has arrived
  const nowMs = Date.now();
  let runtimeDirty = false;
  for (const [id, art] of merged.entries()) {
    if (
      String(art.status || '').toUpperCase() === 'SCHEDULED' &&
      art.scheduledAt &&
      !Number.isNaN(Date.parse(art.scheduledAt)) &&
      Date.parse(art.scheduledAt) <= nowMs
    ) {
      const promoted = {
        ...art,
        status: 'PUBLISHED',
        publishedAt: String(art.scheduledAt).split('T')[0] || new Date().toISOString().split('T')[0],
        updatedAt: new Date().toISOString().split('T')[0]
      };
      delete promoted.scheduledAt;
      delete promoted.scheduleBatchId;
      merged.set(id, promoted);
      store.articles[id] = promoted;
      runtimeDirty = true;
      if (bearerToken) {
        writeArticleToFirestoreRest(promoted, bearerToken).catch(() => {});
      }
    }
  }

  if (runtimeDirty) {
    writeRuntimeArticleStore(store);
  }

  const sorted = sortArticlesNewestFirst(
    Array.from(merged.values()).filter((a) => !deletedSet.has(a.id) && String(a?.status || '').toUpperCase() !== 'DELETED')
  );
  return { list: sorted, store };
}

// GET /api/articles (Public gets live-only articles; Authenticated Admin gets all including DRAFT & SCHEDULED)
contentRouter.get('/articles', async (req: Request, res: Response) => {
  try {
    const adminUser = await resolveRequestUser(req);
    const bearer = adminUser ? getFirebaseBearerIfPresent(req) : null;
    const { list } = await getMergedArticles(bearer);
    const requestedStatus = String(req.query.status || '').trim().toUpperCase();

    if (!adminUser) {
      const liveOnly = list.filter((a) => isArticleLive(a));
      res.json(liveOnly);
      return;
    }

    if (requestedStatus && requestedStatus !== 'ALL') {
      const filtered = list.filter((a) => getEffectiveArticleStatus(a) === requestedStatus);
      res.json(filtered);
      return;
    }

    res.json(list);
  } catch (err) {
    console.error('[ContentRoutes] GET /articles error:', err);
    res.json([]);
  }
});

// POST /api/articles/publish-due — promotes all scheduled posts whose publish time has passed
contentRouter.post(
  '/articles/publish-due',
  authenticate,
  requireRole(['OWNER', 'ADMIN', 'EDITOR']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const bearer = getFirebaseBearerIfPresent(req);
      const { list, store } = await getMergedArticles(bearer);
      const nowMs = Date.now();
      const promotedIds: string[] = [];

      for (const art of list) {
        if (
          String(art.status || '').toUpperCase() === 'SCHEDULED' &&
          art.scheduledAt &&
          Date.parse(art.scheduledAt) <= nowMs
        ) {
          promotedIds.push(art.id);
        }
      }

      res.json({
        success: true,
        promotedCount: promotedIds.length,
        promotedIds,
        totalArticles: Object.keys(store.articles).length
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to publish scheduled posts' });
    }
  }
);

// POST /api/articles/bulk-schedule — schedule N drafts/articles across consecutive days at the same daily time
contentRouter.post(
  '/articles/bulk-schedule',
  authenticate,
  requireRole(['OWNER', 'ADMIN', 'EDITOR']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const items = Array.isArray(req.body?.items) ? req.body.items : [];
      if (items.length === 0 || items.length > 60) {
        res.status(400).json({ error: 'Provide between 1 and 60 articles to schedule.' });
        return;
      }

      const scheduleBatchId =
        typeof req.body?.scheduleBatchId === 'string' && req.body.scheduleBatchId.trim()
          ? req.body.scheduleBatchId.trim().slice(0, 128)
          : `batch_${Date.now()}`;

      const bearer = getFirebaseBearerIfPresent(req);
      const { list, store } = await getMergedArticles(bearer);
      const byId = new Map<string, any>();
      list.forEach((a) => byId.set(a.id, a));

      const scheduledResults: any[] = [];
      const todayStr = new Date().toISOString().split('T')[0];

      for (const item of items) {
        const id = String(item?.id || '').trim();
        const rawScheduledAt = String(item?.scheduledAt || '').trim();
        if (!id || !rawScheduledAt || Number.isNaN(Date.parse(rawScheduledAt))) {
          res.status(400).json({ error: `Invalid schedule payload for article '${id || 'unknown'}'.` });
          return;
        }
        const existing = byId.get(id) || store.articles[id];
        if (!existing) {
          res.status(404).json({ error: `Article '${id}' not found.` });
          return;
        }

        const isoScheduled = new Date(rawScheduledAt).toISOString();
        const updated = {
          ...existing,
          id,
          status: 'SCHEDULED',
          scheduledAt: isoScheduled,
          scheduleBatchId,
          publishedAt: String(item?.publishedAt || isoScheduled.split('T')[0]),
          updatedAt: todayStr
        };

        store.articles[id] = updated;
        store.deletedIds = store.deletedIds.filter((d) => d !== id);
        scheduledResults.push(updated);

        if (bearer) {
          await writeArticleToFirestoreRest(updated, bearer);
        }
      }

      writeRuntimeArticleStore(store);
      await logAudit(req.user!.id, req.user!.email, 'ARTICLES_BULK_SCHEDULED', 'article', scheduleBatchId, {
        count: scheduledResults.length
      });

      res.json({
        success: true,
        scheduleBatchId,
        count: scheduledResults.length,
        articles: scheduledResults
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Bulk scheduling failed' });
    }
  }
);

contentRouter.get('/articles/:idOrSlug', async (req: Request, res: Response) => {
  try {
    const idOrSlug = String(req.params.idOrSlug || '').trim();
    const adminUser = await resolveRequestUser(req);
    const bearer = adminUser ? getFirebaseBearerIfPresent(req) : null;
    const { list } = await getMergedArticles(bearer);

    const found = list.find((a) => a.id === idOrSlug || a.slug === idOrSlug);
    if (!found) {
      res.status(404).json({ error: 'Article not found' });
      return;
    }
    if (!adminUser && !isArticleLive(found)) {
      res.status(404).json({ error: 'Article not found' });
      return;
    }

    res.json(found);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to fetch article' });
  }
});

contentRouter.post(
  '/articles',
  authenticate,
  requireRole(['OWNER', 'ADMIN', 'EDITOR']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      if (!req.body?.title || typeof req.body.title !== 'string' || !req.body.title.trim()) {
        res.status(400).json({ error: 'Article title is required.' });
        return;
      }

      const bearer = getFirebaseBearerIfPresent(req);
      const store = readRuntimeArticleStore();
      const sanitized = sanitizeArticlePayload(req.body);

      store.articles[sanitized.id] = sanitized;
      store.deletedIds = store.deletedIds.filter((d) => d !== sanitized.id);
      writeRuntimeArticleStore(store);

      if (bearer) {
        await writeArticleToFirestoreRest(sanitized, bearer);
      }

      await logAudit(req.user!.id, req.user!.email, 'ARTICLE_CREATED', 'article', sanitized.id, {
        status: sanitized.status
      });
      res.status(201).json(sanitized);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to create article' });
    }
  }
);

contentRouter.put(
  '/articles/:id',
  authenticate,
  requireRole(['OWNER', 'ADMIN', 'EDITOR']),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const targetId = String(req.params.id || '').replace(/[^a-zA-Z0-9_-]/g, '');
      if (!targetId) {
        res.status(400).json({ error: 'Invalid article ID.' });
        return;
      }

      const bearer = getFirebaseBearerIfPresent(req);
      const { list, store } = await getMergedArticles(bearer);
      const existing = list.find((a) => a.id === targetId || a.slug === targetId) || store.articles[targetId];
      const sanitized = sanitizeArticlePayload(req.body, existing, targetId);

      if (!sanitized.title) {
        res.status(400).json({ error: 'Article title is required.' });
        return;
      }

      store.articles[targetId] = sanitized;
      store.deletedIds = store.deletedIds.filter((d) => d !== targetId);
      writeRuntimeArticleStore(store);

      if (bearer) {
        await writeArticleToFirestoreRest(sanitized, bearer);
      }

      await logAudit(req.user!.id, req.user!.email, 'ARTICLE_UPDATED', 'article', targetId, {
        status: sanitized.status
      });
      res.json(sanitized);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to update article' });
    }
  }
);

contentRouter.delete(
  '/articles/:id',
  authenticate,
  requirePermission('deleteArticles'),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const targetId = String(req.params.id || '').replace(/[^a-zA-Z0-9_-]/g, '');
      if (!targetId) {
        res.status(400).json({ error: 'Invalid article ID.' });
        return;
      }

      const bearer = getFirebaseBearerIfPresent(req);
      const store = readRuntimeArticleStore();
      delete store.articles[targetId];
      if (!store.deletedIds.includes(targetId)) {
        store.deletedIds.push(targetId);
      }
      writeRuntimeArticleStore(store);

      if (bearer) {
        if (SEED_ARTICLE_IDS.includes(targetId)) {
          await writeArticleToFirestoreRest(
            {
              id: targetId,
              slug: targetId,
              title: targetId,
              status: 'DELETED',
              updatedAt: new Date().toISOString().split('T')[0]
            },
            bearer
          );
        } else {
          await deleteArticleFromFirestoreRest(targetId, bearer);
        }
      }

      await logAudit(req.user!.id, req.user!.email, 'ARTICLE_DELETED', 'article', targetId);
      res.json({ success: true, id: targetId });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to delete article' });
    }
  }
);

contentRouter.get('/guides', async (_req: Request, res: Response) => { res.json([]); });
contentRouter.get('/guides/:slug', async (_req: Request, res: Response) => { res.status(404).json({ error: 'Not implemented' }); });
contentRouter.post('/guides', authenticate, requireRole(['OWNER', 'ADMIN', 'EDITOR']), async (_req: Request, res: Response) => { res.status(501).json({ error: 'Not implemented' }); });
contentRouter.put('/guides/:id', authenticate, requireRole(['OWNER', 'ADMIN', 'EDITOR']), async (_req: Request, res: Response) => { res.status(501).json({ error: 'Not implemented' }); });
contentRouter.delete('/guides/:id', authenticate, requireRole(['OWNER', 'ADMIN']), async (_req: Request, res: Response) => { res.status(501).json({ error: 'Not implemented' }); });

contentRouter.get('/comparisons', async (_req: Request, res: Response) => { res.json([]); });
contentRouter.get('/comparisons/:slug', async (_req: Request, res: Response) => { res.status(404).json({ error: 'Not implemented' }); });
contentRouter.post('/comparisons', authenticate, requireRole(['OWNER', 'ADMIN', 'EDITOR']), async (_req: Request, res: Response) => { res.status(501).json({ error: 'Not implemented' }); });
contentRouter.put('/comparisons/:id', authenticate, requireRole(['OWNER', 'ADMIN', 'EDITOR']), async (_req: Request, res: Response) => { res.status(501).json({ error: 'Not implemented' }); });
contentRouter.delete('/comparisons/:id', authenticate, requireRole(['OWNER', 'ADMIN']), async (_req: Request, res: Response) => { res.status(501).json({ error: 'Not implemented' }); });

contentRouter.get('/reviews', async (_req: Request, res: Response) => { res.json([]); });
contentRouter.get('/reviews/:slug', async (_req: Request, res: Response) => { res.status(404).json({ error: 'Not implemented' }); });
contentRouter.post('/reviews', authenticate, requireRole(['OWNER', 'ADMIN', 'EDITOR']), async (_req: Request, res: Response) => { res.status(501).json({ error: 'Not implemented' }); });
contentRouter.put('/reviews/:id', authenticate, requireRole(['OWNER', 'ADMIN', 'EDITOR']), async (_req: Request, res: Response) => { res.status(501).json({ error: 'Not implemented' }); });
contentRouter.delete('/reviews/:id', authenticate, requireRole(['OWNER', 'ADMIN']), async (_req: Request, res: Response) => { res.status(501).json({ error: 'Not implemented' }); });

contentRouter.get('/problems', async (_req: Request, res: Response) => { res.json([]); });
contentRouter.get('/problems/:slug', async (_req: Request, res: Response) => { res.status(404).json({ error: 'Not implemented' }); });
contentRouter.post('/problems', authenticate, requireRole(['OWNER', 'ADMIN', 'EDITOR']), async (_req: Request, res: Response) => { res.status(501).json({ error: 'Not implemented' }); });
contentRouter.put('/problems/:id', authenticate, requireRole(['OWNER', 'ADMIN', 'EDITOR']), async (_req: Request, res: Response) => { res.status(501).json({ error: 'Not implemented' }); });
contentRouter.delete('/problems/:id', authenticate, requireRole(['OWNER', 'ADMIN']), async (_req: Request, res: Response) => { res.status(501).json({ error: 'Not implemented' }); });

export function formatArticleRow(row: any) { return row; }
export function formatGuideRow(row: any) { return row; }
export function formatComparisonRow(row: any) { return row; }
export function formatReviewRow(row: any) { return row; }
export function formatProblemRow(row: any) { return row; }
