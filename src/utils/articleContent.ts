import DOMPurify from 'dompurify';
import { sanitizeExternalUrl, sanitizeImageSrc } from './url';

const ALLOWED_TAGS = [
  'h1',
  'h2',
  'h3',
  'h4',
  'p',
  'br',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'strike',
  'del',
  'a',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'code',
  'hr',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'figure',
  'figcaption',
  'img',
  'div',
  'span'
];

const ALLOWED_ATTR = [
  'href',
  'target',
  'rel',
  'src',
  'alt',
  'title',
  'colspan',
  'rowspan',
  'class',
  'style'
];

const ALLOWED_CLASS_NAMES = new Set([
  'nidpik-callout',
  'nidpik-box-table',
  'nidpik-table-wrap',
  'nidpik-article-figure',
  'nidpik-figure-compact',
  'nidpik-img-sm',
  'nidpik-img-md',
  'nidpik-img-lg',
  'nidpik-split-left',
  'nidpik-split-right',
  'nidpik-split-media',
  'nidpik-split-body',
  'nidpik-inline-card'
]);

const SAFE_COLOR_RE = /^(#[0-9a-fA-F]{3,8}|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)|rgba\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*(0|1|0?\.\d+)\s*\))$/;
const SAFE_ALIGN_RE = /^(left|center|right|justify)$/i;

function sanitizeInlineStyle(rawStyle: string | null): string {
  if (!rawStyle) return '';
  if (/url\s*\(|expression\s*\(|javascript:/i.test(rawStyle)) return '';

  const safeParts: string[] = [];
  const declarations = rawStyle.split(';');
  for (const decl of declarations) {
    const colonIdx = decl.indexOf(':');
    if (colonIdx === -1) continue;
    const prop = decl.slice(0, colonIdx).trim().toLowerCase();
    const val = decl.slice(colonIdx + 1).trim();
    if (!val) continue;

    if (prop === 'background-color') {
      const lowerVal = val.toLowerCase();
      if (
        lowerVal !== '#ffffff' &&
        lowerVal !== '#fff' &&
        lowerVal !== 'rgb(255, 255, 255)' &&
        lowerVal !== 'transparent' &&
        SAFE_COLOR_RE.test(val)
      ) {
        safeParts.push(`background-color: ${val}`);
      }
    } else if (prop === 'color') {
      const lowerVal = val.toLowerCase();
      if (
        lowerVal !== '#000000' &&
        lowerVal !== '#000' &&
        lowerVal !== 'rgb(0, 0, 0)' &&
        SAFE_COLOR_RE.test(val)
      ) {
        safeParts.push(`color: ${val}`);
      }
    } else if (prop === 'text-align' && SAFE_ALIGN_RE.test(val)) {
      safeParts.push(`text-align: ${val.toLowerCase()}`);
    }
  }
  return safeParts.join('; ');
}

function sanitizeHref(rawHref: string | null): string | null {
  if (!rawHref) return null;
  let trimmed = rawHref.trim();
  if (!trimmed) return null;

  // Unwrap Google Docs redirect links: https://www.google.com/url?q=TARGET&sa=...
  try {
    const parsed = new URL(trimmed);
    if (
      (parsed.hostname === 'www.google.com' || parsed.hostname === 'google.com') &&
      parsed.pathname === '/url'
    ) {
      const target = parsed.searchParams.get('q') || parsed.searchParams.get('url');
      if (target) {
        trimmed = target.trim();
      }
    }
  } catch {
    // Could be a relative path
  }

  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  return sanitizeExternalUrl(trimmed);
}

function unwrapElement(el: Element): void {
  const parent = el.parentNode;
  if (!parent) return;
  while (el.firstChild) {
    parent.insertBefore(el.firstChild, el);
  }
  parent.removeChild(el);
}

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlAttr(text: string): string {
  return escapeHtmlText(text).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function normalizeContentToString(raw: string | string[] | undefined | null): string {
  if (!raw) return '';
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item || '')).filter(Boolean).join('\n\n');
  }
  return String(raw);
}

export function isHtmlContent(raw: string | string[] | undefined | null): boolean {
  const str = normalizeContentToString(raw).trim();
  if (!str) return false;
  return /<\/?(h[1-6]|p|div|strong|b|em|i|u|ul|ol|li|table|thead|tbody|tr|th|td|blockquote|figure|img|a|br|hr)\b[^>]*>/i.test(
    str
  );
}

/**
 * Sanitizes article HTML strictly with DOMPurify and post-pass attribute/URL validation.
 */
export function sanitizeArticleHtml(rawHtml: string): string {
  if (!rawHtml || typeof rawHtml !== 'string') return '';

  if (typeof window === 'undefined' || typeof DOMParser === 'undefined') {
    return rawHtml
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/\son\w+\s*=\s*(['"]).*?\1/gi, '');
  }

  const purified = DOMPurify.sanitize(rawHtml, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'form', 'input'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus']
  });

  const parser = new DOMParser();
  const doc = parser.parseFromString(purified, 'text/html');

  doc.body.querySelectorAll('*').forEach((el) => {
    const tag = el.tagName.toLowerCase();

    if (el.hasAttribute('class')) {
      const safeClasses = (el.getAttribute('class') || '')
        .split(/\s+/)
        .filter((cls) => ALLOWED_CLASS_NAMES.has(cls));
      if (safeClasses.length > 0) {
        el.setAttribute('class', safeClasses.join(' '));
      } else {
        el.removeAttribute('class');
      }
    }

    if (el.hasAttribute('style')) {
      const cleanStyle = sanitizeInlineStyle(el.getAttribute('style'));
      if (cleanStyle) {
        el.setAttribute('style', cleanStyle);
      } else {
        el.removeAttribute('style');
      }
    }

    if (tag === 'a') {
      const safeHref = sanitizeHref(el.getAttribute('href'));
      if (!safeHref) {
        unwrapElement(el);
        return;
      }
      el.setAttribute('href', safeHref);
      if (safeHref.startsWith('http://') || safeHref.startsWith('https://')) {
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noopener noreferrer nofollow');
      } else {
        el.removeAttribute('target');
        el.removeAttribute('rel');
      }
    }

    if (tag === 'img') {
      const safeSrc = sanitizeImageSrc(el.getAttribute('src'), '');
      if (!safeSrc) {
        el.remove();
        return;
      }
      el.setAttribute('src', safeSrc);
      el.setAttribute('loading', 'lazy');
    }
  });

  return doc.body.innerHTML;
}

/**
 * Converts Google Docs / MS Word / Web clipboard HTML into clean, responsive editorial HTML
 * preserving Headings (H1-H4), Bold, Italic, Underline, Links, Lists, Tables, Boxes, and Images.
 */
export function normalizeGoogleDocsHtml(pastedHtml: string): string {
  if (!pastedHtml || typeof pastedHtml !== 'string') return '';
  if (typeof DOMParser === 'undefined') {
    return sanitizeArticleHtml(pastedHtml);
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(pastedHtml, 'text/html');

  // Remove dangerous or layout-breaking metadata tags before normalization
  doc.body
    .querySelectorAll('script, style, meta, link, title, colgroup, col, iframe, object, embed')
    .forEach((el) => el.remove());

  // 1) Unwrap Google Docs outer wrapper <b id="docs-internal-guid-..." style="font-weight:normal">
  Array.from(doc.body.querySelectorAll('b')).forEach((bEl) => {
    const id = bEl.getAttribute('id') || '';
    const style = (bEl.getAttribute('style') || '').toLowerCase();
    const isNormalWeight = /font-weight\s*:\s*(normal|400)\b/.test(style);
    if (id.startsWith('docs-internal-guid') || isNormalWeight) {
      unwrapElement(bEl);
    }
  });

  // 2) Convert styled <span> elements from Google Docs into semantic <strong>, <em>, <u>, <s>
  Array.from(doc.body.querySelectorAll('span')).forEach((span) => {
    const style = (span.getAttribute('style') || '').toLowerCase();
    const isBold = /font-weight\s*:\s*(bold|[6-9]\d{2})\b/.test(style);
    const isItalic = /font-style\s*:\s*italic\b/.test(style);
    const isUnderline = /text-decoration[^;]*underline/.test(style);
    const isStrike = /text-decoration[^;]*line-through/.test(style);

    const safeSpanStyle = sanitizeInlineStyle(span.getAttribute('style'));

    let currentNode: HTMLElement = span;
    if (safeSpanStyle) {
      span.setAttribute('style', safeSpanStyle);
    } else {
      span.removeAttribute('style');
    }

    const wrapWith = (tagName: string, innerNodes: Node[]) => {
      const wrapper = doc.createElement(tagName);
      innerNodes.forEach((n) => wrapper.appendChild(n));
      return wrapper;
    };

    if (isBold || isItalic || isUnderline || isStrike) {
      let children: Node[] = Array.from(currentNode.childNodes);
      if (isBold) children = [wrapWith('strong', children)];
      if (isItalic) children = [wrapWith('em', children)];
      if (isUnderline) children = [wrapWith('u', children)];
      if (isStrike) children = [wrapWith('s', children)];

      if (safeSpanStyle) {
        currentNode.innerHTML = '';
        children.forEach((n) => currentNode.appendChild(n));
      } else {
        const parent = currentNode.parentNode;
        if (parent) {
          children.forEach((n) => parent.insertBefore(n, currentNode));
          parent.removeChild(currentNode);
        }
      }
    } else if (!safeSpanStyle) {
      unwrapElement(currentNode);
    }
  });

  // 3) Convert ARIA headings if Google Docs emits <p role="heading" aria-level="2">
  Array.from(doc.body.querySelectorAll('[role="heading"]')).forEach((el) => {
    const level = parseInt(el.getAttribute('aria-level') || '2', 10);
    const tag = level >= 1 && level <= 4 ? `h${level}` : 'h2';
    const heading = doc.createElement(tag);
    while (el.firstChild) heading.appendChild(el.firstChild);
    el.parentNode?.replaceChild(heading, el);
  });

  // 4) Normalize headings: keep clean text/links without nested redundant <strong> if whole heading is bold
  Array.from(doc.body.querySelectorAll('h1, h2, h3, h4, h5, h6')).forEach((h) => {
    const tag = h.tagName.toLowerCase();
    if (tag === 'h5' || tag === 'h6') {
      const h4 = doc.createElement('h4');
      while (h.firstChild) h4.appendChild(h.firstChild);
      h.parentNode?.replaceChild(h4, h);
    }
    h.removeAttribute('style');
    h.removeAttribute('dir');
  });

  // 5) Clean up Google Docs <p> tags inside <li> so lists don't get huge gaps
  Array.from(doc.body.querySelectorAll('li > p')).forEach((p) => {
    const li = p.parentElement;
    if (!li) return;
    if (li.children.length === 1) {
      unwrapElement(p);
    } else {
      const br = doc.createElement('br');
      p.parentNode?.insertBefore(br, p.nextSibling);
      unwrapElement(p);
    }
  });

  // 6) Clean up tables & 1x1 Google Docs Callout Boxes
  Array.from(doc.body.querySelectorAll('table')).forEach((table) => {
    table.removeAttribute('width');
    table.removeAttribute('height');
    table.removeAttribute('cellpadding');
    table.removeAttribute('cellspacing');
    table.removeAttribute('border');

    const rows = Array.from(table.querySelectorAll('tr'));
    const allCells = Array.from(table.querySelectorAll('td, th'));

    if (rows.length === 1 && allCells.length === 1) {
      table.setAttribute('class', 'nidpik-box-table');
    }

    allCells.forEach((cell) => {
      cell.removeAttribute('width');
      cell.removeAttribute('height');
      cell.removeAttribute('nowrap');
      const safeStyle = sanitizeInlineStyle(cell.getAttribute('style'));
      if (safeStyle) {
        cell.setAttribute('style', safeStyle);
      } else {
        cell.removeAttribute('style');
      }
    });
  });

  // 7) Strip redundant attributes on <p>, <div>, <ul>, <ol>, <li>, <blockquote>
  Array.from(doc.body.querySelectorAll('p, div, ul, ol, li, blockquote')).forEach((el) => {
    const align = sanitizeInlineStyle(el.getAttribute('style'));
    // Unwrap Google Docs wrapper <div align="left" dir="ltr"> around tables/content
    if (el.tagName.toLowerCase() === 'div' && !align) {
      const hasOnlyBlockChildren = Array.from(el.children).some((c) =>
        ['TABLE', 'P', 'H1', 'H2', 'H3', 'H4', 'UL', 'OL', 'BLOCKQUOTE'].includes(c.tagName)
      );
      if (hasOnlyBlockChildren) {
        unwrapElement(el);
        return;
      }
    }
    if (align) {
      el.setAttribute('style', align);
    } else {
      el.removeAttribute('style');
    }
  });

  // 8) Clean trailing empty paragraphs at start/end
  const children = Array.from(doc.body.children);
  children.forEach((child) => {
    if (
      child.tagName.toLowerCase() === 'p' &&
      !child.querySelector('img, table, hr') &&
      (child.textContent || '').replace(/\u00a0/g, '').trim() === ''
    ) {
      child.remove();
    }
  });

  return sanitizeArticleHtml(doc.body.innerHTML);
}

function convertInlineMarkdownToHtml(text: string): string {
  const tokens: string[] = [];
  const pattern = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(escapeHtmlText(text.slice(lastIndex, match.index)));
    }
    const seg = match[0];
    if ((seg.startsWith('**') && seg.endsWith('**')) || (seg.startsWith('__') && seg.endsWith('__'))) {
      tokens.push(`<strong>${escapeHtmlText(seg.slice(2, -2))}</strong>`);
    } else if (seg.startsWith('*') && seg.endsWith('*')) {
      tokens.push(`<em>${escapeHtmlText(seg.slice(1, -1))}</em>`);
    } else if (seg.startsWith('`') && seg.endsWith('`')) {
      tokens.push(`<code>${escapeHtmlText(seg.slice(1, -1))}</code>`);
    } else if (seg.startsWith('[')) {
      const linkMatch = seg.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch) {
        const safeUrl = sanitizeHref(linkMatch[2]);
        if (safeUrl) {
          const isExt = safeUrl.startsWith('http://') || safeUrl.startsWith('https://');
          const attrs = isExt
            ? `href="${escapeHtmlAttr(safeUrl)}" target="_blank" rel="noopener noreferrer nofollow"`
            : `href="${escapeHtmlAttr(safeUrl)}"`;
          tokens.push(`<a ${attrs}>${escapeHtmlText(linkMatch[1])}</a>`);
        } else {
          tokens.push(escapeHtmlText(linkMatch[1]));
        }
      } else {
        tokens.push(escapeHtmlText(seg));
      }
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    tokens.push(escapeHtmlText(text.slice(lastIndex)));
  }

  return tokens.join('');
}

function parseMarkdownTable(lines: string[]): string | null {
  if (lines.length < 2) return null;
  const splitRow = (line: string) =>
    line
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((cell) => cell.trim());

  const sepRow = splitRow(lines[1]);
  const isSeparator = sepRow.every((cell) => /^:?-{2,}:?$/.test(cell));
  if (!isSeparator) return null;

  const headers = splitRow(lines[0]);
  const bodyRows = lines.slice(2).map(splitRow);

  let html = '<table><thead><tr>';
  headers.forEach((h) => {
    html += `<th>${convertInlineMarkdownToHtml(h)}</th>`;
  });
  html += '</tr></thead><tbody>';
  bodyRows.forEach((row) => {
    html += '<tr>';
    headers.forEach((_, i) => {
      html += `<td>${convertInlineMarkdownToHtml(row[i] || '')}</td>`;
    });
    html += '</tr>';
  });
  html += '</tbody></table>';
  return html;
}

/**
 * Converts Markdown (including # H1, ## H2, ### H3, **bold**, lists, quotes, tables, callouts, images)
 * into clean, sanitized HTML so headings/bold never leak raw '#' or '**' characters.
 */
export function convertMarkdownToSafeHtml(raw: string | string[] | undefined | null): string {
  const source = normalizeContentToString(raw).replace(/\r\n/g, '\n').trim();
  if (!source) return '';

  // Split by blank lines first, while also recognizing single-line heading/list blocks cleanly
  const rawLines = source.split('\n');
  const htmlBlocks: string[] = [];
  let i = 0;

  while (i < rawLines.length) {
    const line = rawLines[i].trim();
    if (!line) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) {
      htmlBlocks.push('<hr />');
      i++;
      continue;
    }

    // Markdown image on its own line: ![alt](url)
    const imgMatch = line.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imgMatch) {
      const safeImg = sanitizeImageSrc(imgMatch[2], '');
      if (safeImg) {
        const alt = imgMatch[1].trim();
        htmlBlocks.push(
          `<figure class="nidpik-article-figure"><img src="${escapeHtmlAttr(safeImg)}" alt="${escapeHtmlAttr(
            alt || 'Article image'
          )}" />${alt ? `<figcaption>${escapeHtmlText(alt)}</figcaption>` : ''}</figure>`
        );
      }
      i++;
      continue;
    }

    // Headings: # H1, ## H2, ### H3, #### H4 (tolerates optional space like ##Heading)
    const headingMatch = line.match(/^(#{1,4})\s*(.+)$/);
    if (headingMatch && !line.startsWith('#tag')) {
      const level = headingMatch[1].length;
      const cleanHeadingText = headingMatch[2].replace(/^\*\*(.+)\*\*$/, '$1').trim();
      htmlBlocks.push(`<h${level}>${convertInlineMarkdownToHtml(cleanHeadingText)}</h${level}>`);
      i++;
      continue;
    }

    // Markdown table
    if (line.startsWith('|') && i + 1 < rawLines.length && rawLines[i + 1].trim().startsWith('|')) {
      const tableLines: string[] = [];
      while (i < rawLines.length && rawLines[i].trim().startsWith('|')) {
        tableLines.push(rawLines[i].trim());
        i++;
      }
      const tableHtml = parseMarkdownTable(tableLines);
      if (tableHtml) {
        htmlBlocks.push(tableHtml);
        continue;
      }
    }

    // Bullet list (- , * , • )
    if (/^[-*•]\s+/.test(line)) {
      const items: string[] = [];
      while (i < rawLines.length && /^[-*•]\s+/.test(rawLines[i].trim())) {
        items.push(`<li>${convertInlineMarkdownToHtml(rawLines[i].trim().replace(/^[-*•]\s+/, ''))}</li>`);
        i++;
      }
      htmlBlocks.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    // Ordered list (1. , 2. )
    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < rawLines.length && /^\d+\.\s+/.test(rawLines[i].trim())) {
        items.push(`<li>${convertInlineMarkdownToHtml(rawLines[i].trim().replace(/^\d+\.\s+/, ''))}</li>`);
        i++;
      }
      htmlBlocks.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    // Blockquote (> ...)
    if (line.startsWith('> ')) {
      const quoteLines: string[] = [];
      while (i < rawLines.length && rawLines[i].trim().startsWith('>')) {
        quoteLines.push(convertInlineMarkdownToHtml(rawLines[i].trim().replace(/^>\s?/, '')));
        i++;
      }
      htmlBlocks.push(`<blockquote><p>${quoteLines.join('<br />')}</p></blockquote>`);
      continue;
    }

    // Callout lines (Pro Tip:, Check #, Tip:, Critical tip:)
    if (
      line.startsWith('Check #') ||
      line.startsWith('Critical tip:') ||
      line.startsWith('Tip:') ||
      line.startsWith('Pro Tip:')
    ) {
      htmlBlocks.push(`<div class="nidpik-callout"><p>${convertInlineMarkdownToHtml(line)}</p></div>`);
      i++;
      continue;
    }

    // Standard paragraph (collect consecutive normal lines until blank line or block starter)
    const paraLines: string[] = [];
    while (i < rawLines.length) {
      const cur = rawLines[i].trim();
      if (
        !cur ||
        /^(#{1,4})\s*/.test(cur) ||
        /^[-*•]\s+/.test(cur) ||
        /^\d+\.\s+/.test(cur) ||
        cur.startsWith('> ') ||
        cur.startsWith('|') ||
        /^!\[([^\]]*)\]\(([^)]+)\)$/.test(cur) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(cur)
      ) {
        break;
      }
      paraLines.push(convertInlineMarkdownToHtml(cur));
      i++;
    }
    if (paraLines.length > 0) {
      htmlBlocks.push(`<p>${paraLines.join('<br />')}</p>`);
    }
  }

  return sanitizeArticleHtml(htmlBlocks.join('\n'));
}

