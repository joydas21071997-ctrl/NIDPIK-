import fs from 'fs';
import path from 'path';
import firebaseConfig from '../firebase-applet-config.json';
import { authors as initialAuthors } from '../src/data/authors';

export type TeamRole = 'OWNER' | 'ADMIN' | 'EDITOR';

export interface TeamPermissions {
  manageArticles: boolean;
  deleteArticles: boolean;
  manageMedia: boolean;
  manageCategories: boolean;
  manageAuthors: boolean;
  viewAnalytics: boolean;
  manageSettings: boolean;
  manageTeam: boolean;
}

export interface TeamMemberRecord {
  id: string;
  email: string;
  name: string;
  role: TeamRole;
  status: 'active' | 'disabled';
  permissions: TeamPermissions;
  addedBy?: string;
  createdAt?: string;
  updatedAt?: string;
  lastLogin?: string | null;
}

export interface AuthorRecord {
  id: string;
  name: string;
  role: string;
  avatar: string;
  bio: string;
  status?: 'ACTIVE' | 'DELETED';
  createdAt?: string;
  updatedAt?: string;
}

export const ROOT_OWNER_EMAIL = (
  process.env.ADMIN_OWNER_EMAIL ||
  process.env.ADMIN_EMAIL ||
  'joydas.21071997@gmail.com'
).trim().toLowerCase();

export const DEFAULT_PERMISSIONS_BY_ROLE: Record<TeamRole, TeamPermissions> = {
  OWNER: {
    manageArticles: true,
    deleteArticles: true,
    manageMedia: true,
    manageCategories: true,
    manageAuthors: true,
    viewAnalytics: true,
    manageSettings: true,
    manageTeam: true
  },
  ADMIN: {
    manageArticles: true,
    deleteArticles: true,
    manageMedia: true,
    manageCategories: true,
    manageAuthors: true,
    viewAnalytics: true,
    manageSettings: true,
    manageTeam: false
  },
  EDITOR: {
    manageArticles: true,
    deleteArticles: false,
    manageMedia: true,
    manageCategories: true,
    manageAuthors: true,
    viewAnalytics: false,
    manageSettings: false,
    manageTeam: false
  }
};

export function emailToDocId(email: string): string {
  return email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_').slice(0, 128);
}

export function normalizeRole(raw: any): TeamRole {
  const r = String(raw || 'EDITOR').trim().toUpperCase();
  if (r === 'OWNER' || r === 'ADMIN' || r === 'EDITOR') return r;
  return 'EDITOR';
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
    manageTeam: role === 'OWNER' ? true : (typeof raw.manageTeam === 'boolean' ? raw.manageTeam : base.manageTeam)
  };
}

const RUNTIME_DIR = path.resolve(process.cwd(), '.data');
const AUTHORS_RUNTIME_PATH = path.resolve(RUNTIME_DIR, 'authors-runtime.json');
const TEAM_RUNTIME_PATH = path.resolve(RUNTIME_DIR, 'team-runtime.json');

interface AuthorsRuntimeStore {
  authors: Record<string, AuthorRecord>;
  deletedIds: string[];
}

interface TeamRuntimeStore {
  members: Record<string, TeamMemberRecord>;
  deletedIds: string[];
}

function ensureRuntimeDir(): void {
  if (!fs.existsSync(RUNTIME_DIR)) {
    fs.mkdirSync(RUNTIME_DIR, { recursive: true });
  }
}

export function readAuthorsRuntimeStore(): AuthorsRuntimeStore {
  try {
    if (fs.existsSync(AUTHORS_RUNTIME_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(AUTHORS_RUNTIME_PATH, 'utf8')) as Partial<AuthorsRuntimeStore>;
      return {
        authors: parsed?.authors && typeof parsed.authors === 'object' ? parsed.authors : {},
        deletedIds: Array.isArray(parsed?.deletedIds) ? parsed.deletedIds : []
      };
    }
  } catch {}
  return { authors: {}, deletedIds: [] };
}

export function writeAuthorsRuntimeStore(store: AuthorsRuntimeStore): void {
  try {
    ensureRuntimeDir();
    fs.writeFileSync(AUTHORS_RUNTIME_PATH, JSON.stringify(store, null, 2), 'utf8');
  } catch (err) {
    console.warn('[AuthorsStore] Unable to persist runtime authors:', err);
  }
}

