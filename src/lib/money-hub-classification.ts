import { categoriseWithLearningSync } from '@/lib/learning-engine';
import { isExcludedIncomeType, normalizeIncomeTypeKey } from '@/lib/income-normalise';
import { normalizeSpendingCategoryKey } from '@/lib/money-hub-category-keys';
import { buildRefundMerchantIndex, reclassifyAsRefund } from '@/lib/money-hub-refunds';

const SOFT_SPENDING_CATEGORIES = new Set(['bills', 'shopping', 'other']);
const CREDIT_BANK_CATEGORIES = new Set(['CREDIT', 'INTEREST']);
const TRANSFER_BANK_CATEGORIES = new Set(['TRANSFER']);
const REAL_INCOME_TYPES = new Set([
  'salary',
  'freelance',
  'benefits',
  'rental',
  'investment',
  'refund',
  'loan_repayment',
  'gift',
  'other',
]);

// The alias map and normalizeSpendingCategoryKey live in a leaf module so
// category-config.ts (client) and node:test can share them. Re-exported
// here so existing imports keep working.
export { SPENDING_CATEGORY_ALIASES, normalizeSpendingCategoryKey } from '@/lib/money-hub-category-keys';

type OverrideMap = Map<string, string>;

export interface MoneyHubTransactionLike {
  id?: string | null;
  amount: string | number;
  category?: string | null;
  description?: string | null;
  merchant_name?: string | null;
  income_type?: string | null;
  user_category?: string | null;
  timestamp?: string | null;
}

export interface MoneyHubCategoryOverrideRow {
  merchant_pattern: string | null;
  transaction_id: string | null;
  user_category: string | null;
}

export interface ResolvedMoneyHubTransaction {
  amount: number;
  kind: 'income' | 'spending' | 'transfer' | 'other';
  spendingCategory: string | null;
  incomeType: string | null;
}

/**
 * Bank DIRECTION codes that live in bank_transactions.category.
 *
 * That column does double duty: connection-store.ts writes the bank-side
 * direction there ('CREDIT' / 'DEBIT') because the income RPCs key off
 * it, while several spending-category readers also fall back to it. A
 * direction is not a spending category, and treating it as one is how
 * "DEBIT" ended up being reported as a category name and how every
 * uncategorised debit got silently labelled shopping or discretionary.
 *
 * Exported so the same list is used everywhere rather than re-guessed.
 */
export const BANK_DIRECTION_CODES = new Set(['credit', 'debit', 'interest']);

/** True when a value is a bank direction code rather than a real category. */
export function isBankDirectionCode(value: unknown): boolean {
  return BANK_DIRECTION_CODES.has(String(value ?? '').toLowerCase().trim());
}

export function getMoneyHubMonthBounds(selectedMonth?: string | null, baseDate = new Date()) {
  let viewDate = new Date(baseDate);

  if (selectedMonth) {
    const [year, month] = selectedMonth.split('-').map(Number);
    if (year && month) {
      viewDate = new Date(year, month - 1, 15);
    }
  }

  const start = new Date(viewDate.getFullYear(), viewDate.getMonth(), 1);
  const end = new Date(viewDate.getFullYear(), viewDate.getMonth() + 1, 0, 23, 59, 59, 999);
  const monthKey = `${viewDate.getFullYear()}-${String(viewDate.getMonth() + 1).padStart(2, '0')}`;

  return {
    viewDate,
    start,
    end,
    monthKey,
    startIso: start.toISOString(),
    endIso: end.toISOString(),
  };
}

export function isTransactionInMonth(
  timestamp: string | null | undefined,
  monthKey: string,
  startMs: number,
  endMs: number,
) {
  if (!timestamp) return false;
  if (timestamp.startsWith(monthKey)) return true;
  const ts = new Date(timestamp).getTime();
  return ts >= startMs && ts <= endMs;
}