/**
 * Converts either rich HTML or legacy Markdown article content into safe, display-ready HTML.
 */
export function renderArticleToSafeHtml(raw: string | string[] | undefined | null): string {
  const str = normalizeContentToString(raw).trim();
  if (!str) return '';
  if (isHtmlContent(str)) {
    return sanitizeArticleHtml(str);
  }
  return convertMarkdownToSafeHtml(str);
}

/**
 * Extracts clean plain text from HTML or Markdown content (for accurate SEO word count & reading time).
 */
export function extractArticlePlainText(raw: string | string[] | undefined | null): string {
  const str = normalizeContentToString(raw);
  if (!str) return '';

  if (typeof DOMParser !== 'undefined' && isHtmlContent(str)) {
    const doc = new DOMParser().parseFromString(str, 'text/html');
    return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
  }

  return str
    .replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#>*_`~|-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface TocItem {
  id: string;
  text: string;
  level: 1 | 2 | 3 | 4;
}

export interface TocTreeNode {
  id: string;
  text: string;
  level: 1 | 2 | 3 | 4;
  numberLabel: string;
  isMainHeading?: boolean;
  children: TocTreeNode[];
}

export function createHeadingIdAssigner(): (rawText: string) => string {
  const seen = new Map<string, number>();
  let seq = 0;
  return (rawText: string): string => {
    seq += 1;
    const slug = rawText
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/[\s_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);
    const base = slug ? `toc-${slug}` : `toc-section-${seq}`;
    const prev = seen.get(base) || 0;
    seen.set(base, prev + 1);
    return prev === 0 ? base : `${base}-${prev + 1}`;
  };
}

