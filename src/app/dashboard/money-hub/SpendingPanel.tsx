'use client';

import type { HubSnapshot } from './types';
import { fmtNum } from '@/lib/format';
import { Lock, BarChart3 } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { ChevronDown, ChevronUp, Search } from 'lucide-react';
import CategoryDrillDownModal from './CategoryDrillDownModal';
import { pickerCategoryMeta } from '@/lib/categories';

const CATEGORY_LABELS: Record<string, { label: string; icon: string; color: string }> = {
  mortgage: { label: 'Mortgage', icon: '🏠', color: '#8b5cf6' },
  loan: { label: 'Loans', icon: '🏦', color: '#ef4444' },
  loans: { label: 'Loans', icon: '🏦', color: '#ef4444' },
  council_tax: { label: 'Council Tax', icon: '🏛️', color: '#6366f1' },
  business_rates: { label: 'Business Rates', icon: '🏢', color: '#6366f1' },
  energy: { label: 'Energy', icon: '⚡', color: '#f59e0b' },
  water: { label: 'Water', icon: '💧', color: '#06b6d4' },
  broadband: { label: 'Broadband', icon: '📡', color: '#3b82f6' },
  mobile: { label: 'Mobile', icon: '📱', color: '#8b5cf6' },
  streaming: { label: 'Streaming', icon: '📺', color: '#ec4899' },
  fitness: { label: 'Fitness', icon: '💪', color: '#10b981' },
  groceries: { label: 'Groceries', icon: '🛒', color: '#22c55e' },
  eating_out: { label: 'Eating Out', icon: '🍽️', color: '#f97316' },
  food: { label: 'Food & Drink', icon: '🍽️', color: '#f97316' },
  fuel: { label: 'Fuel', icon: '⛽', color: '#64748b' },
  shopping: { label: 'Shopping', icon: '🛍️', color: '#a855f7' },
  insurance: { label: 'Insurance', icon: '🛡️', color: '#14b8a6' },
  transport: { label: 'Transport', icon: '🚗', color: '#0ea5e9' },
  tax: { label: 'Tax', icon: '🏛️', color: '#dc2626' },
  bills: { label: 'Bills', icon: '📄', color: '#64748b' },
  software: { label: 'Software', icon: '💻', color: '#818cf8' },
  professional: { label: 'Professional', icon: '💼', color: '#8b5cf6' },
  professional_services: { label: 'Professional', icon: '💼', color: '#8b5cf6' },
  property_management: { label: 'Property Management', icon: '🏢', color: '#8b5cf6' },
  healthcare: { label: 'Healthcare', icon: '❤️', color: '#fca5a5' },
  charity: { label: 'Charity', icon: '🤝', color: '#2dd4bf' },
  education: { label: 'Education', icon: '🎓', color: '#93c5fd' },
  pets: { label: 'Pets', icon: '🐾', color: '#fcd34d' },
  parking: { label: 'Parking', icon: '🅿️', color: '#6366f1' },
  travel: { label: 'Travel', icon: '✈️', color: '#7dd3fc' },
  gambling: { label: 'Gambling', icon: '🎲', color: '#fde047' },
  fees: { label: 'Fees', icon: '💳', color: '#a3a3a3' },
  fee: { label: 'Fees', icon: '💳', color: '#a3a3a3' },
  credit: { label: 'Credit', icon: '💳', color: '#f43f5e' },
  credit_card: { label: 'Credit Card', icon: '💳', color: '#f43f5e' },
  credit_monitoring: { label: 'Credit Monitoring', icon: '📊', color: '#64748b' },
  cash: { label: 'Cash', icon: '🏧', color: '#78716c' },
  childcare: { label: 'Childcare', icon: '👶', color: '#f472b6' },
  motoring: { label: 'Motoring', icon: '🚗', color: '#94a3b8' },
  music: { label: 'Music', icon: '🎵', color: '#ec4899' },
  gaming: { label: 'Gaming', icon: '🎮', color: '#8b5cf6' },
  storage: { label: 'Cloud Storage', icon: '☁️', color: '#3b82f6' },
  security: { label: 'Security', icon: '🔒', color: '#64748b' },
  utility: { label: 'Utilities', icon: '💡', color: '#f59e0b' },
  utilities: { label: 'Utilities', icon: '💡', color: '#f59e0b' },
  rent: { label: 'Rent', icon: '🏠', color: '#8b5cf6' },
  transfers: { label: 'Transfers', icon: '🔄', color: '#64748b' },
  // Written by the auto_categorise_transactions SQL rules; not a picker id.
  vat: { label: 'VAT', icon: '🏛️', color: '#dc2626' },
  other: { label: 'Other', icon: '📋', color: '#475569' },
};

