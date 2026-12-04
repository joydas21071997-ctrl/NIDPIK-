import React, { useMemo, useState } from 'react';
import { ListTree, ChevronDown, ChevronUp, ArrowUpRight } from 'lucide-react';
import { extractTableOfContents } from '../utils/articleContent';

interface TableOfContentsProps {
  content: string[] | string | undefined | null;
}

export const TableOfContents: React.FC<TableOfContentsProps> = ({ content }) => {
  const items = useMemo(() => extractTableOfContents(content), [content]);
  const [expanded, setExpanded] = useState(true);

  if (items.length === 0) return null;

  const scrollToHeading = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <nav
      aria-label="Table of Contents"
      className="bg-slate-50 border border-slate-200 rounded-2xl overflow-hidden shadow-2xs"
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-slate-100/70 transition-colors cursor-pointer"
        aria-expanded={expanded}
      >
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
            <ListTree className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0">
            <span className="text-xs sm:text-sm font-extrabold text-slate-900 block leading-tight">
              Table of Contents
            </span>
            <span className="text-[10px] sm:text-[11px] font-medium text-slate-500 block">
              {items.length} section{items.length > 1 ? 's' : ''} · Tap any topic to jump
            </span>
          </div>
        </div>

        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 shrink-0">
          <span>{expanded ? 'Hide' : 'Show'}</span>
          {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </span>
      </button>

      {expanded && (
        <ol className="px-3.5 sm:px-4 pb-3.5 pt-1 border-t border-slate-200/80 space-y-1 max-h-72 overflow-y-auto">
          {items.map((item, idx) => {
            const indentClass =
              item.level === 3
                ? 'pl-7 text-[11px] sm:text-xs text-slate-600'
                : item.level === 2
                ? 'pl-3 text-xs font-semibold text-slate-800'
                : 'pl-1 text-xs sm:text-[13px] font-bold text-slate-900';

            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => scrollToHeading(item.id)}
                  className={`w-full text-left py-1.5 px-2 rounded-xl hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center justify-between gap-2 group cursor-pointer ${indentClass}`}
                >
                  <span className="flex items-baseline gap-2 min-w-0 flex-1">
                    <span className="text-[10px] font-mono text-slate-400 group-hover:text-blue-600 shrink-0">
                      {idx + 1}.
                    </span>
                    <span className="whitespace-normal break-words leading-snug">
                      {item.text}
                    </span>
                  </span>
                  <ArrowUpRight className="w-3 h-3 text-slate-300 group-hover:text-blue-600 shrink-0" />
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </nav>
  );
};