/**
 * Extracts a structured flat list of headings (h1-h4) from HTML or Markdown article content.
 */
export function extractTableOfContents(raw: string | string[] | undefined | null): TocItem[] {
  const safeHtml = renderArticleToSafeHtml(raw);
  if (!safeHtml || typeof DOMParser === 'undefined') return [];

  const doc = new DOMParser().parseFromString(safeHtml, 'text/html');
  const assignId = createHeadingIdAssigner();
  const items: TocItem[] = [];

  doc.body.querySelectorAll('h1, h2, h3, h4').forEach((el) => {
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (!text) return;
    const tag = el.tagName.toLowerCase();
    const level: 1 | 2 | 3 | 4 =
      tag === 'h1' ? 1 : tag === 'h2' ? 2 : tag === 'h3' ? 3 : 4;
    items.push({
      id: assignId(text),
      text,
      level
    });
  });

  return items;
}

/**
 * Builds a hierarchical Table of Contents tree with accurate decimal numbering:
 * - If a single leading H1 acts as the document's main title alongside H2/H3 sections,
 *   H2 headings start cleanly at 1., 2., 3. and H3 subsections nest as 3.1, 3.2 (and H4 as 3.1.1).
 * - Duplicate main H1 matching articleTitle is omitted to avoid repeating the page headline.
 */
