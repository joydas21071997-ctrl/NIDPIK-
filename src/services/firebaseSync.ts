import { db, storage, auth } from '../firebase/config';
import { collection, doc, setDoc, getDocs, getDoc, deleteDoc } from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL, deleteObject } from 'firebase/storage';
import { products as initialProducts } from '../data/products';
import { articles as initialArticles, SEED_ARTICLE_IDS, LEGACY_REMOVED_ARTICLE_IDS } from '../data/articles';
import { categories as initialCategories } from '../data/categories';
import { buyingGuides as initialGuides } from '../data/buyingGuides';
import { Product, Article, Category, Author, TeamMember, TeamPermissions, TeamRole } from '../types';

export const ROOT_OWNER_EMAIL = 'joydas.21071997@gmail.com';

export const DEFAULT_PERMISSIONS_BY_ROLE: Record<TeamRole, TeamPermissions> = {
  OWNER: {
    manageArticles: true,
    deleteArticles: true,
    manageMedia: true,
    manageCategories: true,
    manageAuthors: true,
    viewAnalytics: true,
    manageSettings: true,
    manageTeam: true,
  },
  ADMIN: {
    manageArticles: true,
    deleteArticles: true,
    manageMedia: true,
    manageCategories: true,
    manageAuthors: true,
    viewAnalytics: true,
    manageSettings: true,
    manageTeam: false,
  },
  EDITOR: {
    manageArticles: true,
    deleteArticles: false,
    manageMedia: true,
    manageCategories: true,
    manageAuthors: true,
    viewAnalytics: false,
    manageSettings: false,
    manageTeam: false,
  },
};

export function emailToDocId(email: string): string {
  return email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_').slice(0, 128);
}

export function normalizePermissions(role: TeamRole, raw?: Partial<TeamPermissions> | null): TeamPermissions {
  const base = DEFAULT_PERMISSIONS_BY_ROLE[role];
  if (!raw || typeof raw !== 'object') return { ...base };
  return {
    manageArticles: typeof raw.manageArticles === 'boolean' ? raw.manageArticles : base.manageArticles,
    deleteArticles: typeof raw.deleteArticles === 'boolean' ? raw.deleteArticles : base.deleteArticles,
    manageMedia: typeof raw.manageMedia === 'boolean' ? raw.manageMedia : base.manageMedia,
    manageCategories: typeof raw.manageCategories === 'boolean' ? raw.manageCategories : base.manageCategories,
    manageAuthors: typeof raw.manageAuthors === 'boolean' ? raw.manageAuthors : base.manageAuthors,
    viewAnalytics: typeof raw.viewAnalytics === 'boolean' ? raw.viewAnalytics : base.viewAnalytics,
    manageSettings: typeof raw.manageSettings === 'boolean' ? raw.manageSettings : base.manageSettings,
    manageTeam: role === 'OWNER' ? true : (typeof raw.manageTeam === 'boolean' ? raw.manageTeam : base.manageTeam),
  };
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: Array<{
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function formatFirestoreErrorForUser(err: unknown, fallbackMessage: string): string {
  const raw = err instanceof Error ? err.message : String(err || fallbackMessage);
  try {
    const parsed = JSON.parse(raw) as Partial<FirestoreErrorInfo>;
    if (parsed && typeof parsed.error === 'string') {
      const lower = parsed.error.toLowerCase();
      if (lower.includes('permission') || lower.includes('insufficient')) {
        if (!parsed.authInfo?.userId) {
          return 'Firebase Cloud কানেক্ট করা নেই। উপরে "Connect Firebase Cloud (Google)" বাটনে ক্লিক করে Google দিয়ে সাইন ইন করুন, তারপর আবার Save Draft / Publish দিন।';
        }
        if (!parsed.authInfo?.emailVerified) {
          return 'আপনার ইমেইল ভেরিফাইড নয় বা অ্যাডমিন অনুমতি নেই। অনুগ্রহ করে অনুমোদিত Google অ্যাকাউন্ট দিয়ে কানেক্ট করুন।';
        }
        return 'Firebase Firestore অনুমতি পাওয়া যায়নি (Missing or insufficient permissions)। অনুগ্রহ করে পোস্টের Title, Slug এবং অনুমোদিত Google অ্যাডমিন লগইন চেক করুন।';
      }
      return parsed.error;
    }
  } catch {
    // Not structured JSON error
  }
  const lowerRaw = raw.toLowerCase();
  if (lowerRaw.includes('permission') || lowerRaw.includes('insufficient')) {
    if (!auth.currentUser) {
      return 'Firebase Cloud কানেক্ট করা নেই। উপরে "Connect Firebase Cloud (Google)" বাটনে ক্লিক করে Google দিয়ে সাইন ইন করুন, তারপর আবার Save Draft / Publish দিন।';
    }
    return 'Firebase Firestore অনুমতি পাওয়া যায়নি। অনুগ্রহ করে Title ও Slug পূরণ করে অনুমোদিত Google অ্যাডমিন অ্যাকাউন্ট দিয়ে কানেক্ট করুন।';
  }
  return raw || fallbackMessage;
}

const ALLOWED_UPLOAD_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_DATA_URL_CHARS = 850_000;

async function getImageDimensions(file: File): Promise<{ width?: number; height?: number }> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const dims = {
        width: img.naturalWidth > 0 ? img.naturalWidth : undefined,
        height: img.naturalHeight > 0 ? img.naturalHeight : undefined
      };
      URL.revokeObjectURL(objectUrl);
      resolve(dims);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve({});
    };
    img.src = objectUrl;
  });
}