export function buildMoneyHubOverrideMaps(rows: MoneyHubCategoryOverrideRow[] | null | undefined) {
  const transactionOverrides: OverrideMap = new Map();
  const merchantOverrides: Array<{ pattern: string; category: string }> = [];

  for (const row of rows || []) {
    const category = normalizeSpendingCategoryKey(row.user_category);
    if (!category) continue;

    // An override to 'other' is the unknown bucket, and overrides sit
    // above keyword matching. Honouring one can only ever DELETE
    // information: it takes a merchant the keyword rules could have
    // classified and pins it to "no idea", permanently. Historic rows
    // like this exist from the AI auto-learn that used to write here
    // (removed 2026-08-23), so they are ignored rather than obeyed.
    if (category === 'other') continue;

    if (row.transaction_id) {
      transactionOverrides.set(row.transaction_id, category);
      continue;
    }

    const pattern = normalizeOverridePattern(row.merchant_pattern);
    if (pattern) {
      merchantOverrides.push({ pattern, category });
    }
  }

  // Longest pattern first, so the most specific rule wins when several
  // match ("broxbourne councilcheshunt" over "broxbourne"). Without this
  // the winner depended on the order Postgres happened to return the
  // rows in. The auto_categorise_transactions SQL pass uses the same rule.
  merchantOverrides.sort((a, b) => b.pattern.length - a.pattern.length);

  return { transactionOverrides, merchantOverrides };
}

export function findMatchingCategoryOverride(
  txn: MoneyHubTransactionLike,
  transactionOverrides: OverrideMap,
  merchantOverrides: Array<{ pattern: string; category: string }>,
) {
  if (txn.id && transactionOverrides.has(txn.id)) {
    return transactionOverrides.get(txn.id) || null;
  }

  const merchant = normalizeOverridePattern(txn.merchant_name);
  const description = normalizeOverridePattern(txn.description);
  const combined = `${merchant} ${description}`.trim();

  for (const override of merchantOverrides) {
    if (!override.pattern) continue;
    if (
      merchant.includes(override.pattern) ||
      description.includes(override.pattern) ||
      combined.includes(override.pattern)
    ) {
      return override.category;
    }
  }

  return null;
}

export function resolveMoneyHubTransaction(
  txn: MoneyHubTransactionLike,
  overrideCategory?: string | null,
): ResolvedMoneyHubTransaction {
  const amount = parseFloat(String(txn.amount)) || 0;
  const bankCategory = (txn.category || '').toUpperCase().trim();
  const storedCategory = normalizeSpendingCategoryKey(txn.user_category);
  const effectiveIncomeType = detectIncomeType(txn);
  const resolvedOverride = normalizeSpendingCategoryKey(overrideCategory);
  const description = [txn.merchant_name, txn.description].filter(Boolean).join(' ');

  if (amount === 0) {
    return { amount, kind: 'other', spendingCategory: null, incomeType: effectiveIncomeType };
  }

  if (amount > 0) {
    // 1. Explicit transfer override, or heuristic says it's an internal transfer
    if (resolvedOverride === 'transfers' || isTransferLikeTransaction(txn, effectiveIncomeType)) {
      return { amount, kind: 'transfer', spendingCategory: 'transfers', incomeType: 'transfer' };
    }

    // 2. Strong income signals win over a stale storedCategory. This matters
    // because `txn.user_category` can carry a bank-side or migration label
    // that isn't a real user choice — previously a positive transaction
    // with any non-soft storedCategory was being bucketed as 'transfer'
    // and disappearing from the monthly income total (hence the sudden
    // drop in reported income).
    const hasRealIncomeType = !!effectiveIncomeType && !isExcludedIncomeType(effectiveIncomeType);
    const isStoredIncome = storedCategory === 'income' || resolvedOverride === 'income';
    const bankSuggestsIncome = CREDIT_BANK_CATEGORIES.has(bankCategory);

    if (isStoredIncome || hasRealIncomeType || bankSuggestsIncome) {
      return {
        amount,
        kind: 'income',
        spendingCategory: null,
        incomeType: hasRealIncomeType ? effectiveIncomeType : 'other',
      };
    }

    // 3. Explicit user override (from the overrides table) to a non-income
    //    category — honour the label but flag as 'other' so it stays out of
    //    both income and spending totals. It is NOT an internal transfer.
    if (resolvedOverride && resolvedOverride !== 'income') {
      return {
        amount,
        kind: 'other',
        spendingCategory: resolvedOverride,
        incomeType: null,
      };
    }

    // 4. Fallback income heuristic — catches salary/wage keywords the bank
    //    mislabelled.
    const fallbackIncomeType = detectFallbackIncomeType(description, bankCategory);
    if (fallbackIncomeType) {
      return {
        amount,
        kind: 'income',
        spendingCategory: null,
        incomeType: fallbackIncomeType,
      };
    }

    // 5. Stored category from bank or migration — if it's confidently
    //    non-income/non-transfer/non-soft (e.g. 'groceries' on a refund)
    //    surface the label but keep it out of income totals. Still NOT a
    //    transfer.
    if (
      storedCategory &&
      storedCategory !== 'income' &&
      storedCategory !== 'transfers' &&
      !SOFT_SPENDING_CATEGORIES.has(storedCategory)
    ) {
      return {
        amount,
        kind: 'other',
        spendingCategory: storedCategory,
        incomeType: null,
      };
    }

    // 6. Default for any positive amount the rules didn't claim:
    //    treat it as income. Emma / Monzo / Snoop all do this — a
    //    credit that doesn't look like a transfer or a known-spending
    //    refund is income by default. Users can recategorise individual
    //    rows via the overrides UI if a refund got mis-tagged.
    //    This is the rule that unblocks UK business accounts (HSBC
    //    Business, Tide, Starling Business) where customer credits
    //    arrive as plain BACS / FPS CR / faster-payment rows without
    //    "salary" or "invoice" anywhere in the description.
    return { amount, kind: 'income', spendingCategory: null, incomeType: 'other' };
  }

  if (isTransferLikeTransaction(txn, effectiveIncomeType)) {
    return { amount, kind: 'transfer', spendingCategory: 'transfers', incomeType: effectiveIncomeType || 'transfer' };
  }

  if (resolvedOverride) {
    return { amount, kind: 'spending', spendingCategory: resolvedOverride, incomeType: null };
  }

  if (storedCategory && storedCategory !== 'income' && storedCategory !== 'transfers' && !SOFT_SPENDING_CATEGORIES.has(storedCategory)) {
    return { amount, kind: 'spending', spendingCategory: storedCategory, incomeType: null };
  }

  const learnedCategory = normalizeSpendingCategoryKey(
    categoriseWithLearningSync(description, txn.category || '', amount)
  );

  if (learnedCategory && learnedCategory !== 'income' && learnedCategory !== 'transfers') {
    return { amount, kind: 'spending', spendingCategory: learnedCategory, incomeType: null };
  }

  if (storedCategory && storedCategory !== 'income' && storedCategory !== 'transfers') {
    return { amount, kind: 'spending', spendingCategory: storedCategory, incomeType: null };
  }

  // txn.category may be a DIRECTION code, not a category. Falling back to
  // it produced a literal spending category of 'debit'.
  const fallbackCategory =
    (isBankDirectionCode(txn.category) ? '' : normalizeSpendingCategoryKey(txn.category)) ||
    detectFallbackSpendingCategory(description);
  return { amount, kind: 'spending', spendingCategory: fallbackCategory || 'other', incomeType: null };
}