/** Title-case a raw category key so the fallback never shows lowercase labels. */
function titleCaseCategory(key: string): string {
  return key
    .replace(/_/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

// Fallback to the picker taxonomy (the list the user recategorises INTO
// from this panel). Business keys such as marketing, wages, equipment, office_supplies,
// payroll and legal_fees are real stored values (91 marketing rows alone on
// 2026-10-14) but were missing from the map above, so they rendered as a
// grey clipboard with a title-cased key. Fall back to the picker's own
// label and emoji before the generic fallback.
function getCatMeta(key: string) {
  if (CATEGORY_LABELS[key]) return CATEGORY_LABELS[key];
  const picker = pickerCategoryMeta(key);
  if (picker) return { label: picker.label, icon: picker.emoji, color: '#475569' };
  return { label: titleCaseCategory(key), icon: '📋', color: '#475569' };
}

export default function SpendingPanel({ data, isPro, refreshData, selectedMonth }: { data: HubSnapshot, isPro: boolean, refreshData: () => void, selectedMonth: string }) {
  const [drillCategory, setDrillCategory] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [showAll, setShowAll] = useState(false);

  const categories = data.spending.categories || [];
  const topMerchants = data.spending.topMerchants || [];
  const totalSpent = data.spending?.totalSpent || categories.reduce((s: number, c) => s + c.total, 0);

  return (
    <div className="card p-5 flex flex-col h-full">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-slate-900 font-semibold text-lg flex items-center gap-2">
          <BarChart3 className="h-5 w-5 text-purple-400" />
          Spending Breakdown
        </h3>
        {totalSpent > 0 && (
          <span className="text-slate-500 text-sm">£{fmtNum(totalSpent)} total</span>
        )}
      </div>

      <div className="mb-6 relative">
        <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
          <Search className="h-4 w-4 text-slate-500" />
        </div>
        <input
          type="text"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && searchInput.trim()) {
              setSearchQuery(searchInput.trim());
            }
          }}
          placeholder="Search transactions..."
          className="w-full bg-white border border-slate-200 rounded-xl pl-10 pr-4 py-2.5 text-sm text-slate-900 placeholder-slate-500 focus:outline-none focus:border-purple-500/50 focus:ring-1 focus:ring-purple-500/50 transition-all font-medium"
        />
      </div>
      
      <div className="space-y-4 flex-1">
        <div>
          <div className="flex items-center justify-between mb-2">
            <p className="text-xs text-slate-500 uppercase tracking-wider font-semibold">By Category</p>
            <span className="text-slate-500 text-[10px]">Click row for details</span>
          </div>
          {categories.length === 0 ? (
            <p className="text-sm text-slate-500">No categorised spend yet.</p>
          ) : (
            (showAll ? categories : categories.slice(0, 8)).map((c) => {
              const meta = getCatMeta(c.category);
              const pct = totalSpent > 0 ? (c.total / totalSpent) * 100 : 0;
              // Refunds can net a category to zero or below; never draw a
              // negative or over-full bar.
              const barPct = Math.min(100, Math.max(0, pct));
              return (
                <div 
                  key={c.category} 
                  className="mb-2 cursor-pointer hover:bg-slate-100 p-2 -mx-2 rounded-lg transition-colors group"
                  onClick={() => setDrillCategory(c.category)}
                >
                  <div className="flex justify-between gap-2 text-sm mb-1">
                    <span className="text-slate-700 flex items-center gap-2 min-w-0 group-hover:text-mint-400 transition-colors">
                      <span className="text-base shrink-0">{meta.icon}</span>
                      <span className="truncate">{meta.label}</span>
                      <span className="text-slate-500 text-xs shrink-0">{pct.toFixed(1)}%</span>
                    </span>
                    <span className="text-slate-900 font-medium whitespace-nowrap shrink-0 group-hover:text-mint-400">£{fmtNum(c.total)}</span>
                  </div>
                  <div className="w-full bg-slate-100 rounded-full h-1.5">
                    <div className="h-1.5 rounded-full transition-all" style={{ width: `${barPct}%`, backgroundColor: meta.color }} />
                  </div>
                </div>
              );
            })
          )}
          {categories.length > 8 && (
            <button 
              onClick={() => setShowAll(!showAll)}
              className="w-full text-xs text-mint-400 hover:text-mint-300 mt-2 py-1 flex items-center justify-center gap-1 transition-colors"
            >
              {showAll ? (
                <><ChevronUp className="h-3 w-3" /> Show less</>
              ) : (
                <><ChevronDown className="h-3 w-3" /> View {categories.length - 8} more categories</>
              )}
            </button>
          )}
        </div>

        <div>
          <p className="text-xs text-slate-500 uppercase tracking-wider mb-2 font-semibold">Top Merchants</p>
          {!isPro ? (
            <LockedSection title="Top Merchants">
              <div className="space-y-2 opacity-30 pointer-events-none">
                <div className="h-4 bg-slate-100 rounded w-full" />
                <div className="h-4 bg-slate-100 rounded w-4/5" />
                <div className="h-4 bg-slate-100 rounded w-3/4" />
              </div>
            </LockedSection>
          ) : topMerchants.length === 0 ? (
            <p className="text-sm text-slate-500">No merchant data yet.</p>
          ) : (
            topMerchants.slice(0, 5).map((m) => (
              <div key={m.merchant} className="mb-2">
                <div className="flex justify-between gap-2 text-sm mb-1">
                  <span className="text-slate-700 capitalize min-w-0 break-words">{m.merchant}</span>
                  <span className="text-slate-900 font-medium whitespace-nowrap shrink-0">£{fmtNum(m.total)}</span>
                </div>
                <div className="w-full bg-slate-100 rounded-full h-1.5">
                  <div className="bg-blue-400 h-1.5 rounded-full" style={{ width: `${(m.total / (topMerchants[0]?.total || 1)) * 100}%` }} />
                </div>
              </div>
            ))
          )}
        </div>
      </div>
      
      <CategoryDrillDownModal 
        isOpen={!!drillCategory || !!searchQuery} 
        onClose={() => { setDrillCategory(null); setSearchQuery(null); }} 
        category={drillCategory}
        searchQuery={searchQuery}
        selectedMonth={selectedMonth}
        onRecategorised={() => { setDrillCategory(null); setSearchQuery(null); refreshData(); }}
      />
    </div>
  );
}

function LockedSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 relative overflow-hidden">
      <div className="absolute inset-0 bg-white backdrop-blur-sm z-10 flex flex-col items-center justify-center">
        <Lock className="h-6 w-6 text-slate-500 mb-2" />
        <p className="text-slate-900 font-semibold text-xs mb-1">Upgrade to unlock {title}</p>
        <Link href="/pricing" className="text-mint-400 text-[10px] hover:text-mint-300">View plans</Link>
      </div>
      {children}
    </div>
  );
}
