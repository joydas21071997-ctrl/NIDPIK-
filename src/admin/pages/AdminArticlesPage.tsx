import React, { useEffect, useState, useMemo, useCallback } from 'react';
import { AdminLayout } from '../AdminLayout';
import { useApp } from '../../context/AppContext';
import { api } from '../../services/api';
import {
  deleteArticleFromFirestore,
  fetchAllArticlesFromFirestore,
  formatFirestoreErrorForUser
} from '../../services/firebaseSync';
import { sanitizeImageSrc } from '../../utils/url';
import {
  FileText,
  Plus,
  Search,
  Edit,
  Trash2,
  ExternalLink,
  RefreshCw,
  AlertCircle
} from 'lucide-react';

type StatusFilter = 'ALL' | 'PUBLISHED' | 'DRAFT';

export const AdminArticlesPage: React.FC = () => {
  const { navigate, refreshPublicData, articles: appArticles } = useApp();
  const [cloudArticles, setCloudArticles] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const loadArticles = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const [firestoreItems, apiItems] = await Promise.all([
        fetchAllArticlesFromFirestore().catch(() => []),
        api.articles.getAll().catch(() => [])
      ]);

      const merged = new Map<string, any>();
      (appArticles || []).forEach((a) => merged.set(a.id, a));
      (Array.isArray(apiItems) ? apiItems : []).forEach((a: any) => merged.set(a.id, a));
      (Array.isArray(firestoreItems) ? firestoreItems : []).forEach((a: any) => merged.set(a.id, a));

      setCloudArticles(Array.from(merged.values()));
    } catch (err: any) {
      setError(formatFirestoreErrorForUser(err, 'Failed to load articles'));
    } finally {
      setLoading(false);
    }
  }, [appArticles]);

  useEffect(() => {
    loadArticles();
  }, [loadArticles]);

  const sortedArticles = useMemo(() => {
    const map = new Map<string, any>();
    (appArticles || []).forEach((a) => map.set(a.id, a));
    cloudArticles.forEach((a) => map.set(a.id, a));
    return Array.from(map.values()).sort((a, b) => {
      // Show DRAFT articles and most recently updated posts first so saved drafts are immediately visible
      const aDraft = (a.status || 'PUBLISHED') === 'DRAFT' ? 1 : 0;
      const bDraft = (b.status || 'PUBLISHED') === 'DRAFT' ? 1 : 0;
      if (aDraft !== bDraft) return bDraft - aDraft;
      const dateA = String(a.updatedAt || a.publishedAt || '');
      const dateB = String(b.updatedAt || b.publishedAt || '');
      return dateB.localeCompare(dateA);
    });
  }, [appArticles, cloudArticles]);

  const counts = useMemo(() => {
    let published = 0;
    let draft = 0;
    sortedArticles.forEach((a) => {
      if ((a.status || 'PUBLISHED') === 'DRAFT') draft++;
      else published++;
    });
    return { all: sortedArticles.length, published, draft };
  }, [sortedArticles]);

  const filtered = useMemo(() => {
    return sortedArticles.filter((a) => {
      const normalizedStatus = (a.status || 'PUBLISHED').toUpperCase();
      if (statusFilter === 'DRAFT' && normalizedStatus !== 'DRAFT') return false;
      if (statusFilter === 'PUBLISHED' && normalizedStatus !== 'PUBLISHED' && normalizedStatus !== 'ACTIVE') return false;
      if (!search.trim()) return true;
      const q = search.trim().toLowerCase();
      return (
        a.title?.toLowerCase().includes(q) ||
        a.category?.toLowerCase().includes(q) ||
        a.slug?.toLowerCase().includes(q)
      );
    });
  }, [sortedArticles, statusFilter, search]);

  const handleDelete = async (id: string) => {
    setError(null);
    try {
      await deleteArticleFromFirestore(id);
      await api.articles.delete(id).catch(() => {});
      setCloudArticles((prev) => prev.filter((a) => a.id !== id));
      setPendingDeleteId(null);
      await refreshPublicData();
    } catch (err: any) {
      setError(formatFirestoreErrorForUser(err, 'Failed to delete article'));
      setPendingDeleteId(null);
    }
  };

  return (
    <AdminLayout
      title="Editorial Articles"
      subtitle="Manage published articles and saved drafts stored in Cloud Firestore"
      actions={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              refreshPublicData().then(() => loadArticles());
            }}
            className="flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-bold text-xs rounded-xl transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => navigate('/admin/articles/new')}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs rounded-xl shadow-xs transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>New Article</span>
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {error && (
          <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl text-rose-700 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* STATUS FILTER TABS & SEARCH */}
        <div className="bg-white p-4 rounded-2xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 flex-wrap">
            {[
              { id: 'ALL' as StatusFilter, label: `All (${counts.all})` },
              { id: 'DRAFT' as StatusFilter, label: `📝 Drafts (${counts.draft})` },
              { id: 'PUBLISHED' as StatusFilter, label: `🚀 Published (${counts.published})` }
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                  statusFilter === tab.id
                    ? tab.id === 'DRAFT'
                      ? 'bg-amber-600 text-white shadow-2xs'
                      : 'bg-blue-600 text-white shadow-2xs'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative flex-1 sm:max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search articles or drafts..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:bg-white focus:outline-none focus:border-blue-500"
            />
          </div>
        </div>

        {/* ARTICLES LIST */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
          {loading && filtered.length === 0 ? (
            <div className="py-24 text-center text-xs text-slate-400">Loading articles &amp; drafts...</div>
          ) : filtered.length === 0 ? (
            <div className="py-20 text-center space-y-2">
              <FileText className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-semibold text-slate-700">
                {statusFilter === 'DRAFT' ? 'No draft articles found' : 'No articles found'}
              </p>
              <button
                type="button"
                onClick={() => navigate('/admin/articles/new')}
                className="px-3.5 py-2 bg-blue-600 text-white text-xs font-bold rounded-xl cursor-pointer"
              >
                Create New Article
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filtered.map((art) => {
                const thumbSrc = sanitizeImageSrc(art.coverImage || art.image, '');
                const status = (art.status || 'PUBLISHED').toUpperCase();
                return (
                  <div
                    key={art.id}
                    className="p-4 sm:p-5 flex items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
                  >
                    <div className="flex items-start gap-4 min-w-0">
                      <div className="w-16 h-12 bg-slate-100 rounded-xl overflow-hidden shrink-0 border border-slate-200">
                        {thumbSrc ? (
                          <img src={thumbSrc} alt={art.title} className="w-full h-full object-cover" />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-slate-300">
                            <FileText className="w-5 h-5" />
                          </div>
                        )}
                      </div>

                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className="text-xs font-bold text-slate-900 hover:text-blue-600 cursor-pointer truncate max-w-md"
                            onClick={() => navigate(`/admin/articles/${art.id}`)}
                          >
                            {art.title}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase ${
                              status === 'PUBLISHED' || status === 'ACTIVE'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-amber-50 text-amber-700 border border-amber-200'
                            }`}
                          >
                            {status}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 text-[11px] text-slate-500 mt-1 flex-wrap">
                          <span className="font-semibold text-slate-700">{art.category || 'General'}</span>
                          <span>•</span>
                          <span>{art.readTime || art.readingTime || '4 min read'}</span>
                          <span>•</span>
                          <span className="font-mono text-slate-400">/{art.slug}</span>
                          {(art.updatedAt || art.publishedAt) && (
                            <>
                              <span>•</span>
                              <span className="text-slate-400">Updated {art.updatedAt || art.publishedAt}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => navigate(`/admin/articles/${art.id}`)}
                        className="px-2.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-lg transition-colors text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                        title="Edit article"
                      >
                        <Edit className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Edit</span>
                      </button>
                      <a
                        href={`/articles/${art.slug}`}
                        target="_blank"
                        rel="noreferrer"
                        className="p-1.5 hover:bg-slate-100 text-slate-400 hover:text-slate-700 rounded-lg transition-colors"
                        title="Live preview"
                      >
                        <ExternalLink className="w-4 h-4" />
                      </a>
                      {pendingDeleteId === art.id ? (
                        <button
                          type="button"
                          onClick={() => handleDelete(art.id)}
                          className="px-2.5 py-1 bg-rose-600 text-white text-[11px] font-bold rounded-lg cursor-pointer"
                        >
                          Confirm Delete
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setPendingDeleteId(art.id)}
                          className="p-1.5 hover:bg-rose-50 text-slate-400 hover:text-rose-600 rounded-lg transition-colors cursor-pointer"
                          title="Delete"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </AdminLayout>
  );
};
