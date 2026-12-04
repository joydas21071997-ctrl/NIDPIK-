import React, { useEffect, useState, useRef } from 'react';
import { AdminLayout } from '../AdminLayout';
import { api } from '../../services/api';
import {
  uploadMediaWithFallback,
  listCloudMedia,
  deleteCloudMedia,
  formatFirestoreErrorForUser
} from '../../services/firebaseSync';
import { sanitizeImageSrc, sanitizeExternalUrl } from '../../utils/url';
import { useApp } from '../../context/AppContext';
import {
  Image as ImageIcon,
  Upload,
  Copy,
  Trash2,
  Search,
  ExternalLink,
  AlertCircle,
  CheckCircle,
  Shield,
  ChevronDown,
  ChevronUp,
  CheckSquare,
  Square
} from 'lucide-react';

interface MediaAsset {
  id: string;
  url: string;
  filename: string;
  originalName?: string;
  mimeType?: string;
  size?: number;
  sizeBytes?: number;
  width?: number;
  height?: number;
  storagePath?: string;
  createdAt?: string;
  source?: 'server' | 'cloud';
}

const STORAGE_RULES_SNIPPET = `rules_version = '2';
service firebase.storage {
  match /b/{bucket}/o {
    function isAdmin() {
      return request.auth != null
        && request.auth.token.email == 'joydas.21071997@gmail.com'
        && request.auth.token.email_verified == true;
    }

    function isValidRasterImage() {
      return request.resource != null
        && request.resource.size > 0
        && request.resource.size <= 10 * 1024 * 1024
        && request.resource.contentType.matches('image/(png|jpeg|jpg|webp|gif)');
    }

    match /uploads/{allPaths=**} {
      allow read: if true;
      allow create, update: if isAdmin() && isValidRasterImage();
      allow delete: if isAdmin();
    }
    match /articles/{allPaths=**} {
      allow read: if true;
      allow create, update: if isAdmin() && isValidRasterImage();
      allow delete: if isAdmin();
    }
    match /products/{allPaths=**} {
      allow read: if true;
      allow create, update: if isAdmin() && isValidRasterImage();
      allow delete: if isAdmin();
    }
    match /categories/{allPaths=**} {
      allow read: if true;
      allow create, update: if isAdmin() && isValidRasterImage();
      allow delete: if isAdmin();
    }
    match /logos/{allPaths=**} {
      allow read: if true;
      allow create, update: if isAdmin() && isValidRasterImage();
      allow delete: if isAdmin();
    }

    match /{allPaths=**} {
      allow read, write: if false;
    }
  }
}`;