export function extractTableOfContentsTree(
  raw: string | string[] | undefined | null,
  articleTitle?: string
): TocTreeNode[] {
  const items = extractTableOfContents(raw);
  if (items.length === 0) return [];

  const h1Items = items.filter((item) => item.level === 1);
  const sectionCandidates = items.filter((item) => item.level > 1);

  const hasSingleLeadingMainH1 =
    h1Items.length === 1 &&
    items[0].level === 1 &&
    sectionCandidates.length > 0;

  const normalizedPageTitle = (articleTitle || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const roots: TocTreeNode[] = [];

  let workingItems = items;
  if (hasSingleLeadingMainH1) {
    const mainH1 = items[0];
    workingItems = items.slice(1);
    const matchesPageTitle =
      Boolean(normalizedPageTitle) &&
      mainH1.text.replace(/\s+/g, ' ').trim().toLowerCase() === normalizedPageTitle;

    if (!matchesPageTitle) {
      roots.push({
        id: mainH1.id,
        text: mainH1.text,
        level: 1,
        numberLabel: '',
        isMainHeading: true,
        children: []
      });
    }
  }

  if (workingItems.length === 0) return roots;

  const minLevel = Math.min(...workingItems.map((i) => i.level));
  let topCount = 0;
  let currentTop: TocTreeNode | null = null;
  let currentSub: TocTreeNode | null = null;

  for (const item of workingItems) {
    const relDepth = Math.max(0, item.level - minLevel);

    if (relDepth === 0 || !currentTop) {
      topCount += 1;
      const topNode: TocTreeNode = {
        id: item.id,
        text: item.text,
        level: item.level,
        numberLabel: `${topCount}.`,
        children: []
      };
      roots.push(topNode);
      currentTop = topNode;
      currentSub = null;
    } else if (relDepth === 1 || !currentSub) {
      const subIndex = currentTop.children.length + 1;
      const topPrefix = currentTop.numberLabel.replace(/\.$/, '');
      const subNode: TocTreeNode = {
        id: item.id,
        text: item.text,
        level: item.level,
        numberLabel: `${topPrefix}.${subIndex}`,
        children: []
      };
      currentTop.children.push(subNode);
      currentSub = subNode;
    } else {
      const deepIndex = currentSub.children.length + 1;
      const deepNode: TocTreeNode = {
        id: item.id,
        text: item.text,
        level: item.level,
        numberLabel: `${currentSub.numberLabel}.${deepIndex}`,
        children: []
      };
      currentSub.children.push(deepNode);
    }
  }

  return roots;
}

export function analyzeArticleContentSignals(raw: string | string[] | undefined | null) {
  const rawStr = normalizeContentToString(raw);
  const plainText = extractArticlePlainText(rawStr);
  const wordCount = plainText ? plainText.split(/\s+/).filter(Boolean).length : 0;
  const charCount = plainText.length;
  const readTimeMinutes = Math.max(1, Math.ceil(wordCount / 200));

  const hasHeading =
    /<h[1-4]\b/i.test(rawStr) || /(^|\n)\s*#{1,4}\s*\S/m.test(rawStr);
  const hasLink =
    /<a\b[^>]*href\s*=/i.test(rawStr) || /\[[^\]]+\]\((https?:\/\/|\/)[^)]+\)/i.test(rawStr);
  const hasImage =
    /<img\b[^>]*src\s*=/i.test(rawStr) || /!\[[^\]]*\]\([^)]+\)/i.test(rawStr);
  const hasTable =
    /<table\b/i.test(rawStr) || /\|[^|\n]+\|/.test(rawStr);

  return {
    plainText,
    wordCount,
    charCount,
    readTimeMinutes,
    hasHeading,
    hasLink,
    hasImage,
    hasTable
  };
}