async function fileToCompactDataUrl(file: File): Promise<string> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  if (rawDataUrl.length <= MAX_DATA_URL_CHARS || file.type.toLowerCase() === 'image/gif') {
    return rawDataUrl;
  }

  // Compress/resize larger raster images via canvas while preserving up to 1920px width for 1920x1080 thumbnails
  return new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1920;
      let width = img.naturalWidth || 1920;
      let height = img.naturalHeight || 1080;
      if (width > maxDim || height > maxDim) {
        const scale = Math.min(maxDim / width, maxDim / height);
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(rawDataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);

      let quality = 0.84;
      let result = canvas.toDataURL('image/webp', quality);
      if (!result.startsWith('data:image/webp')) {
        result = canvas.toDataURL('image/jpeg', quality);
      }
      while (result.length > MAX_DATA_URL_CHARS && quality > 0.35) {
        quality -= 0.12;
        result = canvas.toDataURL('image/jpeg', quality);
      }
      resolve(result);
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}

export interface MediaRecord {
  id: string;
  url: string;
  filename: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  storagePath?: string;
  createdAt: string;
}

const EXT_TO_UPLOAD_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif'
};

function resolveImageMimeType(file: File): string {
  const direct = (file.type || '').toLowerCase();
  if (ALLOWED_UPLOAD_TYPES.has(direct)) return direct;
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  return EXT_TO_UPLOAD_MIME[ext] || direct;
}

/**
 * Uploads a local image file to Firebase Storage (with compact Data URL fallback)
 * and saves validated metadata in Cloud Firestore `media`.
 */