export { buildRefundMerchantIndex, reclassifyAsRefund, refundMerchantKey } from '@/lib/money-hub-refunds';

/**
 * One resolver for every Money Hub surface that totals transactions: user
 * override, base rules, the internal-transfer pair heuristic, then refund
 * netting. Results are memoised per row, so callers can summarise several
 * months from the same list without re-running the rules.
 */
export function createMoneyHubResolver(
  txns: MoneyHubTransactionLike[],
  overrides: ReturnType<typeof buildMoneyHubOverrideMaps>,
  internalTransfers: Set<string>,
) {
  const baseCache = new Map<MoneyHubTransactionLike, { resolved: ResolvedMoneyHubTransaction; overridden: boolean }>();
  const base = (txn: MoneyHubTransactionLike) => {
    const cached = baseCache.get(txn);
    if (cached) return cached;
    const overrideCategory = findMatchingCategoryOverride(txn, overrides.transactionOverrides, overrides.merchantOverrides);
    const resolved = resolveMoneyHubTransaction(txn, overrideCategory);
    if (txn.id && internalTransfers.has(txn.id)) {
      resolved.kind = 'transfer';
      resolved.spendingCategory = 'transfers';
    }
    const out = { resolved, overridden: !!overrideCategory };
    baseCache.set(txn, out);
    return out;
  };

  const debitRows = txns
    .filter((t) => (parseFloat(String(t.amount)) || 0) < 0)
    .map((txn) => ({ txn, resolved: base(txn).resolved }));
  const refundIndex = buildRefundMerchantIndex(debitRows);

  return (txn: MoneyHubTransactionLike): ResolvedMoneyHubTransaction => {
    const { resolved, overridden } = base(txn);
    return reclassifyAsRefund(txn, { ...resolved }, refundIndex, overridden);
  };
}