export const AdminMediaPage: React.FC = () => {
  const { isFirebaseCloudConnected, connectFirebaseCloud } = useApp();
  const [mediaList, setMediaList] = useState<MediaAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [search, setSearch] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedRules, setCopiedRules] = useState(false);
  const [showStorageGuide, setShowStorageGuide] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; message: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadMedia = async () => {
    try {
      setLoading(true);
      const [serverItems, cloudItems] = await Promise.all([
        api.media.getAll(search).catch(() => []),
        listCloudMedia().catch(() => [])
      ]);

      const mergedMap = new Map<string, MediaAsset>();
      if (Array.isArray(serverItems)) {
        serverItems.forEach((item: any) => {
          mergedMap.set(item.id, { ...item, source: 'server' });
        });
      }
      if (Array.isArray(cloudItems)) {
        cloudItems.forEach((item) => {
          const matchesSearch =
            !search.trim() ||
            item.filename.toLowerCase().includes(search.trim().toLowerCase()) ||
            item.originalName.toLowerCase().includes(search.trim().toLowerCase());
          if (matchesSearch && !mergedMap.has(item.id)) {
            mergedMap.set(item.id, { ...item, size: item.sizeBytes, source: 'cloud' });
          }
        });
      }

      const sorted = Array.from(mergedMap.values()).sort((a, b) =>
        (b.createdAt || '').localeCompare(a.createdAt || '')
      );
      setMediaList(sorted);
    } catch {
      setMediaList([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMedia();
  }, [search, isFirebaseCloudConnected]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setFeedback(null);
    try {
      setUploading(true);
      const newlyUploaded: MediaAsset[] = [];
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const uploaded = await uploadMediaWithFallback(file, 'uploads', (f) => api.media.upload(f));
        newlyUploaded.push({
          ...uploaded,
          size: uploaded.sizeBytes
        });
      }

      if (newlyUploaded.length > 0) {
        setMediaList((prev) => {
          const existingIds = new Set(newlyUploaded.map((n) => n.id));
          return [...newlyUploaded, ...prev.filter((item) => !existingIds.has(item.id))];
        });
        setFeedback({
          type: 'success',
          message: `${newlyUploaded.length} image${newlyUploaded.length > 1 ? 's' : ''} uploaded! Click "Copy URL" to paste into any article cover or body.`
        });
      }
      await loadMedia();
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: formatFirestoreErrorForUser(err, 'Upload failed. Please use PNG, JPG, WebP, or GIF up to 5MB.')
      });
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const copyUrl = (url: string, id: string) => {
    const full = url.startsWith('http') || url.startsWith('data:') ? url : window.location.origin + url;
    navigator.clipboard.writeText(full);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleDelete = async (item: MediaAsset) => {
    setFeedback(null);
    try {
      if (item.source === 'cloud') {
        await deleteCloudMedia(item.id, item.storagePath);
      } else {
        await api.media.delete(item.id);
      }
      setMediaList((prev) => prev.filter((m) => m.id !== item.id));
      setSelectedIds((prev) => prev.filter((sid) => sid !== item.id));
      setPendingDeleteId(null);
      setFeedback({ type: 'success', message: 'Image removed.' });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: formatFirestoreErrorForUser(err, 'Delete failed.')
      });
      setPendingDeleteId(null);
    }
  };

  const toggleSelectMedia = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAllMedia = () => {
    const visibleIds = mediaList.map((m) => m.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
      setConfirmBulkDelete(false);
    } else {
      setSelectedIds(Array.from(new Set([...selectedIds, ...visibleIds])));
    }
  };

  const handleBulkDeleteMedia = async () => {
    if (selectedIds.length === 0) return;
    setFeedback(null);
    setBulkDeleting(true);
    try {
      const targets = mediaList.filter((m) => selectedIds.includes(m.id));
      for (const item of targets) {
        if (item.source === 'cloud') {
          await deleteCloudMedia(item.id, item.storagePath);
        } else {
          await api.media.delete(item.id);
        }
      }
      const removedIds = new Set(targets.map((t) => t.id));
      setMediaList((prev) => prev.filter((m) => !removedIds.has(m.id)));
      setSelectedIds([]);
      setConfirmBulkDelete(false);
      setFeedback({
        type: 'success',
        message: `${targets.length}টি ইমেজ সফলভাবে ডিলিট করা হয়েছে।`
      });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: formatFirestoreErrorForUser(err, 'Bulk delete failed.')
      });
      setConfirmBulkDelete(false);
    } finally {
      setBulkDeleting(false);
    }
  };

  return (
    <AdminLayout
      title="Media Asset Library"
      subtitle="Upload 1920×1080 thumbnails & 800×600 article images (PNG, JPG, WebP, GIF up to 10MB)"
      actions={
        <div className="flex items-center gap-2">
          <input
            type="file"
            ref={fileInputRef}
            onChange={handleFileUpload}
            multiple
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs rounded-xl shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            <span>{uploading ? 'Uploading...' : 'Upload Image'}</span>
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        {!isFirebaseCloudConnected && (
          <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-2xl text-amber-900 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span>
              <strong>Firebase Cloud কানেক্ট:</strong> Google দিয়ে Firebase Cloud কানেক্ট করলে ফায়ারবেস Storage ও Firestore-এ সরাসরি ছবি সেভ হবে।
            </span>
            <button
              type="button"
              onClick={() => connectFirebaseCloud().catch(() => {})}
              className="px-3 py-1.5 bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold rounded-xl shrink-0 cursor-pointer"
            >
              Connect Firebase Cloud (Google)
            </button>
          </div>
        )}

        {/* COLLAPSIBLE FIREBASE STORAGE RULES GUIDE */}
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <button
            type="button"
            onClick={() => setShowStorageGuide((prev) => !prev)}
            className="w-full px-4 py-3 flex items-center justify-between text-xs font-bold text-slate-800 hover:bg-slate-50 cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-blue-600" />
              <span>Firebase Storage Folder (`uploads/`) Rules Setup Guide</span>
            </span>
            {showStorageGuide ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
          </button>
          {showStorageGuide && (
            <div className="px-4 pb-4 pt-1 border-t border-slate-100 space-y-3 text-xs text-slate-600">
              <p>
                আপনি যদি ছবিগুলো সরাসরি আপনার Firebase Console-এর <code className="font-mono text-slate-800 bg-slate-100 px-1 rounded">Storage &gt; Files &gt; uploads/</code> ফোল্ডারে রাখতে চান, তাহলে Firebase Console-এ গিয়ে <strong>Build → Storage → Rules</strong> ট্যাবে নিচের রুলটি পেস্ট করে <strong>Publish</strong> করুন:
              </p>
              <div className="relative">
                <pre className="p-3 bg-slate-900 text-slate-100 rounded-xl text-[11px] font-mono overflow-x-auto leading-relaxed">
                  {STORAGE_RULES_SNIPPET}
                </pre>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(STORAGE_RULES_SNIPPET);
                    setCopiedRules(true);
                    setTimeout(() => setCopiedRules(false), 2000);
                  }}
                  className="absolute top-2 right-2 px-2.5 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-[10px] font-bold cursor-pointer"
                >
                  {copiedRules ? 'Copied Rules!' : 'Copy Rules'}
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                নোট: Publish করার পর আর আলাদা কোনো কানেকশন কোড যোগ করতে হবে না—এই অ্যাপের <code className="font-mono">firebase-applet-config.json</code>-এ আপনার Storage Bucket (<code className="font-mono">gen-lang-client-0205908126.firebasestorage.app</code>) আগে থেকেই কানেক্টেড আছে। পাশাপাশি এই পেজ থেকে আপলোড করলে সার্ভারের <code className="font-mono">public/uploads/</code> ফোল্ডারেও সরাসরি সেভ হয়।
              </p>
            </div>
          )}
        </div>

        {feedback && (
          <div
            className={`p-3.5 rounded-2xl border text-xs flex items-center gap-2 ${
              feedback.type === 'error'
                ? 'bg-rose-50 border-rose-200 text-rose-700'
                : 'bg-emerald-50 border-emerald-200 text-emerald-700'
            }`}
          >
            {feedback.type === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
        )}

        {/* SEARCH & SELECT ALL BAR */}
        <div className="bg-white p-4 rounded-2xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search media by filename..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:bg-white focus:outline-none focus:border-blue-500"
            />
          </div>
          <div className="flex items-center gap-3">
            {mediaList.length > 0 && (
              <button
                type="button"
                onClick={toggleSelectAllMedia}
                className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl flex items-center gap-1.5 cursor-pointer"
              >
                {mediaList.every((m) => selectedIds.includes(m.id)) ? (
                  <>
                    <CheckSquare className="w-3.5 h-3.5 text-blue-600" />
                    <span>Deselect All</span>
                  </>
                ) : (
                  <>
                    <Square className="w-3.5 h-3.5" />
                    <span>Select All</span>
                  </>
                )}
              </button>
            )}
            <span className="text-xs font-semibold text-slate-500">{mediaList.length} files</span>
          </div>
        </div>

        {/* BULK DELETE ACTION BAR */}
        {selectedIds.length > 0 && (
          <div className="p-3.5 bg-blue-50 border border-blue-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 font-bold text-blue-950">
              <CheckSquare className="w-4 h-4 text-blue-600 shrink-0" />
              <span>{selectedIds.length}টি ইমেজ সিলেক্ট করা হয়েছে</span>
            </div>
            <div className="flex items-center flex-wrap gap-2">
              {confirmBulkDelete ? (
                <>
                  <button
                    type="button"
                    disabled={bulkDeleting}
                    onClick={handleBulkDeleteMedia}
                    className="px-3 py-1.5 bg-rose-600 hover:bg-rose-500 text-white font-bold rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    {bulkDeleting ? 'Deleting...' : `Confirm Delete (${selectedIds.length})`}
                  </button>
                  <button
                    type="button"
                    disabled={bulkDeleting}
                    onClick={() => setConfirmBulkDelete(false)}
                    className="px-2.5 py-1.5 bg-white border border-slate-200 text-slate-600 font-semibold rounded-lg cursor-pointer"
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={bulkDeleting}
                  onClick={() => setConfirmBulkDelete(true)}
                  className="px-3 py-1.5 bg-rose-600 hover:bg-rose-500 text-white font-bold rounded-lg flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Selected</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setSelectedIds([]);
                  setConfirmBulkDelete(false);
                }}
                className="px-2.5 py-1.5 bg-white border border-slate-200 text-slate-600 font-semibold rounded-lg cursor-pointer"
              >
                Clear
              </button>
            </div>
          </div>
        )}

        {/* MEDIA GRID */}
        {loading ? (
          <div className="py-24 text-center text-xs text-slate-400">Loading media library...</div>
        ) : mediaList.length === 0 ? (
          <div className="bg-white p-12 rounded-2xl border border-dashed border-slate-300 text-center space-y-3">
            <ImageIcon className="w-10 h-10 text-slate-300 mx-auto" />
            <p className="text-sm font-bold text-slate-700">No uploaded images yet</p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Upload images here (PNG, JPG, WebP, GIF up to 5MB), or upload directly inside the Blog Article Editor under Cover Image / Body Toolbar.
            </p>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-xl cursor-pointer"
            >
              Choose Image Files
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {mediaList.map((m) => {
              const sizeKb = ((m.size || m.sizeBytes || 0) / 1024).toFixed(0);
              const safeSrc = sanitizeImageSrc(
                m.url,
                'https://images.unsplash.com/photo-1526170375885-4d8ecf77b99f?w=300&q=80'
              );
              const isSelected = selectedIds.includes(m.id);
              return (
                <div
                  key={m.id}
                  className={`bg-white rounded-2xl border overflow-hidden shadow-2xs group flex flex-col justify-between transition-all ${
                    isSelected ? 'border-blue-500 ring-2 ring-blue-500/20' : 'border-slate-200'
                  }`}
                >
                  <div className="h-32 bg-slate-100 flex items-center justify-center p-2 relative overflow-hidden">
                    <button
                      type="button"
                      onClick={() => toggleSelectMedia(m.id)}
                      className={`absolute top-2 left-2 z-10 p-1 rounded-lg bg-white/95 border shadow-xs cursor-pointer transition-colors ${
                        isSelected
                          ? 'text-blue-600 border-blue-400'
                          : 'text-slate-400 border-slate-200 hover:text-blue-600'
                      }`}
                      title={isSelected ? 'Deselect image' : 'Select image'}
                    >
                      {isSelected ? (
                        <CheckSquare className="w-3.5 h-3.5" />
                      ) : (
                        <Square className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <img
                      src={safeSrc}
                      alt={m.originalName || m.filename}
                      className="w-full h-full object-contain group-hover:scale-105 transition-transform"
                    />
                    {copiedId === m.id && (
                      <div className="absolute inset-0 bg-slate-900/80 text-white flex items-center justify-center text-[11px] font-bold">
                        URL Copied!
                      </div>
                    )}
                  </div>

                  <div className="p-3 space-y-1">
                    <span className="text-[11px] font-bold text-slate-900 block truncate" title={m.filename}>
                      {m.filename}
                    </span>
                    <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono">
                      <span>{m.width && m.height ? `${m.width}×${m.height}` : (m.source === 'cloud' ? 'Cloud' : 'Server')}</span>
                      <span>{sizeKb} KB</span>
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => copyUrl(m.url, m.id)}
                        className="px-2 py-1 text-[11px] font-bold text-blue-600 hover:bg-blue-50 rounded-lg flex items-center gap-1 cursor-pointer"
                        title="Copy URL"
                      >
                        <Copy className="w-3 h-3" />
                        <span>Copy URL</span>
                      </button>

                      <div className="flex items-center gap-1">
                        {!m.url.startsWith('data:') && (
                          <a
                            href={sanitizeExternalUrl(m.url) || (m.url.startsWith('/') && !m.url.startsWith('//') ? m.url : '#')}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-1 text-slate-400 hover:text-slate-700"
                            title="Open image"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        )}

                        {pendingDeleteId === m.id ? (
                          <button
                            type="button"
                            onClick={() => handleDelete(m)}
                            className="px-2 py-0.5 bg-rose-600 text-white text-[10px] font-bold rounded cursor-pointer"
                          >
                            Confirm
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setPendingDeleteId(m.id)}
                            className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                            title="Delete"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </AdminLayout>
  );
};
