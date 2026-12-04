import React, { useMemo } from 'react';
import {
  createHeadingIdAssigner,
  renderArticleToSafeHtml
} from '../utils/articleContent';
import { sanitizeExternalUrl, sanitizeImageSrc } from '../utils/url';

interface ArticleContentRendererProps {
  content: string[] | string | undefined | null;
  className?: string;
}

const ALLOWED_RENDER_TAGS = new Set([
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
]);

const VOID_TAGS = new Set(['br', 'hr', 'img']);

function parseInlineStyleToReact(styleAttr: string | null): React.CSSProperties | undefined {
  if (!styleAttr) return undefined;
  const styleObj: Record<string, string> = {};
  for (const part of styleAttr.split(';')) {
    const idx = part.indexOf(':');
    if (idx === -1) continue;
    const rawKey = part.slice(0, idx).trim().toLowerCase();
    const val = part.slice(idx + 1).trim();
    if (!val) continue;
    if (rawKey === 'background-color') styleObj.backgroundColor = val;
    else if (rawKey === 'color') styleObj.color = val;
    else if (rawKey === 'text-align') styleObj.textAlign = val;
  }
  return Object.keys(styleObj).length > 0 ? (styleObj as React.CSSProperties) : undefined;
}

interface TableRenderContext {
  adaptive: boolean;
  headers: string[];
  firstRowIsHeader: boolean;
}

function inspectTableStructure(tableEl: Element): TableRenderContext {
  const rows = Array.from(tableEl.querySelectorAll('tr'));
  if (rows.length < 2) {
    return { adaptive: false, headers: [], firstRowIsHeader: false };
  }

  // Do not stack complex merged-cell matrices
  const hasMergedCells = Array.from(tableEl.querySelectorAll('td, th')).some((cell) => {
    const cs = Number(cell.getAttribute('colspan') || '1');
    const rs = Number(cell.getAttribute('rowspan') || '1');
    return cs > 1 || rs > 1;
  });
  if (hasMergedCells) {
    return { adaptive: false, headers: [], firstRowIsHeader: false };
  }

  const theadRow = tableEl.querySelector('thead tr');
  const firstRow = theadRow || rows[0];
  const headerCells = Array.from(firstRow.querySelectorAll('th, td'));
  if (headerCells.length < 2 || headerCells.length > 6) {
    return { adaptive: false, headers: [], firstRowIsHeader: false };
  }

  const allAreTh = headerCells.every((c) => c.tagName.toLowerCase() === 'th');
  const isFirstRowBoldStyled =
    !theadRow &&
    !allAreTh &&
    headerCells.every((c) => {
      const txt = (c.textContent || '').trim();
      return Boolean(txt) && Boolean(c.querySelector('strong, b'));
    });

  if (!theadRow && !allAreTh && !isFirstRowBoldStyled) {
    return { adaptive: false, headers: [], firstRowIsHeader: false };
  }

  const headers = headerCells.map((c) => (c.textContent || '').replace(/\s+/g, ' ').trim());
  const hasAnyLabel = headers.some(Boolean);
  if (!hasAnyLabel) {
    return { adaptive: false, headers: [], firstRowIsHeader: false };
  }

  return {
    adaptive: true,
    headers,
    firstRowIsHeader: !theadRow
  };
}