export function applyInternalTransferHeuristic(
  txns: (MoneyHubTransactionLike & { id: string; account_id?: string | null })[],
) {
  const matchedAsTransfers = new Set<string>();

  // Terms that strongly imply this is an external payment/mortgage, not an internal hop
  const excludedTerms = /skipton|nationwide|mortgage|halifax|santander.*mortgage|barclays.*mortgage|coventry|leeds|yorkshire|accord|auto|car/i;
  // Terms that strongly imply a transfer between own accounts
  const transferTerms = /\btfr\b|\btrf\b|transfer|to a\/c|from a\/c|own account|between accounts|via mobile xfer/i;
  // Terms that strongly imply external receipts (customer/payroll payments,
  // bank credits) — never collapse these into transfers even if a same-day
  // outgoing of equal size happens to exist. Critical for business
  // accounts where genuine income and supplier debits co-occur.
  const externalIncomeTerms = /bacs|bgc|payroll|salary|wage|invoice|payment from|customer|sales|stripe|gocardless|paypal|sumup|square|worldpay|takepayments|hmrc|pension|dividend|refund/i;

  // Helper: does this transaction look like real income? Either the bank
  // tagged it as CREDIT/INTEREST, OR an income_type was already resolved
  // by the categoriser, OR the description carries an external-receipt
  // keyword. Any of these means: do NOT pair-match.
  const looksLikeIncome = (txn: MoneyHubTransactionLike): boolean => {
    const bankCategory = String(txn.category || '').toUpperCase().trim();
    if (CREDIT_BANK_CATEGORIES.has(bankCategory)) return true;
    const incomeType = normalizeIncomeTypeKey(txn.income_type);
    if (incomeType && !isExcludedIncomeType(incomeType) && incomeType !== 'other') return true;
    const desc = [txn.merchant_name, txn.description].filter(Boolean).join(' ').toLowerCase();
    return externalIncomeTerms.test(desc);
  };

  for (let i = 0; i < txns.length; i++) {
    const txnA = txns[i];
    if (matchedAsTransfers.has(txnA.id)) continue;

    const amtA = parseFloat(String(txnA.amount)) || 0;
    if (amtA === 0) continue;

    const descA = [txnA.merchant_name, txnA.description].join(' ').toLowerCase();
    if (excludedTerms.test(descA)) continue;

    const tsA = txnA.timestamp ? new Date(txnA.timestamp).getTime() : 0;
    if (!tsA) continue;
    const accA = txnA.account_id;

    // Skip if this side looks like real income — protects business
    // customer credits from being silently zeroed.
    if (amtA > 0 && looksLikeIncome(txnA)) continue;

    for (let j = i + 1; j < txns.length; j++) {
      const txnB = txns[j];
      if (matchedAsTransfers.has(txnB.id)) continue;

      const amtB = parseFloat(String(txnB.amount)) || 0;

      // Exact opposite
      if (Math.abs(amtA + amtB) < 0.01) {
        const descB = [txnB.merchant_name, txnB.description].join(' ').toLowerCase();
        if (excludedTerms.test(descB)) continue;

        // Skip if the other side looks like real income too.
        if (amtB > 0 && looksLikeIncome(txnB)) continue;

        const tsB = txnB.timestamp ? new Date(txnB.timestamp).getTime() : 0;
        if (!tsB) continue;
        const accB = txnB.account_id;

        // within 3 days (259200000 ms)
        if (Math.abs(tsA - tsB) <= 3 * 24 * 60 * 60 * 1000) {
          const hasTransferKeyword = transferTerms.test(descA) || transferTerms.test(descB);

          // Conservative rule (tightened 2026-05-14 for business accounts):
          //   1. Both rows must explicitly look like a transfer, OR
          //   2. The rows are on DIFFERENT accounts of the user (the
          //      canonical "moved money between own accounts" case).
          // We dropped the old ">= £500 = automatic transfer" rule —
          // it silently zeroed business income whenever a same-day
          // supplier payment matched.
          const crossAccount = !!accA && !!accB && accA !== accB;
          if (hasTransferKeyword || crossAccount) {
            matchedAsTransfers.add(txnA.id);
            matchedAsTransfers.add(txnB.id);
            break; // found the pair for txnA
          }
        }
      }
    }
  }

  return matchedAsTransfers;
}

