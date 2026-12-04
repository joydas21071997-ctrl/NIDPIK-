import React, { useMemo } from 'react';
import { renderArticleToSafeHtml } from '../utils/articleContent';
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

function domNodeToReact(node: ChildNode, key: string): React.ReactNode {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }

  const el = node as Element;
  const tag = el.tagName.toLowerCase();

  if (!ALLOWED_RENDER_TAGS.has(tag)) {
    // Render children safely without the unallowed wrapper tag
    return Array.from(el.childNodes).map((child, idx) =>
      domNodeToReact(child, `${key}-${idx}`)
    );
  }

  const props: Record<string, any> = { key };
  const classAttr = el.getAttribute('class');
  if (classAttr) {
    props.className = classAttr;
  }

  const styleObj = parseInlineStyleToReact(el.getAttribute('style'));
  if (styleObj) {
    props.style = styleObj;
  }

  if (tag === 'a') {
    const rawHref = el.getAttribute('href') || '';
    const isRel = rawHref.startsWith('/') && !rawHref.startsWith('//');
    const safeHref = isRel ? rawHref : sanitizeExternalUrl(rawHref);
    if (!safeHref) {
      return Array.from(el.childNodes).map((child, idx) =>
        domNodeToReact(child, `${key}-${idx}`)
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
  }

  if (VOID_TAGS.has(tag)) {
    return React.createElement(tag, props);
  }

  const children = Array.from(el.childNodes).map((child, idx) =>
    domNodeToReact(child, `${key}-${idx}`)
  );

  const element = React.createElement(tag, props, children);

  if (tag === 'table' && !classAttr?.includes('nidpik-box-table')) {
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
    return Array.from(doc.body.childNodes).map((node, idx) =>
      domNodeToReact(node, `art-node-${idx}`)
    );
  }, [content]);

  if (!renderedNodes) {
    return (
      <div className={`nidpik-article-prose text-slate-400 italic ${className}`}>
        Article content will appear here...
      </div>
    );
  }

  return <div className={`nidpik-article-prose ${className}`}>{renderedNodes}</div>;
};
