import React, { useEffect, useState } from 'react';
import { AdminLayout } from '../AdminLayout';
import { useApp } from '../../context/AppContext';
import { api } from '../../services/api';
import {
  Save,
  ArrowLeft,
  ExternalLink,
  Sparkles,
  CheckCircle,
  AlertCircle,
  Eye,
  Plus,
  Trash2,
  Bot,
  HelpCircle,
  Check,
  Upload,
  Cloud,
  CalendarClock,
  Clock
} from 'lucide-react';
import {
  saveArticleToFirestore,
  fetchArticleFromFirestore,
  uploadMediaWithFallback,
  formatFirestoreErrorForUser
} from '../../services/firebaseSync';
import {
  fromLocalDateAndTime,
  toLocalDateTimeParts,
  getTomorrowDateStr
} from '../../utils/articleVisibility';
import { sanitizeImageSrc } from '../../utils/url';
import { RichArticleEditor } from '../components/RichArticleEditor';
import { ArticleContentRenderer } from '../../components/ArticleContentRenderer';
import { TableOfContents } from '../../components/TableOfContents';
import {
  analyzeArticleContentSignals,
  extractTableOfContentsTree,
  renderArticleToSafeHtml
} from '../../utils/articleContent';

interface Props {
  articleId?: string;
}

