import { useState, useEffect, useCallback, type ReactNode } from 'react';
import { X, Check, Loader2, Plus } from 'lucide-react';
import { fmtNum } from '@/lib/format';
import { cleanMerchantName, pickRawMerchantSource } from '@/lib/merchant-utils';
import { USER_SELECTABLE_CATEGORIES } from '@/lib/categories';
import { normalizeSpendingCategoryKey } from '@/lib/money-hub-category-keys';
import { createClient } from '@/lib/supabase/client';

interface CategoryDetail {
  transactions: {
    id: string; merchant_name: string | null; description: string | null; user_subcategory?: string | null;
    timestamp: string; amount: number; kind: string;
  }[];
  merchants: { merchant: string; total: number; count: number }[];
  totalSpent: number;
}

interface UserSubcategory {
  id: string;
  parent_category: string;
  name: string;
  emoji: string | null;
}

interface CategoryDrillDownModalProps {
  isOpen: boolean;
  onClose: () => void;
  category?: string | null;
  incomeType?: string | null;
  searchQuery?: string | null;
  selectedMonth: string;
  onRecategorised: () => void;
  /** Forwarded to /api/money-hub/transactions so the drill-down shows
   *  only transactions in the active Space. */
  activeSpaceId?: string | null;
  /** Drives whether the reassign dropdown surfaces the Business
   *  category group. 'business' / 'mixed' show it; 'personal' hides
   *  it even if the user has business bank connections. Undefined =
   *  fall back to the legacy hasBusinessAccount check. */
  activeSpaceType?: 'personal' | 'business' | 'mixed' | null;
}

// Derived from the canonical category taxonomy — always in sync with categories.ts.
// USER_SELECTABLE_CATEGORIES excludes 'income' and 'transfers' (system-only).

// Income types the user can pick from when drilling into income.
// Must match the CHECK constraint on bank_transactions.income_type and REAL_INCOME_TYPES in money-hub-classification.
const INCOME_TYPES = [
  'salary', 'freelance', 'benefits', 'rental', 'investment',
  'refund', 'loan_repayment', 'gift', 'other',
];

// "This isn't income" escape hatch — picking one of these marks the txn as
// non-income (income_type = 'credit_loan') and labels it on the spending side.
const NON_INCOME_CATEGORIES = ['transfers', 'loans', 'mortgage', 'credit'];

/**
 * The reassign picker used to be absolutely positioned inside the modal's
 * overflow-y-auto body, so tall option lists were clipped and the bottom
 * options were unreachable on mobile. It now renders as a bottom sheet
 * (a centred floating panel on sm+) outside any clipping ancestor.
 */
function ReassignSheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  return (
    <>
      <div className="fixed inset-0 z-[60] bg-slate-900/30" onClick={onClose} />
      <div
        className="fixed inset-x-0 bottom-0 z-[70] max-h-[60vh] overflow-y-auto overscroll-contain custom-scrollbar rounded-t-2xl border border-slate-200 bg-white shadow-2xl pb-[env(safe-area-inset-bottom)] sm:inset-x-auto sm:left-1/2 sm:bottom-8 sm:w-80 sm:-translate-x-1/2 sm:rounded-2xl sm:pb-0"
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </>
  );
}