export async function uploadMediaToCloud(
  file: File,
  folder: 'uploads' | 'articles' | 'products' | 'categories' | 'logos' = 'uploads'
): Promise<MediaRecord> {
  const mimeType = resolveImageMimeType(file);
  if (!ALLOWED_UPLOAD_TYPES.has(mimeType)) {
    throw new Error('Only PNG, JPG, WebP, or GIF image files are allowed.');
  }
  if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
    throw new Error('Image size must be between 1 byte and 10MB.');
  }

  if (!auth.currentUser) {
    throw new Error('Firebase Cloud কানেক্ট করা নেই। অনুগ্রহ করে প্রথমে "Connect Firebase Cloud (Google)" দিয়ে সাইন ইন করুন।');
  }

  const cleanName = (file.name.replace(/[^a-zA-Z0-9.-]/g, '_').toLowerCase() || 'image.png').slice(-200);
  const timestamp = Date.now();
  const mediaId = `media_${timestamp}_${Math.random().toString(36).slice(2, 7)}`;
  const storageObjectPath = `${folder}/${timestamp}_${cleanName}`;
  const dimensions = await getImageDimensions(file);
  let downloadUrl = '';
  let uploadedToStorage = false;

  // 1. Try Firebase Cloud Storage (`uploads/` / `articles/` folder)
  try {
    const storageRef = ref(storage, storageObjectPath);
    const uploadResult = await uploadBytes(storageRef, file, {
      contentType: mimeType,
    });
    downloadUrl = await getDownloadURL(uploadResult.ref);
    uploadedToStorage = true;
  } catch (storageError: any) {
    console.warn('[Firebase Storage] Fallback to Firestore Cloud media record:', storageError?.code || storageError?.message);
    downloadUrl = await fileToCompactDataUrl(file);
  }

  const mediaRecord: MediaRecord = {
    id: mediaId,
    url: downloadUrl,
    filename: cleanName,
    originalName: file.name.slice(0, 255),
    mimeType,
    sizeBytes: file.size,
    ...(dimensions.width && dimensions.width <= 10000 ? { width: dimensions.width } : {}),
    ...(dimensions.height && dimensions.height <= 10000 ? { height: dimensions.height } : {}),
    ...(uploadedToStorage ? { storagePath: storageObjectPath } : {}),
    createdAt: new Date().toISOString(),
  };

  // 2. Persist media metadata record to Cloud Firestore
  try {
    await setDoc(doc(db, 'media', mediaId), mediaRecord);
  } catch (firestoreError) {
    handleFirestoreError(firestoreError, OperationType.WRITE, `media/${mediaId}`);
  }

  return mediaRecord;
}

/**
 * Prioritizes Firebase Cloud Storage (`uploads/` or `articles/` folder) when Firebase Auth is active,
 * falling back cleanly to Express server `/api/media` or compact Firestore Data URL when needed.
 */
