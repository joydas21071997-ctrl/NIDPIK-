import React from 'react';
import { Product } from '../types';
import { useApp } from '../context/AppContext';
import { ExternalLink, Check, X } from 'lucide-react';

interface ComparisonTableProps {
  products: Product[];
}

export const ComparisonTable: React.FC<ComparisonTableProps> = ({ products }) => {
  const { navigate, triggerAffiliateClick, formatPrice } = useApp();

  if (!products || products.length === 0) return null;

  // Collect all unique specification keys across products
  const specKeysSet = new Set<string>();
  products.forEach((p) => {
    Object.keys(p.specifications || {}).forEach((k) => specKeysSet.add(k));
  });
  const specKeys = Array.from(specKeysSet);

  return (
    <div className="w-full max-w-full min-w-0">
      {/* MOBILE ADAPTIVE CARDS (< md) */}
      <div className="md:hidden space-y-4">
        {/* Product Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {products.map((p) => (
            <div
              key={p.id}
              className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs flex flex-col justify-between gap-3"
            >
              <div className="flex items-start gap-3">
                <div className="w-16 h-16 bg-slate-50 rounded-xl border border-slate-200 p-1.5 flex items-center justify-center shrink-0">
                  <img
                    src={p.image}
                    alt={p.name}
                    className="w-full h-full object-contain"
                  />
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  {p.badge && (
                    <span className="inline-block text-[10px] font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded">
                      {p.badge}
                    </span>
                  )}
                  <h4
                    onClick={() => navigate(`/product/${p.slug}`)}
                    className="text-xs font-bold text-slate-900 hover:text-blue-600 cursor-pointer leading-snug break-words"
                  >
                    {p.name}
                  </h4>
                  <div className="text-sm font-extrabold text-slate-900 tabular-nums">
                    {formatPrice(p.price)}
                  </div>
                </div>
              </div>
              <button
                onClick={() => triggerAffiliateClick(p)}
                className="w-full py-2 px-3 bg-blue-600 hover:bg-blue-500 text-white font-semibold text-xs rounded-xl transition-colors flex items-center justify-center gap-1.5 shadow-2xs cursor-pointer"
              >
                <span>Check Price</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>

        {/* Comparison Attribute Rows */}
        <div className="space-y-2.5">
          <div className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-2.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Best For
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {products.map((p) => (
                <div key={p.id} className="p-2.5 bg-slate-50 rounded-xl border border-slate-100 text-xs space-y-1">
                  <span className="font-bold text-slate-900 block truncate">{p.name}</span>
                  <span className="text-slate-600 leading-relaxed block">{p.bestFor}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-2.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Not Ideal For
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {products.map((p) => (
                <div key={p.id} className="p-2.5 bg-slate-50 rounded-xl border border-slate-100 text-xs space-y-1">
                  <span className="font-bold text-slate-900 block truncate">{p.name}</span>
                  <span className="text-slate-500 leading-relaxed block">{p.notIdealFor || '—'}</span>
                </div>
              ))}
            </div>
          </div>

          {specKeys.map((key) => (
            <div key={key} className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                {key}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {products.map((p) => (
                  <div key={p.id} className="p-2.5 bg-slate-50 rounded-xl border border-slate-100 text-xs space-y-0.5">
                    <span className="font-semibold text-slate-600 block truncate text-[11px]">{p.name}</span>
                    <span className="font-bold text-slate-900 tabular-nums break-words block">
                      {p.specifications[key] || '—'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}

          <div className="bg-white rounded-2xl border border-emerald-200 p-3.5 space-y-2.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
              Key Advantages
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {products.map((p) => (
                <div key={p.id} className="p-2.5 bg-emerald-50/40 rounded-xl border border-emerald-100 text-xs space-y-1.5">
                  <span className="font-bold text-slate-900 block truncate">{p.name}</span>
                  {p.pros.map((pro, i) => (
                    <div key={i} className="flex items-start gap-1.5 text-slate-600">
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      <span className="break-words">{pro}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-rose-200 p-3.5 space-y-2.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-rose-700">
              Trade-offs / Cons
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {products.map((p) => (
                <div key={p.id} className="p-2.5 bg-rose-50/40 rounded-xl border border-rose-100 text-xs space-y-1.5">
                  <span className="font-bold text-slate-900 block truncate">{p.name}</span>
                  {p.cons.map((con, i) => (
                    <div key={i} className="flex items-start gap-1.5 text-slate-600">
                      <X className="w-3.5 h-3.5 text-rose-500 shrink-0 mt-0.5" />
                      <span className="break-words">{con}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* DESKTOP TABLE MATRIX (>= md) */}
      <div className="hidden md:block overflow-x-auto bg-white rounded-2xl border border-slate-200 shadow-xs max-w-full">
        <table className="w-full text-left border-collapse">
          {/* TABLE HEADER WITH PRODUCT PREVIEW */}
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/50">
              <th className="p-4 w-1/4 text-xs font-semibold uppercase tracking-wider text-slate-400">
                Product
              </th>
              {products.map((p) => (
                <th key={p.id} className="p-4 align-top">
                  <div className="space-y-2">
                    <div className="w-20 h-20 bg-white rounded-xl border border-slate-200 p-2 flex items-center justify-center mx-auto">
                      <img
                        src={p.image}
                        alt={p.name}
                        className="w-full h-full object-contain"
                      />
                    </div>
                    <div className="text-center">
                      {p.badge && (
                        <span className="inline-block text-[10px] font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded mb-1">
                          {p.badge}
                        </span>
                      )}
                      <h4
                        onClick={() => navigate(`/product/${p.slug}`)}
                        className="text-xs font-bold text-slate-900 hover:text-blue-600 cursor-pointer line-clamp-2"
                      >
                        {p.name}
                      </h4>
                      <div className="text-sm font-bold text-slate-900 mt-1 tabular-nums">
                        {formatPrice(p.price)}
                      </div>
                      <button
                        onClick={() => triggerAffiliateClick(p)}
                        className="mt-2 w-full py-1.5 px-2 bg-blue-600 hover:bg-blue-500 text-white font-semibold text-xs rounded-lg transition-colors flex items-center justify-center gap-1 shadow-2xs"
                      >
                        <span>Check Price</span>
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </th>
              ))}
            </tr>
          </thead>

          {/* COMPARISON METRICS */}
          <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
            {/* Best For Row */}
            <tr className="hover:bg-slate-50/60">
              <td className="p-3.5 font-semibold text-slate-900 bg-slate-50/30">
                Best For
              </td>
              {products.map((p) => (
                <td key={p.id} className="p-3.5">
                  {p.bestFor}
                </td>
              ))}
            </tr>

            {/* Not Ideal For Row */}
            <tr className="hover:bg-slate-50/60">
              <td className="p-3.5 font-semibold text-slate-900 bg-slate-50/30">
                Not Ideal For
              </td>
              {products.map((p) => (
                <td key={p.id} className="p-3.5 text-slate-500">
                  {p.notIdealFor || '—'}
                </td>
              ))}
            </tr>

            {/* Dynamic Specifications */}
            {specKeys.map((key) => (
              <tr key={key} className="hover:bg-slate-50/60">
                <td className="p-3.5 font-medium text-slate-800 bg-slate-50/30">
                  {key}
                </td>
                {products.map((p) => (
                  <td key={p.id} className="p-3.5 tabular-nums">
                    {p.specifications[key] || '—'}
                  </td>
                ))}
              </tr>
            ))}

            {/* Pros */}
            <tr className="hover:bg-slate-50/60">
              <td className="p-3.5 font-semibold text-emerald-800 bg-emerald-50/20">
                Key Advantages
              </td>
              {products.map((p) => (
                <td key={p.id} className="p-3.5 space-y-1">
                  {p.pros.map((pro, i) => (
                    <div key={i} className="flex items-start gap-1.5 text-slate-600">
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      <span>{pro}</span>
                    </div>
                  ))}
                </td>
              ))}
            </tr>

            {/* Cons */}
            <tr className="hover:bg-slate-50/60">
              <td className="p-3.5 font-semibold text-rose-800 bg-rose-50/20">
                Trade-offs / Cons
              </td>
              {products.map((p) => (
                <td key={p.id} className="p-3.5 space-y-1">
                  {p.cons.map((con, i) => (
                    <div key={i} className="flex items-start gap-1.5 text-slate-600">
                      <X className="w-3.5 h-3.5 text-rose-500 shrink-0 mt-0.5" />
                      <span>{con}</span>
                    </div>
                  ))}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
};
