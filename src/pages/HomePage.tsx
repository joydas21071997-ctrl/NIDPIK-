import React, { useState } from 'react';
import { useApp } from '../context/AppContext';
import { articles } from '../data/articles';
import { Article } from '../types';
import { isArticleLive, sortArticlesNewestFirst } from '../utils/articleVisibility';
import { sanitizeImageSrc } from '../utils/url';
import { CategoryPills } from '../components/CategoryPills';
import { Search, ArrowRight, FileText, Clock, Mail, CheckCircle2, Send } from 'lucide-react';
import { db } from '../firebase/config';
import { doc, setDoc } from 'firebase/firestore';
import { api } from '../services/api';

// Toggle to true whenever ready to show the homepage advertisement banner
const SHOW_HOME_AD_SLOT = false;

export const HomePage: React.FC = () => {
  const { navigate, setSearchModalOpen, articles: contextArticles } = useApp();
  const sourceArticles = Array.isArray(contextArticles) ? contextArticles : articles;
  const liveArticles = sortArticlesNewestFirst(sourceArticles.filter((a) => isArticleLive(a)));

  const leadArticle = liveArticles[0];
  const subArticles = liveArticles.slice(1, 7);
  const archiveCandidates = liveArticles.slice(5, 13);
  const hasDesktopArchive = liveArticles.length > 7;
  const mobileSubCount = Math.min(subArticles.length, 4);

  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const [lowerEmail, setLowerEmail] = useState('');
  const [lowerSubscribed, setLowerSubscribed] = useState(false);

  const handleCardKeyDown = (e: React.KeyboardEvent, slug: string) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      navigate(`/articles/${slug}`);
    }
  };

  const renderArticleImage = (art: Article, isLead = false) => {
    const src = sanitizeImageSrc(art.image || art.coverImage, '');
    const isBroken = !src || brokenImages[art.id];

    if (isBroken) {
      return (
        <div className="w-full h-full bg-gradient-to-br from-slate-100 via-blue-50/70 to-slate-100 flex flex-col items-center justify-center p-2 sm:p-4 text-center select-none">
          <FileText className={`${isLead ? 'w-9 h-9' : 'w-4 h-4 sm:w-5 sm:h-5'} text-slate-400 mb-1`} />
          <span className="text-[8px] sm:text-[10px] font-bold uppercase tracking-wider text-slate-500 line-clamp-1">
            {art.category || 'Guide'}
          </span>
        </div>
      );
    }

    return (
      <img
        src={src}
        alt={art.title}
        loading={isLead ? 'eager' : 'lazy'}
        referrerPolicy="no-referrer"
        onError={() => setBrokenImages((prev) => ({ ...prev, [art.id]: true }))}
        className="w-full h-full object-cover object-top group-hover:scale-105 transition-transform duration-300"
      />
    );
  };

  const handleLowerSubscribe = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = lowerEmail.toLowerCase().trim();
    if (!cleanEmail || !cleanEmail.includes('@')) return;

    try {
      const subId = 'sub_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
      setDoc(doc(db, 'newsletter_subscribers', subId), {
        id: subId,
        email: cleanEmail,
        source: 'homepage_newsletter',
        createdAt: new Date().toISOString()
      }).catch(() => {});
    } catch {}

    api.subscribers.subscribe(cleanEmail, 'homepage_newsletter').catch(() => {});

    try {
      const existing = JSON.parse(localStorage.getItem('nidpik_subscribers') || '[]');
      existing.push({ email: cleanEmail, source: 'homepage', date: new Date().toISOString() });
      localStorage.setItem('nidpik_subscribers', JSON.stringify(existing));
    } catch {}

    setLowerSubscribed(true);
    setLowerEmail('');
  };

  const mobileSubColsClass =
    mobileSubCount >= 4
      ? 'grid-cols-4'
      : mobileSubCount === 3
        ? 'grid-cols-3'
        : mobileSubCount === 2
          ? 'grid-cols-2'
          : 'grid-cols-1';

  return (
    <div className="space-y-6 sm:space-y-8 pb-12 overflow-x-hidden w-full max-w-full">
      {/* TOP CATEGORY BAR */}
      <div className="bg-white border-b border-slate-200/80 shadow-2xs">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-2.5">
          <CategoryPills layout="scroll" />
        </div>
      </div>

      {/* HERO & SEARCH BAR */}
      <section className="max-w-4xl mx-auto px-4 sm:px-6 pt-2 sm:pt-3 text-center space-y-3">
        <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-blue-700">
          Affiliate Blog · Expert Buying Guides
        </p>

        <h1 className="text-2xl sm:text-3xl md:text-4xl font-extrabold text-slate-900 tracking-tight leading-[1.15] [text-wrap:balance]">
          Honest Reviews &amp; Smart Affiliate Recommendations
        </h1>

        <p className="text-xs sm:text-sm text-slate-600 max-w-xl mx-auto leading-relaxed">
          Read curated buying guides, real-world product comparisons, and everyday saving tips.
        </p>

        <div className="max-w-xl mx-auto pt-1">
          <div
            role="button"
            tabIndex={0}
            onClick={() => setSearchModalOpen(true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setSearchModalOpen(true);
              }
            }}
            className="bg-white border border-slate-200 hover:border-blue-500 rounded-full py-2 px-4 flex items-center justify-between shadow-2xs hover:shadow-xs transition-all cursor-pointer group"
          >
            <div className="flex items-center gap-2 text-slate-400 text-xs sm:text-sm font-medium flex-1 truncate">
              <Search className="w-4 h-4 text-slate-400 group-hover:text-blue-600 transition-colors shrink-0" />
              <span className="truncate">Search articles, guides, or topics...</span>
            </div>
            <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-blue-600 group-hover:bg-blue-700 text-white flex items-center justify-center shrink-0 transition-colors">
              <Search className="w-3.5 h-3.5" />
            </span>
          </div>
        </div>
      </section>

      {/* EDITORIAL FEATURED + COMPACT SUB-ARTICLES SHOWCASE */}
      <section className="max-w-5xl mx-auto px-3 sm:px-6 lg:px-8 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <h2 className="text-base sm:text-xl font-extrabold text-slate-900 flex items-center gap-2 tracking-tight">
            <FileText className="w-4 h-4 text-blue-600 shrink-0" />
            <span>Latest Blog Posts &amp; Guides</span>
          </h2>
          <button
            type="button"
            onClick={() => navigate('/articles')}
            className="text-xs font-semibold text-blue-600 hover:text-blue-700 flex items-center gap-1 cursor-pointer shrink-0"
          >
            <span>View All ({liveArticles.length})</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {liveArticles.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-2 text-slate-500">
            <FileText className="w-7 h-7 text-slate-300 mx-auto" />
            <p className="text-sm font-bold text-slate-700">No published articles yet</p>
            <p className="text-xs text-slate-500">
              New articles published from your Admin Dashboard will appear right here at the top.
            </p>
          </div>
        ) : subArticles.length === 0 ? (
          /* Single Featured Lead Post Layout */
          <article
            role="button"
            tabIndex={0}
            onClick={() => navigate(`/articles/${leadArticle.slug}`)}
            onKeyDown={(e) => handleCardKeyDown(e, leadArticle.slug)}
            className="nidpik-card rounded-2xl p-4 sm:p-5 cursor-pointer group grid grid-cols-1 md:grid-cols-12 gap-5 items-stretch bg-white border border-slate-200 hover:border-blue-400 transition-all shadow-2xs hover:shadow-md"
          >
            <div className="md:col-span-6 aspect-video md:aspect-[16/10] rounded-xl overflow-hidden bg-slate-100 relative">
              {renderArticleImage(leadArticle, true)}
            </div>
            <div className="md:col-span-6 flex flex-col justify-between space-y-4 py-1">
              <div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-semibold text-slate-500 mb-2">
                  <span className="text-blue-700 uppercase tracking-wider font-bold">
                    {leadArticle.category}
                  </span>
                  <span aria-hidden="true" className="text-slate-300">·</span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3 h-3 text-slate-400" />
                    {leadArticle.readingTime}
                  </span>
                  {leadArticle.publishedAt && (
                    <>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span>{leadArticle.publishedAt}</span>
                    </>
                  )}
                </div>
                <h3 className="text-lg sm:text-2xl font-extrabold text-slate-900 group-hover:text-blue-700 transition-colors leading-snug tracking-tight [text-wrap:balance]">
                  {leadArticle.title}
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 mt-2.5 line-clamp-3 leading-relaxed">
                  {leadArticle.excerpt}
                </p>
              </div>
              <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs font-bold text-blue-700">
                <span>Read Featured Guide</span>
                <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
              </div>
            </div>
          </article>
        ) : (
          /* Desktop: 1 Big Left + Up to 6 Tight Vertical Sub-Articles Right | Mobile: 1 Big Top + 4 Side-by-Side Row Below */
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 sm:gap-4 items-start">
            {/* LEAD ARTICLE (LEFT ON DESKTOP, TOP ON MOBILE) */}
            <div className="md:col-span-7">
              <article
                role="button"
                tabIndex={0}
                onClick={() => navigate(`/articles/${leadArticle.slug}`)}
                onKeyDown={(e) => handleCardKeyDown(e, leadArticle.slug)}
                className="nidpik-card rounded-2xl p-3 sm:p-4 cursor-pointer group flex flex-col bg-white border border-slate-200 hover:border-blue-400 transition-all shadow-2xs hover:shadow-md w-full"
              >
                <div className="aspect-video rounded-xl overflow-hidden bg-slate-100 relative">
                  {renderArticleImage(leadArticle, true)}
                </div>

                <div className="mt-3">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] sm:text-[11px] font-semibold text-slate-500">
                    <span className="text-blue-700 uppercase tracking-wider font-bold">
                      {leadArticle.category}
                    </span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3 text-slate-400" />
                      {leadArticle.readingTime}
                    </span>
                    {leadArticle.publishedAt && (
                      <>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span>{leadArticle.publishedAt}</span>
                      </>
                    )}
                  </div>

                  <h3 className="text-base sm:text-xl font-extrabold text-slate-900 group-hover:text-blue-700 transition-colors leading-snug tracking-tight mt-1.5 [text-wrap:balance]">
                    {leadArticle.title}
                  </h3>

                  <p className="text-xs sm:text-sm text-slate-600 mt-1.5 line-clamp-2 sm:line-clamp-3 leading-relaxed">
                    {leadArticle.excerpt}
                  </p>
                </div>

                <div className="pt-2.5 mt-3 border-t border-slate-100 flex items-center justify-between text-xs font-bold text-blue-700">
                  <span>Read Latest Guide</span>
                  <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                </div>
              </article>
            </div>

            {/* COMPACT SUB-ARTICLES: UP TO 6 TIGHT ROWS ON DESKTOP RIGHT, 4 SIDE-BY-SIDE CARDS ON MOBILE BELOW */}
            <div className="md:col-span-5">
              <div className={`grid ${mobileSubColsClass} md:flex md:flex-col gap-1.5 sm:gap-2 w-full`}>
                {subArticles.map((art, idx) => (
                  <article
                    key={art.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => navigate(`/articles/${art.slug}`)}
                    onKeyDown={(e) => handleCardKeyDown(e, art.slug)}
                    className={`nidpik-card rounded-lg sm:rounded-xl p-1.5 sm:p-2 cursor-pointer group ${
                      idx >= 4 ? 'hidden md:flex' : 'flex'
                    } flex-col md:flex-row md:items-center gap-1.5 md:gap-2.5 bg-white border border-slate-200 hover:border-blue-400 transition-all shadow-2xs hover:shadow-sm`}
                  >
                    <div className="w-full md:w-24 aspect-[4/3] md:aspect-[16/10] rounded-md md:rounded-lg overflow-hidden bg-slate-100 shrink-0 relative">
                      {renderArticleImage(art, false)}
                    </div>
                    <div className="min-w-0 flex-1 flex flex-col justify-center">
                      <div className="hidden md:flex items-center gap-1.5 text-[10px] font-semibold text-slate-500 mb-0.5">
                        <span className="text-blue-700 uppercase tracking-wider font-bold truncate">
                          {art.category}
                        </span>
                        <span aria-hidden="true" className="text-slate-300 shrink-0">·</span>
                        <span className="shrink-0">{art.readingTime}</span>
                      </div>
                      <h3 className="text-[10px] sm:text-[11px] md:text-[12.5px] font-bold text-slate-900 group-hover:text-blue-700 transition-colors line-clamp-3 md:line-clamp-2 leading-tight md:leading-snug">
                        {art.title}
                      </h3>
                      <div className="hidden md:flex items-center justify-between text-[10px] font-semibold text-slate-400 mt-1">
                        <span className="truncate">{art.publishedAt || 'Latest Guide'}</span>
                        <ArrowRight className="w-3 h-3 text-blue-600 shrink-0 group-hover:translate-x-0.5 transition-transform" />
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* DEDICATED ADVERTISEMENT SECTION (HIDDEN UNTIL ENABLED VIA SHOW_HOME_AD_SLOT) */}
      {SHOW_HOME_AD_SLOT && (
        <section aria-label="Advertisement" className="max-w-5xl mx-auto px-3 sm:px-6 lg:px-8">
          <div
            id="nidpik-home-ad-slot"
            data-ad-slot="homepage-banner"
            className="w-full min-h-[100px] sm:min-h-[116px] md:h-[126px] rounded-2xl border border-dashed border-slate-300 bg-slate-50/80 flex flex-col items-center justify-center px-4 py-4 text-center"
          >
            <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">
              Advertisement
            </span>
            <p className="text-xs font-medium text-slate-500 mt-1">
              Ad Slot Ready · 728×90 Desktop &amp; 320×100 Mobile
            </p>
          </div>
        </section>
      )}

      {/* MORE FROM THE ARCHIVE */}
      {archiveCandidates.length > 0 && (
        <section
          className={`max-w-5xl mx-auto px-3 sm:px-6 lg:px-8 space-y-3 ${
            hasDesktopArchive ? 'block' : 'block md:hidden'
          }`}
        >
          <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
            <h2 className="text-sm sm:text-base font-extrabold text-slate-900 tracking-tight">
              More Guides from the Archive
            </h2>
            <button
              type="button"
              onClick={() => navigate('/articles')}
              className="text-xs font-semibold text-blue-600 hover:text-blue-700 flex items-center gap-1 cursor-pointer"
            >
              <span>Browse All</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
            {archiveCandidates.map((art, idx) => (
              <article
                key={art.id}
                role="button"
                tabIndex={0}
                onClick={() => navigate(`/articles/${art.slug}`)}
                onKeyDown={(e) => handleCardKeyDown(e, art.slug)}
                className={`nidpik-card rounded-xl p-2.5 cursor-pointer group ${
                  idx < 2 ? 'flex md:hidden' : 'flex'
                } items-center gap-3 bg-white border border-slate-200 hover:border-blue-400 transition-all`}
              >
                <div className="w-20 h-16 rounded-lg overflow-hidden bg-slate-100 shrink-0 relative">
                  {renderArticleImage(art, false)}
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-500">
                    <span className="text-blue-700 uppercase tracking-wider font-bold truncate">
                      {art.category}
                    </span>
                    <span aria-hidden="true" className="text-slate-300 shrink-0">·</span>
                    <span className="shrink-0">{art.readingTime}</span>
                  </div>
                  <h3 className="text-xs font-bold text-slate-900 group-hover:text-blue-700 transition-colors line-clamp-2 leading-snug">
                    {art.title}
                  </h3>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* NEWSLETTER SUBSCRIBE BANNER */}
      <section className="max-w-4xl mx-auto px-3 sm:px-6 lg:px-8 pt-2">
        <div className="bg-gradient-to-br from-slate-900 via-blue-950 to-slate-900 rounded-2xl sm:rounded-3xl p-5 sm:p-7 text-white border border-slate-800 shadow-lg text-center space-y-3">
          <div className="inline-flex items-center justify-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-amber-300">
            <Mail className="w-3.5 h-3.5" />
            <span>Weekly Affiliate Insights</span>
          </div>
          <h2 className="text-lg sm:text-2xl font-black text-white tracking-tight">
            Never Miss a Verified Buying Guide &amp; Deal
          </h2>
          <p className="text-xs sm:text-sm text-slate-300 max-w-md mx-auto leading-relaxed">
            Get honest product recommendations and smart shopping tips delivered straight to your inbox.
          </p>

          <div className="max-w-md mx-auto pt-1">
            {lowerSubscribed ? (
              <div className="inline-flex items-center gap-2 bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-xs px-4 py-2.5 rounded-xl font-medium">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                <span>Successfully subscribed! Thank you.</span>
              </div>
            ) : (
              <form onSubmit={handleLowerSubscribe} className="flex flex-col sm:flex-row gap-2">
                <input
                  type="email"
                  value={lowerEmail}
                  onChange={(e) => setLowerEmail(e.target.value)}
                  placeholder="Enter your email address..."
                  required
                  className="px-3.5 py-2.5 text-xs bg-slate-800 border border-slate-700 text-white rounded-xl placeholder-slate-400 focus:outline-none focus:border-blue-400 flex-1 shadow-inner"
                />
                <button
                  type="submit"
                  className="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs rounded-xl transition-all flex items-center justify-center gap-1.5 shrink-0 cursor-pointer shadow-sm"
                >
                  <span>Subscribe</span>
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
