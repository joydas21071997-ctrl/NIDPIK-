import { db, storage, auth } from '../firebase/config';
import { collection, doc, setDoc, getDocs, deleteDoc } from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL, deleteObject } from 'firebase/storage';
import { products as initialProducts } from '../data/products';
import { articles as initialArticles } from '../data/articles';
import { categories as initialCategories } from '../data/categories';
import { buyingGuides as initialGuides } from '../data/buyingGuides';
import { Product, Article } from '../types';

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
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MAX_DATA_URL_CHARS = 850_000;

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

  // Compress/resize larger raster images via canvas so they fit cleanly within Firestore 1 MiB limits
  return new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1280;
      let width = img.naturalWidth || 1200;
      let height = img.naturalHeight || 800;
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

      let quality = 0.82;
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
  createdAt: string;
}

/**
 * Uploads a local image file to Firebase Storage (with compact Data URL fallback)
 * and saves validated metadata in Cloud Firestore `media`.
 */
export async function uploadMediaToCloud(file: File): Promise<MediaRecord> {
  if (!ALLOWED_UPLOAD_TYPES.has(file.type.toLowerCase())) {
    throw new Error('Only PNG, JPG, WebP, or GIF image files are allowed.');
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('Image size must be 5MB or smaller.');
  }

  const cleanName = file.name.replace(/[^a-zA-Z0-9.-]/g, '_').toLowerCase();
  const timestamp = Date.now();
  const mediaId = `media_${timestamp}_${Math.random().toString(36).slice(2, 7)}`;
  let downloadUrl = '';

  // 1. Try Firebase Cloud Storage
  try {
    const storageRef = ref(storage, `uploads/${timestamp}_${cleanName}`);
    const uploadResult = await uploadBytes(storageRef, file, {
      contentType: file.type,
    });
    downloadUrl = await getDownloadURL(uploadResult.ref);
  } catch (storageError: any) {
    console.warn('[Firebase Storage] Direct storage upload fallback:', storageError?.message);
    downloadUrl = await fileToCompactDataUrl(file);
  }

  const mediaRecord: MediaRecord = {
    id: mediaId,
    url: downloadUrl,
    filename: cleanName,
    originalName: file.name.slice(0, 255),
    mimeType: file.type.toLowerCase(),
    sizeBytes: file.size,
    createdAt: new Date().toISOString(),
  };

  // 2. Persist media metadata record to Cloud Firestore if authenticated
  if (auth.currentUser) {
    try {
      await setDoc(doc(db, 'media', mediaId), mediaRecord);
    } catch (firestoreError) {
      console.warn('[Firestore] Media metadata sync note:', firestoreError);
    }
  }

  return mediaRecord;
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

export async function deleteCloudMedia(id: string): Promise<void> {
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) return;
  try {
    await deleteDoc(doc(db, 'media', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `media/${safeId}`);
  }
  try {
    await deleteObject(ref(storage, `uploads/${safeId}`));
  } catch {
    // Storage file may not exist when stored on Express or Data URL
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
  const data = {
    ...article,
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
 * Delete article from Cloud Firestore
 */
export async function deleteArticleFromFirestore(id: string) {
  const path = `articles/${id}`;
  try {
    await deleteDoc(doc(db, 'articles', id));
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
