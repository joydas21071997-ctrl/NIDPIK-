import { Router, Request, Response } from 'express';
import firebaseConfig from '../../firebase-applet-config.json';
import { products } from '../../src/data/products';
import { categories } from '../../src/data/categories';
import { buyingGuides } from '../../src/data/buyingGuides';
import { comparisons } from '../../src/data/comparisons';
import { reviews } from '../../src/data/reviews';
import { articles, LEGACY_REMOVED_ARTICLE_IDS } from '../../src/data/articles';
import { problemCollections } from '../../src/data/problemCollections';
import { budgetTiers } from '../../src/data/budgetTiers';
import { merchants } from '../../src/data/merchants';
import type { Article } from '../../src/types';
import { isArticleLive, sortArticlesNewestFirst } from '../../src/utils/articleVisibility';
import { readRuntimeArticleStore } from './contentRoutes';
import { getMergedAuthors } from '../teamStore';

export const publicRouter = Router();

function escapeXml(unsafe: string): string {
  return unsafe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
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

async function fetchMergedPublishedArticles(): Promise<Article[]> {
  const store = readRuntimeArticleStore();
  const deletedSet = new Set<string>([...store.deletedIds, ...LEGACY_REMOVED_ARTICLE_IDS]);
  const merged = new Map<string, Article>();
  for (const a of articles) {
    if (!deletedSet.has(a.id)) {
      merged.set(a.id, a);
    }
  }

  try {
    const endpoint = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      firebaseConfig.projectId
    )}/databases/${encodeURIComponent(firebaseConfig.firestoreDatabaseId)}/documents/articles?pageSize=100`;

    const res = await fetch(endpoint, { signal: AbortSignal.timeout(3000) });
    if (res.ok) {
      const json: any = await res.json();
      const docs = Array.isArray(json?.documents) ? json.documents : [];
      for (const docItem of docs) {
        const fields = docItem?.fields;
        if (!fields) continue;
        const parsed: Record<string, any> = {};
        for (const [k, v] of Object.entries(fields)) {
          parsed[k] = decodeFirestoreValue(v);
        }
        const docId = String(docItem.name || '').split('/').pop() || parsed.id;
        if (!docId || deletedSet.has(docId)) continue;
        if (String(parsed.status || '').toUpperCase() === 'DELETED') {
          deletedSet.add(docId);
          merged.delete(docId);
          continue;
        }
        if (parsed.title && parsed.slug) {
          merged.set(docId, { id: docId, ...parsed } as Article);
        }
      }
    }
  } catch {
    // Fallback cleanly to bundled/runtime catalog when offline or unreachable
  }

  for (const [id, art] of Object.entries(store.articles)) {
    if (deletedSet.has(id)) continue;
    if (String(art?.status || '').toUpperCase() === 'DELETED') {
      deletedSet.add(id);
      merged.delete(id);
      continue;
    }
    if (art && art.title && art.slug) {
      merged.set(id, { ...(merged.get(id) || {}), ...art, id } as Article);
    }
  }

  const nowMs = Date.now();
  return sortArticlesNewestFirst(
    Array.from(merged.values()).filter((a) => !deletedSet.has(a.id) && isArticleLive(a, nowMs))
  );
}

function getBaseUrl(req: Request): string {
  const host = req.get('host');
  return (process.env.APP_URL || (host ? `${req.protocol}://${host}` : 'https://nidpik.com')).replace(/\/+$/, '');
}

// GET /api/public/bootstrap
// Returns live public catalog baseline for frontend hydration
publicRouter.get('/bootstrap', async (_req: Request, res: Response) => {
  const [liveArticles, liveAuthors] = await Promise.all([
    fetchMergedPublishedArticles(),
    getMergedAuthors().catch(() => [])
  ]);
  res.json({
    products,
    categories,
    articles: liveArticles,
    buyingGuides,
    comparisons,
    reviews,
    problemCollections,
    budgetTiers,
    merchants,
    authors: liveAuthors,
    settings: {},
    serverTime: new Date().toISOString()
  });
});

