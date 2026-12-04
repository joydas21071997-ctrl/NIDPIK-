import React, { useEffect, useState, useMemo, useCallback } from 'react';
import { AdminLayout } from '../AdminLayout';
import { useApp } from '../../context/AppContext';
import { api } from '../../services/api';
import { auth } from '../../firebase/config';
import {
  saveArticleToFirestore,
  bulkScheduleArticlesInFirestore,
  autoPublishDueScheduledArticlesInFirestore,
  deleteArticleFromFirestore,
  cleanupLegacyDemoArticlesInFirestore,
  fetchAllArticlesFromFirestore,
  formatFirestoreErrorForUser
} from '../../services/firebaseSync';
import {
  getEffectiveArticleStatus,
  getArticlePublishMs,
  isArticleExcluded,
  getTomorrowDateStr,
  buildConsecutiveScheduleSlots,
  formatScheduledDisplay
} from '../../utils/articleVisibility';
import { sanitizeImageSrc } from '../../utils/url';
import {
  FileText,
  Plus,
  Search,
  Edit,
  Trash2,
  ExternalLink,
  RefreshCw,
  AlertCircle,
  CheckCircle,
  CalendarClock,
  Clock,
  Rocket,
  ArrowUp,
  ArrowDown,
  CheckSquare,
  Square,
  X
} from 'lucide-react';

export type StatusFilter = 'ALL' | 'PUBLISHED' | 'DRAFT' | 'SCHEDULED';

interface AdminArticlesPageProps {
  initialFilter?: StatusFilter;
}