export const AdminArticleEditPage: React.FC<Props> = ({ articleId }) => {
  const {
    navigate,
    refreshPublicData,
    products,
    authors,
    categories,
    articles,
    getArticleBySlug,
    isFirebaseCloudConnected,
    firebaseCloudEmail,
    connectFirebaseCloud
  } = useApp();
  const isNew = !articleId || articleId === 'new';

  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'content' | 'metadata' | 'preview' | 'seo' | 'geo' | 'schema'>('content');

  const [formData, setFormData] = useState({
    title: '',
    slug: '',
    excerpt: '',
    content: '',
    coverImage: '',
    category: 'Guides',
    authorId: 'rahul-mehta',
    readTime: '5 min read',
    tags: ['buying-advice', 'india'] as string[],
    status: 'PUBLISHED' as 'DRAFT' | 'PUBLISHED' | 'SCHEDULED' | 'ARCHIVED',
    scheduledAt: '',
    relatedProductIds: [] as string[],
    seoTitle: '',
    seoDescription: '',
    canonicalUrl: '',
    ogImage: '',
    geoTargetQuery: '',
    geoSummary: '',
    geoKeyFacts: [] as string[],
    geoFaqs: [] as { question: string; answer: string }[],
    customJsonLd: ''
  });

  const [originalPublishMeta, setOriginalPublishMeta] = useState<{
    status?: string;
    publishedAt?: string;
    createdAt?: string;
    publishedTimestamp?: number;
  }>({});
  const [newTag, setNewTag] = useState('');
  const [newGeoFact, setNewGeoFact] = useState('');
  const [newFaqQuestion, setNewFaqQuestion] = useState('');
  const [newFaqAnswer, setNewFaqAnswer] = useState('');
  const [uploadingCover, setUploadingCover] = useState(false);
  const [uploadingBodyImg, setUploadingBodyImg] = useState(false);
  const [connectingCloud, setConnectingCloud] = useState(false);
  const [showScheduleBox, setShowScheduleBox] = useState(false);
  const [scheduledDate, setScheduledDate] = useState(() => getTomorrowDateStr());
  const [scheduledTime, setScheduledTime] = useState('09:00');

  useEffect(() => {
    let active = true;
    if (!isNew && articleId) {
      setLoading(true);
      const hydrateForm = (art: any) => {
        if (!active || !art) return;
        setOriginalPublishMeta({
          status: art.status,
          publishedAt: art.publishedAt,
          createdAt: art.createdAt,
          publishedTimestamp: art.publishedTimestamp
        });
        setFormData({
          title: art.title || '',
          slug: art.slug || '',
          excerpt: art.excerpt || '',
          content: renderArticleToSafeHtml(
            art.content || art.paragraphs || ''
          ),
          coverImage: art.coverImage || art.image || '',
          category: art.category || 'Guides',
          authorId: art.authorId || art.author?.id || (authors[0]?.id || ''),
          readTime: art.readTime || art.readingTime || (art.readTimeMinutes ? `${art.readTimeMinutes} min read` : '5 min read'),
          tags: Array.isArray(art.tags) ? art.tags : [],
          status: (art.status as any) || 'PUBLISHED',
          scheduledAt: art.scheduledAt || '',
          relatedProductIds: Array.isArray(art.relatedProductIds)
            ? art.relatedProductIds
            : (Array.isArray(art.recommendedProductIds) ? art.recommendedProductIds : []),
          seoTitle: art.seoTitle || art.title || '',
          seoDescription: art.seoDescription || art.excerpt || '',
          canonicalUrl: art.canonicalUrl || '',
          ogImage: art.ogImage || art.image || '',
          geoTargetQuery: art.geoTargetQuery || '',
          geoSummary: art.geoSummary || '',
          geoKeyFacts: Array.isArray(art.geoKeyFacts) ? art.geoKeyFacts : [],
          geoFaqs: Array.isArray(art.geoFaqs) ? art.geoFaqs : [],
          customJsonLd: typeof art.customJsonLd === 'string' ? art.customJsonLd : ''
        });
        if (art.scheduledAt) {
          const parts = toLocalDateTimeParts(art.scheduledAt);
          setScheduledDate(parts.date);
          setScheduledTime(parts.time);
        }
        if (String(art.status || '').toUpperCase() === 'SCHEDULED') {
          setShowScheduleBox(true);
        }
      };

      (async () => {
        try {
          const apiArt = await api.articles.getOne(articleId).catch(() => null);
          if (apiArt) {
            hydrateForm(apiArt);
            return;
          }
          const cloudArt = await fetchArticleFromFirestore(articleId);
          if (cloudArt) {
            hydrateForm(cloudArt);
            return;
          }
          const localArt =
            (articles || []).find((a) => a.id === articleId || a.slug === articleId) ||
            (getArticleBySlug ? getArticleBySlug(articleId) : undefined);
          if (localArt) {
            hydrateForm(localArt);
          } else if (active) {
            setError('Article not found');
          }
        } catch (err: any) {
          if (active) setError(err?.message || 'Article not found');
        } finally {
          if (active) setLoading(false);
        }
      })();
    }
    return () => {
      active = false;
    };
  }, [articleId, isNew]);

  const generateSlug = () => {
    if (!formData.title) return;
    const s = formData.title
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9\s-]/g, '')
      .replace(/\s+/g, '-');
    setFormData(prev => ({ ...prev, slug: s }));
  };

  const uploadImageFile = async (file: File): Promise<string> => {
    const uploaded = await uploadMediaWithFallback(file, 'articles', (f) => api.media.upload(f));
    return uploaded.url;
  };

  const uploadBodyImageFile = async (file: File): Promise<string> => {
    setError(null);
    setUploadingBodyImg(true);
    try {
      return await uploadImageFile(file);
    } catch (err: any) {
      const msg = formatFirestoreErrorForUser(err, 'Image upload failed. Use PNG, JPG, WebP, or GIF (max 10MB).');
      setError(msg);
      throw new Error(msg);
    } finally {
      setUploadingBodyImg(false);
    }
  };

  const handleCoverImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setSuccessMsg(null);
    setUploadingCover(true);
    try {
      const uploadedUrl = await uploadImageFile(file);
      setFormData((prev) => ({
        ...prev,
        coverImage: uploadedUrl,
        ogImage: prev.ogImage || uploadedUrl
      }));
      setSuccessMsg('Cover thumbnail uploaded and attached!');
    } catch (err: any) {
      setError(formatFirestoreErrorForUser(err, 'Cover image upload failed. Use PNG, JPG, WebP, or GIF (max 10MB).'));
    } finally {
      setUploadingCover(false);
      e.target.value = '';
    }
  };

  const executeSave = async (overrideStatus?: 'DRAFT' | 'PUBLISHED' | 'SCHEDULED' | 'ARCHIVED') => {
    setError(null);
    setSuccessMsg(null);

    if (!formData.title.trim()) {
      setError('অনুগ্রহ করে প্রথমে Article Headline (শিরোনাম) লিখুন, তারপর Save Draft, Schedule বা Publish দিন।');
      setActiveTab('content');
      return;
    }

    const effectiveStatus = overrideStatus || formData.status;
    let computedScheduledIso: string | undefined;

    if (effectiveStatus === 'SCHEDULED') {
      if (!scheduledDate || !scheduledTime) {
        setError('অনুগ্রহ করে শিডিউল করার জন্য সঠিক তারিখ ও সময় নির্বাচন করুন।');
        return;
      }
      try {
        computedScheduledIso = fromLocalDateAndTime(scheduledDate, scheduledTime);
      } catch (e: any) {
        setError(e?.message || 'Invalid schedule date/time');
        return;
      }
    }

    setSaving(true);
    try {
      let finalSlug = formData.slug.trim();
      if (!finalSlug) {
        finalSlug = formData.title
          .toLowerCase()
          .trim()
          .replace(/[^a-z0-9\s-]/g, '')
          .replace(/\s+/g, '-');
      }

      const id = isNew ? finalSlug || ('art_' + Date.now()) : articleId;
      const cleanContentParagraphs = formData.content
        .replace(/<[^>]*>/g, '\n')
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);

      if (formData.customJsonLd.trim()) {
        try {
          JSON.parse(formData.customJsonLd.trim());
        } catch {
          setError('Custom Schema (JSON-LD) এ JSON সিনট্যাক্স ভুল রয়েছে। অনুগ্রহ করে সঠিক JSON দিন অথবা খালি রাখুন।');
          setActiveTab('schema');
          setSaving(false);
          return;
        }
      }

      const nowIso = new Date().toISOString();
      const computedPublishedTimestamp =
        effectiveStatus === 'SCHEDULED' && computedScheduledIso
          ? Date.parse(computedScheduledIso)
          : (originalPublishMeta.status === 'PUBLISHED' &&
             effectiveStatus === 'PUBLISHED' &&
             typeof originalPublishMeta.publishedTimestamp === 'number'
              ? originalPublishMeta.publishedTimestamp
              : Date.now());

      const payload = {
        id,
        title: formData.title.trim(),
        slug: finalSlug,
        excerpt: formData.excerpt.trim(),
        content: formData.content,
        paragraphs: cleanContentParagraphs,
        coverImage: formData.coverImage.trim(),
        image: formData.coverImage.trim(),
        category: formData.category,
        categorySlug: formData.category.toLowerCase().replace(/[^a-z0-9\s-]/g, '').replace(/\s+/g, '-'),
        authorId: formData.authorId,
        readTime: formData.readTime.trim() || '5 min read',
        readingTime: formData.readTime.trim() || '5 min read',
        tags: formData.tags,
        status: effectiveStatus,
        scheduledAt: effectiveStatus === 'SCHEDULED' ? computedScheduledIso : undefined,
        recommendedProductIds: formData.relatedProductIds,
        relatedProductIds: formData.relatedProductIds,
        seoTitle: formData.seoTitle.trim() || formData.title.trim(),
        seoDescription: formData.seoDescription.trim() || formData.excerpt.trim(),
        canonicalUrl: formData.canonicalUrl.trim(),
        ogImage: formData.ogImage.trim() || formData.coverImage.trim(),
        geoTargetQuery: formData.geoTargetQuery.trim(),
        geoSummary: formData.geoSummary.trim(),
        geoKeyFacts: formData.geoKeyFacts,
        geoFaqs: formData.geoFaqs,
        customJsonLd: formData.customJsonLd.trim(),
        createdAt: originalPublishMeta.createdAt || nowIso,
        publishedTimestamp: computedPublishedTimestamp,
        publishedAt:
          effectiveStatus === 'SCHEDULED' && computedScheduledIso
            ? computedScheduledIso.split('T')[0]
            : (originalPublishMeta.publishedAt ||
               new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })),
        updatedAt: new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
      };

      try {
        if (isNew) {
          await api.articles.create(payload);
        } else {
          await api.articles.update(id, payload);
        }
      } catch (apiErr) {
        console.warn('Express API article save note:', apiErr);
      }

      try {
        await saveArticleToFirestore(payload as any);
      } catch (fbErr) {
        console.warn('Firestore article save note:', fbErr);
      }

      try {
        const existingLocal = JSON.parse(localStorage.getItem('nidpik_admin_articles') || '[]');
        const idx = existingLocal.findIndex((a: any) => a.id === id);
        if (idx >= 0) {
          existingLocal[idx] = payload;
        } else {
          existingLocal.unshift(payload);
        }
        localStorage.setItem('nidpik_admin_articles', JSON.stringify(existingLocal));
      } catch {}

      setFormData((prev) => ({
        ...prev,
        slug: finalSlug,
        status: effectiveStatus,
        scheduledAt: effectiveStatus === 'SCHEDULED' ? (computedScheduledIso || '') : ''
      }));
      setOriginalPublishMeta({
        status: effectiveStatus,
        publishedAt: payload.publishedAt,
        createdAt: payload.createdAt,
        publishedTimestamp: payload.publishedTimestamp
      });

      await refreshPublicData().catch(() => {});
      setSuccessMsg(
        effectiveStatus === 'DRAFT'
          ? 'Article saved as Draft!'
          : effectiveStatus === 'SCHEDULED'
            ? 'Article scheduled for auto-publish!'
            : 'Article successfully saved and published live!'
      );

      if (isNew) {
        setTimeout(() => {
          navigate('/admin/articles');
        }, 800);
      }
    } catch (err: any) {
      setError(formatFirestoreErrorForUser(err, 'Failed to save article. Please verify fields.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminLayout title={isNew ? 'Create Article' : 'Edit Article'}>
      <div className="max-w-5xl mx-auto space-y-6 pb-20">
        {/* TOP BAR */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-2xs">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/admin/articles')}
              className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-700 transition-colors shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <h1 className="text-base sm:text-lg font-black text-slate-900 tracking-tight">
                {isNew ? 'Create New Article & Guide' : 'Edit Article & Guide'}
              </h1>
              <p className="text-xs text-slate-500">
                Write buyer advice, affiliate guides, and smart recommendations.
              </p>
            </div>
          </div>

          <div className="flex items-center flex-wrap gap-2 self-end sm:self-auto">
            {!isNew && formData.slug && (
              <button
                type="button"
                onClick={() => navigate(`/articles/${formData.slug}`)}
                className="px-3 py-2 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 font-bold text-xs rounded-xl transition-all flex items-center gap-1.5 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>View Live</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowScheduleBox((prev) => !prev)}
              className={`px-3 py-2 font-bold text-xs rounded-xl transition-all flex items-center gap-1.5 cursor-pointer border ${
                showScheduleBox || formData.status === 'SCHEDULED'
                  ? 'bg-indigo-50 border-indigo-300 text-indigo-700'
                  : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-700'
              }`}
            >
              <CalendarClock className="w-3.5 h-3.5" />
              <span>Schedule</span>
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => executeSave('DRAFT')}
              className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition-all cursor-pointer disabled:opacity-50"
            >
              Save Draft
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => executeSave('PUBLISHED')}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl transition-all shadow-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? 'Saving...' : 'Publish Live'}</span>
            </button>
          </div>
        </div>

        {/* FIREBASE SYNC BAR */}
        {!isFirebaseCloudConnected ? (
          <div className="px-4 py-3 bg-amber-50 border border-amber-200 rounded-2xl text-amber-900 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span className="flex items-center gap-2 font-medium">
              <Cloud className="w-4 h-4 text-amber-600 shrink-0" />
              <span>Connect Firebase Cloud to securely sync posts across devices.</span>
            </span>
            <button
              type="button"
              disabled={connectingCloud}
              onClick={async () => {
                setConnectingCloud(true);
                setError(null);
                try {
                  await connectFirebaseCloud();
                  setSuccessMsg('Successfully connected to Firebase Cloud!');
                } catch (e: any) {
                  setError(formatFirestoreErrorForUser(e, 'Google Sign-In popup cancelled or failed.'));
                } finally {
                  setConnectingCloud(false);
                }
              }}
              className="px-3.5 py-2 bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs rounded-xl shrink-0 cursor-pointer disabled:opacity-50"
            >
              {connectingCloud ? 'Connecting...' : 'Connect Firebase Cloud (Google)'}
            </button>
          </div>
        ) : (
          <div className="px-3.5 py-2 bg-emerald-50/70 border border-emerald-200 rounded-xl text-emerald-800 text-[11px] flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-semibold">
              <CheckCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              Firebase Cloud Connected ({firebaseCloudEmail || 'Verified Admin'})
            </span>
          </div>
        )}

        {/* INLINE SCHEDULE PUBLISH PANEL */}
        {(showScheduleBox || formData.status === 'SCHEDULED') && (
          <div className="p-5 bg-gradient-to-br from-indigo-50 via-blue-50/70 to-white border border-indigo-200 rounded-2xl shadow-2xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-indigo-600 shrink-0" />
                <div>
                  <h3 className="text-xs font-extrabold text-slate-900">
                    Schedule Auto-Publish (নির্ধারিত তারিখ ও সময়ে অটো-পাবলিশ)
                  </h3>
                  <p className="text-[11px] text-slate-600">
                    ড্রাফট সেভ রেখে পরের দিন বা পছন্দের সময়ে অটো-পাবলিশ সেট করুন — নির্ধারিত সময়ে পোস্টটি লাইভ হয়ে যাবে।
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => navigate('/admin/articles/scheduled')}
                className="text-[11px] font-bold text-indigo-700 hover:underline shrink-0 self-start sm:self-auto cursor-pointer"
              >
                Open Bulk Multi-Day Queue →
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <div>
                <label className="text-[11px] font-bold text-slate-700 block mb-1">Publish Date</label>
                <input
                  type="date"
                  value={scheduledDate}
                  onChange={(e) => setScheduledDate(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-indigo-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-slate-700 block mb-1">Publish Time</label>
                <input
                  type="time"
                  value={scheduledTime}
                  onChange={(e) => setScheduledTime(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-indigo-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:border-indigo-500"
                />
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => executeSave('SCHEDULED')}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl shadow-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Clock className="w-3.5 h-3.5" />
                <span>{saving ? 'Scheduling...' : 'Save & Schedule Post'}</span>
              </button>
            </div>

            <div className="flex items-center flex-wrap gap-1.5 pt-1 text-[11px]">
              <span className="font-semibold text-slate-500 mr-1">Quick Presets:</span>
              {[
                { label: 'Tomorrow 09:00 AM', offsetDays: 1, time: '09:00' },
                { label: 'Tomorrow 06:00 PM', offsetDays: 1, time: '18:00' },
                { label: 'In 2 Days · 09:00 AM', offsetDays: 2, time: '09:00' },
                { label: 'In 3 Days · 09:00 AM', offsetDays: 3, time: '09:00' }
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    const d = new Date();
                    d.setDate(d.getDate() + preset.offsetDays);
                    const y = d.getFullYear();
                    const m = String(d.getMonth() + 1).padStart(2, '0');
                    const day = String(d.getDate()).padStart(2, '0');
                    setScheduledDate(`${y}-${m}-${day}`);
                    setScheduledTime(preset.time);
                  }}
                  className="px-2.5 py-1 bg-white hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-lg font-semibold transition-colors cursor-pointer"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* MESSAGES */}
        {error && (
          <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl text-rose-700 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
        )}
        {successMsg && (
          <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl text-emerald-700 text-xs flex items-center gap-2">
            <CheckCircle className="w-4 h-4 shrink-0 text-emerald-600" />
            <span>{successMsg}</span>
          </div>
        )}

        {/* TABS */}
        <div className="flex items-center gap-1 border-b border-slate-200 pb-px overflow-x-auto no-scrollbar">
          {[
            { id: 'content', label: 'Article Content' },
            { id: 'metadata', label: 'Author & Metadata' },
            { id: 'seo', label: '🎯 SEO & Ranking Analyzer' },
            { id: 'geo', label: '🤖 GEO (AI Search)' },
            { id: 'schema', label: '📋 Custom Schema (JSON-LD)' },
            { id: 'preview', label: 'Live Preview' }
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as any)}
              className={`px-4 py-2.5 text-xs font-bold rounded-t-xl transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-white border-t border-x border-slate-200 text-blue-600 shadow-2xs'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* TAB 1: CONTENT */}
        {activeTab === 'content' && (
          <div className="bg-white p-4 sm:p-6 rounded-2xl border border-slate-200 shadow-2xs space-y-5">
            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1">
                Article Headline / Title <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={formData.title}
                onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                onBlur={generateSlug}
                placeholder="e.g. Best Electric Vegetable Choppers in India 2027"
                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold text-slate-900 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">URL Slug</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={formData.slug}
                    onChange={(e) => setFormData({ ...formData, slug: e.target.value })}
                    placeholder="best-electric-choppers-india"
                    className="flex-1 px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={generateSlug}
                    className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl cursor-pointer"
                  >
                    Auto
                  </button>
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">Category</label>
                <select
                  value={formData.category}
                  onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                >
                  {(categories || []).map((cat) => (
                    <option key={cat.id || cat.name} value={cat.name}>
                      {cat.name}
                    </option>
                  ))}
                  {!categories?.some((c) => c.name === formData.category) && (
                    <option value={formData.category}>{formData.category}</option>
                  )}
                </select>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1">Short Excerpt / Summary</label>
              <textarea
                rows={2}
                value={formData.excerpt}
                onChange={(e) => setFormData({ ...formData, excerpt: e.target.value })}
                placeholder="A compelling 2-sentence summary that hooks readers in search and feed previews..."
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800"
              />
            </div>

            {/* COVER IMAGE */}
            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-700 block">Cover Image / Thumbnail</label>
              <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center">
                <input
                  type="url"
                  value={formData.coverImage}
                  onChange={(e) => setFormData({ ...formData, coverImage: e.target.value, ogImage: e.target.value })}
                  placeholder="https://images.unsplash.com/... or upload"
                  className="flex-1 w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono"
                />
                <label className="px-4 py-2.5 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{uploadingCover ? 'Uploading...' : 'Upload Image'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleCoverImageUpload}
                    disabled={uploadingCover}
                    className="hidden"
                  />
                </label>
              </div>
              {formData.coverImage && (
                <div className="w-full sm:w-48 h-28 rounded-xl overflow-hidden bg-slate-100 border border-slate-200 relative mt-2">
                  <img
                    src={sanitizeImageSrc(formData.coverImage, '')}
                    alt="Cover Preview"
                    className="w-full h-full object-cover"
                  />
                </div>
              )}
            </div>

            {/* RICH ARTICLE EDITOR */}
            <div className="space-y-2 pt-3 border-t border-slate-100">
              <label className="text-xs font-bold text-slate-700 block">
                Article Body (Google Docs Paste, Inline Images, Tables &amp; Formatting)
              </label>
              <RichArticleEditor
                value={formData.content}
                onChange={(html) => setFormData({ ...formData, content: html })}
                onUploadImage={uploadBodyImageFile}
              />
            </div>
          </div>
        )}

        {/* TAB 2: METADATA */}
        {activeTab === 'metadata' && (
          <div className="bg-white p-4 sm:p-6 rounded-2xl border border-slate-200 shadow-2xs space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">Author</label>
                <select
                  value={formData.authorId}
                  onChange={(e) => setFormData({ ...formData, authorId: e.target.value })}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                >
                  {(authors || []).map((au) => (
                    <option key={au.id} value={au.id}>
                      {au.name} ({au.role})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">Read Time</label>
                <input
                  type="text"
                  value={formData.readTime}
                  onChange={(e) => setFormData({ ...formData, readTime: e.target.value })}
                  placeholder="e.g. 6 min read"
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium"
                />
              </div>
            </div>

            {/* TAGS */}
            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1">Tags</label>
              <div className="flex gap-2 mb-2">
                <input
                  type="text"
                  value={newTag}
                  onChange={(e) => setNewTag(e.target.value)}
                  placeholder="Add a topic tag..."
                  className="flex-1 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (newTag.trim()) {
                      setFormData({ ...formData, tags: [...formData.tags, newTag.trim().toLowerCase()] });
                      setNewTag('');
                    }
                  }}
                  className="px-3 py-1.5 bg-slate-800 text-white rounded-xl text-xs font-bold"
                >
                  Add
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {formData.tags.map((t, idx) => (
                  <span key={idx} className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 rounded-lg text-xs font-medium text-slate-700">
                    <span>#{t}</span>
                    <button
                      type="button"
                      onClick={() => setFormData({ ...formData, tags: formData.tags.filter((_, i) => i !== idx) })}
                      className="text-slate-400 hover:text-rose-600"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1">Publication Status</label>
              <select
                value={formData.status}
                onChange={(e) => {
                  const next = e.target.value as any;
                  setFormData({ ...formData, status: next });
                  if (next === 'SCHEDULED') setShowScheduleBox(true);
                }}
                className="w-full sm:w-64 px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
              >
                <option value="PUBLISHED">PUBLISHED (Live)</option>
                <option value="DRAFT">DRAFT (Unpublished)</option>
                <option value="SCHEDULED">SCHEDULED (Auto-Publish Later)</option>
                <option value="ARCHIVED">ARCHIVED</option>
              </select>
            </div>

            {/* SEO */}
            <div className="pt-4 border-t border-slate-100 space-y-4">
              <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Search Engine Optimization</h4>
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">SEO Title</label>
                <input
                  type="text"
                  value={formData.seoTitle}
                  onChange={(e) => setFormData({ ...formData, seoTitle: e.target.value })}
                  placeholder={`${formData.title || 'Article'} | NIDPIK`}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">Meta Description</label>
                <textarea
                  rows={2}
                  value={formData.seoDescription}
                  onChange={(e) => setFormData({ ...formData, seoDescription: e.target.value })}
                  placeholder="Short compelling description for Google search snippet..."
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                />
              </div>
            </div>

          </div>
        )}

        {/* TAB: SEO & RANKING ANALYZER */}
        {activeTab === 'seo' && (() => {
          const {
            wordCount,
            charCount,
            readTimeMinutes,
            hasHeading: hasH2,
            hasLink
          } = analyzeArticleContentSignals(formData.content);
          const titleLen = formData.title.trim().length;
          const excerptLen = formData.excerpt.trim().length;
          const hasImage = Boolean(formData.coverImage);
          const hasSlug = Boolean(formData.slug);

          let seoScore = 0;
          const checks = [
            {
              label: 'Article Title length (Optimal: 40 - 70 characters)',
              pass: titleLen >= 40 && titleLen <= 70,
              detail: `${titleLen} chars (${titleLen >= 40 && titleLen <= 70 ? 'Good' : 'Needs 40-70 chars'})`,
              weight: 20
            },
            {
              label: 'Meta Description / Excerpt (Optimal: 50 - 160 characters)',
              pass: excerptLen >= 50 && excerptLen <= 160,
              detail: `${excerptLen} chars`,
              weight: 15
            },
            {
              label: 'Cover Image attached',
              pass: hasImage,
              detail: hasImage ? 'Attached' : 'Missing cover image',
              weight: 15
            },
            {
              label: 'URL Slug defined',
              pass: hasSlug,
              detail: hasSlug ? formData.slug : 'Missing slug',
              weight: 10
            },
            {
              label: 'Article Word Count >= 300 words',
              pass: wordCount >= 300,
              detail: `${wordCount} words`,
              weight: 20
            },
            {
              label: 'Subheadings (H2/H3) included',
              pass: hasH2,
              detail: hasH2 ? 'Included' : 'Add subheadings for structure',
              weight: 10
            },
            {
              label: 'Internal or Affiliate Links included',
              pass: hasLink,
              detail: hasLink ? 'Included' : 'Add product recommendation links',
              weight: 10
            }
          ];

          checks.forEach((c) => {
            if (c.pass) seoScore += c.weight;
          });

          return (
            <div className="bg-white p-4 sm:p-6 rounded-2xl border border-slate-200 shadow-2xs space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 bg-gradient-to-br from-slate-900 to-blue-950 text-white rounded-2xl">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-widest text-blue-300">SEO &amp; GEO Health Score</span>
                  <h3 className="text-2xl sm:text-3xl font-black mt-0.5">{seoScore} / 100</h3>
                  <p className="text-xs text-slate-300 mt-1">
                    {seoScore >= 80 ? 'Excellent! Fully optimized for Google & AI search engines.' : 'Follow the checklist below to boost search visibility.'}
                  </p>
                </div>
                <div className="grid grid-cols-3 gap-3 text-center bg-white/10 p-3 rounded-xl backdrop-blur-xs text-xs">
                  <div>
                    <span className="block font-bold text-base">{wordCount}</span>
                    <span className="text-[10px] text-slate-300 uppercase">Words</span>
                  </div>
                  <div>
                    <span className="block font-bold text-base">{readTimeMinutes} min</span>
                    <span className="text-[10px] text-slate-300 uppercase">Read</span>
                  </div>
                  <div>
                    <span className="block font-bold text-base">{formData.tags.length}</span>
                    <span className="text-[10px] text-slate-300 uppercase">Tags</span>
                  </div>
                </div>
              </div>

              <div className="space-y-3">
                <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Optimization Checklist</h4>
                <div className="space-y-2">
                  {checks.map((chk, i) => (
                    <div key={i} className="p-3 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2.5">
                        {chk.pass ? (
                          <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                        ) : (
                          <AlertCircle className="w-4 h-4 text-amber-500 shrink-0" />
                        )}
                        <span className="font-bold text-slate-800">{chk.label}</span>
                      </div>
                      <span className={`font-mono text-[11px] font-semibold ${chk.pass ? 'text-emerald-700' : 'text-slate-500'}`}>
                        {chk.detail}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          );
        })()}

        {/* TAB: GEO (AI SEARCH) */}
        {activeTab === 'geo' && (
          <div className="bg-white p-4 sm:p-6 rounded-2xl border border-slate-200 shadow-2xs space-y-6">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Generative Engine Optimization (GEO) &amp; Answer Engine Feed</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Optimize this guide for ChatGPT, Google AI Overviews, and Perplexity by defining quick answers, key facts, and FAQs.
              </p>
            </div>

            <div className="space-y-4">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">Target Search Query / Question</label>
                <input
                  type="text"
                  value={formData.geoTargetQuery}
                  onChange={(e) => setFormData({ ...formData, geoTargetQuery: e.target.value })}
                  placeholder="e.g. Which is better for Indian kitchen: air fryer or convection microwave?"
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">Quick Direct Answer (AI Summary)</label>
                <textarea
                  rows={3}
                  value={formData.geoSummary}
                  onChange={(e) => setFormData({ ...formData, geoSummary: e.target.value })}
                  placeholder="Provide a crisp 2-3 sentence direct answer that AI search bots extract instantly..."
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800"
                />
              </div>

              {/* KEY FACTS */}
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <label className="text-xs font-bold text-slate-700 block">Key Bullet Facts for AI Crawlers</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newGeoFact}
                    onChange={(e) => setNewGeoFact(e.target.value)}
                    placeholder="e.g. Air fryers use 90% less oil and heat up instantly."
                    className="flex-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (newGeoFact.trim()) {
                        setFormData({ ...formData, geoKeyFacts: [...formData.geoKeyFacts, newGeoFact.trim()] });
                        setNewGeoFact('');
                      }
                    }}
                    className="px-4 py-2 bg-slate-800 text-white rounded-xl text-xs font-bold"
                  >
                    Add Fact
                  </button>
                </div>
                <div className="space-y-1.5 pt-1">
                  {formData.geoKeyFacts.map((fact, idx) => (
                    <div key={idx} className="flex items-center justify-between p-2 bg-blue-50/50 rounded-lg text-xs border border-blue-100">
                      <span className="text-slate-800">· {fact}</span>
                      <button
                        type="button"
                        onClick={() => setFormData({ ...formData, geoKeyFacts: formData.geoKeyFacts.filter((_, i) => i !== idx) })}
                        className="text-slate-400 hover:text-rose-600 font-bold px-1.5"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* GEO FAQS */}
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <label className="text-xs font-bold text-slate-700 block">FAQ Schema Builder (Automatic FAQPage JSON-LD)</label>
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-2.5">
                  <input
                    type="text"
                    value={newFaqQuestion}
                    onChange={(e) => setNewFaqQuestion(e.target.value)}
                    placeholder="FAQ Question (e.g. Can we bake cakes in an air fryer?)"
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-semibold"
                  />
                  <textarea
                    rows={2}
                    value={newFaqAnswer}
                    onChange={(e) => setNewFaqAnswer(e.target.value)}
                    placeholder="Detailed helpful answer..."
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (newFaqQuestion.trim() && newFaqAnswer.trim()) {
                        setFormData({
                          ...formData,
                          geoFaqs: [...formData.geoFaqs, { question: newFaqQuestion.trim(), answer: newFaqAnswer.trim() }]
                        });
                        setNewFaqQuestion('');
                        setNewFaqAnswer('');
                      }
                    }}
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold"
                  >
                    Add FAQ Item
                  </button>
                </div>

                <div className="space-y-2 pt-1">
                  {formData.geoFaqs.map((faq, idx) => (
                    <div key={idx} className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs space-y-1 relative">
                      <p className="font-bold text-slate-900">Q: {faq.question}</p>
                      <p className="text-slate-600">A: {faq.answer}</p>
                      <button
                        type="button"
                        onClick={() => setFormData({ ...formData, geoFaqs: formData.geoFaqs.filter((_, i) => i !== idx) })}
                        className="absolute top-2 right-2 text-slate-400 hover:text-rose-600 font-bold px-1.5"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              </div>

            </div>
          </div>
        )}

        {/* TAB 5: CUSTOM SCHEMA (JSON-LD) */}
        {activeTab === 'schema' && (() => {
          const trimmedSchema = formData.customJsonLd.trim();
          let schemaStatus: 'auto' | 'valid' | 'invalid' = 'auto';
          let schemaErrorMsg = '';
          if (trimmedSchema) {
            try {
              JSON.parse(trimmedSchema);
              schemaStatus = 'valid';
            } catch (e: any) {
              schemaStatus = 'invalid';
              schemaErrorMsg = e?.message || 'Invalid JSON syntax';
            }
          }

          const insertStarterSchema = () => {
            const sample = {
              '@context': 'https://schema.org',
              '@type': 'Article',
              headline: formData.title || 'Your Article Title',
              description: formData.seoDescription || formData.excerpt || 'Short article description',
              image: formData.coverImage ? [formData.coverImage] : ['https://nidpik.com/og-image.jpg'],
              author: {
                '@type': 'Person',
                name: authors.find((a) => a.id === formData.authorId)?.name || 'NIDPIK Editorial Team'
              },
              publisher: {
                '@type': 'Organization',
                name: 'NIDPIK',
                url: 'https://nidpik.com'
              }
            };
            setFormData({ ...formData, customJsonLd: JSON.stringify(sample, null, 2) });
          };

          return (
            <div className="bg-white p-4 sm:p-6 rounded-2xl border border-slate-200 shadow-2xs space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
                <div>
                  <h2 className="text-sm font-black text-slate-900">
                    Custom Schema.org JSON-LD Override (Optional)
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    খালি রাখলে প্রতিটি আর্টিকেলের টাইটেল, ডেসক্রিপশন, তারিখ ও GEO FAQ অনুযায়ী অটোমেটিক{' '}
                    <span className="font-semibold text-slate-700">Article</span> ও{' '}
                    <span className="font-semibold text-slate-700">FAQPage</span> JSON-LD জেনারেট হবে। নির্দিষ্ট পোস্টের জন্য কাস্টম স্কিমা দিতে চাইলে নিচে JSON পেস্ট করুন।
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {schemaStatus === 'auto' && (
                    <span className="px-2.5 py-1 bg-blue-50 text-blue-700 border border-blue-200 rounded-lg text-[11px] font-bold">
                      Auto Article + FAQPage Active
                    </span>
                  )}
                  {schemaStatus === 'valid' && (
                    <span className="px-2.5 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg text-[11px] font-bold flex items-center gap-1">
                      <CheckCircle className="w-3.5 h-3.5" />
                      Valid Custom JSON-LD
                    </span>
                  )}
                  {schemaStatus === 'invalid' && (
                    <span className="px-2.5 py-1 bg-rose-50 text-rose-700 border border-rose-200 rounded-lg text-[11px] font-bold flex items-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5" />
                      Invalid JSON
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center flex-wrap gap-2">
                <button
                  type="button"
                  onClick={insertStarterSchema}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold transition-colors cursor-pointer"
                >
                  Insert Starter Article Schema
                </button>
                {trimmedSchema && (
                  <button
                    type="button"
                    onClick={() => setFormData({ ...formData, customJsonLd: '' })}
                    className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-lg text-xs font-bold transition-colors cursor-pointer"
                  >
                    Clear &amp; Revert to Auto Schema
                  </button>
                )}
              </div>

              <div className="space-y-2">
                <label className="text-xs font-bold text-slate-700 block">
                  Custom JSON-LD Payload (without &lt;script&gt; tags)
                </label>
                <textarea
                  rows={14}
                  value={formData.customJsonLd}
                  onChange={(e) => setFormData({ ...formData, customJsonLd: e.target.value })}
                  placeholder={`{\n  "@context": "https://schema.org",\n  "@type": "Article",\n  "headline": "..."\n}`}
                  spellCheck={false}
                  className="w-full px-4 py-3 bg-slate-900 text-emerald-300 font-mono text-xs rounded-xl border border-slate-700 focus:outline-none focus:border-blue-500 leading-relaxed"
                />
                {schemaStatus === 'invalid' && (
                  <p className="text-xs font-semibold text-rose-600 flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>JSON Syntax Error: {schemaErrorMsg}</span>
                  </p>
                )}
              </div>
            </div>
          );
        })()}

        {/* TAB 6: PREVIEW */}
        {activeTab === 'preview' && (() => {
          const previewTocTree = extractTableOfContentsTree(formData.content, formData.title);
          return (
            <div className="bg-white p-5 sm:p-8 rounded-2xl border border-slate-200 shadow-2xs space-y-6">
              <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-400">Live Reader View Preview</span>
                <span className="px-2.5 py-1 bg-emerald-50 text-emerald-700 rounded-lg text-xs font-semibold">
                  {formData.category}
                </span>
              </div>

              <article className="space-y-5 max-w-2xl mx-auto">
                <h1 className="text-xl sm:text-3xl font-black text-slate-900 tracking-tight leading-tight">
                  {formData.title || 'Untitled Article'}
                </h1>
                <p className="text-sm text-slate-600 font-medium leading-relaxed">
                  {formData.excerpt || 'Article summary preview...'}
                </p>

                {formData.coverImage && (
                  <div className="aspect-video rounded-2xl overflow-hidden bg-slate-100 border border-slate-200">
                    <img src={sanitizeImageSrc(formData.coverImage, '')} alt="Cover" className="w-full h-full object-cover" />
                  </div>
                )}

                {/* TABLE OF CONTENTS PREVIEW */}
                {previewTocTree.length > 0 ? (
                  <TableOfContents content={formData.content} articleTitle={formData.title} />
                ) : (
                  <div className="px-4 py-3 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 text-xs text-slate-500">
                    <span className="font-bold text-slate-700">Table of Contents:</span> আর্টিকেলের মধ্যে{' '}
                    <span className="font-semibold text-slate-700">Heading (H2 / H3)</span> যোগ করলে এখানে এবং লাইভ পোস্টে অটোমেটিক Table of Contents চলে আসবে।
                  </div>
                )}

                <div className="pt-4 border-t border-slate-100">
                  <ArticleContentRenderer content={formData.content || '<p>No content written yet...</p>'} />
                </div>
              </article>
            </div>
          );
        })()}
      </div>
    </AdminLayout>
  );
};