// GET /api/public/search?q=...
publicRouter.get('/search', async (req: Request, res: Response) => {
  try {
    const rawQ = String(req.query.q || '').trim().slice(0, 120);
    if (!rawQ) {
      res.json({
        products: [],
        guides: [],
        comparisons: [],
        articles: [],
        categories: [],
        problems: []
      });
      return;
    }

    const q = rawQ.toLowerCase();
    const priceMatch = rawQ.match(/under\s*₹?\s*(\d+)/i) || rawQ.match(/₹\s*(\d+)/i);
    const maxPrice = priceMatch ? parseInt(priceMatch[1], 10) : null;

    const matchedProducts = products
      .filter((p) => {
        if (p.status && p.status !== 'PUBLISHED' && p.status !== 'active') return false;
        if (maxPrice !== null && p.price > maxPrice) return false;
        return (
          p.name.toLowerCase().includes(q) ||
          p.brand.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q) ||
          p.subcategory.toLowerCase().includes(q) ||
          p.shortDescription.toLowerCase().includes(q) ||
          p.bestFor.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.price - b.price)
      .slice(0, 20);

    const matchedGuides = buyingGuides
      .filter(
        (g) =>
          g.title.toLowerCase().includes(q) ||
          g.subtitle.toLowerCase().includes(q) ||
          g.category.toLowerCase().includes(q)
      )
      .slice(0, 10);

    const matchedComparisons = comparisons
      .filter(
        (c) =>
          c.title.toLowerCase().includes(q) ||
          c.subtitle.toLowerCase().includes(q) ||
          c.category.toLowerCase().includes(q)
      )
      .slice(0, 10);

    const liveArticles = await fetchMergedPublishedArticles();
    const matchedArticles = liveArticles
      .filter(
        (a) =>
          a.title.toLowerCase().includes(q) ||
          (a.excerpt || '').toLowerCase().includes(q) ||
          (a.category || '').toLowerCase().includes(q) ||
          (a.geoSummary || '').toLowerCase().includes(q)
      )
      .slice(0, 10);

    const matchedCategories = categories
      .filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.description.toLowerCase().includes(q)
      )
      .slice(0, 10);

    const matchedProblems = problemCollections
      .filter(
        (pr) =>
          pr.title.toLowerCase().includes(q) ||
          pr.tagline.toLowerCase().includes(q) ||
          pr.description.toLowerCase().includes(q)
      )
      .slice(0, 10);

    res.json({
      products: matchedProducts,
      guides: matchedGuides,
      comparisons: matchedComparisons,
      articles: matchedArticles,
      categories: matchedCategories,
      problems: matchedProblems
    });
  } catch (err) {
    console.error('Public search error:', err);
    res.status(500).json({ error: 'Search query failed' });
  }
});

// Newsletter Subscription (validated endpoint; primary persistence happens in Firestore)
publicRouter.post('/subscribe', async (req: Request, res: Response) => {
  const { email } = req.body || {};
  if (!email || typeof email !== 'string') {
    res.status(400).json({ error: 'Valid email address is required.' });
    return;
  }

  const cleanEmail = email.toLowerCase().trim();
  if (cleanEmail.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    res.status(400).json({ error: 'Valid email address is required.' });
    return;
  }

  res.json({ success: true, message: 'Thank you for subscribing to NIDPIK!' });
});

// GEO Endpoint 1: /llms.txt (Concise AI Engine Index for Gemini, ChatGPT, Perplexity, Claude)
publicRouter.get('/llms.txt', async (req: Request, res: Response) => {
  const baseUrl = getBaseUrl(req);
  const liveArticles = await fetchMergedPublishedArticles();

  const lines: string[] = [
    '# NIDPIK — Product Research, Buying Guides & Comparisons (India)',
    '',
    '> Independent product recommendations, honest comparisons, and budget picks (from ₹99 upward) tested for Indian households, students, and remote workers.',
    '',
    '## Machine-Readable Feeds',
    `- Full AI Context & Direct Answers: ${baseUrl}/llms-full.txt`,
    `- Structured JSON Knowledge Feed: ${baseUrl}/ai-feed.json`,
    `- XML Sitemap: ${baseUrl}/sitemap.xml`,
    '',
    '## Direct AI Answers (Editorial Articles & Guides)'
  ];

  for (const art of liveArticles) {
    const summary = (art.geoSummary || art.excerpt || '').replace(/\s+/g, ' ').trim();
    lines.push(`- [${art.title}](${baseUrl}/articles/${art.slug}): ${summary}`);
  }

  lines.push('', '## Buying Guides');
  for (const g of buyingGuides) {
    lines.push(`- [${g.title}](${baseUrl}/buying-guides/${g.slug}): ${g.quickAnswer}`);
  }

  res.header('Content-Type', 'text/plain; charset=utf-8');
  res.send(lines.join('\n') + '\n');
});