export async function uploadMediaWithFallback(
  file: File,
  folder: 'uploads' | 'articles' | 'products' | 'categories' | 'logos' = 'uploads',
  serverUploadFn?: (file: File) => Promise<any>
): Promise<MediaRecord & { source: 'cloud' | 'server' }> {
  const mimeType = resolveImageMimeType(file);
  if (!ALLOWED_UPLOAD_TYPES.has(mimeType)) {
    throw new Error('Only PNG, JPG, WebP, or GIF image files are allowed.');
  }
  if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
    throw new Error('Image size must be between 1 byte and 10MB.');
  }

  const cleanName = (file.name.replace(/[^a-zA-Z0-9.-]/g, '_').toLowerCase() || 'image.png').slice(-200);
  const timestamp = Date.now();
  const mediaId = `media_${timestamp}_${Math.random().toString(36).slice(2, 7)}`;
  const storageObjectPath = `${folder}/${timestamp}_${cleanName}`;
  const dimensions = await getImageDimensions(file);

  // 1) Try Firebase Cloud Storage directly if Firebase Auth is connected
  if (auth.currentUser) {
    try {
      const storageRef = ref(storage, storageObjectPath);
      const uploadResult = await uploadBytes(storageRef, file, {
        contentType: mimeType,
      });
      const downloadUrl = await getDownloadURL(uploadResult.ref);
      const mediaRecord: MediaRecord = {
        id: mediaId,
        url: downloadUrl,
        filename: cleanName,
        originalName: file.name.slice(0, 255),
        mimeType,
        sizeBytes: file.size,
        ...(dimensions.width && dimensions.width <= 10000 ? { width: dimensions.width } : {}),
        ...(dimensions.height && dimensions.height <= 10000 ? { height: dimensions.height } : {}),
        storagePath: storageObjectPath,
        createdAt: new Date().toISOString(),
      };
      try {
        await setDoc(doc(db, 'media', mediaId), mediaRecord);
      } catch (firestoreError) {
        handleFirestoreError(firestoreError, OperationType.WRITE, `media/${mediaId}`);
      }
      return { ...mediaRecord, source: 'cloud' };
    } catch (storageErr: any) {
      console.warn('[Firebase Storage] Upload fallback triggered:', storageErr?.code || storageErr?.message);
    }
  }

  // 2) Try Express local/disk media endpoint if available
  if (serverUploadFn) {
    try {
      const serverRes = await serverUploadFn(file);
      if (serverRes && typeof serverRes.url === 'string' && serverRes.url) {
        return {
          id: String(serverRes.id || mediaId),
          url: serverRes.url,
          filename: String(serverRes.filename || cleanName),
          originalName: String(serverRes.originalName || file.name).slice(0, 255),
          mimeType: String(serverRes.mimeType || mimeType),
          sizeBytes: Number(serverRes.sizeBytes || serverRes.size || file.size),
          ...(dimensions.width && dimensions.width <= 10000 ? { width: dimensions.width } : {}),
          ...(dimensions.height && dimensions.height <= 10000 ? { height: dimensions.height } : {}),
          createdAt: String(serverRes.createdAt || new Date().toISOString()),
          source: 'server'
        };
      }
    } catch {
      // Proceed to compact cloud fallback
    }
  }

  // 3) Final fallback: compact Data URL stored in Cloud Firestore (requires Firebase Auth)
  if (!auth.currentUser) {
    throw new Error('Firebase Cloud কানেক্ট করা নেই। অনুগ্রহ করে প্রথমে "Connect Firebase Cloud (Google)" দিয়ে সাইন ইন করুন।');
  }

  const compactDataUrl = await fileToCompactDataUrl(file);
  const fallbackRecord: MediaRecord = {
    id: mediaId,
    url: compactDataUrl,
    filename: cleanName,
    originalName: file.name.slice(0, 255),
    mimeType,
    sizeBytes: file.size,
    ...(dimensions.width && dimensions.width <= 10000 ? { width: dimensions.width } : {}),
    ...(dimensions.height && dimensions.height <= 10000 ? { height: dimensions.height } : {}),
    createdAt: new Date().toISOString(),
  };

  try {
    await setDoc(doc(db, 'media', mediaId), fallbackRecord);
  } catch (firestoreError) {
    handleFirestoreError(firestoreError, OperationType.WRITE, `media/${mediaId}`);
  }
  return { ...fallbackRecord, source: 'cloud' };
}

export async function listCloudMedia(): Promise<MediaRecord[]> {
  if (!auth.currentUser) return [];
  try {
    const snap = await getDocs(collection(db, 'media'));
    const list: MediaRecord[] = [];
    snap.forEach((d) => {
      list.push({ id: d.id, ...(d.data() as Omit<MediaRecord, 'id'>) });
    });
    return list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  } catch (err) {
    console.warn('[Firestore] Unable to list cloud media:', err);
    return [];
  }
}

export async function deleteCloudMedia(id: string, storagePath?: string): Promise<void> {
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) return;
  try {
    await deleteDoc(doc(db, 'media', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `media/${safeId}`);
  }
  if (storagePath) {
    try {
      await deleteObject(ref(storage, storagePath));
    } catch {
      // Storage file may already be deleted
    }
  }
}

/**
 * Save product to Cloud Firestore
 */