function domNodeToReact(
  node: ChildNode,
  key: string,
  assignHeadingId: (text: string) => string,
  tableCtx?: TableRenderContext,
  rowIndex = -1,
  colIndex = -1
): React.ReactNode {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }

  const el = node as Element;
  const tag = el.tagName.toLowerCase();

  if (!ALLOWED_RENDER_TAGS.has(tag)) {
    return Array.from(el.childNodes).map((child, idx) =>
      domNodeToReact(child, `${key}-${idx}`, assignHeadingId, tableCtx, rowIndex, colIndex)
    );
  }

  const props: Record<string, any> = { key };
  let classAttr = el.getAttribute('class') || '';

  const styleObj = parseInlineStyleToReact(el.getAttribute('style'));
  if (styleObj) {
    props.style = styleObj;
  }

  if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4') {
    const headingText = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (headingText) {
      props.id = assignHeadingId(headingText);
    }
  }

  if (tag === 'a') {
    const rawHref = el.getAttribute('href') || '';
    const isRel = rawHref.startsWith('/') && !rawHref.startsWith('//');
    const safeHref = isRel ? rawHref : sanitizeExternalUrl(rawHref);
    if (!safeHref) {
      return Array.from(el.childNodes).map((child, idx) =>
        domNodeToReact(child, `${key}-${idx}`, assignHeadingId, tableCtx, rowIndex, colIndex)
      );
    }
    props.href = safeHref;
    if (!isRel) {
      props.target = '_blank';
      props.rel = 'noopener noreferrer nofollow';
    }
  } else if (tag === 'img') {
    const safeSrc = sanitizeImageSrc(el.getAttribute('src'), '');
    if (!safeSrc) return null;
    props.src = safeSrc;
    props.alt = el.getAttribute('alt') || 'Article image';
    props.loading = 'lazy';
  } else if (tag === 'td' || tag === 'th') {
    const colspan = el.getAttribute('colspan');
    const rowspan = el.getAttribute('rowspan');
    if (colspan && /^\d+$/.test(colspan)) props.colSpan = Number(colspan);
    if (rowspan && /^\d+$/.test(rowspan)) props.rowSpan = Number(rowspan);

    if (tag === 'td' && tableCtx?.adaptive && colIndex >= 0 && colIndex < tableCtx.headers.length) {
      const label = tableCtx.headers[colIndex];
      if (label) {
        props['data-label'] = label;
      }
    }
  }

  if (VOID_TAGS.has(tag)) {
    if (classAttr) props.className = classAttr;
    return React.createElement(tag, props);
  }

  let nextTableCtx = tableCtx;
  const isBoxTable = classAttr.includes('nidpik-box-table');
  if (tag === 'table' && !isBoxTable) {
    nextTableCtx = inspectTableStructure(el);
    if (nextTableCtx.adaptive) {
      classAttr = `${classAttr} nidpik-adaptive-table`.trim();
    }
  }

  if (tag === 'tr' && tableCtx?.adaptive && tableCtx.firstRowIsHeader && rowIndex === 0) {
    classAttr = `${classAttr} nidpik-adaptive-header-row`.trim();
  }

  if (classAttr) {
    props.className = classAttr;
  }

  let trCounter = 0;
  let cellCounter = 0;
  const children = Array.from(el.childNodes).map((child, idx) => {
    let nextRowIdx = rowIndex;
    let nextColIdx = colIndex;

    if (child.nodeType === Node.ELEMENT_NODE) {
      const childTag = (child as Element).tagName.toLowerCase();
      if (childTag === 'tr') {
        nextRowIdx = trCounter++;
      } else if (childTag === 'td' || childTag === 'th') {
        nextColIdx = cellCounter++;
      }
    }

    return domNodeToReact(child, `${key}-${idx}`, assignHeadingId, nextTableCtx, nextRowIdx, nextColIdx);
  });

  const element = React.createElement(tag, props, children);

  if (tag === 'table' && !isBoxTable) {
    return (
      <div key={`${key}-wrap`} className="nidpik-table-wrap">
        {element}
      </div>
    );
  }

  return element;
}

export const ArticleContentRenderer: React.FC<ArticleContentRendererProps> = ({
  content,
  className = ''
}) => {
  const renderedNodes = useMemo(() => {
    const safeHtml = renderArticleToSafeHtml(content);
    if (!safeHtml) return null;

    if (typeof DOMParser === 'undefined') {
      return null;
    }

    const parser = new DOMParser();
    const doc = parser.parseFromString(safeHtml, 'text/html');
    const assignHeadingId = createHeadingIdAssigner();
    return Array.from(doc.body.childNodes).map((node, idx) =>
      domNodeToReact(node, `art-node-${idx}`, assignHeadingId)
    );
  }, [content]);

  if (!renderedNodes) {
    return (
      <div className={`nidpik-article-prose nidpik-article-view text-slate-400 italic ${className}`}>
        Article content will appear here...
      </div>
    );
  }

  return <div className={`nidpik-article-prose nidpik-article-view ${className}`}>{renderedNodes}</div>;
};