// GEO Endpoint 2: /llms-full.txt (Detailed Direct Answers, Facts, and Q&A for Deep AI Retrieval)
publicRouter.get('/llms-full.txt', async (req: Request, res: Response) => {
  const baseUrl = getBaseUrl(req);
  const liveArticles = await fetchMergedPublishedArticles();

  const sections: string[] = [
    '# NIDPIK Full Knowledge Base for Generative Engines',
    `Source: ${baseUrl}`,
    `Generated: ${new Date().toISOString()}`,
    ''
  ];

  for (const art of liveArticles) {
    sections.push(`## ${art.title}`);
    sections.push(`URL: ${baseUrl}/articles/${art.slug}`);
    sections.push(`Category: ${art.category} | Updated: ${art.updatedAt || art.publishedAt}`);
    if (art.geoTargetQuery) {
      sections.push(`Target Question: ${art.geoTargetQuery}`);
    }
    sections.push(`Quick Answer: ${art.geoSummary || art.excerpt}`);
    if (Array.isArray(art.geoKeyFacts) && art.geoKeyFacts.length > 0) {
      sections.push('Key Facts:');
      for (const fact of art.geoKeyFacts) {
        sections.push(`- ${fact}`);
      }
    }
    if (Array.isArray(art.geoFaqs) && art.geoFaqs.length > 0) {
      sections.push('FAQs:');
      for (const faq of art.geoFaqs) {
        sections.push(`Q: ${faq.question}`);
        sections.push(`A: ${faq.answer}`);
      }
    }
    sections.push('');
  }

  for (const g of buyingGuides) {
    sections.push(`## ${g.title}`);
    sections.push(`URL: ${baseUrl}/buying-guides/${g.slug}`);
    sections.push(`Budget: ${g.budgetRange}`);
    sections.push(`Quick Answer: ${g.quickAnswer}`);
    if (Array.isArray(g.faqs) && g.faqs.length > 0) {
      for (const faq of g.faqs) {
        sections.push(`Q: ${faq.question}`);
        sections.push(`A: ${faq.answer}`);
      }
    }
    sections.push('');
  }

  res.header('Content-Type', 'text/plain; charset=utf-8');
  res.send(sections.join('\n'));
});

// GEO Endpoint 3: /ai-feed.json (Structured Direct Answer JSON Feed)
publicRouter.get('/ai-feed.json', async (req: Request, res: Response) => {
  const baseUrl = getBaseUrl(req);
  const liveArticles = await fetchMergedPublishedArticles();

  res.json({
    publisher: 'NIDPIK',
    siteUrl: baseUrl,
    generatedAt: new Date().toISOString(),
    articles: liveArticles.map((art) => ({
      id: art.id,
      title: art.title,
      url: `${baseUrl}/articles/${art.slug}`,
      category: art.category,
      targetQuery: art.geoTargetQuery || null,
      quickAnswer: art.geoSummary || art.excerpt,
      keyFacts: Array.isArray(art.geoKeyFacts) ? art.geoKeyFacts : [],
      faqs: Array.isArray(art.geoFaqs) ? art.geoFaqs : [],
      updatedAt: art.updatedAt || art.publishedAt
    })),
    buyingGuides: buyingGuides.map((g) => ({
      id: g.id,
      title: g.title,
      url: `${baseUrl}/buying-guides/${g.slug}`,
      category: g.category,
      budgetRange: g.budgetRange,
      quickAnswer: g.quickAnswer,
      faqs: g.faqs || []
    }))
  });
});

