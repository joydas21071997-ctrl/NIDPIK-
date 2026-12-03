import { Router, Request, Response } from 'express';
import { products } from '../../src/data/products';
import { categories } from '../../src/data/categories';
import { buyingGuides } from '../../src/data/buyingGuides';
import { comparisons } from '../../src/data/comparisons';
import { reviews } from '../../src/data/reviews';
import { articles } from '../../src/data/articles';
import { problemCollections } from '../../src/data/problemCollections';
import { budgetTiers } from '../../src/data/budgetTiers';
import { merchants } from '../../src/data/merchants';
import { authors } from '../../src/data/authors';

export const publicRouter = Router();

function escapeXml(unsafe: string): string {
  return unsafe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// GET /api/public/bootstrap
// Returns live public catalog baseline for frontend hydration
publicRouter.get('/bootstrap', async (_req: Request, res: Response) => {
  res.json({
    products,
    categories,
    articles,
    buyingGuides,
    comparisons,
    reviews,
    problemCollections,
    budgetTiers,
    merchants,
    authors,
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

    const matchedArticles = articles
      .filter(
        (a) =>
          a.title.toLowerCase().includes(q) ||
          a.excerpt.toLowerCase().includes(q) ||
          a.category.toLowerCase().includes(q)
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

// Dynamic XML Sitemap
publicRouter.get('/sitemap.xml', async (req: Request, res: Response) => {
  try {
    const host = req.get('host');
    const baseUrl = (process.env.APP_URL || (host ? `${req.protocol}://${host}` : 'https://nidpik.com')).replace(/\/+$/, '');
    const now = new Date().toISOString().split('T')[0];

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
    for (const a of articles) {
      xml += `  <url><loc>${escapeXml(`${baseUrl}/articles/${a.slug}`)}</loc><lastmod>${now}</lastmod><changefreq>weekly</changefreq><priority>0.7</priority></url>\n`;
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

// Dynamic robots.txt
publicRouter.get('/robots.txt', (req: Request, res: Response) => {
  const host = req.get('host');
  const baseUrl = (process.env.APP_URL || (host ? `${req.protocol}://${host}` : 'https://nidpik.com')).replace(/\/+$/, '');
  const robots = `User-agent: *
Allow: /
Disallow: /admin
Disallow: /admin/
Disallow: /api/

Sitemap: ${baseUrl}/sitemap.xml
`;
  res.header('Content-Type', 'text/plain');
  res.send(robots);
});