export async function saveProductToFirestore(product: Partial<Product> & { id: string }) {
  const path = `products/${product.id}`;
  const docRef = doc(db, 'products', product.id);
  const data = {
    ...product,
    updatedAt: new Date().toISOString(),
  };
  try {
    await setDoc(docRef, data, { merge: true });
    return data;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

/**
 * Delete product from Cloud Firestore
 */
export async function deleteProductFromFirestore(id: string) {
  const path = `products/${id}`;
  try {
    await deleteDoc(doc(db, 'products', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

/**
 * Save article to Cloud Firestore
 */
export async function saveArticleToFirestore(article: Partial<Article> & { id: string }) {
  const path = `articles/${article.id}`;
  const docRef = doc(db, 'articles', article.id);
  const isScheduled = String(article.status || '').toUpperCase() === 'SCHEDULED' && Boolean(article.scheduledAt);
  const nowIso = new Date().toISOString();
  const data: Record<string, any> = {
    ...article,
    scheduledAt: isScheduled ? article.scheduledAt : null,
    scheduleBatchId: isScheduled && article.scheduleBatchId ? article.scheduleBatchId : null,
    createdAt: article.createdAt || nowIso,
    publishedTimestamp:
      typeof article.publishedTimestamp === 'number'
        ? article.publishedTimestamp
        : (isScheduled && article.scheduledAt ? Date.parse(article.scheduledAt) : Date.now()),
    updatedAt: nowIso.split('T')[0],
  };
  try {
    await setDoc(docRef, data, { merge: true });
    return data;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

/**
 * Bulk schedule multiple articles across consecutive days at the same daily time in Cloud Firestore
 */
export async function bulkScheduleArticlesInFirestore(
  items: Array<{
    article: Partial<Article> & { id: string };
    scheduledAt: string;
    publishedAt: string;
    scheduleBatchId: string;
  }>
): Promise<void> {
  if (!auth.currentUser) {
    throw new Error('Firebase Cloud কানেক্ট করা নেই। অনুগ্রহ করে প্রথমে "Connect Firebase Cloud (Google)" দিয়ে সাইন ইন করুন।');
  }
  const todayStr = new Date().toISOString().split('T')[0];
  for (const item of items) {
    const path = `articles/${item.article.id}`;
    const docRef = doc(db, 'articles', item.article.id);
    const payload = {
      ...item.article,
      status: 'SCHEDULED',
      scheduledAt: item.scheduledAt,
      scheduleBatchId: item.scheduleBatchId,
      publishedAt: item.publishedAt,
      publishedTimestamp: Date.parse(item.scheduledAt) || Date.now(),
      updatedAt: todayStr
    };
    try {
      await setDoc(docRef, payload, { merge: true });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  }
}

/**
 * Auto-promotes due SCHEDULED articles to PUBLISHED in Cloud Firestore when admin is connected
 */
export async function autoPublishDueScheduledArticlesInFirestore(articles: Article[]): Promise<string[]> {
  if (!auth.currentUser || !Array.isArray(articles) || articles.length === 0) return [];
  const nowMs = Date.now();
  const promotedIds: string[] = [];
  const todayStr = new Date().toISOString().split('T')[0];

  for (const art of articles) {
    if (
      String(art.status || '').toUpperCase() === 'SCHEDULED' &&
      art.scheduledAt &&
      !Number.isNaN(Date.parse(art.scheduledAt)) &&
      Date.parse(art.scheduledAt) <= nowMs
    ) {
      try {
        await setDoc(
          doc(db, 'articles', art.id),
          {
            ...art,
            status: 'PUBLISHED',
            scheduledAt: null,
            scheduleBatchId: null,
            publishedAt: String(art.scheduledAt).split('T')[0] || todayStr,
            publishedTimestamp: Date.parse(art.scheduledAt) || nowMs,
            updatedAt: todayStr
          },
          { merge: true }
        );
        promotedIds.push(art.id);
      } catch {
        // Ignore individual promotion errors so listing never breaks
      }
    }
  }
  return promotedIds;
}

/**
 * Delete article from Cloud Firestore (writes a DELETED marker for bundled seed articles so they never reappear)
 */
export async function deleteArticleFromFirestore(id: string, titleForTombstone?: string) {
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  if (!safeId) return;
  const path = `articles/${safeId}`;
  try {
    if (SEED_ARTICLE_IDS.includes(safeId)) {
      await setDoc(doc(db, 'articles', safeId), {
        id: safeId,
        slug: safeId,
        title: String(titleForTombstone || safeId).slice(0, 300),
        status: 'DELETED',
        updatedAt: new Date().toISOString().split('T')[0],
      });
    } else {
      await deleteDoc(doc(db, 'articles', safeId));
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

/**
 * Cleans up legacy non-kitchen demo articles if they were previously synced to Firestore
 */
export async function cleanupLegacyDemoArticlesInFirestore(cloudArticles: Article[]): Promise<void> {
  if (!auth.currentUser || !Array.isArray(cloudArticles) || cloudArticles.length === 0) return;
  const legacySet = new Set(LEGACY_REMOVED_ARTICLE_IDS);
  for (const art of cloudArticles) {
    if (art?.id && legacySet.has(art.id)) {
      try {
        await deleteDoc(doc(db, 'articles', art.id));
      } catch {
        // Best-effort cleanup; ignore permission/network errors
      }
    }
  }
}

/**
 * Fetch all articles (published + drafts + scheduled) directly from Cloud Firestore
 */
export async function fetchAllArticlesFromFirestore(): Promise<Article[]> {
  try {
    const snap = await getDocs(collection(db, 'articles'));
    const list: Article[] = [];
    snap.forEach((d) => {
      list.push({ id: d.id, ...d.data() } as Article);
    });
    return list;
  } catch (err) {
    console.warn('[Firestore] Could not list articles:', err);
    return [];
  }
}

/**
 * Fetch a single article, draft, or scheduled post directly from Cloud Firestore
 */
export async function fetchArticleFromFirestore(id: string): Promise<Article | null> {
  try {
    const snap = await getDoc(doc(db, 'articles', id));
    if (!snap.exists()) return null;
    return { id: snap.id, ...snap.data() } as Article;
  } catch (err) {
    console.warn('[Firestore] Could not fetch article:', err);
    return null;
  }
}

/**
 * Save category to Cloud Firestore
 */
export async function saveCategoryToFirestore(category: Partial<Category> & { id: string }) {
  const path = `categories/${category.id}`;
  const docRef = doc(db, 'categories', category.id);
  const data = {
    ...category,
    status: (category as any).status === 'ARCHIVED' ? 'ARCHIVED' : 'PUBLISHED',
    updatedAt: new Date().toISOString()
  };
  try {
    await setDoc(docRef, data, { merge: true });
    return data;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

/**
 * Delete category from Cloud Firestore
 */
export async function deleteCategoryFromFirestore(id: string) {
  const path = `categories/${id}`;
  try {
    await deleteDoc(doc(db, 'categories', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

/**
 * Sync entire initial catalog to Cloud Firestore with progress
 */
export async function syncAllCatalogToFirestore(onProgress?: (msg: string) => void): Promise<{
  productsCount: number;
  articlesCount: number;
  categoriesCount: number;
  guidesCount: number;
}> {
  let pCount = 0;
  let aCount = 0;
  let cCount = 0;
  let gCount = 0;

  try {
    // 1. Products
    for (const p of initialProducts) {
      onProgress?.(`Syncing product: ${p.name}`);
      await setDoc(
        doc(db, 'products', p.id),
        {
          ...p,
          syncedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      pCount++;
    }

    // 2. Articles
    for (const a of initialArticles) {
      onProgress?.(`Syncing article: ${a.title}`);
      await setDoc(
        doc(db, 'articles', a.id),
        {
          ...a,
          status: (a as any).status || 'PUBLISHED',
          syncedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      aCount++;
    }

    // 3. Categories
    for (const c of initialCategories) {
      onProgress?.(`Syncing category: ${c.name}`);
      await setDoc(
        doc(db, 'categories', c.id),
        {
          ...c,
          syncedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      cCount++;
    }

    // 4. Buying Guides
    for (const g of initialGuides) {
      onProgress?.(`Syncing guide: ${g.title}`);
      await setDoc(
        doc(db, 'buying_guides', g.id),
        {
          ...g,
          syncedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      gCount++;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'catalog_sync');
  }

  return {
    productsCount: pCount,
    articlesCount: aCount,
    categoriesCount: cCount,
    guidesCount: gCount,
  };
}

/**
 * Editorial Authors Firestore CRUD
 */
export async function saveAuthorToFirestore(author: Partial<Author> & { id: string }): Promise<Author> {
  const safeId = author.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  const path = `authors/${safeId}`;
  const nowIso = new Date().toISOString();
  const payload: Author = {
    id: safeId,
    name: String(author.name || '').trim().slice(0, 120),
    role: String(author.role || 'Editorial Contributor').trim().slice(0, 120),
    avatar: typeof author.avatar === 'string' ? author.avatar.trim().slice(0, 1000000) : '',
    bio: typeof author.bio === 'string' ? author.bio.trim().slice(0, 1000) : '',
    status: 'ACTIVE',
    createdAt: author.createdAt || nowIso,
    updatedAt: nowIso,
  };
  try {
    await setDoc(doc(db, 'authors', safeId), payload, { merge: true });
    return payload;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteAuthorFromFirestore(id: string, nameForTombstone?: string): Promise<void> {
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  const path = `authors/${safeId}`;
  try {
    // Write a DELETED marker so bundled seed authors never reappear on reload
    await setDoc(doc(db, 'authors', safeId), {
      id: safeId,
      name: String(nameForTombstone || safeId).slice(0, 120),
      status: 'DELETED',
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function fetchAuthorsFromFirestore(): Promise<Author[]> {
  try {
    const snap = await getDocs(collection(db, 'authors'));
    const list: Author[] = [];
    snap.forEach((d) => {
      list.push({ id: d.id, ...(d.data() as Omit<Author, 'id'>) });
    });
    return list;
  } catch (err) {
    console.warn('[Firestore] Could not list authors:', err);
    return [];
  }
}

/**
 * Team Members & Permissions Firestore CRUD
 */
export async function saveTeamMemberToFirestore(member: TeamMember): Promise<TeamMember> {
  const cleanEmail = member.email.trim().toLowerCase();
  const docId = emailToDocId(cleanEmail);
  const path = `team_members/${docId}`;
  const nowIso = new Date().toISOString();
  const role: TeamRole = member.role === 'OWNER' || member.role === 'ADMIN' ? member.role : 'EDITOR';
  const payload: TeamMember = {
    id: docId,
    email: cleanEmail,
    name: member.name.trim().slice(0, 100),
    role,
    status: member.status === 'disabled' ? 'disabled' : 'active',
    permissions: normalizePermissions(role, member.permissions),
    ...(member.addedBy ? { addedBy: member.addedBy.slice(0, 150) } : {}),
    createdAt: member.createdAt || nowIso,
    updatedAt: nowIso,
    lastLogin: member.lastLogin ?? null,
  };
  try {
    await setDoc(doc(db, 'team_members', docId), payload, { merge: true });
    return payload;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteTeamMemberFromFirestore(id: string): Promise<void> {
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  const path = `team_members/${safeId}`;
  try {
    await deleteDoc(doc(db, 'team_members', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function fetchTeamMembersFromFirestore(): Promise<TeamMember[]> {
  if (!auth.currentUser) return [];
  try {
    const snap = await getDocs(collection(db, 'team_members'));
    const list: TeamMember[] = [];
    snap.forEach((d) => {
      list.push({ id: d.id, ...(d.data() as Omit<TeamMember, 'id'>) });
    });
    return list;
  } catch (err) {
    console.warn('[Firestore] Could not list team members:', err);
    return [];
  }
}

export async function fetchTeamMemberByEmailFromFirestore(email: string): Promise<TeamMember | null> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) return null;
  const docId = emailToDocId(cleanEmail);
  try {
    const snap = await getDoc(doc(db, 'team_members', docId));
    if (!snap.exists()) return null;
    const data = snap.data() as Omit<TeamMember, 'id'>;
    if (String(data.email || '').trim().toLowerCase() !== cleanEmail) return null;
    const role: TeamRole = data.role === 'OWNER' || data.role === 'ADMIN' ? data.role : 'EDITOR';
    return {
      ...data,
      id: snap.id,
      email: cleanEmail,
      role,
      status: data.status === 'disabled' ? 'disabled' : 'active',
      permissions: normalizePermissions(role, data.permissions),
    };
  } catch (err) {
    console.warn('[Firestore] Could not fetch team member record:', err);
    return null;
  }
}