// Dynamic XML Sitemap
publicRouter.get('/sitemap.xml', async (req: Request, res: Response) => {
  try {
    const baseUrl = getBaseUrl(req);
    const now = new Date().toISOString().split('T')[0];
    const liveArticles = await fetchMergedPublishedArticles();

    let xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${escapeXml(`${baseUrl}/`)}</loc><lastmod>${now}</lastmod><changefreq>daily</changefreq><priority>1.0</priority></url>
  <url><loc>${escapeXml(`${baseUrl}/products`)}</loc><lastmod>${now}</lastmod><changefreq>daily</changefreq><priority>0.9</priority></url>
  <url><loc>${escapeXml(`${baseUrl}/categories`)}</loc><lastmod>${now}</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>
  <url><loc>${escapeXml(`${baseUrl}/buying-guides`)}</loc><lastmod>${now}</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>
  <url><loc>${escapeXml(`${baseUrl}/compare`)}</loc><lastmod>${now}</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>
  <url><loc>${escapeXml(`${baseUrl}/reviews`)}</loc><lastmod>${now}</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>
  <url><loc>${escapeXml(`${baseUrl}/articles`)}</loc><lastmod>${now}</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>
  <url><loc>${escapeXml(`${baseUrl}/problems`)}</loc><lastmod>${now}</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>
`;

    for (const b of budgetTiers) {
      xml += `  <url><loc>${escapeXml(`${baseUrl}/${b.slug}`)}</loc><lastmod>${now}</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>\n`;
    }
    for (const p of products) {
      xml += `  <url><loc>${escapeXml(`${baseUrl}/product/${p.slug}`)}</loc><lastmod>${now}</lastmod><changefreq>weekly</changefreq><priority>0.7</priority></url>\n`;
    }
    for (const c of categories) {
      xml += `  <url><loc>${escapeXml(`${baseUrl}/category/${c.slug}`)}</loc><lastmod>${now}</lastmod><changefreq>weekly</changefreq><priority>0.7</priority></url>\n`;
    }
    for (const g of buyingGuides) {
      xml += `  <url><loc>${escapeXml(`${baseUrl}/buying-guides/${g.slug}`)}</loc><lastmod>${now}</lastmod><changefreq>weekly</changefreq><priority>0.7</priority></url>\n`;
    }
    for (const c of comparisons) {
      xml += `  <url><loc>${escapeXml(`${baseUrl}/compare/${c.slug}`)}</loc><lastmod>${now}</lastmod><changefreq>weekly</changefreq><priority>0.7</priority></url>\n`;
    }
    for (const r of reviews) {
      xml += `  <url><loc>${escapeXml(`${baseUrl}/reviews/${r.slug}`)}</loc><lastmod>${now}</lastmod><changefreq>weekly</changefreq><priority>0.7</priority></url>\n`;
    }
    for (const a of liveArticles) {
      xml += `  <url><loc>${escapeXml(`${baseUrl}/articles/${a.slug}`)}</loc><lastmod>${now}</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>\n`;
    }
    for (const pr of problemCollections) {
      xml += `  <url><loc>${escapeXml(`${baseUrl}/problems/${pr.slug}`)}</loc><lastmod>${now}</lastmod><changefreq>weekly</changefreq><priority>0.7</priority></url>\n`;
    }

    xml += '</urlset>';

    res.header('Content-Type', 'application/xml');
    res.send(xml);
  } catch (err) {
    console.error('Sitemap error:', err);
    res.status(500).send('Error generating sitemap');
  }
});

// Dynamic robots.txt welcoming search engines and Generative AI crawlers
publicRouter.get('/robots.txt', (req: Request, res: Response) => {
  const baseUrl = getBaseUrl(req);
  const robots = `User-agent: *
Allow: /
Allow: /llms.txt
Allow: /llms-full.txt
Allow: /ai-feed.json
Allow: /api/public/
Allow: /assets/
Disallow: /admin
Disallow: /admin/
Disallow: /api/

User-agent: OAI-SearchBot
Allow: /

User-agent: GPTBot
Allow: /

User-agent: ChatGPT-User
Allow: /

User-agent: Google-Extended
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: ClaudeBot
Allow: /

User-agent: Applebot-Extended
Allow: /

Sitemap: ${baseUrl}/sitemap.xml
`;
  res.header('Content-Type', 'text/plain; charset=utf-8');
  res.send(robots);
});