export function isTransferLikeTransaction(
  txn: Pick<MoneyHubTransactionLike, 'category' | 'description' | 'merchant_name' | 'income_type' | 'user_category'>,
  incomeType?: string | null,
) {
  const bankCategory = (txn.category || '').toUpperCase().trim();
  const description = [txn.merchant_name, txn.description].filter(Boolean).join(' ').toLowerCase();
  const storedCategory = normalizeSpendingCategoryKey(txn.user_category);
  const effectiveIncomeType = incomeType || normalizeIncomeTypeKey(txn.income_type);

  if (TRANSFER_BANK_CATEGORIES.has(bankCategory)) return true;
  if (storedCategory === 'transfers') return true;
  if (isExcludedIncomeType(effectiveIncomeType)) return true;

  return (
    description.includes('personal transfer') ||
    description.includes('internal transfer') ||
    description.includes('between accounts') ||
    description.includes('transfer from') ||
    description.includes('transfer to') ||
    description.includes('from a/c') ||
    description.includes('to a/c ') ||
    description.includes('via mobile xfer') ||
    description.includes('from savings') ||
    description.includes('from current account') ||
    description.includes('isa transfer') ||
    description.includes('savings transfer') ||
    description.includes('account transfer') ||
    description.startsWith('tfr ') ||
    description.startsWith('trf ') ||
    description.startsWith('fps ')
  );
}

function detectIncomeType(txn: MoneyHubTransactionLike) {
  const storedIncomeType = normalizeIncomeTypeKey(txn.income_type);
  if (txn.income_type) return storedIncomeType;
  return detectFallbackIncomeType([txn.merchant_name, txn.description].filter(Boolean).join(' '), txn.category || '');
}

function detectFallbackIncomeType(description: string, bankCategory: string) {
  const d = ` ${description.toLowerCase()} `;
  const bankCategoryUpper = (bankCategory || '').toUpperCase().trim();

  if (
    d.includes('flexipay') ||
    d.includes('credit facility') ||
    d.includes('loan advance') ||
    d.includes('loan drawdown') ||
    d.includes('overdraft advance')
  ) {
    return 'credit_loan';
  }

  if (
    d.includes('from a/c') ||
    d.includes('to a/c ') ||
    d.includes('via mobile xfer') ||
    d.includes('personal transfer') ||
    d.includes('internal transfer') ||
    d.includes('between accounts') ||
    d.includes('transfer from') ||
    d.includes('transfer to') ||
    d.includes('from savings') ||
    d.includes('from current account') ||
    d.includes('isa transfer') ||
    d.includes('savings transfer')
  ) {
    return 'transfer';
  }

  if (d.includes('salary') || d.includes('wages') || d.includes('payroll') || d.includes('net pay') || d.includes('director')) {
    return 'salary';
  }

  if (d.includes('freelance') || d.includes('invoice') || d.includes('consulting') || d.includes('contract pay')) {
    return 'freelance';
  }

  if (
    d.includes('hmrc') ||
    d.includes('tax credit') ||
    d.includes('dwp') ||
    d.includes('universal credit') ||
    d.includes('child benefit') ||
    d.includes('pension credit') ||
    d.includes('pip ') ||
    d.includes('esa ') ||
    d.includes('jsa ')
  ) {
    return 'benefits';
  }

  if (
    d.includes(' rent ') ||
    d.startsWith('rent ') ||
    d.includes('rent received') ||
    d.includes('rent from') ||
    d.includes('rental income') ||
    d.includes('tenant payment') ||
    d.includes('letting income') ||
    d.includes('airbnb') ||
    d.includes('booking.com') ||
    d.includes('vrbo')
  ) {
    return 'rental';
  }

  if (
    d.includes('dividend') ||
    d.includes('interest earned') ||
    d.includes('interest payment') ||
    d.includes('investment return') ||
    d.includes('capital gain') ||
    bankCategoryUpper === 'INTEREST'
  ) {
    return 'investment';
  }

  if (
    d.includes('refund from') ||
    d.includes('refund -') ||
    d.includes('refund:') ||
    d.includes('your refund') ||
    d.includes('cashback reward') ||
    d.includes('cashback from')
  ) {
    return 'refund';
  }

  if (d.includes('loan repayment') || d.includes('loan repay') || d.includes('repayment received')) {
    return 'loan_repayment';
  }

  if (d.includes('birthday') || d.includes('gift from') || d.includes('present from')) {
    return 'gift';
  }

  // Bank categories CREDIT/INTEREST without a payroll keyword in the description
  // should NOT be auto-labelled salary — that label requires an explicit signal.
  // Large CREDIT bank-category credits > £5000 are 'other' (bonus, proceeds, etc.).
  // Smaller ones are also 'other'; the user can reclassify via the Money Hub UI.
  if (CREDIT_BANK_CATEGORIES.has(bankCategoryUpper)) {
    return 'other';
  }

  return null;
}