export default function CategoryDrillDownModal({ isOpen, onClose, category, incomeType, searchQuery, selectedMonth, onRecategorised, activeSpaceId, activeSpaceType }: CategoryDrillDownModalProps) {
  const [data, setData] = useState<CategoryDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [recatDropdown, setRecatDropdown] = useState<string | null>(null);
  const [merchantRecatIdx, setMerchantRecatIdx] = useState<number | null>(null);
  const [recatLoading, setRecatLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  // Business account detection — loaded once on first open
  const [hasBusinessAccount, setHasBusinessAccount] = useState(false);
  // Custom category creation
  const [showCustomInput, setShowCustomInput] = useState<string | null>(null); // holds the merchant pattern
  const [customCategoryValue, setCustomCategoryValue] = useState('');
  // User's saved Tier-2 subcategories (loaded on open). For income drill-down
  // we surface entries with parent='income'; for spending drill-down we filter
  // to entries under the current canonical category.
  const [userSubcats, setUserSubcats] = useState<UserSubcategory[]>([]);

  const refreshSubcats = useCallback(async () => {
    try {
      const res = await fetch('/api/money-hub/user-categories', { cache: 'no-store' });
      if (!res.ok) return;
      const json = await res.json();
      setUserSubcats(json.subcategories ?? []);
    } catch {
      /* silent — non-critical */
    }
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams();
      if (searchQuery) params.set('searchQuery', searchQuery);
      else if (incomeType) params.set('income_type', incomeType);
      else if (category) params.set('category', category);
      if (selectedMonth) params.set('month', selectedMonth);
      if (activeSpaceId) params.set('space_id', activeSpaceId);

      const res = await fetch(`/api/money-hub/transactions?${params.toString()}`);
      if (!res.ok) {
        setErrorMsg('Could not load transactions — please retry.');
        setData(null);
        return;
      }
      const d = await res.json();
      setData(d);
    } catch {
      setErrorMsg('Could not load transactions — please retry.');
      setData(null);
    }
    setLoading(false);
  }, [searchQuery, incomeType, category, selectedMonth, activeSpaceId]);

  useEffect(() => {
    if (isOpen && (category || incomeType || searchQuery)) {
      loadData();
      refreshSubcats();
    } else {
      setData(null);
      setErrorMsg(null);
      setShowCustomInput(null);
      setCustomCategoryValue('');
    }
  }, [isOpen, category, incomeType, searchQuery, loadData, refreshSubcats]);

  // Lock the page behind the modal — without this, scrolling inside the modal
  // chains to the page underneath on mobile and the modal appears to "jump".
  useEffect(() => {
    if (!isOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [isOpen]);

  // Detect business accounts once on first open — drives whether the Business
  // category group appears in the reassign dropdown.
  useEffect(() => {
    if (!isOpen) return;
    (async () => {
      try {
        const supabase = createClient();
        const { data: bizConns } = await supabase
          .from('bank_connections')
          .select('id')
          .eq('is_business', true)
          .eq('status', 'active')
          .limit(1);
        setHasBusinessAccount(!!(bizConns && bizConns.length > 0));
      } catch {
        // Not critical — just won't show business categories
      }
    })();
  }, [isOpen]);

  // Unified recategorise handler.
  // `mode` decides whether we POST { newIncomeType } (income-type change) or
  // { newCategory } (spending-category / non-income label).
  // `subLabel` is an optional free-text subcategory: for income it goes via
  // newIncomeSubcategory (so the label can be free-text outside the CHECK-
  // constrained income_type enum); for spending it goes via userSubcategory.
  const handleRecategorise = async (
    merchantPattern: string,
    newValue: string,
    mode: 'incomeType' | 'category' = 'category',
    subLabel: string | null = null,
  ) => {
    setRecatLoading(true);
    setErrorMsg(null);
    try {
      const body: Record<string, string | boolean> =
        mode === 'incomeType'
          ? { merchantPattern, newIncomeType: newValue, applyToAll: true }
          : { merchantPattern, newCategory: newValue, applyToAll: true };

      if (subLabel) {
        if (mode === 'incomeType') body.newIncomeSubcategory = subLabel;
        else body.userSubcategory = subLabel;
      }

      const recatRes = await fetch('/api/money-hub/recategorise', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!recatRes.ok) {
        setErrorMsg('Recategorisation failed — please retry.');
        setRecatLoading(false);
        return;
      }

      // Teach the learning engine with the matching signal. A failure here
      // means the change applied to existing transactions but won't stick
      // for future ones — surface that so the user can retry.
      const learnBody: Record<string, string> = { rawName: merchantPattern };
      if (mode === 'incomeType') learnBody.incomeType = newValue;
      else learnBody.category = newValue;
      const learnRes = await fetch('/api/learn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(learnBody),
      });
      if (!learnRes.ok) {
        setErrorMsg('Applied for now, but the rule didn\'t save — future transactions may revert.');
      }

      await loadData();
      onRecategorised();
    } catch {
      setErrorMsg('Recategorisation failed — please retry.');
    }
    setRecatDropdown(null);
    setMerchantRecatIdx(null);
    setRecatLoading(false);
  };

  // Register a free-text custom income label in user_category_custom (idempotent),
  // then apply it to the merchant. The income_type column has a CHECK constraint
  // so the free text rides on user_subcategory while income_type is held at
  // 'other' as a CHECK-compliant placeholder.
  const handleAddCustomIncome = async (merchantPattern: string) => {
    const name = customCategoryValue.trim();
    if (!name) return;
    if (name.length > 50) {
      setErrorMsg('Custom labels must be 50 characters or fewer.');
      return;
    }
    setRecatLoading(true);
    setErrorMsg(null);
    try {
      const regRes = await fetch('/api/money-hub/user-categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ parent: 'income', name }),
      });
      if (!regRes.ok) {
        const err = await regRes.json().catch(() => ({}));
        setErrorMsg(err.error || 'Could not save custom income type — please retry.');
        setRecatLoading(false);
        return;
      }
      await refreshSubcats();
      // Apply to the merchant via the same handler the canonical buttons use.
      await handleRecategorise(merchantPattern, 'other', 'incomeType', name);
    } catch {
      setErrorMsg('Could not save custom income type — please retry.');
      setRecatLoading(false);
    } finally {
      setShowCustomInput(null);
      setCustomCategoryValue('');
    }
  };

  if (!isOpen || !(category || incomeType || searchQuery)) return null;

  let displayTitle = '';
  if (searchQuery) displayTitle = `Search: "${searchQuery}"`;
  else displayTitle = (incomeType || category!).replace(/_/g, ' ');

  // When the modal is opened in income context, the dropdown offers income types
  // plus a "Not income" escape hatch. Otherwise we fall back to spending categories.
  const isIncomeMode = !!incomeType;
  // Customs to surface for the current mode: income customs if we're in
  // income mode, otherwise customs scoped to the current canonical category.
  const relevantCustoms = userSubcats.filter((s) =>
    isIncomeMode ? s.parent_category === 'income' : s.parent_category === category,
  );

  const renderReassignOptions = (pattern: string) => {
    if (isIncomeMode) {
      const isCustomMode = showCustomInput === pattern;
      return (
        <>
          <div className="p-2 border-b border-slate-200 bg-white">
            <p className="text-xs text-slate-500 font-medium">Change income type</p>
          </div>
          <div className="p-1">
            {INCOME_TYPES.map(t => {
              const isCurrent = t === incomeType;
              return (
                <button
                  key={`inc-${t}`}
                  onClick={() => handleRecategorise(pattern, t, 'incomeType')}
                  disabled={recatLoading}
                  className={`w-full text-left px-3 py-2 text-sm rounded capitalize flex items-center gap-2 disabled:opacity-50 ${
                    isCurrent
                      ? 'bg-emerald-50 text-emerald-700 font-medium'
                      : 'text-slate-700 hover:bg-slate-100 active:bg-slate-200'
                  }`}
                >
                  <span className="flex-1">{t.replace(/_/g, ' ')}</span>
                  {isCurrent && <Check className="h-3.5 w-3.5 shrink-0" />}
                </button>
              );
            })}
          </div>

          {/* User's previously-saved custom income types */}
          {relevantCustoms.length > 0 && (
            <>
              <div className="p-2 border-t border-b border-slate-200 bg-white">
                <p className="text-xs text-slate-500 font-medium">Your custom income types</p>
              </div>
              <div className="p-1">
                {relevantCustoms.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => handleRecategorise(pattern, 'other', 'incomeType', s.name)}
                    disabled={recatLoading}
                    className="w-full text-left px-3 py-2 text-sm text-slate-700 hover:bg-slate-100 active:bg-slate-200 rounded flex items-center gap-2 disabled:opacity-50"
                  >
                    <span aria-hidden>{s.emoji ?? '·'}</span>
                    <span className="flex-1 truncate">{s.name}</span>
                  </button>
                ))}
              </div>
            </>
          )}

          {/* Inline "Add custom income type" — for business accounts where the
              canonical list (Salary, Freelance, Rental, etc.) doesn't fit. */}
          <div className="border-t border-slate-200 p-1">
            {isCustomMode ? (
              <div className="flex gap-1 p-1">
                <input
                  autoFocus
                  type="text"
                  value={customCategoryValue}
                  onChange={e => setCustomCategoryValue(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && customCategoryValue.trim()) {
                      handleAddCustomIncome(pattern);
                    } else if (e.key === 'Escape') {
                      setShowCustomInput(null);
                      setCustomCategoryValue('');
                    }
                  }}
                  placeholder="e.g. Client Payment"
                  maxLength={50}
                  className="flex-1 text-sm px-2 py-1 rounded border border-slate-300 focus:outline-none focus:border-purple-400"
                />
                <button
                  onClick={() => handleAddCustomIncome(pattern)}
                  disabled={!customCategoryValue.trim() || recatLoading}
                  className="px-2 py-1 text-xs bg-purple-500 text-white rounded hover:bg-purple-600 disabled:opacity-50"
                >
                  Save
                </button>
              </div>
            ) : (
              <button
                onClick={() => { setShowCustomInput(pattern); setCustomCategoryValue(''); }}
                className="w-full text-left px-3 py-2 text-sm text-purple-600 hover:bg-purple-50 active:bg-purple-100 rounded flex items-center gap-1"
              >
                <Plus className="h-3 w-3" /> Add custom income type
              </button>
            )}
          </div>

          <div className="p-2 border-t border-b border-slate-200 bg-white">
            <p className="text-xs text-slate-500 font-medium">Not income — tag as</p>
          </div>
          <div className="p-1">
            {NON_INCOME_CATEGORIES.map(c => (
              <button
                key={`nic-${c}`}
                onClick={() => handleRecategorise(pattern, c, 'category')}
                disabled={recatLoading}
                className="w-full text-left px-3 py-2 text-sm text-slate-700 hover:bg-slate-100 active:bg-slate-200 rounded capitalize disabled:opacity-50"
              >
                {c.replace(/_/g, ' ')}
              </button>
            ))}
          </div>
        </>
      );
    }
    // Filter categories by active Space type when set; otherwise fall back
    // to the legacy "user has any business connection" check. In a Personal
    // Space we hide Business categories even if the user has business
    // connections (they aren't part of this view). In Business / Mixed we
    // show them. Default Space gets the legacy behaviour.
    const showBusiness =
      activeSpaceType === 'business' || activeSpaceType === 'mixed'
        ? true
        : activeSpaceType === 'personal'
          ? false
          : hasBusinessAccount;
    const visibleCategories = USER_SELECTABLE_CATEGORIES.filter(
      c => c.group !== 'Business' || showBusiness,
    );

    // Group categories for display
    const groups = visibleCategories.reduce((acc, cat) => {
      if (!acc[cat.group]) acc[cat.group] = [];
      acc[cat.group].push(cat);
      return acc;
    }, {} as Record<string, typeof USER_SELECTABLE_CATEGORIES>);

    const isCustomMode = showCustomInput === pattern;

    return (
      <>
        <div className="p-2 border-b border-slate-200 bg-white">
          <p className="text-xs text-slate-500 font-medium">Reassign to...</p>
        </div>
        <div className="p-1">
          {Object.entries(groups).map(([group, cats]) => (
            <div key={group}>
              <p className="px-3 pt-2 pb-1 text-[10px] text-slate-400 uppercase tracking-wider font-semibold">{group}</p>
              {cats.map(c => {
                // Compare canonical keys: the breakdown sends 'loan' / 'fee'
                // (aliased) while the picker ids are 'loans' / 'fees', so a
                // plain === never ticked the current category.
                const isCurrent = !!category && normalizeSpendingCategoryKey(c.id) === normalizeSpendingCategoryKey(category);
                return (
                  <button
                    key={c.id}
                    onClick={() => handleRecategorise(pattern, c.id, 'category')}
                    disabled={recatLoading}
                    className={`w-full text-left px-3 py-2 text-sm rounded flex items-center gap-2 disabled:opacity-50 ${
                      isCurrent
                        ? 'bg-emerald-50 text-emerald-700 font-medium'
                        : 'text-slate-700 hover:bg-slate-100 active:bg-slate-200'
                    }`}
                  >
                    <span className="flex-1">{c.emoji} {c.label}</span>
                    {isCurrent && <Check className="h-3.5 w-3.5 shrink-0" />}
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        {/* Custom category creation */}
        <div className="border-t border-slate-200 p-1">
          {isCustomMode ? (
            <div className="flex gap-1 p-1">
              <input
                autoFocus
                type="text"
                value={customCategoryValue}
                onChange={e => setCustomCategoryValue(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && customCategoryValue.trim()) {
                    handleRecategorise(pattern, customCategoryValue.trim().toLowerCase().replace(/\s+/g, '_'), 'category');
                    setShowCustomInput(null);
                    setCustomCategoryValue('');
                  } else if (e.key === 'Escape') {
                    setShowCustomInput(null);
                    setCustomCategoryValue('');
                  }
                }}
                placeholder="e.g. dog food"
                className="flex-1 text-sm px-2 py-1 rounded border border-slate-300 focus:outline-none focus:border-purple-400"
              />
              <button
                onClick={() => {
                  if (customCategoryValue.trim()) {
                    handleRecategorise(pattern, customCategoryValue.trim().toLowerCase().replace(/\s+/g, '_'), 'category');
                    setShowCustomInput(null);
                    setCustomCategoryValue('');
                  }
                }}
                disabled={!customCategoryValue.trim() || recatLoading}
                className="px-2 py-1 text-xs bg-purple-500 text-white rounded hover:bg-purple-600 disabled:opacity-50"
              >
                Save
              </button>
            </div>
          ) : (
            <button
              onClick={() => { setShowCustomInput(pattern); setCustomCategoryValue(''); }}
              className="w-full text-left px-3 py-2 text-sm text-purple-600 hover:bg-purple-50 active:bg-purple-100 rounded flex items-center gap-1"
            >
              <Plus className="h-3 w-3" /> Create custom category
            </button>
          )}
        </div>
      </>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      {/* Dim overlay — an opaque white backdrop behind a white card made the
          whole screen read as an edgeless blank sheet on mobile. */}
      <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={onClose} />
      <div className="relative card w-full max-w-2xl max-h-[92vh] sm:max-h-[85vh] flex flex-col shadow-2xl rounded-b-none sm:rounded-2xl">
        <div className="flex items-center justify-between p-4 sm:p-6 border-b border-slate-200">
          <div className="min-w-0">
            <h2 className="text-xl font-bold text-slate-900 capitalize truncate">{displayTitle}</h2>
            <p className="text-slate-500 text-sm mt-1">{selectedMonth ? new Date(`${selectedMonth}-01`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) : 'This month'}</p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="text-slate-500 hover:text-slate-900 inline-flex items-center justify-center h-11 w-11 shrink-0 rounded-lg hover:bg-slate-100 transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {errorMsg && (
          <div className="mx-6 mt-4 bg-red-500/10 border border-red-500/20 text-red-500 text-sm rounded-lg px-3 py-2 flex items-start justify-between gap-3">
            <span>{errorMsg}</span>
            <button onClick={() => setErrorMsg(null)} className="text-red-400 hover:text-red-500 shrink-0" aria-label="Dismiss error">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        <div className="p-4 sm:p-6 overflow-y-auto overscroll-contain flex-1 custom-scrollbar">
          {loading ? (
            <div className="flex items-center justify-center py-20">
              <Loader2 className="h-8 w-8 text-mint-400 animate-spin" />
            </div>
          ) : !data || data.transactions.length === 0 ? (
            <div className="text-center py-20">
              <p className="text-slate-500">No transactions found for this category.</p>
            </div>
          ) : (
            <div className="space-y-8">
              {/* TOP MERCHANTS SUMMARY */}
              <div>
                <p className="text-xs text-slate-500 uppercase tracking-wider mb-4 font-semibold">Top Merchants</p>
                <div className="space-y-3">
                  {data.merchants.slice(0, 5).map((m, idx) => (
                    <div key={m.merchant} className="bg-white rounded-xl p-4 flex items-center justify-between gap-3 group relative">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="h-10 w-10 shrink-0 rounded-full bg-slate-100 flex items-center justify-center border border-slate-200 font-bold text-slate-900 uppercase">
                          {m.merchant.substring(0, 2)}
                        </div>
                        <div className="min-w-0">
                          <p className="text-slate-900 font-medium capitalize truncate">{m.merchant}</p>
                          <p className="text-slate-500 text-xs">{m.count} transactions</p>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-slate-900 font-bold whitespace-nowrap">£{fmtNum(m.total)}</p>
                        <button 
                          onClick={() => setMerchantRecatIdx(merchantRecatIdx === idx ? null : idx)}
                          className="text-[10px] text-purple-400 hover:text-purple-300 transition-colors"
                        >
                          Recategorise Rule
                        </button>
                      </div>
                      
                      {merchantRecatIdx === idx && (
                        <ReassignSheet onClose={() => setMerchantRecatIdx(null)}>
                          {renderReassignOptions(m.merchant)}
                        </ReassignSheet>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* INDIVIDUAL TRANSACTIONS */}
              <div>
                <p className="text-xs text-slate-500 uppercase tracking-wider mb-4 font-semibold">Transactions</p>
                <div className="bg-white rounded-xl border border-slate-200 divide-y divide-slate-200">
                  {data.transactions.map((txn, idx) => {
                    const dt = new Date(txn.timestamp);
                    const isRecatOpen = recatDropdown === txn.id;
                    return (
                      <div key={txn.id || idx} className="p-4 flex items-center justify-between group relative">
                        <div className="min-w-0">
                          {/* cleanMerchantName, not the raw description. This row used to
                              fall straight through to `txn.description` whenever
                              merchant_name was missing or junk, which is how
                              "4239 19MAR26 D EXPERIAN NOTTINGHAM GB" ended up as a
                              user-facing label. The helper was already imported and
                              used for the recategorise sheet below; it just was not
                              used for the thing people actually read. */}
                          <p className="text-slate-900 text-sm font-medium truncate">
                            {cleanMerchantName(pickRawMerchantSource(txn.merchant_name, txn.description)) ||
                              txn.description ||
                              'Unknown'}
                          </p>
                          <p className="text-slate-500 text-xs mt-0.5">
                            {dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                            {txn.user_subcategory ? <span className="text-slate-400"> · {txn.user_subcategory}</span> : null}
                          </p>
                        </div>
                        <div className="text-right">
                          {/* A credit in a spending category is a refund that nets off the total. */}
                          <p className={`text-sm font-medium whitespace-nowrap ${txn.amount > 0 && txn.kind === 'spending' ? 'text-emerald-700' : 'text-slate-900'}`}>
                            {txn.amount > 0 && txn.kind === 'spending' ? '+' : ''}£{fmtNum(Math.abs(txn.amount))}
                            {txn.amount > 0 && txn.kind === 'spending' && <span className="ml-1 text-[10px] font-normal text-emerald-600">refund</span>}
                          </p>
                          <button 
                            onClick={() => setRecatDropdown(isRecatOpen ? null : txn.id)}
                            className="text-[10px] text-slate-500 hover:text-purple-400 transition-colors"
                          >
                            Change category
                          </button>
                        </div>

                        {isRecatOpen && (
                          <ReassignSheet onClose={() => setRecatDropdown(null)}>
                            {renderReassignOptions(cleanMerchantName(txn.description || ''))}
                          </ReassignSheet>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