export function readTeamRuntimeStore(): TeamRuntimeStore {
  try {
    if (fs.existsSync(TEAM_RUNTIME_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(TEAM_RUNTIME_PATH, 'utf8')) as Partial<TeamRuntimeStore>;
      return {
        members: parsed?.members && typeof parsed.members === 'object' ? parsed.members : {},
        deletedIds: Array.isArray(parsed?.deletedIds) ? parsed.deletedIds : []
      };
    }
  } catch {}
  return { members: {}, deletedIds: [] };
}

export function writeTeamRuntimeStore(store: TeamRuntimeStore): void {
  try {
    ensureRuntimeDir();
    fs.writeFileSync(TEAM_RUNTIME_PATH, JSON.stringify(store, null, 2), 'utf8');
  } catch (err) {
    console.warn('[TeamStore] Unable to persist runtime team members:', err);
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

function getCollectionUrl(collectionName: string, docId?: string): string {
  const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(firebaseConfig.firestoreDatabaseId)}/documents/${encodeURIComponent(collectionName)}`;
  return docId ? `${base}/${encodeURIComponent(docId)}` : `${base}?pageSize=200`;
}

export async function fetchCollectionRest<T = Record<string, any>>(
  collectionName: string,
  bearerToken?: string | null
): Promise<T[]> {
  try {
    const headers: Record<string, string> = {};
    if (bearerToken) headers.Authorization = `Bearer ${bearerToken}`;
    const res = await fetch(getCollectionUrl(collectionName), {
      headers,
      signal: AbortSignal.timeout(4000)
    });
    if (!res.ok) return [];
    const json: any = await res.json();
    const docs = Array.isArray(json?.documents) ? json.documents : [];
    const list: T[] = [];
    for (const docItem of docs) {
      const fields = docItem?.fields;
      if (!fields) continue;
      const parsed: Record<string, any> = {};
      for (const [k, v] of Object.entries(fields)) {
        parsed[k] = decodeFirestoreValue(v);
      }
      const docId = String(docItem.name || '').split('/').pop() || parsed.id;
      if (docId) {
        list.push({ id: docId, ...parsed } as T);
      }
    }
    return list;
  } catch {
    return [];
  }
}

export async function fetchDocRest<T = Record<string, any>>(
  collectionName: string,
  docId: string,
  bearerToken?: string | null
): Promise<T | null> {
  try {
    const headers: Record<string, string> = {};
    if (bearerToken) headers.Authorization = `Bearer ${bearerToken}`;
    const res = await fetch(getCollectionUrl(collectionName, docId), {
      headers,
      signal: AbortSignal.timeout(4000)
    });
    if (!res.ok) return null;
    const docItem: any = await res.json();
    const fields = docItem?.fields;
    if (!fields) return null;
    const parsed: Record<string, any> = {};
    for (const [k, v] of Object.entries(fields)) {
      parsed[k] = decodeFirestoreValue(v);
    }
    return { id: docId, ...parsed } as T;
  } catch {
    return null;
  }
}

export async function writeDocRest(
  collectionName: string,
  docId: string,
  payload: Record<string, any>,
  bearerToken?: string | null
): Promise<boolean> {
  if (!bearerToken || !docId) return false;
  try {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(payload)) {
      const encoded = encodeFirestoreValue(v);
      if (encoded !== undefined) {
        fields[k] = encoded;
      }
    }
    const res = await fetch(getCollectionUrl(collectionName, docId), {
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

export async function deleteDocRest(
  collectionName: string,
  docId: string,
  bearerToken?: string | null
): Promise<boolean> {
  if (!bearerToken || !docId) return false;
  try {
    const res = await fetch(getCollectionUrl(collectionName, docId), {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${bearerToken}` },
      signal: AbortSignal.timeout(4000)
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function getMergedAuthors(bearerToken?: string | null): Promise<AuthorRecord[]> {
  const store = readAuthorsRuntimeStore();
  const deletedSet = new Set<string>(store.deletedIds);
  const merged = new Map<string, AuthorRecord>();

  for (const a of initialAuthors) {
    if (!deletedSet.has(a.id)) {
      merged.set(a.id, { ...a, status: 'ACTIVE' });
    }
  }

  const cloudList = await fetchCollectionRest<AuthorRecord>('authors', bearerToken);
  for (const a of cloudList) {
    if (!a?.id) continue;
    if (a.status === 'DELETED') {
      deletedSet.add(a.id);
      merged.delete(a.id);
    } else if (!deletedSet.has(a.id)) {
      merged.set(a.id, {
        ...(merged.get(a.id) || {}),
        ...a,
        avatar: typeof a.avatar === 'string' ? a.avatar : '',
        bio: typeof a.bio === 'string' ? a.bio : '',
        role: typeof a.role === 'string' ? a.role : 'Editorial Contributor',
        status: 'ACTIVE'
      });
    }
  }

  for (const [id, a] of Object.entries(store.authors)) {
    if (!a) continue;
    if (a.status === 'DELETED' || deletedSet.has(id)) {
      merged.delete(id);
    } else {
      merged.set(id, {
        ...(merged.get(id) || {}),
        ...a,
        id,
        status: 'ACTIVE'
      });
    }
  }

  return Array.from(merged.values()).filter((a) => a.status !== 'DELETED');
}

export async function getMergedTeamMembers(bearerToken?: string | null): Promise<TeamMemberRecord[]> {
  const store = readTeamRuntimeStore();
  const deletedSet = new Set<string>(store.deletedIds);
  const ownerId = emailToDocId(ROOT_OWNER_EMAIL);
  const merged = new Map<string, TeamMemberRecord>();

  // Always guarantee Primary Owner at root
  merged.set(ownerId, {
    id: ownerId,
    email: ROOT_OWNER_EMAIL,
    name: 'NIDPIK Main Admin',
    role: 'OWNER',
    status: 'active',
    permissions: { ...DEFAULT_PERMISSIONS_BY_ROLE.OWNER }
  });

  const cloudMembers = await fetchCollectionRest<TeamMemberRecord>('team_members', bearerToken);
  for (const m of cloudMembers) {
    if (!m?.id || !m?.email) continue;
    const cleanEmail = m.email.trim().toLowerCase();
    if (cleanEmail === ROOT_OWNER_EMAIL) {
      merged.set(ownerId, {
        ...m,
        id: ownerId,
        email: ROOT_OWNER_EMAIL,
        role: 'OWNER',
        status: 'active',
        permissions: { ...DEFAULT_PERMISSIONS_BY_ROLE.OWNER }
      });
      continue;
    }
    if (!deletedSet.has(m.id)) {
      const role = normalizeRole(m.role);
      merged.set(m.id, {
        ...m,
        email: cleanEmail,
        role,
        status: m.status === 'disabled' ? 'disabled' : 'active',
        permissions: normalizePermissions(role, m.permissions)
      });
    }
  }

  for (const [id, m] of Object.entries(store.members)) {
    if (!m || deletedSet.has(id)) continue;
    const cleanEmail = String(m.email || '').trim().toLowerCase();
    if (!cleanEmail) continue;
    if (cleanEmail === ROOT_OWNER_EMAIL) continue;
    const role = normalizeRole(m.role);
    merged.set(id, {
      ...m,
      id,
      email: cleanEmail,
      role,
      status: m.status === 'disabled' ? 'disabled' : 'active',
      permissions: normalizePermissions(role, m.permissions)
    });
  }

  return Array.from(merged.values());
}

export async function resolveTeamMemberByEmail(
  email: string,
  firebaseBearerToken?: string | null
): Promise<TeamMemberRecord | null> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;

  if (normalized === ROOT_OWNER_EMAIL) {
    return {
      id: emailToDocId(normalized),
      email: normalized,
      name: 'NIDPIK Main Admin',
      role: 'OWNER',
      status: 'active',
      permissions: { ...DEFAULT_PERMISSIONS_BY_ROLE.OWNER }
    };
  }

  const docId = emailToDocId(normalized);
  const store = readTeamRuntimeStore();
  if (store.deletedIds.includes(docId)) {
    return null;
  }
  const runtimeMember = store.members[docId];
  if (runtimeMember && runtimeMember.email.toLowerCase() === normalized) {
    const role = normalizeRole(runtimeMember.role);
    return {
      ...runtimeMember,
      role,
      permissions: normalizePermissions(role, runtimeMember.permissions)
    };
  }

  if (firebaseBearerToken) {
    const cloudDoc = await fetchDocRest<TeamMemberRecord>('team_members', docId, firebaseBearerToken);
    if (cloudDoc && String(cloudDoc.email || '').trim().toLowerCase() === normalized) {
      const role = normalizeRole(cloudDoc.role);
      return {
        ...cloudDoc,
        role,
        status: cloudDoc.status === 'disabled' ? 'disabled' : 'active',
        permissions: normalizePermissions(role, cloudDoc.permissions)
      };
    }
  }

  return null;
}