function normalizeOverridePattern(value: string | null | undefined) {
  return (value || '')
    .toLowerCase()
    .trim()
    .replace(/^\d{4}\s+\d{1,2}[a-z]{3}\d{2}\s+/i, '')
    .replace(/^\d{1,2}[a-z]{3}\s+/i, '')
    .replace(/\s+(london|gb|uk|manchester|birmingham)\s*(gb|uk)?$/i, '')
    .replace(/\s+fp\s+\d{2}\/\d{2}\/\d{2}.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isCountableIncomeType(value: string | null | undefined) {
  const key = normalizeIncomeTypeKey(value);
  return REAL_INCOME_TYPES.has(key);
}

export function detectFallbackSpendingCategory(description: string): string | null {
  const d = ` ${description.toLowerCase()} `;

  // Rent — checked before mortgage / other housing because the word "rent"
  // in the description is a strong tenant signal. Excludes "rent received"
  // (handled upstream as rental income) and car-hire merchants that include
  // the word "rent" (matched later under travel).
  if (
    /\b(rent payment|monthly rent|rent due|tenancy|landlord|letting agent|estate agent|rentmaster)\b/.test(d) &&
    !/(rent received|rental income|enterprise rent|sixt rent|avis rent|hertz)/.test(d)
  ) {
    return 'rent';
  }

  if (/\b(skipton|nationwide|halifax|santander.*mortgage|barclays.*mortgage|natwest.*mortgage|hsbc.*mortgage|virgin.*money|coventry|leeds building|yorkshire building|accord|godiva|paratus|lendinvest|platform.*home|kent reliance)\b/.test(d)) return 'mortgage';
  if (/\b(santander.*loan|amigo|zopa|ratesetter|lending works|funding circle|hitachi.*capital|creation.*finance|motonovo|loqbox|drafty)\b/.test(d)) return 'loans';
  if (/\b(council|borough|district|city.*of)\b/.test(d) && /\btax\b/.test(d)) return 'council_tax';
  if (/\b(british gas|edf|e\.on|eon|octopus.*energy|bulb|sse|scottish.*power|ovo|shell.*energy|utilita|so.*energy|affect.*energy|pure planet|green energy)\b/.test(d)) return 'energy';
  if (/\b(thames.*water|severn.*trent|anglian|united.*utilities|wessex|south west water|welsh.*water|dwr.*cymru|yorkshire.*water|northumbrian)\b/.test(d)) return 'water';
  if (/\b(bt |virgin.*media|sky|talktalk|plusnet|hyperoptic|community.*fibre|zen internet|now.*broadband|starlink)\b/.test(d)) return 'broadband';
  if (/\b(three mobile|o2|ee mobile|vodafone|giffgaff|tesco.*mobile|id.*mobile|smarty|lebara)\b/.test(d)) return 'mobile';
  if (/\b(aviva|direct.*line|admiral|lv=?|axa|zurich|legal.*general|royal.*london|bupa|vitality|simply.*health|pet plan)\b/.test(d) && !d.includes('refund')) return 'insurance';
  if (/\b(netflix|spotify|disney\+?|apple.*tv|amazon.*prime|now.*tv|youtube.*premium|crunchyroll|paramount\+?|dazn)\b/.test(d)) return 'streaming';
  if (/\b(puregym|the.*gym|david.*lloyd|nuffield|fitness.*first|anytime fitness|jd.*gym|better.*gym)\b/.test(d)) return 'fitness';
  if (/\b(adobe|microsoft 365|google one|dropbox|icloud|1password|notion|slack|zoom|canva|chatgpt|openai|patreon)\b/.test(d)) return 'software';
  // Groceries — must come before eating_out (e.g. tesco can be food or petrol, but we treat all tesco as groceries)
  if (/\b(tesco|sainsbury|asda|morrisons|aldi|lidl|waitrose|co.?op|one stop|spar|nisa|budgens|farmfood|marks.*spencer food|m&s food|iceland food|iceland grocery|costco|amazon.*fresh|amazon grocery|ocado|deliveroo|uber.*eat|just.*eat|juste\s*at)\b/.test(d)) return 'groceries';
  // Eating out — after groceries check
  if (/\b(mcdonalds?|mcdonald|kfc|burger king|nandos|dominos?|greggs|costa coffee|starbucks|pret|wetherspoon|wagamama|itsu|pizza hut|yo.*sushi|yo sushi|frankie|harvester)\b/.test(d)) return 'eating_out';
  // Travel — petrol stations, rail, flights, parking, car hire, ride-hail
  if (/\b(shell|texaco|gulf petro|jet petro|moto service|welcome break|extra msa|mfg|forecourt|petrol|fuel station)\b/.test(d)) return 'travel';
  if (/\besso\b/.test(d) && !/shell.*energy/.test(d)) return 'travel';
  if (/\b(bp |bp petrol|bpme)\b/.test(d)) return 'travel';
  if (/\b(trainline|national rail|avanti|lner|gwr|crosscountry|tpe|northern rail|southern rail|southeastern|c2c|greater anglia|thameslink|eurostar|first.*capital connect)\b/.test(d)) return 'travel';
  if (/\b(ryanair|easyjet|british airways|ba\.com|jet2|wizz air|tui|flybe)\b/.test(d)) return 'travel';
  if (/\b(tfl|oyster|tube fare|bus fare)\b/.test(d)) return 'travel';
  if (/\b(ncp park|q.?park|parking.*charge|car park|justpark|ringgo|paybyphone|parkopedia)\b/.test(d)) return 'travel';
  if (/\b(enterprise rent|hertz|europcar|zipcar|sixt rent|avis rent)\b/.test(d)) return 'travel';
  if (/\b(santander cycle|cycle hire)\b/.test(d)) return 'travel';
  if (/\b(uber|bolt |lyft|free now|cabify)\b/.test(d) && !/uber.*eat/.test(d)) return 'travel';
  // Generic transport (older category — alias handles mapping to 'travel')
  if (/\b(stagecoach|arriva|first.*bus|national.*express)\b/.test(d)) return 'travel';
  if (/\b(dvla|vehicle.*tax|road.*tax)\b/.test(d)) return 'motoring';
  if (/\b(amazon|ebay|argos|john lewis|next|asos|boohoo|primark|tk maxx|boots|superdrug|currys|very\.co|studio retail)\b/.test(d)) return 'shopping';
  if (/\b(charity|oxfam|red.*cross|cancer.*research|nspcc|rspca|unicef|wwf|amnesty|british heart)\b/.test(d)) return 'charity';

  return null;
}

// ────────────────────────────────────────────────────────────────────────────
// Business account auto-categorisation
// ────────────────────────────────────────────────────────────────────────────

/**
 * Attempts to categorise a transaction from a BUSINESS bank account.
 * Should be called BEFORE the generic `detectFallbackSpendingCategory` so that
 * business-specific patterns (wages, legal fees, VAT, etc.) take priority.
 *
 * @param description  Raw transaction description / merchant name (joined)
 * @param amount       Transaction amount (positive = credit, negative = debit)
 * @returns            A business or consumer category string, or null if no match
 */
export function auto_categorise_business_transaction(
  description: string,
  amount: number,
): string | null {
  const d = ` ${description.toLowerCase()} `;
  const isCredit = amount > 0;

  // ── Credits (income to business) ─────────────────────────────────────────
  if (isCredit) {
    // Director salary / owner drawings drawn back in (rare but possible)
    if (/\b(director.*salary|directors.*salary|director.*pay)\b/.test(d)) return 'director_salary';

    // Dividends
    if (/\b(dividend|div payment|div pmt)\b/.test(d)) return 'dividend';

    // Client / invoice payments — BACS credits with company names or invoice refs
    if (/\b(invoice|inv\s*\d|payment.*ref|client.*pay|payment.*from)\b/.test(d)) return 'client_payment';

    // Airbnb / Booking.com / VRBO — could be rental income via business
    if (/\b(airbnb|booking\.com|vrbo|holiday let)\b/.test(d)) return 'business_income';

    // BACS / CHAPS / FPS credits without a personal pattern = treat as business income
    if (/\b(bacs|chaps|fps|faster payment)\b/.test(d) && !/(salary|wage|payroll)/.test(d)) {
      return 'business_income';
    }

    return null; // fall through to generic income detection
  }

  // ── Debits (spending from business) ──────────────────────────────────────

  // Software/SaaS subscriptions (business context)
  if (/\b(glofox|mindbody|stripe|xero|quickbooks|sage|clearbooks|freeagent|kashflow|brighthr|deputy|rotacloud|planday|personio|bamboohr|zendesk|intercom|hubspot|salesforce|pipedrive|monday\.com|asana|clickup|notion|figma|canva.*business|adobe.*business)\b/.test(d)) return 'software';

  // Vending / food for staff
  if (/\b(nutrivend|vending|vend|refreshments.*staff|staff.*refreshments)\b/.test(d)) return 'office_supplies';

  // HMRC — determine type from description
  if (/\b(hmrc|hm revenue)\b/.test(d)) {
    if (/\b(vat|value added tax)\b/.test(d)) return 'vat_payment';
    if (/\b(paye|nics?|national insurance)\b/.test(d)) return 'payroll';
    if (/\b(corp.*tax|corporation tax|ct\d{3})\b/.test(d)) return 'corporation_tax';
    if (/\b(self assess|sa\d{3}|income tax)\b/.test(d)) return 'tax';
    return 'tax'; // generic HMRC
  }

  // Business rates (council / local authority billing)
  if (/\b(business rates?|non-domestic rates?|nndr)\b/.test(d)) return 'business_rates';
  if (/\b(council|borough|district|city.*of)\b/.test(d) && /\brates?\b/.test(d)) return 'business_rates';
  // Broxbourne / specific councils in business account context = business rates
  if (/\b(broxbourne|broxbourne.*council|broxbourne.*dc)\b/.test(d)) return 'business_rates';
  // Large council payments in business account: > £500 = almost certainly business rates not council tax
  if (/\b(council|borough|district)\b/.test(d) && amount < -500) return 'business_rates';

  // Wages / payroll to individuals
  // "Lisagroom New EF" / individual person names paid via BACS in a business account
  // Heuristic: BACS payment to a person-name-shaped description, ≥ £500
  if (
    /\b(wages?|salary|payroll|salaries)\b/.test(d) ||
    (/\bbacs\b/.test(d) && amount <= -500 && /^[\s\w]+$/.test(d.trim()) && !/\b(direct debit|dd |standing order|mortgage|loan|insurance)\b/.test(d))
  ) {
    return 'wages';
  }

  // Specific payroll processors
  if (/\b(sage payroll|xero payroll|brightpay|paystream|payplus|peoplepay|staffpay|paylocity|paychex)\b/.test(d)) return 'payroll';

  // Legal / solicitors
  if (/\b(solicitor|solicitors|legal fees?|counsel|barrister|law firm|llp\b|attorneys)\b/.test(d)) return 'legal_fees';
  if (/\b(mishcon|clifford chance|linklaters|slaughter|freshfields|herbert smith|allen.*overy|norton rose|eversheds|dentons|shoosmiths|irwin mitchell|freeths|gateley|weightmans|mills.*reeve)\b/.test(d)) return 'legal_fees';

  // Accountancy / bookkeeping
  if (/\b(accountant|accountancy|bookkeeper|bookkeeping|chartered account|pwc|deloitte|kpmg|ernst.*young|ey |grant thornton|bdo |crowe |mazars|moore|haysmacintyre|blick rothenberg)\b/.test(d)) return 'accountancy';

  // Recruitment / staffing agencies
  if (/\b(recruitment|recruiter|headhunt|staffing|manpower|hays|reed |adecco|randstad|michael.*page|robert.*half|indeed|linkedin.*recruit)\b/.test(d)) return 'recruitment';

  // Marketing / advertising
  if (/\b(marketing|advertising|google ads|facebook ads|meta ads|linkedin ads|mailchimp|hubspot|hootsuite|semrush|ahrefs|moz |klaviyo|activecampaign)\b/.test(d)) return 'marketing';

  // Office supplies / stationery
  if (/\b(ryman|staples|viking|office depot|banner|instantprint|moo\.com|vistaprint|4imprint|lyreco)\b/.test(d)) return 'office_supplies';
  if (/\b(stationery|office supplies|postage|royal mail|parcelforce|dhl|fedex|ups |dpd )\b/.test(d)) return 'office_supplies';

  // Equipment / hardware
  if (/\b(equipment|machinery|plant hire|tool hire|sunbelt|speedy hire|hewden|aflac|dell |hp |lenovo|apple.*store|currys.*business|insight direct|misco|ebuyer)\b/.test(d)) return 'equipment';

  // Business insurance
  if (/\b(employers.*liability|public liability|professional indemnity|pi insurance|business.*insurance|commercial.*insurance|trade.*insurance|zurich.*business|axa.*business|aviva.*business|hiscox|simply business|policybee)\b/.test(d)) return 'business_insurance';

  // Owner drawings / director loan repayments to self
  if (/\b(owner drawings?|drawings?|director.*loan|dl repay|proprietor)\b/.test(d)) return 'owner_drawings';

  // Inter-account transfers between business accounts
  if (/\b(inter.?account|own account|sweep|treasury|cash management)\b/.test(d)) return 'inter_account_transfer';

  return null; // no business-specific match; fall through to generic categoriser
}