export const AdminArticlesPage: React.FC<AdminArticlesPageProps> = ({ initialFilter = 'ALL' }) => {
  const { navigate, refreshPublicData, articles: appArticles, isFirebaseCloudConnected, hasPermission } = useApp();
  const [cloudArticles, setCloudArticles] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(initialFilter);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Multi-select & Bulk Actions State
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showBulkScheduler, setShowBulkScheduler] = useState(initialFilter === 'SCHEDULED');
  const [bulkStartDate, setBulkStartDate] = useState<string>(() => getTomorrowDateStr());
  const [bulkTime, setBulkTime] = useState<string>('09:00');
  const [bulkIntervalDays, setBulkIntervalDays] = useState<number>(1);
  const [bulkScheduling, setBulkScheduling] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);

  useEffect(() => {
    setStatusFilter(initialFilter);
    if (initialFilter === 'SCHEDULED') {
      setShowBulkScheduler(true);
    }
  }, [initialFilter]);

  const loadArticles = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const [firestoreItems, apiItems] = await Promise.all([
        fetchAllArticlesFromFirestore().catch(() => []),
        api.articles.getAll('ALL').catch(() => [])
      ]);

      const deletedSet = new Set<string>();
      const merged = new Map<string, any>();

      (appArticles || []).forEach((a) => {
        if (isArticleExcluded(a)) {
          if (a?.id) deletedSet.add(a.id);
        } else {
          merged.set(a.id, a);
        }
      });

      (Array.isArray(firestoreItems) ? firestoreItems : []).forEach((a: any) => {
        if (isArticleExcluded(a)) {
          if (a?.id) deletedSet.add(a.id);
          merged.delete(a?.id);
        } else {
          merged.set(a.id, a);
        }
      });

      (Array.isArray(apiItems) ? apiItems : []).forEach((a: any) => {
        if (isArticleExcluded(a)) {
          if (a?.id) deletedSet.add(a.id);
          merged.delete(a?.id);
        } else if (!deletedSet.has(a.id)) {
          merged.set(a.id, a);
        }
      });

      const mergedList = Array.from(merged.values()).filter((a) => !deletedSet.has(a.id) && !isArticleExcluded(a));
      setCloudArticles(mergedList);

      // Silently clean up any legacy non-kitchen demo docs in Firestore if previously synced
      if ((isFirebaseCloudConnected || auth.currentUser) && hasPermission('deleteArticles') && Array.isArray(firestoreItems)) {
        cleanupLegacyDemoArticlesInFirestore(firestoreItems).catch(() => {});
      }

      // Auto-promote any scheduled posts whose publish date & time has arrived
      const duePosts = mergedList.filter(
        (a) =>
          String(a.status || '').toUpperCase() === 'SCHEDULED' &&
          a.scheduledAt &&
          Date.parse(a.scheduledAt) <= Date.now()
      );
      if (duePosts.length > 0) {
        await Promise.all([
          api.articles.publishDue().catch(() => null),
          autoPublishDueScheduledArticlesInFirestore(mergedList).catch(() => [])
        ]);
      }
    } catch (err: any) {
      setError(formatFirestoreErrorForUser(err, 'Failed to load articles'));
    } finally {
      setLoading(false);
    }
  }, [appArticles, isFirebaseCloudConnected, hasPermission]);

  useEffect(() => {
    loadArticles();
  }, [loadArticles]);

  const sortedArticles = useMemo(() => {
    const map = new Map<string, any>();
    (appArticles || []).forEach((a) => {
      if (!isArticleExcluded(a)) map.set(a.id, a);
    });
    cloudArticles.forEach((a) => {
      if (isArticleExcluded(a)) {
        map.delete(a.id);
      } else {
        map.set(a.id, a);
      }
    });
    return Array.from(map.values())
      .filter((a) => !isArticleExcluded(a))
      .sort((a, b) => {
        const effA = getEffectiveArticleStatus(a);
        const effB = getEffectiveArticleStatus(b);

        // In Scheduled tab, sort chronologically ascending by scheduledAt (earliest upcoming first)
        if (statusFilter === 'SCHEDULED' && effA === 'SCHEDULED' && effB === 'SCHEDULED') {
          return String(a.scheduledAt || '').localeCompare(String(b.scheduledAt || ''));
        }

        const priority = (s: string) => (s === 'DRAFT' ? 3 : s === 'SCHEDULED' ? 2 : 1);
        const pDiff = priority(effB) - priority(effA);
        if (pDiff !== 0) return pDiff;

        return getArticlePublishMs(b) - getArticlePublishMs(a);
      });
  }, [appArticles, cloudArticles, statusFilter]);

  const counts = useMemo(() => {
    let published = 0;
    let draft = 0;
    let scheduled = 0;
    sortedArticles.forEach((a) => {
      const eff = getEffectiveArticleStatus(a);
      if (eff === 'DRAFT') draft++;
      else if (eff === 'SCHEDULED') scheduled++;
      else if (eff === 'PUBLISHED') published++;
    });
    return { all: sortedArticles.length, published, draft, scheduled };
  }, [sortedArticles]);

  const filtered = useMemo(() => {
    return sortedArticles.filter((a) => {
      const eff = getEffectiveArticleStatus(a);
      if (statusFilter === 'DRAFT' && eff !== 'DRAFT') return false;
      if (statusFilter === 'SCHEDULED' && eff !== 'SCHEDULED') return false;
      if (statusFilter === 'PUBLISHED' && eff !== 'PUBLISHED') return false;
      if (!search.trim()) return true;
      const q = search.trim().toLowerCase();
      return (
        a.title?.toLowerCase().includes(q) ||
        a.category?.toLowerCase().includes(q) ||
        a.slug?.toLowerCase().includes(q)
      );
    });
  }, [sortedArticles, statusFilter, search]);

  const articleById = useMemo(() => {
    const map = new Map<string, any>();
    sortedArticles.forEach((a) => map.set(a.id, a));
    return map;
  }, [sortedArticles]);

  const selectedQueueArticles = useMemo(() => {
    return selectedIds.map((id) => articleById.get(id)).filter(Boolean);
  }, [selectedIds, articleById]);

  const schedulePreviewSlots = useMemo(() => {
    return buildConsecutiveScheduleSlots(
      bulkStartDate,
      bulkTime,
      selectedQueueArticles.length,
      bulkIntervalDays
    );
  }, [bulkStartDate, bulkTime, selectedQueueArticles.length, bulkIntervalDays]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const selectNextDrafts = (limit: number) => {
    const draftIds = sortedArticles
      .filter((a) => getEffectiveArticleStatus(a) === 'DRAFT')
      .slice(0, limit)
      .map((a) => a.id);
    if (draftIds.length === 0) {
      setError('কোনো সেভ করা ড্রাফট পাওয়া যায়নি। প্রথমে New Article তৈরি করে Save Draft করুন।');
      return;
    }
    setError(null);
    setSelectedIds(draftIds);
    setShowBulkScheduler(true);
  };

  const moveSelectedOrder = (idx: number, dir: -1 | 1) => {
    setSelectedIds((prev) => {
      const next = [...prev];
      const target = idx + dir;
      if (target < 0 || target >= next.length) return prev;
      [next[idx], next[target]] = [next[target], next[idx]];
      return next;
    });
  };

  const handleBulkScheduleSubmit = async () => {
    if (selectedQueueArticles.length === 0) {
      setError('কমপক্ষে ১টি আর্টিকেল বা ড্রাফট সিলেক্ট করুন।');
      return;
    }
    setError(null);
    setSuccessMsg(null);
    setBulkScheduling(true);

    try {
      const scheduleBatchId = `batch_${Date.now()}`;
      const slots = buildConsecutiveScheduleSlots(
        bulkStartDate,
        bulkTime,
        selectedQueueArticles.length,
        bulkIntervalDays
      );

      // Verify first slot is in the future
      if (slots.length > 0 && Date.parse(slots[0].iso) <= Date.now()) {
        setError('প্রথম শিডিউল সময়টি অতীতে আছে — অনুগ্রহ করে ভবিষ্যতের তারিখ ও সময় দিন।');
        setBulkScheduling(false);
        return;
      }

      const apiItems = selectedQueueArticles.map((art, idx) => ({
        id: art.id,
        scheduledAt: slots[idx].iso,
        publishedAt: slots[idx].dateStr
      }));

      let backendOk = false;
      let cloudOk = false;

      try {
        await api.articles.bulkSchedule(apiItems, scheduleBatchId);
        backendOk = true;
      } catch {
        // Fallback when static hosting is active
      }

      if (isFirebaseCloudConnected) {
        await bulkScheduleArticlesInFirestore(
          selectedQueueArticles.map((art, idx) => ({
            article: art,
            scheduledAt: slots[idx].iso,
            publishedAt: slots[idx].dateStr,
            scheduleBatchId
          }))
        );
        cloudOk = true;
      }

      if (!backendOk && !cloudOk) {
        throw new Error('Firebase Cloud কানেক্ট করা নেই বা ব্যাকএন্ড পাওয়া যায়নি। উপরে "Connect Firebase Cloud" দিয়ে আবার চেষ্টা করুন।');
      }

      setSuccessMsg(
        `সফলভাবে ${selectedQueueArticles.length}টি পোস্ট প্রতিদিন ${bulkTime} সময়ে (পরপর ${selectedQueueArticles.length} দিনের জন্য) শিডিউল করা হয়েছে!`
      );
      setSelectedIds([]);
      await refreshPublicData();
      await loadArticles();
      setStatusFilter('SCHEDULED');
      navigate('/admin/articles/scheduled');
    } catch (err: any) {
      setError(formatFirestoreErrorForUser(err, 'Bulk scheduling failed'));
    } finally {
      setBulkScheduling(false);
    }
  };

  const handleQuickStatusChange = async (art: any, nextStatus: 'PUBLISHED' | 'DRAFT') => {
    setError(null);
    setSuccessMsg(null);
    setBusyId(art.id);
    try {
      const todayStr = new Date().toISOString().split('T')[0];
      const updated: Record<string, any> = {
        ...art,
        status: nextStatus,
        publishedAt: nextStatus === 'PUBLISHED' ? todayStr : art.publishedAt || todayStr,
        updatedAt: todayStr
      };
      delete updated.scheduledAt;
      delete updated.scheduleBatchId;

      if (isFirebaseCloudConnected) {
        await saveArticleToFirestore(updated as any);
      }
      await api.articles.update(art.id, updated).catch(() => null);

      setSuccessMsg(
        nextStatus === 'PUBLISHED'
          ? `"${art.title}" এখন লাইভ পাবলিশ হয়েছে!`
          : `"${art.title}" ড্রাফট সেকশনে সরানো হয়েছে।`
      );
      await refreshPublicData();
      await loadArticles();
    } catch (err: any) {
      setError(formatFirestoreErrorForUser(err, 'Failed to update status'));
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    const target = sortedArticles.find((a) => a.id === id);
    try {
      if (isFirebaseCloudConnected || auth.currentUser) {
        await deleteArticleFromFirestore(id, target?.title);
      }
      await api.articles.delete(id).catch((apiErr) => {
        if (!auth.currentUser && !isFirebaseCloudConnected) throw apiErr;
      });
      setCloudArticles((prev) => prev.filter((a) => a.id !== id));
      setSelectedIds((prev) => prev.filter((sid) => sid !== id));
      setPendingDeleteId(null);
      setSuccessMsg(`"${target?.title || 'Article'}" স্থায়ীভাবে ডিলিট করা হয়েছে।`);
      await refreshPublicData();
    } catch (err: any) {
      setError(formatFirestoreErrorForUser(err, 'Failed to delete article'));
      setPendingDeleteId(null);
    }
  };

  const handleBulkStatusUpdate = async (nextStatus: 'PUBLISHED' | 'DRAFT') => {
    if (selectedQueueArticles.length === 0) return;
    setError(null);
    setSuccessMsg(null);
    setBulkBusy(true);
    setConfirmBulkDelete(false);
    try {
      const todayStr = new Date().toISOString().split('T')[0];
      const nowMs = Date.now();
      let updatedCount = 0;
      for (const art of selectedQueueArticles) {
        const updated: Record<string, any> = {
          ...art,
          status: nextStatus,
          publishedAt: nextStatus === 'PUBLISHED' ? todayStr : art.publishedAt || todayStr,
          publishedTimestamp: nextStatus === 'PUBLISHED' ? nowMs : art.publishedTimestamp,
          updatedAt: todayStr
        };
        delete updated.scheduledAt;
        delete updated.scheduleBatchId;
        if (isFirebaseCloudConnected || auth.currentUser) {
          await saveArticleToFirestore(updated as any);
        }
        await api.articles.update(art.id, updated).catch(() => null);
        updatedCount++;
      }
      setSelectedIds([]);
      setSuccessMsg(
        nextStatus === 'PUBLISHED'
          ? `সফলভাবে ${updatedCount}টি আর্টিকেল একসাথে পাবলিশ করা হয়েছে!`
          : `${updatedCount}টি আর্টিকেল ড্রাফটে সরানো হয়েছে।`
      );
      await refreshPublicData();
      await loadArticles();
    } catch (err: any) {
      setError(formatFirestoreErrorForUser(err, 'Bulk update failed'));
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    setError(null);
    setSuccessMsg(null);
    setBulkBusy(true);
    try {
      const idsToDelete = [...selectedIds];
      for (const id of idsToDelete) {
        const target = sortedArticles.find((a) => a.id === id);
        if (isFirebaseCloudConnected || auth.currentUser) {
          await deleteArticleFromFirestore(id, target?.title);
        }
        await api.articles.delete(id).catch((apiErr) => {
          if (!auth.currentUser && !isFirebaseCloudConnected) throw apiErr;
        });
      }
      setCloudArticles((prev) => prev.filter((a) => !idsToDelete.includes(a.id)));
      setSelectedIds([]);
      setConfirmBulkDelete(false);
      setSuccessMsg(`${idsToDelete.length}টি আর্টিকেল স্থায়ীভাবে ডিলিট করা হয়েছে।`);
      await refreshPublicData();
    } catch (err: any) {
      setError(formatFirestoreErrorForUser(err, 'Bulk delete failed'));
      setConfirmBulkDelete(false);
    } finally {
      setBulkBusy(false);
    }
  };

  const pageMeta =
    statusFilter === 'DRAFT'
      ? {
          title: 'Saved Drafts',
          subtitle: 'ব্যাকএন্ড ও Cloud Firestore-এ সেভ করা ড্রাফটসমূহ — এখান থেকে এডিট, একসাথে শিডিউল বা পাবলিশ করুন'
        }
      : statusFilter === 'SCHEDULED'
      ? {
          title: 'Scheduled Publishing Queue',
          subtitle: 'নির্ধারিত তারিখ ও সময়ে অটো-পাবলিশ হওয়া পোস্টের তালিকা এবং Multi-Day ড্রিপ শিডিউলার'
        }
      : {
          title: 'Editorial Articles',
          subtitle: 'Manage published articles, saved drafts, and automated scheduled posts'
        };

  return (
    <AdminLayout
      title={pageMeta.title}
      subtitle={pageMeta.subtitle}
      actions={
        <div className="flex items-center flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setShowBulkScheduler((prev) => !prev)}
            className={`flex items-center gap-1.5 px-3 py-2 font-bold text-xs rounded-xl transition-colors cursor-pointer border ${
              showBulkScheduler
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border-indigo-200'
            }`}
          >
            <CalendarClock className="w-3.5 h-3.5" />
            <span>Bulk Multi-Day Schedule</span>
          </button>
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
        {successMsg && (
          <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-2xl text-emerald-700 text-xs flex items-center gap-2">
            <CheckCircle className="w-4 h-4 shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        {/* BULK MULTI-DAY SCHEDULER PANEL */}
        {showBulkScheduler && (
          <div className="bg-gradient-to-br from-indigo-50 via-white to-blue-50/60 p-5 rounded-2xl border border-indigo-200 shadow-2xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <CalendarClock className="w-5 h-5 text-indigo-600 shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-sm font-extrabold text-slate-900">
                    Multi-Day Bulk Scheduler (একসাথে একাধিক দিনের পোস্ট শিডিউল)
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    যেমন: আজকে ৫টি ড্রাফট সিলেক্ট করে Start Date ও একই Daily Time সেট করলে পরপর ৫ দিন প্রতিদিন ঠিক সেই সময়ে ১টি করে পোস্ট অটো-পাবলিশ হয়ে যাবে।
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => selectNextDrafts(5)}
                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold rounded-xl cursor-pointer transition-colors"
                >
                  Auto-Pick 5 Drafts
                </button>
                <button
                  type="button"
                  onClick={() => setShowBulkScheduler(false)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                  title="Close Bulk Scheduler"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* DATE, TIME & FREQUENCY CONTROLS */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-white p-3.5 rounded-xl border border-indigo-100">
              <div>
                <label className="text-[11px] font-bold text-slate-700 block mb-1">
                  1. Start Date (প্রথম পোস্ট কবে হবে)
                </label>
                <input
                  type="date"
                  value={bulkStartDate}
                  onChange={(e) => setBulkStartDate(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:bg-white focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-700 block mb-1">
                  2. Daily Time (প্রতিদিন ঠিক কোন সময়ে)
                </label>
                <input
                  type="time"
                  value={bulkTime}
                  onChange={(e) => setBulkTime(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:bg-white focus:outline-none focus:border-indigo-500"
                />
                <div className="flex items-center gap-1 flex-wrap mt-1.5">
                  {['09:00', '12:00', '18:00', '20:00'].map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setBulkTime(t)}
                      className={`px-2 py-0.5 text-[10px] font-bold rounded border cursor-pointer ${
                        bulkTime === t
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-indigo-50'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-700 block mb-1">
                  3. Interval (কতদিন পর পর)
                </label>
                <select
                  value={bulkIntervalDays}
                  onChange={(e) => setBulkIntervalDays(Number(e.target.value) || 1)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:bg-white focus:outline-none focus:border-indigo-500"
                >
                  <option value={1}>Every 1 Day (পরপর প্রতিদিন)</option>
                  <option value={2}>Every 2 Days (একদিন পর পর)</option>
                  <option value={3}>Every 3 Days</option>
                  <option value={7}>Every 7 Days (Weekly)</option>
                </select>
              </div>
            </div>

            {/* SELECTED QUEUE PREVIEW */}
            {selectedQueueArticles.length === 0 ? (
              <div className="p-4 bg-white/80 border border-dashed border-indigo-300 rounded-xl text-center text-xs text-slate-600 space-y-2">
                <p>নিচের তালিকা থেকে যেসব ড্রাফট বা পোস্ট শিডিউল করতে চান সেগুলোর বাঁ দিকের চেকবক্সে টিক দিন, অথবা <strong>"Auto-Pick 5 Drafts"</strong> বাটনে ক্লিক করুন।</p>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-800">
                    Schedule Sequence Preview ({selectedQueueArticles.length} posts selected):
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedIds([])}
                    className="text-rose-600 font-semibold hover:underline cursor-pointer"
                  >
                    Clear Selection
                  </button>
                </div>

                <div className="bg-white rounded-xl border border-indigo-100 divide-y divide-slate-100 max-h-64 overflow-y-auto">
                  {selectedQueueArticles.map((art, idx) => (
                    <div key={art.id} className="p-2.5 flex items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 font-bold text-[10px] shrink-0 border border-indigo-200">
                          Day {idx + 1}
                        </span>
                        <span className="font-semibold text-slate-900 truncate">{art.title}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[11px] font-mono text-indigo-700 bg-indigo-50/70 px-2 py-0.5 rounded">
                          {schedulePreviewSlots[idx]?.display}
                        </span>
                        <button
                          type="button"
                          onClick={() => moveSelectedOrder(idx, -1)}
                          disabled={idx === 0}
                          className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 cursor-pointer"
                          title="Move earlier"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveSelectedOrder(idx, 1)}
                          disabled={idx === selectedQueueArticles.length - 1}
                          className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 cursor-pointer"
                          title="Move later"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleSelect(art.id)}
                          className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                          title="Remove from queue"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={bulkScheduling}
                    onClick={handleBulkScheduleSubmit}
                    className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>
                      {bulkScheduling
                        ? 'Scheduling Queue...'
                        : `Confirm & Schedule All (${selectedQueueArticles.length} Posts)`}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* STATUS FILTER TABS & SEARCH */}
        <div className="bg-white p-4 rounded-2xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 flex-wrap">
            {[
              { id: 'ALL' as StatusFilter, label: `All (${counts.all})`, path: '/admin/articles' },
              { id: 'DRAFT' as StatusFilter, label: `📝 Drafts (${counts.draft})`, path: '/admin/articles/drafts' },
              { id: 'SCHEDULED' as StatusFilter, label: `🕒 Scheduled (${counts.scheduled})`, path: '/admin/articles/scheduled' },
              { id: 'PUBLISHED' as StatusFilter, label: `🚀 Published (${counts.published})`, path: null }
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setStatusFilter(tab.id);
                  if (tab.path) {
                    navigate(tab.path, { scroll: false });
                  }
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                  statusFilter === tab.id
                    ? tab.id === 'DRAFT'
                      ? 'bg-amber-600 text-white shadow-2xs'
                      : tab.id === 'SCHEDULED'
                      ? 'bg-indigo-600 text-white shadow-2xs'
                      : 'bg-blue-600 text-white shadow-2xs'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 flex-1 sm:justify-end">
            {filtered.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const visibleIds = filtered.map((a) => a.id);
                  const allSelected = visibleIds.every((id) => selectedIds.includes(id));
                  if (allSelected) {
                    setSelectedIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
                    setConfirmBulkDelete(false);
                  } else {
                    setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
                  }
                }}
                className="px-2.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold rounded-xl whitespace-nowrap cursor-pointer"
              >
                {filtered.every((a) => selectedIds.includes(a.id)) ? 'Deselect All' : 'Select All'}
              </button>
            )}
            <div className="relative flex-1 sm:max-w-xs">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search articles, drafts, or scheduled..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:bg-white focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>
        </div>

        {/* MULTI-SELECT BULK ACTION BAR */}
        {selectedIds.length > 0 && (
          <div className="p-3.5 bg-blue-50 border border-blue-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 font-bold text-blue-950">
              <CheckSquare className="w-4 h-4 text-blue-600 shrink-0" />
              <span>{selectedIds.length}টি আর্টিকেল সিলেক্ট করা হয়েছে</span>
            </div>
            <div className="flex items-center flex-wrap gap-1.5">
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => handleBulkStatusUpdate('PUBLISHED')}
                className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-lg cursor-pointer disabled:opacity-50 flex items-center gap-1"
              >
                <Rocket className="w-3.5 h-3.5" />
                <span>Publish Selected</span>
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => handleBulkStatusUpdate('DRAFT')}
                className="px-2.5 py-1.5 bg-white hover:bg-amber-50 text-amber-800 border border-amber-200 font-bold rounded-lg cursor-pointer disabled:opacity-50"
              >
                Move to Draft
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => setShowBulkScheduler(true)}
                className="px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-lg cursor-pointer disabled:opacity-50 flex items-center gap-1"
              >
                <CalendarClock className="w-3.5 h-3.5" />
                <span>Bulk Schedule</span>
              </button>

              {confirmBulkDelete ? (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={handleBulkDelete}
                    className="px-3 py-1.5 bg-rose-600 hover:bg-rose-500 text-white font-bold rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    {bulkBusy ? 'Deleting...' : `Confirm Delete (${selectedIds.length})`}
                  </button>
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => setConfirmBulkDelete(false)}
                    className="px-2.5 py-1.5 bg-white border border-slate-200 text-slate-600 font-semibold rounded-lg cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => setConfirmBulkDelete(true)}
                  className="px-2.5 py-1.5 bg-rose-600 hover:bg-rose-500 text-white font-bold rounded-lg cursor-pointer disabled:opacity-50 flex items-center gap-1"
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
                className="px-2.5 py-1.5 bg-white border border-slate-200 text-slate-600 hover:text-slate-900 font-semibold rounded-lg cursor-pointer"
              >
                Clear
              </button>
            </div>
          </div>
        )}

        {/* ARTICLES LIST */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
          {loading && filtered.length === 0 ? (
            <div className="py-24 text-center text-xs text-slate-400">Loading articles, drafts &amp; scheduled queue...</div>
          ) : filtered.length === 0 ? (
            <div className="py-20 text-center space-y-2">
              <FileText className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-semibold text-slate-700">
                {statusFilter === 'DRAFT'
                  ? 'কোনো ড্রাফট আর্টিকেল নেই'
                  : statusFilter === 'SCHEDULED'
                  ? 'কোনো শিডিউল করা পোস্ট নেই'
                  : 'No articles found'}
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
                const status = getEffectiveArticleStatus(art);
                const isSelected = selectedIds.includes(art.id);
                const schedInfo = status === 'SCHEDULED' ? formatScheduledDisplay(art.scheduledAt) : null;

                return (
                  <div
                    key={art.id}
                    className={`p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors ${
                      isSelected ? 'bg-indigo-50/50' : 'hover:bg-slate-50/70'
                    }`}
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <button
                        type="button"
                        onClick={() => toggleSelect(art.id)}
                        className="mt-1 text-slate-400 hover:text-indigo-600 cursor-pointer shrink-0"
                        title="Select for Bulk Multi-Day Schedule"
                      >
                        {isSelected ? (
                          <CheckSquare className="w-4 h-4 text-indigo-600" />
                        ) : (
                          <Square className="w-4 h-4" />
                        )}
                      </button>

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
                              status === 'PUBLISHED'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : status === 'SCHEDULED'
                                ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                                : 'bg-amber-50 text-amber-700 border border-amber-200'
                            }`}
                          >
                            {status === 'SCHEDULED' ? '🕒 SCHEDULED' : status === 'DRAFT' ? '📝 DRAFT' : status}
                          </span>
                          {schedInfo && (
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-indigo-600/10 text-indigo-800 border border-indigo-200">
                              {schedInfo.label} ({schedInfo.countdown})
                            </span>
                          )}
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

                    <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center flex-wrap">
                      {(status === 'DRAFT' || status === 'SCHEDULED') && (
                        <button
                          type="button"
                          disabled={busyId === art.id}
                          onClick={() => handleQuickStatusChange(art, 'PUBLISHED')}
                          className="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded-lg transition-colors text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          title="Publish live immediately"
                        >
                          <Rocket className="w-3.5 h-3.5" />
                          <span>Publish Now</span>
                        </button>
                      )}
                      {status === 'SCHEDULED' && (
                        <button
                          type="button"
                          disabled={busyId === art.id}
                          onClick={() => handleQuickStatusChange(art, 'DRAFT')}
                          className="px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-700 rounded-lg transition-colors text-[11px] font-bold cursor-pointer disabled:opacity-50"
                          title="Move back to Drafts"
                        >
                          To Draft
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => navigate(`/admin/articles/${art.id}`)}
                        className="px-2.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-lg transition-colors text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                        title="Edit or schedule article"
                      >
                        <Edit className="w-3.5 h-3.5" />
                        <span>{status === 'DRAFT' ? 'Edit / Schedule' : 'Edit'}</span>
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
