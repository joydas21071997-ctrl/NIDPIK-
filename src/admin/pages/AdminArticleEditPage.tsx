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
  Image as ImageIcon,
  Cloud
} from 'lucide-react';
import {
  saveArticleToFirestore,
  uploadMediaToCloud,
  formatFirestoreErrorForUser
} from '../../services/firebaseSync';
import { sanitizeImageSrc } from '../../utils/url';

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
  const [activeTab, setActiveTab] = useState<'content' | 'metadata' | 'embeds' | 'preview' | 'seo' | 'geo'>('content');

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
    status: 'PUBLISHED' as 'DRAFT' | 'PUBLISHED' | 'ARCHIVED',
    relatedProductIds: [] as string[],
    seoTitle: '',
    seoDescription: '',
    canonicalUrl: '',
    ogImage: '',
    geoTargetQuery: '',
    geoSummary: '',
    geoKeyFacts: [] as string[],
    geoFaqs: [] as { question: string; answer: string }[]
  });

  const [newTag, setNewTag] = useState('');
  const [newGeoFact, setNewGeoFact] = useState('');
  const [newFaqQuestion, setNewFaqQuestion] = useState('');
  const [newFaqAnswer, setNewFaqAnswer] = useState('');
  const [uploadingCover, setUploadingCover] = useState(false);
  const [uploadingBodyImg, setUploadingBodyImg] = useState(false);
  const [connectingCloud, setConnectingCloud] = useState(false);

  useEffect(() => {
    if (!isNew && articleId) {
      setLoading(true);
      api.articles.getOne(articleId)
        .then((art) => {
          if (art) {
            setFormData({
              title: art.title || '',
              slug: art.slug || '',
              excerpt: art.excerpt || '',
              content: typeof art.content === 'string' ? art.content : (Array.isArray(art.content) ? art.content.join('\n\n') : ''),
              coverImage: art.coverImage || art.image || '',
              category: art.category || 'Guides',
              authorId: art.authorId || art.author?.id || 'rahul-mehta',
              readTime: art.readTime || art.readingTime || '5 min read',
              tags: art.tags || [],
              status: art.status || 'PUBLISHED',
              relatedProductIds: art.relatedProductIds || art.recommendedProductIds || [],
              seoTitle: art.seoTitle || '',
              seoDescription: art.seoDescription || '',
              canonicalUrl: art.canonicalUrl || '',
              ogImage: art.ogImage || '',
              geoTargetQuery: art.geoTargetQuery || '',
              geoSummary: art.geoSummary || '',
              geoKeyFacts: Array.isArray(art.geoKeyFacts) ? art.geoKeyFacts : [],
              geoFaqs: Array.isArray(art.geoFaqs) ? art.geoFaqs : []
            });
          }
        })
        .catch((err) => {
          const rawArt = (articles || []).find(a => a.id === articleId || a.slug === articleId) || (getArticleBySlug ? getArticleBySlug(articleId) : undefined);
          const localArt = rawArt as any;
          if (localArt) {
            setFormData({
              title: localArt.title || '',
              slug: localArt.slug || '',
              excerpt: localArt.excerpt || '',
              content: typeof localArt.content === 'string' ? localArt.content : (Array.isArray(localArt.content) ? localArt.content.join('\n\n') : (Array.isArray(localArt.paragraphs) ? localArt.paragraphs.join('\n\n') : '')),
              coverImage: localArt.coverImage || localArt.image || '',
              category: localArt.category || 'Guides',
              authorId: localArt.authorId || localArt.author?.id || 'rahul-mehta',
              readTime: localArt.readTime || localArt.readingTime || (localArt.readTimeMinutes ? `${localArt.readTimeMinutes} min read` : '5 min read'),
              tags: Array.isArray(localArt.tags) ? localArt.tags : [],
              status: (localArt.status as any) || 'PUBLISHED',
              relatedProductIds: Array.isArray(localArt.relatedProductIds) ? localArt.relatedProductIds : (Array.isArray(localArt.recommendedProductIds) ? localArt.recommendedProductIds : []),
              seoTitle: localArt.seoTitle || localArt.title || '',
              seoDescription: localArt.seoDescription || localArt.excerpt || '',
              canonicalUrl: localArt.canonicalUrl || '',
              ogImage: localArt.ogImage || localArt.image || '',
              geoTargetQuery: localArt.geoTargetQuery || '',
              geoSummary: localArt.geoSummary || '',
              geoKeyFacts: Array.isArray(localArt.geoKeyFacts) ? localArt.geoKeyFacts : [],
              geoFaqs: Array.isArray(localArt.geoFaqs) ? localArt.geoFaqs : []
            });
          } else {
            setError(err.message || 'Article not found');
          }
        })
        .finally(() => setLoading(false));
    }
  }, [articleId, isNew, articles]);

  const generateSlug = () => {
    if (!formData.title) return;
    const s = formData.title
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9\s-]/g, '')
      .replace(/\s+/g, '-');
    setFormData(prev => ({ ...prev, slug: s }));
  };

  const insertFormatting = (wrapperBefore: string, wrapperAfter: string = '') => {
    const textarea = document.getElementById('article-body-textarea') as HTMLTextAreaElement;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const text = formData.content;
    const selected = text.substring(start, end);
    const replacement = wrapperBefore + selected + wrapperAfter;
    const newContent = text.substring(0, start) + replacement + text.substring(end);
    setFormData({ ...formData, content: newContent });
    setTimeout(() => {
      textarea.focus();
      textarea.setSelectionRange(start + wrapperBefore.length, end + wrapperBefore.length);
    }, 50);
  };

  const uploadImageFile = async (file: File): Promise<string> => {
    try {
      const serverRes = await api.media.upload(file);
      if (serverRes && typeof serverRes.url === 'string' && serverRes.url) {
        return serverRes.url;
      }
    } catch {
      // Fallback to Firebase Cloud / Data URL upload when Express session is unavailable
    }
    const cloudRes = await uploadMediaToCloud(file);
    return cloudRes.url;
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
      setSuccessMsg('Cover image uploaded and attached!');
    } catch (err: any) {
      setError(err?.message || 'Cover image upload failed. Use PNG, JPG, WebP, or GIF (max 5MB).');
    } finally {
      setUploadingCover(false);
      e.target.value = '';
    }
  };

  const handleBodyImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setSuccessMsg(null);
    setUploadingBodyImg(true);
    try {
      const uploadedUrl = await uploadImageFile(file);
      const altText = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ') || 'Article image';
      insertFormatting(`\n\n![${altText}](${uploadedUrl})\n\n`, '');
      setSuccessMsg('Image uploaded and inserted into article body!');
    } catch (err: any) {
      setError(err?.message || 'Image upload failed. Use PNG, JPG, WebP, or GIF (max 5MB).');
    } finally {
      setUploadingBodyImg(false);
      e.target.value = '';
    }
  };

  const executeSave = async (overrideStatus?: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED') => {
    setError(null);
    setSuccessMsg(null);

    if (!formData.title.trim()) {
      setError('অনুগ্রহ করে প্রথমে Article Headline (শিরোনাম) লিখুন, তারপর Save Draft বা Publish দিন।');
      setActiveTab('content');
      return;
    }

    const effectiveStatus = overrideStatus || formData.status;
    if (overrideStatus && overrideStatus !== formData.status) {
      setFormData((prev) => ({ ...prev, status: overrideStatus }));
    }

    setSaving(true);

    try {
      const selectedAuthor = authors.find(a => a.id === formData.authorId) || authors[0];
      const paragraphs = typeof formData.content === 'string'
        ? formData.content.split('\n\n').filter(Boolean)
        : formData.content;

      const cleanSlug = (formData.slug || formData.title)
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9\s-]/g, '')
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-+|-+$/g, '') || `article-${Date.now()}`;

      const targetId = isNew ? cleanSlug : articleId!;
      const categorySlug = formData.category
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9\s-]/g, '')
        .replace(/\s+/g, '-') || 'guides';

      const todayStr = new Date().toISOString().split('T')[0];

      const payload = {
        ...formData,
        status: effectiveStatus,
        id: targetId,
        slug: cleanSlug,
        categorySlug,
        image: formData.coverImage,
        readingTime: formData.readTime,
        content: paragraphs,
        recommendedProductIds: formData.relatedProductIds,
        geoTargetQuery: formData.geoTargetQuery.trim(),
        geoSummary: formData.geoSummary.trim(),
        geoKeyFacts: formData.geoKeyFacts.map((f) => f.trim()).filter(Boolean),
        geoFaqs: formData.geoFaqs.filter((faq) => faq.question.trim() && faq.answer.trim()),
        author: selectedAuthor,
        publishedAt: todayStr,
        updatedAt: todayStr
      };

      await saveArticleToFirestore(payload);

      if (isNew) {
        await api.articles.create(payload).catch(() => null);
        setSuccessMsg(effectiveStatus === 'PUBLISHED' ? 'Article published to Cloud Firestore!' : 'Draft saved to Cloud Firestore!');
      } else {
        await api.articles.update(targetId, payload).catch(() => null);
        setSuccessMsg(effectiveStatus === 'PUBLISHED' ? 'Article updated and published to Cloud Firestore!' : 'Draft updated in Cloud Firestore!');
      }

      await refreshPublicData();

      if (isNew) {
        setTimeout(() => navigate(`/admin/articles/${targetId}`), 800);
      }
    } catch (err: any) {
      setError(formatFirestoreErrorForUser(err, 'Failed to save article'));
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeSave();
  };

  if (loading) {
    return (
      <AdminLayout title="Loading Article..." subtitle="Please wait">
        <div className="py-24 text-center text-xs text-slate-400">Loading editor...</div>
      </AdminLayout>
    );
  }

  return (
    <AdminLayout
      title={isNew ? 'Create New Article' : `Edit: ${formData.title}`}
      subtitle={isNew ? 'Draft an in-depth editorial article' : `Slug: /articles/${formData.slug}`}
      actions={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/admin/articles')}
            className="flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold rounded-xl transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>

          {!isNew && (
            <a
              href={`/articles/${formData.slug}`}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Preview</span>
            </a>
          )}

          <button
            type="button"
            onClick={() => executeSave('DRAFT')}
            disabled={saving}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold rounded-xl shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Saving...' : 'Save Draft'}</span>
          </button>

          <button
            type="button"
            onClick={() => executeSave('PUBLISHED')}
            disabled={saving}
            className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
          >
            <span>🚀 Save &amp; Publish</span>
          </button>
        </div>
      }
    >
      <form onSubmit={handleSave} className="space-y-6">

        {/* FIREBASE CLOUD AUTH BANNER */}
        {!isFirebaseCloudConnected ? (
          <div className="p-4 bg-amber-50 border border-amber-300 rounded-2xl text-amber-950 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Cloud className="w-4 h-4 shrink-0 text-amber-600 mt-0.5" />
              <div className="space-y-0.5">
                <p className="font-bold">Firebase Cloud কানেক্ট করা নেই (তাই ড্রাফট/পাবলিশ করার সময় Permission Error আসতে পারে)</p>
                <p className="text-[11px] text-amber-800">
                  ড্রাফট বা আর্টিকেল ডাটাবেসে সেভ করতে আপনার লেখা ঠিক রেখেই নিচের বাটনে ক্লিক করে Google দিয়ে Firebase Cloud কানেক্ট করুন।
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={connectingCloud}
              onClick={async () => {
                setConnectingCloud(true);
                setError(null);
                try {
                  await connectFirebaseCloud();
                  setSuccessMsg('Firebase Cloud সফলভাবে কানেক্ট হয়েছে! এবার Save Draft বা Save & Publish দিন।');
                } catch (err: any) {
                  setError(err?.message || 'Google দিয়ে Firebase Cloud কানেক্ট করা যায়নি।');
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
            { id: 'embeds', label: 'Embedded Products' },
            { id: 'seo', label: '🎯 SEO & Ranking Analyzer' },
            { id: 'geo', label: '🤖 GEO (AI Search)' },
            { id: 'preview', label: 'Live Preview' }
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as any)}
              className={`px-4 py-2.5 text-xs font-bold rounded-t-xl transition-colors whitespace-nowrap ${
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
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-2xs space-y-5">
            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1">Article Headline *</label>
              <input
                type="text"
                required
                value={formData.title}
                onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                placeholder="e.g. 5 Hidden Electricity Wasters in Indian Homes (And How to Fix Them)"
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:bg-white focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-bold text-slate-700">URL Slug *</label>
                  <button
                    type="button"
                    onClick={generateSlug}
                    className="text-[11px] font-bold text-blue-600 hover:underline flex items-center gap-1"
                  >
                    <Sparkles className="w-3 h-3" /> Auto from title
                  </button>
                </div>
                <input
                  type="text"
                  required
                  value={formData.slug}
                  onChange={(e) => setFormData({ ...formData, slug: e.target.value })}
                  placeholder="5-hidden-electricity-wasters"
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono focus:bg-white focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-bold text-slate-700">Cover Image (URL বা সরাসরি আপলোড)</label>
                  <label className="text-[11px] font-bold text-blue-600 hover:underline flex items-center gap-1 cursor-pointer">
                    <Upload className="w-3 h-3" />
                    <span>{uploadingCover ? 'Uploading...' : 'Upload from Device'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      disabled={uploadingCover}
                      onChange={handleCoverImageUpload}
                      className="hidden"
                    />
                  </label>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={formData.coverImage}
                    onChange={(e) => setFormData({ ...formData, coverImage: e.target.value })}
                    placeholder="https://... বা Upload from Device বাটনে ক্লিক করুন"
                    className="flex-1 px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono focus:bg-white focus:outline-none focus:border-blue-500"
                  />
                  {formData.coverImage && (
                    <img
                      src={sanitizeImageSrc(formData.coverImage, '')}
                      alt="Cover preview"
                      className="w-10 h-10 rounded-lg object-cover border border-slate-200 shrink-0 bg-slate-100"
                    />
                  )}
                </div>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1">Summary / Excerpt (Lead Paragraph)</label>
              <textarea
                rows={2}
                value={formData.excerpt}
                onChange={(e) => setFormData({ ...formData, excerpt: e.target.value })}
                placeholder="A compelling 2-sentence summary hook..."
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:bg-white focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs font-bold text-slate-700">Article Body Content</label>
                <div className="flex items-center gap-1">
                  <span className="text-[11px] font-bold text-slate-500 mr-2">Status:</span>
                  <select
                    value={formData.status}
                    onChange={(e) => setFormData({ ...formData, status: e.target.value as any })}
                    className="px-2.5 py-1 text-xs font-bold rounded-lg bg-blue-50 text-blue-700 border border-blue-200"
                  >
                    <option value="PUBLISHED">🚀 Published</option>
                    <option value="DRAFT">📝 Draft</option>
                  </select>
                </div>
              </div>

              {/* Formatting Toolbar */}
              <div className="flex items-center flex-wrap gap-1 p-2 bg-slate-100 border border-slate-200 rounded-t-xl text-xs">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mr-1">Formatting:</span>
                <button
                  type="button"
                  onClick={() => insertFormatting('**', '**')}
                  className="px-2.5 py-1 bg-white hover:bg-blue-50 hover:text-blue-600 border border-slate-200 rounded-md font-bold transition-colors cursor-pointer"
                  title="Bold"
                >
                  B
                </button>
                <button
                  type="button"
                  onClick={() => insertFormatting('*', '*')}
                  className="px-2.5 py-1 bg-white hover:bg-blue-50 hover:text-blue-600 border border-slate-200 rounded-md italic transition-colors cursor-pointer"
                  title="Italic"
                >
                  I
                </button>
                <button
                  type="button"
                  onClick={() => insertFormatting('\n## ', '\n')}
                  className="px-2.5 py-1 bg-white hover:bg-blue-50 hover:text-blue-600 border border-slate-200 rounded-md font-bold transition-colors cursor-pointer"
                  title="Heading 2"
                >
                  H2
                </button>
                <button
                  type="button"
                  onClick={() => insertFormatting('\n### ', '\n')}
                  className="px-2.5 py-1 bg-white hover:bg-blue-50 hover:text-blue-600 border border-slate-200 rounded-md font-bold transition-colors cursor-pointer"
                  title="Heading 3"
                >
                  H3
                </button>
                <button
                  type="button"
                  onClick={() => insertFormatting('\nPro Tip: ', '\n')}
                  className="px-2.5 py-1 bg-white hover:bg-blue-50 hover:text-blue-600 border border-slate-200 rounded-md font-semibold text-blue-600 transition-colors cursor-pointer"
                  title="Pro Tip Callout Box"
                >
                  💡 Pro Tip
                </button>
                <button
                  type="button"
                  onClick={() => insertFormatting('\n> ', '\n')}
                  className="px-2.5 py-1 bg-white hover:bg-blue-50 hover:text-blue-600 border border-slate-200 rounded-md font-semibold transition-colors cursor-pointer"
                  title="Block Quote"
                >
                  “ Quote
                </button>
                <button
                  type="button"
                  onClick={() => insertFormatting('[', '](https://...)')}
                  className="px-2.5 py-1 bg-white hover:bg-blue-50 hover:text-blue-600 border border-slate-200 rounded-md font-semibold transition-colors cursor-pointer"
                  title="Affiliate / Web Link"
                >
                  🔗 Link
                </button>
                <label
                  className="px-2.5 py-1 bg-white hover:bg-blue-50 hover:text-blue-600 border border-slate-200 rounded-md font-semibold transition-colors cursor-pointer flex items-center gap-1"
                  title="Upload and insert image inside article"
                >
                  <ImageIcon className="w-3.5 h-3.5 text-blue-600" />
                  <span>{uploadingBodyImg ? 'Uploading...' : 'Insert Image'}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    disabled={uploadingBodyImg}
                    onChange={handleBodyImageUpload}
                    className="hidden"
                  />
                </label>
              </div>

              <textarea
                id="article-body-textarea"
                rows={16}
                value={formData.content}
                onChange={(e) => setFormData({ ...formData, content: e.target.value })}
                placeholder="Write or paste your article content here (supports markdown, bold, headings, images, and Pro Tip callouts)..."
                className="w-full p-4 bg-slate-50 border-x border-b border-slate-200 rounded-b-2xl text-xs font-mono leading-relaxed focus:bg-white focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>
        )}

        {/* TAB 2: METADATA */}
        {activeTab === 'metadata' && (
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-2xs space-y-6">
            
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">Category</label>
                <select
                  value={formData.category}
                  onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium"
                >
                  <option value="Guides">Guides</option>
                  <option value="Electronics">Electronics</option>
                  <option value="Home & Kitchen">Home & Kitchen</option>
                  <option value="Lifehacks">Lifehacks</option>
                  <option value="Smart Shopping">Smart Shopping</option>
                </select>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">Author *</label>
                <select
                  value={formData.authorId}
                  onChange={(e) => setFormData({ ...formData, authorId: e.target.value })}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium"
                >
                  {authors.map((a) => (
                    <option key={a.id} value={a.id}>{a.name} ({a.role})</option>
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
                onChange={(e) => setFormData({ ...formData, status: e.target.value as any })}
                className="w-full sm:w-64 px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
              >
                <option value="PUBLISHED">PUBLISHED (Live)</option>
                <option value="DRAFT">DRAFT (Unpublished)</option>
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

        {/* TAB 3: EMBEDS */}
        {activeTab === 'embeds' && (
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-2xs space-y-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Embed Products in Article</h3>
              <p className="text-xs text-slate-500">
                Select products from your catalog that are referenced in this article. Readers can buy them directly from the affiliate links.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 pt-2">
              {products.map((p) => {
                const isSelected = formData.relatedProductIds.includes(p.id);
                return (
                  <div
                    key={p.id}
                    onClick={() => {
                      setFormData({
                        ...formData,
                        relatedProductIds: isSelected
                          ? formData.relatedProductIds.filter(id => id !== p.id)
                          : [...formData.relatedProductIds, p.id]
                      });
                    }}
                    className={`p-3 rounded-xl border cursor-pointer transition-all flex items-center gap-3 ${
                      isSelected
                        ? 'bg-blue-50/60 border-blue-500 shadow-xs'
                        : 'bg-white border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="w-10 h-10 bg-slate-100 rounded-lg overflow-hidden shrink-0 flex items-center justify-center p-1">
                      <img src={p.image} alt={p.name} className="w-full h-full object-contain" />
                    </div>
                    <div className="min-w-0 flex-1 text-xs">
                      <span className="font-bold text-slate-900 block truncate">{p.name}</span>
                      <span className="text-[11px] font-mono text-slate-500">₹{p.price?.toLocaleString('en-IN')}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB: SEO & RANKING ANALYZER */}
        {activeTab === 'seo' && (() => {
          const textContent = typeof formData.content === 'string' ? formData.content : '';
          const wordCount = textContent.trim() ? textContent.trim().split(/\s+/).length : 0;
          const charCount = textContent.length;
          const readTimeMinutes = Math.max(1, Math.ceil(wordCount / 200));
          const titleLen = formData.title.trim().length;
          const excerptLen = formData.excerpt.trim().length;
          const hasH2 = textContent.includes('##') || textContent.includes('<h3>') || textContent.includes('<h2>');
          const hasImage = Boolean(formData.coverImage);
          const hasLink = textContent.includes('[') && textContent.includes(']') && textContent.includes('http');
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
              label: 'Content Length (Optimal: 300+ words for Google ranking)',
              pass: wordCount >= 300,
              detail: `${wordCount} words (${readTimeMinutes} min read)`,
              weight: 25
            },
            {
              label: 'Use of Subheadings (H2 / H3 tags)',
              pass: hasH2,
              detail: hasH2 ? 'Found subheadings' : 'Missing ## headings',
              weight: 15
            },
            {
              label: 'Cover Image URL set',
              pass: hasImage,
              detail: hasImage ? 'Image added' : 'Missing cover image',
              weight: 10
            },
            {
              label: 'Outbound / Affiliate Link included',
              pass: hasLink,
              detail: hasLink ? 'Link detected' : 'Add affiliate product links',
              weight: 10
            },
            {
              label: 'Clean URL Slug configured',
              pass: hasSlug,
              detail: hasSlug ? formData.slug : 'Missing slug',
              weight: 5
            },
          ];

          checks.forEach(c => { if (c.pass) seoScore += c.weight; });

          const scoreColor = seoScore >= 80 ? 'text-emerald-600 bg-emerald-50 border-emerald-200' :
                             seoScore >= 50 ? 'text-amber-600 bg-amber-50 border-amber-200' :
                             'text-rose-600 bg-rose-50 border-rose-200';

          return (
            <div className="bg-white p-6 sm:p-8 rounded-2xl border border-slate-200 shadow-2xs space-y-6 max-w-3xl mx-auto">
              <div className="flex flex-col sm:flex-row items-center justify-between gap-4 p-5 bg-slate-50 border border-slate-200 rounded-2xl">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Google Ranking &amp; SEO Health Score</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Real-time analysis based on search engine optimization best practices and readability.
                  </p>
                </div>
                <div className={`px-5 py-3 rounded-2xl border flex items-center gap-3 shrink-0 ${scoreColor}`}>
                  <div className="text-2xl font-black">{seoScore}%</div>
                  <div className="text-[11px] font-bold uppercase tracking-wider">
                    {seoScore >= 80 ? 'Excellent 🚀' : seoScore >= 50 ? 'Fair ⚠️' : 'Needs Work 🛠️'}
                  </div>
                </div>
              </div>

              {/* STATS */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 text-center">
                  <span className="text-[10px] font-bold text-slate-400 block uppercase">Word Count</span>
                  <span className="text-base font-black text-slate-900">{wordCount}</span>
                </div>
                <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 text-center">
                  <span className="text-[10px] font-bold text-slate-400 block uppercase">Character Count</span>
                  <span className="text-base font-black text-slate-900">{charCount}</span>
                </div>
                <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 text-center">
                  <span className="text-[10px] font-bold text-slate-400 block uppercase">Read Time</span>
                  <span className="text-base font-black text-slate-900">{readTimeMinutes} min</span>
                </div>
                <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 text-center">
                  <span className="text-[10px] font-bold text-slate-400 block uppercase">Affiliate Links</span>
                  <span className="text-base font-black text-blue-600">{hasLink ? 'Yes' : 'None'}</span>
                </div>
              </div>

              {/* CHECKLIST */}
              <div className="space-y-3">
                <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Optimization Checklist</h4>
                <div className="space-y-2">
                  {checks.map((item, idx) => (
                    <div key={idx} className="flex items-center justify-between p-3 bg-white border border-slate-200 rounded-xl text-xs">
                      <div className="flex items-center gap-2.5">
                        <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${item.pass ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'}`}>
                          {item.pass ? '✓' : '✕'}
                        </span>
                        <span className="font-semibold text-slate-800">{item.label}</span>
                      </div>
                      <span className="font-mono text-[11px] text-slate-500 bg-slate-50 px-2 py-0.5 rounded border border-slate-200">
                        {item.detail}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          );
        })()}

        {/* TAB: GEO (GENERATIVE ENGINE SEO OPTIMIZATION) */}
        {activeTab === 'geo' && (() => {
          const summaryWords = formData.geoSummary.trim()
            ? formData.geoSummary.trim().split(/\s+/).length
            : 0;
          const hasSummary = summaryWords >= 20 && summaryWords <= 120;
          const hasTargetQuery = formData.geoTargetQuery.trim().length >= 10;
          const hasKeyFacts = formData.geoKeyFacts.length >= 2;
          const hasFaqs = formData.geoFaqs.length >= 1;

          const geoScore =
            (hasSummary ? 40 : summaryWords > 0 ? 20 : 0) +
            (hasTargetQuery ? 20 : 0) +
            (hasKeyFacts ? 20 : formData.geoKeyFacts.length === 1 ? 10 : 0) +
            (hasFaqs ? 20 : 0);

          const geoBadgeColor =
            geoScore >= 80
              ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
              : geoScore >= 40
              ? 'text-amber-700 bg-amber-50 border-amber-200'
              : 'text-rose-700 bg-rose-50 border-rose-200';

          return (
            <div className="bg-white p-6 sm:p-8 rounded-2xl border border-slate-200 shadow-2xs space-y-6 max-w-3xl mx-auto">
              {/* HEADER */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 bg-gradient-to-br from-blue-50/80 via-indigo-50/60 to-slate-50 border border-blue-200/80 rounded-2xl">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Bot className="w-5 h-5 text-blue-600" />
                    <h3 className="text-sm font-extrabold text-slate-900">
                      Generative Engine Optimization (GEO) for AI Search
                    </h3>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Google Gemini, ChatGPT, Perplexity ও AI Overviews-এর জন্য সরাসরি ছোট উত্তর (Quick Answer), মূল তথ্য ও FAQ সেট করুন যাতে AI সার্চ করলে আপনার ওয়েবসাইট থেকেই উত্তর ফেচ করতে পারে।
                  </p>
                </div>

                <div className={`px-4 py-2.5 rounded-2xl border flex items-center gap-2.5 shrink-0 ${geoBadgeColor}`}>
                  <span className="text-2xl font-black">{geoScore}%</span>
                  <span className="text-[10px] font-bold uppercase tracking-wider">
                    AI Ready
                  </span>
                </div>
              </div>

              {/* 1. TARGET AI QUERY */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold text-slate-800">
                    1. Target AI Search Question (মানুষ AI-তে যেভাবে প্রশ্ন করবে)
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      if (formData.title.trim()) {
                        setFormData((prev) => ({
                          ...prev,
                          geoTargetQuery: prev.title.trim().endsWith('?')
                            ? prev.title.trim()
                            : `What should I know about ${prev.title.trim()}?`
                        }));
                      }
                    }}
                    className="text-[11px] font-bold text-blue-600 hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3" /> Auto from Title
                  </button>
                </div>
                <input
                  type="text"
                  maxLength={300}
                  value={formData.geoTargetQuery}
                  onChange={(e) => setFormData({ ...formData, geoTargetQuery: e.target.value })}
                  placeholder="e.g. Which is the best electric kettle under ₹1,000 in India?"
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:bg-white focus:outline-none focus:border-blue-500"
                />
              </div>

              {/* 2. QUICK DIRECT ANSWER */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="text-xs font-bold text-slate-800">
                    2. GEO Quick Answer / AI Direct Summary (মূল ছোট্ট উত্তর — 35 থেকে 75 শব্দ আদর্শ)
                  </label>
                  <span
                    className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                      summaryWords >= 35 && summaryWords <= 75
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : summaryWords > 0
                        ? 'bg-amber-50 text-amber-700 border-amber-200'
                        : 'bg-slate-100 text-slate-500 border-slate-200'
                    }`}
                  >
                    {summaryWords} words
                  </span>
                </div>
                <textarea
                  rows={4}
                  maxLength={1500}
                  value={formData.geoSummary}
                  onChange={(e) => setFormData({ ...formData, geoSummary: e.target.value })}
                  placeholder="Write a crisp, factual 2-3 sentence direct answer here with exact prices, specs, and clear recommendation so Gemini & ChatGPT can quote it immediately..."
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs leading-relaxed font-medium focus:bg-white focus:outline-none focus:border-blue-500"
                />
                <p className="text-[11px] text-slate-500">
                  Tip: Avoid fluff. Start directly with the answer (e.g., product name, ₹ price, key reason). This is embedded into Schema.org JSON-LD, Speakable metadata, `/llms.txt`, and `/ai-feed.json`.
                </p>
              </div>

              {/* 3. KEY FACTUAL TAKEAWAYS */}
              <div className="space-y-3 pt-2 border-t border-slate-100">
                <div>
                  <label className="text-xs font-bold text-slate-800 block">
                    3. Key Factual Bullet Points (AI সাইটেশনের জন্য সংক্ষিপ্ত তথ্য ও সংখ্যা)
                  </label>
                  <p className="text-[11px] text-slate-500">
                    Add 2–5 short, verifiable facts with numbers, specs, or budget figures.
                  </p>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newGeoFact}
                    onChange={(e) => setNewGeoFact(e.target.value)}
                    placeholder="e.g. Consumes 1500W power and boils 1.5L water in under 4 minutes."
                    className="flex-1 px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:bg-white focus:outline-none focus:border-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const clean = newGeoFact.trim();
                      if (clean && formData.geoKeyFacts.length < 20) {
                        setFormData((prev) => ({
                          ...prev,
                          geoKeyFacts: [...prev.geoKeyFacts, clean]
                        }));
                        setNewGeoFact('');
                      }
                    }}
                    className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Fact
                  </button>
                </div>

                {formData.geoKeyFacts.length > 0 && (
                  <div className="space-y-2">
                    {formData.geoKeyFacts.map((fact, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between gap-3 p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                      >
                        <div className="flex items-center gap-2 text-slate-800">
                          <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          <span>{fact}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setFormData((prev) => ({
                              ...prev,
                              geoKeyFacts: prev.geoKeyFacts.filter((_, i) => i !== idx)
                            }))
                          }
                          className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                          title="Remove fact"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 4. CONVERSATIONAL FAQ PAIRS */}
              <div className="space-y-3 pt-2 border-t border-slate-100">
                <div>
                  <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <HelpCircle className="w-3.5 h-3.5 text-blue-600" />
                    <span>4. AI Q&amp;A / FAQ Schema Builder (প্রশ্ন ও ছোট উত্তর)</span>
                  </label>
                  <p className="text-[11px] text-slate-500">
                    Automatically outputs Schema.org <code className="font-mono text-slate-700">FAQPage</code> structured data for Google &amp; AI assistants.
                  </p>
                </div>

                <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-2.5">
                  <input
                    type="text"
                    value={newFaqQuestion}
                    onChange={(e) => setNewFaqQuestion(e.target.value)}
                    placeholder="Question (e.g. Is an electric kettle safe for daily hostel use?)"
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:outline-none focus:border-blue-500"
                  />
                  <textarea
                    rows={2}
                    value={newFaqAnswer}
                    onChange={(e) => setNewFaqAnswer(e.target.value)}
                    placeholder="Direct 1-2 sentence factual answer..."
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs focus:outline-none focus:border-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const q = newFaqQuestion.trim();
                      const a = newFaqAnswer.trim();
                      if (q && a && formData.geoFaqs.length < 20) {
                        setFormData((prev) => ({
                          ...prev,
                          geoFaqs: [...prev.geoFaqs, { question: q, answer: a }]
                        }));
                        setNewFaqQuestion('');
                        setNewFaqAnswer('');
                      }
                    }}
                    className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add FAQ Pair
                  </button>
                </div>

                {formData.geoFaqs.length > 0 && (
                  <div className="space-y-2">
                    {formData.geoFaqs.map((faq, idx) => (
                      <div
                        key={idx}
                        className="p-3 bg-white border border-slate-200 rounded-xl flex items-start justify-between gap-3 text-xs"
                      >
                        <div className="space-y-1">
                          <div className="font-bold text-slate-900">Q: {faq.question}</div>
                          <div className="text-slate-600">A: {faq.answer}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setFormData((prev) => ({
                              ...prev,
                              geoFaqs: prev.geoFaqs.filter((_, i) => i !== idx)
                            }))
                          }
                          className="p-1 text-slate-400 hover:text-rose-600 shrink-0 cursor-pointer"
                          title="Remove FAQ"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 5. LIVE AI EXTRACTION PREVIEW */}
              <div className="p-4 bg-slate-900 text-slate-100 rounded-2xl space-y-2">
                <div className="flex items-center justify-between text-[11px] font-mono text-blue-300">
                  <span>AI Engine Extract Preview (/llms.txt &amp; JSON-LD)</span>
                  <span>Status: {formData.status}</span>
                </div>
                <div className="text-xs font-bold text-white">
                  {formData.geoTargetQuery || formData.title || 'Article Headline'}
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">
                  {formData.geoSummary || formData.excerpt || 'Enter a Quick Direct Answer above to see how Gemini and ChatGPT read it.'}
                </p>
              </div>
            </div>
          );
        })()}

        {/* TAB 4: PREVIEW */}
        {activeTab === 'preview' && (
          <div className="bg-white p-8 rounded-2xl border border-slate-200 shadow-2xs space-y-6 max-w-3xl mx-auto">
            <div className="space-y-3">
              <span className="text-xs font-bold text-blue-600 uppercase tracking-wider">{formData.category}</span>
              <h1 className="text-2xl font-black text-slate-900 leading-tight">{formData.title || 'Article Title'}</h1>
              <p className="text-sm text-slate-600 italic">{formData.excerpt}</p>
            </div>
            {formData.geoSummary && (
              <div className="p-4 bg-blue-50/70 border border-blue-200 rounded-2xl space-y-1.5">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-blue-700 block">
                  Quick Answer (GEO Snapshot)
                </span>
                <p className="text-xs text-slate-800 leading-relaxed font-medium">{formData.geoSummary}</p>
              </div>
            )}
            {formData.coverImage && (
              <div className="w-full h-64 rounded-2xl overflow-hidden bg-slate-100">
                <img src={formData.coverImage} alt="Cover" className="w-full h-full object-cover" />
              </div>
            )}
            <div className="prose text-xs text-slate-700 whitespace-pre-line leading-relaxed font-sans border-t border-slate-100 pt-6">
              {formData.content || 'Article content will appear here...'}
            </div>
          </div>
        )}

      </form>
    </AdminLayout>
  );
};
