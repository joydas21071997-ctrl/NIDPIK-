import React, { useEffect, useState, useRef } from 'react';
import { AdminLayout } from '../AdminLayout';
import { api } from '../../services/api';
import { uploadMediaToCloud, listCloudMedia, deleteCloudMedia } from '../../services/firebaseSync';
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
  CheckCircle
} from 'lucide-react';

interface MediaAsset {
  id: string;
  url: string;
  filename: string;
  originalName?: string;
  mimeType?: string;
  size?: number;
  sizeBytes?: number;
  createdAt?: string;
  source?: 'server' | 'cloud';
}

export const AdminMediaPage: React.FC = () => {
  const { isFirebaseCloudConnected, connectFirebaseCloud } = useApp();
  const [mediaList, setMediaList] = useState<MediaAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [search, setSearch] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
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
      let uploadedCount = 0;
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        try {
          await api.media.upload(file);
          uploadedCount++;
        } catch {
          await uploadMediaToCloud(file);
          uploadedCount++;
        }
      }
      setFeedback({
        type: 'success',
        message: `${uploadedCount} image${uploadedCount > 1 ? 's' : ''} uploaded! Click "Copy URL" to paste into any article cover or body.`
      });
      await loadMedia();
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'Upload failed. Please use PNG, JPG, WebP, or GIF up to 5MB.'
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
        await deleteCloudMedia(item.id);
      } else {
        await api.media.delete(item.id);
      }
      setMediaList((prev) => prev.filter((m) => m.id !== item.id));
      setPendingDeleteId(null);
      setFeedback({ type: 'success', message: 'Image removed.' });
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Delete failed.' });
      setPendingDeleteId(null);
    }
  };

  return (
    <AdminLayout
      title="Media Asset Library"
      subtitle="Upload images (PNG, JPG, WebP, GIF) and copy their URLs for blog covers or in-article visuals"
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
      <div className="space-y-6">
        {!isFirebaseCloudConnected && (
          <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-2xl text-amber-900 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span>
              <strong>Tip:</strong> Server uploads save to this workspace automatically. Connect Google (Firebase Cloud) to sync cloud media metadata across deployments as well.
            </span>
            <button
              type="button"
              onClick={() => connectFirebaseCloud().catch(() => {})}
              className="px-3 py-1.5 bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold rounded-xl shrink-0 cursor-pointer"
            >
              Connect Firebase Cloud
            </button>
          </div>
        )}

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

        {/* SEARCH BAR */}
        <div className="bg-white p-4 rounded-2xl border border-slate-200 flex items-center justify-between gap-4">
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
          <span className="text-xs font-semibold text-slate-500">{mediaList.length} files</span>
        </div>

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
              return (
                <div
                  key={m.id}
                  className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs group flex flex-col justify-between"
                >
                  <div className="h-32 bg-slate-100 flex items-center justify-center p-2 relative overflow-hidden">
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
                      <span>{m.source === 'cloud' ? 'Cloud' : 'Server'}</span>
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
