import React, { useMemo, useState } from 'react';
import { ListTree, ChevronDown, ChevronUp, ArrowUpRight } from 'lucide-react';
import { extractTableOfContentsTree, TocTreeNode } from '../utils/articleContent';

interface TableOfContentsProps {
  content: string[] | string | undefined | null;
  articleTitle?: string;
}

function countTreeNodes(nodes: TocTreeNode[]): number {
  let count = 0;
  for (const node of nodes) {
    count += 1 + countTreeNodes(node.children);
  }
  return count;
}

export const TableOfContents: React.FC<TableOfContentsProps> = ({ content, articleTitle }) => {
  const tree = useMemo(
    () => extractTableOfContentsTree(content, articleTitle),
    [content, articleTitle]
  );
  const [expanded, setExpanded] = useState(true);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});

  if (tree.length === 0) return null;

  const totalCount = countTreeNodes(tree);
  const expandableNodes = tree.filter((node) => node.children.length > 0);
  const hasAnySubsections = expandableNodes.length > 0;
  const allSubsectionsOpen =
    hasAnySubsections && expandableNodes.every((node) => Boolean(openSections[node.id]));

  const scrollToHeading = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const toggleSection = (id: string) => {
    setOpenSections((prev) => ({
      ...prev,
      [id]: !prev[id]
    }));
  };

  const toggleAllSubsections = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (allSubsectionsOpen) {
      setOpenSections({});
    } else {
      const next: Record<string, boolean> = {};
      expandableNodes.forEach((n) => {
        next[n.id] = true;
      });
      setOpenSections(next);
    }
  };

  return (
    <nav
      aria-label="Table of Contents"
      className="bg-slate-50 border border-slate-200 rounded-2xl overflow-hidden shadow-2xs w-full max-w-full"
    >
      <div className="px-3 sm:px-4 py-2.5 sm:py-3 flex flex-wrap items-center justify-between gap-2 hover:bg-slate-100/70 transition-colors">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
          aria-expanded={expanded}
        >
          <div className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
            <ListTree className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0">
            <span className="text-xs sm:text-sm font-extrabold text-slate-900 block leading-tight">
              Table of Contents
            </span>
            <span className="text-[10px] sm:text-[11px] font-medium text-slate-500 block">
              {totalCount} topic{totalCount > 1 ? 's' : ''}
              <span className="hidden sm:inline">
                {hasAnySubsections ? ' · Tap dropdown to view sub-topics' : ' · Tap any topic to jump'}
              </span>
            </span>
          </div>
        </button>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {expanded && hasAnySubsections && (
            <button
              type="button"
              onClick={toggleAllSubsections}
              className="text-[10px] sm:text-[11px] font-semibold text-slate-600 hover:text-blue-600 px-2 py-1 rounded-lg bg-white border border-slate-200 hover:border-blue-300 transition-colors cursor-pointer"
            >
              {allSubsectionsOpen ? 'Collapse all' : 'Expand all'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 px-1.5 py-1 rounded-lg hover:bg-blue-50 transition-colors cursor-pointer"
            aria-expanded={expanded}
          >
            <span>{expanded ? 'Hide' : 'Show'}</span>
            {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {expanded && (
        <ol className="px-3 sm:px-4 pb-3.5 pt-2 border-t border-slate-200/80 space-y-1.5 max-h-[420px] overflow-y-auto">
          {tree.map((node) => {
            const hasChildren = node.children.length > 0;
            const isOpen = Boolean(openSections[node.id]);

            if (node.isMainHeading) {
              return (
                <li key={node.id}>
                  <button
                    type="button"
                    onClick={() => scrollToHeading(node.id)}
                    className="w-full text-left py-1.5 px-2.5 rounded-xl bg-white/80 border border-slate-200/80 hover:bg-blue-50 hover:border-blue-200 hover:text-blue-700 transition-colors flex items-center justify-between gap-2 group cursor-pointer text-xs sm:text-[13px] font-bold text-slate-900"
                  >
                    <span className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-blue-600 shrink-0" />
                      <span className="whitespace-normal break-words leading-snug">
                        {node.text}
                      </span>
                    </span>
                    <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-600 shrink-0" />
                  </button>
                </li>
              );
            }

            return (
              <li key={node.id} className="space-y-1">
                <div className="flex items-stretch gap-1.5 rounded-xl hover:bg-blue-50/70 transition-colors group">
                  <button
                    type="button"
                    onClick={() => {
                      scrollToHeading(node.id);
                      if (hasChildren && !isOpen) {
                        setOpenSections((prev) => ({ ...prev, [node.id]: true }));
                      }
                    }}
                    className="flex-1 min-w-0 text-left py-1.5 px-2.5 rounded-xl hover:text-blue-700 transition-colors flex items-center justify-between gap-2 cursor-pointer text-xs sm:text-[13px] font-semibold text-slate-800"
                  >
                    <span className="flex items-baseline gap-2 min-w-0 flex-1">
                      <span className="text-[11px] font-mono font-bold text-blue-600 tabular-nums shrink-0">
                        {node.numberLabel}
                      </span>
                      <span className="whitespace-normal break-words leading-snug">
                        {node.text}
                      </span>
                    </span>
                    {!hasChildren && (
                      <ArrowUpRight className="w-3 h-3 text-slate-300 group-hover:text-blue-600 shrink-0" />
                    )}
                  </button>

                  {hasChildren && (
                    <button
                      type="button"
                      onClick={() => toggleSection(node.id)}
                      aria-expanded={isOpen}
                      aria-label={isOpen ? `Collapse ${node.text} sub-sections` : `Expand ${node.text} sub-sections`}
                      title={isOpen ? 'Hide sub-sections' : `Show ${node.children.length} sub-section(s)`}
                      className={`px-2.5 py-1 my-0.5 mr-0.5 rounded-lg border text-[11px] font-bold flex items-center gap-1 shrink-0 transition-colors cursor-pointer ${
                        isOpen
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white text-slate-600 border-slate-200 hover:border-blue-400 hover:text-blue-600'
                      }`}
                    >
                      <span className="tabular-nums">{node.children.length}</span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 transition-transform duration-150 ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                  )}
                </div>

                {hasChildren && isOpen && (
                  <ol className="ml-4 pl-2.5 border-l-2 border-blue-200/90 space-y-1 py-0.5">
                    {node.children.map((sub) => (
                      <li key={sub.id} className="space-y-1">
                        <button
                          type="button"
                          onClick={() => scrollToHeading(sub.id)}
                          className="w-full text-left py-1.5 px-2 rounded-lg hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center justify-between gap-2 group/sub cursor-pointer text-[11px] sm:text-xs font-medium text-slate-700"
                        >
                          <span className="flex items-baseline gap-2 min-w-0 flex-1">
                            <span className="text-[10px] sm:text-[11px] font-mono font-bold text-slate-500 group-hover/sub:text-blue-600 tabular-nums shrink-0">
                              {sub.numberLabel}
                            </span>
                            <span className="whitespace-normal break-words leading-snug">
                              {sub.text}
                            </span>
                          </span>
                          <ArrowUpRight className="w-3 h-3 text-slate-300 group-hover/sub:text-blue-600 shrink-0" />
                        </button>

                        {sub.children.length > 0 && (
                          <ol className="ml-4 pl-2.5 border-l border-slate-200 space-y-0.5">
                            {sub.children.map((deep) => (
                              <li key={deep.id}>
                                <button
                                  type="button"
                                  onClick={() => scrollToHeading(deep.id)}
                                  className="w-full text-left py-1 px-2 rounded-lg hover:bg-blue-50 hover:text-blue-700 transition-colors flex items-center justify-between gap-2 group/deep cursor-pointer text-[11px] text-slate-600"
                                >
                                  <span className="flex items-baseline gap-1.5 min-w-0 flex-1">
                                    <span className="text-[10px] font-mono font-semibold text-slate-400 group-hover/deep:text-blue-600 tabular-nums shrink-0">
                                      {deep.numberLabel}
                                    </span>
                                    <span className="whitespace-normal break-words leading-snug">
                                      {deep.text}
                                    </span>
                                  </span>
                                  <ArrowUpRight className="w-2.5 h-2.5 text-slate-300 group-hover/deep:text-blue-600 shrink-0" />
                                </button>
                              </li>
                            ))}
                          </ol>
                        )}
                      </li>
                    ))}
                  </ol>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </nav>
  );
};
