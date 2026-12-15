import { errorMessage } from '@/lib/error-message';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createClient as createAdmin } from '@supabase/supabase-js';
import { applySpaceToTxnQuery, resolveActiveSpaceFromRequest } from '@/lib/spaces';
import { normaliseMerchantName } from '@/lib/merchant-normalise';
import { isGarbageMerchantName, pickRawMerchantSource } from '@/lib/merchant-utils';
import { loadLearnedRules } from '@/lib/learning-engine';
import { matchesIncomeTypeFilter, normalizeIncomeTypeKey } from '@/lib/income-normalise';
import {
  applyInternalTransferHeuristic,
  buildMoneyHubOverrideMaps,
  createMoneyHubResolver,
  getMoneyHubMonthBounds,
  normalizeSpendingCategoryKey,
} from '@/lib/money-hub-classification';

export const runtime = 'nodejs';

function getAdmin() {
  return createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
}

export async function GET(request: NextRequest) {
  try {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const category = searchParams.get('category');
  const incomeType = searchParams.get('income_type');
  const selectedMonth = searchParams.get('month'); // e.g. "2026-02"
  const searchQuery = searchParams.get('searchQuery'); // Optional free-text search

  const admin = getAdmin();
  const { start, end } = getMoneyHubMonthBounds(selectedMonth);

  // Honour the Space filter passed through ?space_id — Money Hub view
  // changes Space context for every sub-query.
  const activeSpace = await resolveActiveSpaceFromRequest(supabase, user.id, request);

  // Read the same history window /api/money-hub reads (24 months), not
  // just the selected month. Refund netting and transfer pairing look
  // across months (a refund in May for an April order), so a month-only
  // read gave this drill-down different totals from the card the user
  // clicked. Rows outside the month are dropped after resolution.
  const now = new Date();
  const historyStart = new Date(now.getFullYear(), now.getMonth() - 23, 1);
  if (start < historyStart) historyStart.setTime(start.getTime());
  const startMs = start.getTime();
  const endMs = end.getTime();

  let query = admin.from('bank_transactions')
    .select('id, amount, description, category, timestamp, merchant_name, user_category, income_type, account_id, connection_id')
    .eq('user_id', user.id)
    // Soft-deleted rows (bank disconnect "delete transactions") are
    // already excluded from the Money Hub totals; without this filter
    // they reappeared in the drill-down list.
    .is('deleted_at', null)
    .gte('timestamp', historyStart.toISOString())
    .lte('timestamp', end.toISOString())
    .order('timestamp', { ascending: false })
    .limit(50000);

  if (searchQuery) {
    const term = `%${searchQuery.trim()}%`;
    query = query.or(`merchant_name.ilike.${term},description.ilike.${term}`);
  }
  query = applySpaceToTxnQuery(query, activeSpace);

  const [{ data: txns }, { data: overrideRows }] = await Promise.all([
    query,
    admin.from('money_hub_category_overrides')
      .select('merchant_pattern, transaction_id, user_category')
      .eq('user_id', user.id),
  ]);

  await loadLearnedRules();
  const overrides = buildMoneyHubOverrideMaps(overrideRows || []);
  
  // Deduplicate before processing — same amount + date + merchant = duplicate
  const dedupedTxns = (() => {
    const seen = new Map<string, boolean>();
    return (txns || []).filter(txn => {
      const date = (txn.timestamp || '').substring(0, 10);
      const merchant = (txn.merchant_name || txn.description || '').toLowerCase().trim();
      const amt = parseFloat(String(txn.amount)) || 0;
      const key = `${amt}|${date}|${merchant}`;
      if (seen.has(key)) return false;
      seen.set(key, true);
      return true;
    });
  })();
  
  const internalTransfers = applyInternalTransferHeuristic(dedupedTxns);
  
  // Same resolver as /api/money-hub, so a category's drill-down list and
  // total agree with the figure on the breakdown card (refunds included).
  const resolve = createMoneyHubResolver(dedupedTxns, overrides, internalTransfers);
  const resolvedTransactions = dedupedTxns.filter((txn) => {
    const ts = txn.timestamp ? new Date(txn.timestamp).getTime() : NaN;
    return ts >= startMs && ts <= endMs;
  }).map((txn) => {
    const resolved = resolve(txn);

    return {
      ...txn,
      amount: parseFloat(String(txn.amount)) || 0,
      resolved,
    };
  });

  // Income drill-down mode
  if (incomeType) {
    const filtered = resolvedTransactions.filter((txn) => (
      txn.resolved.kind === 'income' &&
      matchesIncomeTypeFilter(txn.resolved.incomeType, incomeType)
    ));

    const sourceTotals: Record<string, { total: number; count: number }> = {};
    for (const t of filtered) {
      // Skip junk merchant_name values ("ad", "tr", etc. — Yapily fragments)
      // and fall back to a cleaned description so aggregations don't collapse
      // unrelated payments under a 2-letter heading.
      const rawMerchant = isGarbageMerchantName(t.merchant_name) ? null : t.merchant_name;
      const source = rawMerchant || (t.description || '').replace(/FP \d.*/, '').replace(/\d{6,}.*/, '').trim().substring(0, 40) || 'Unknown';
      if (!sourceTotals[source]) sourceTotals[source] = { total: 0, count: 0 };
      sourceTotals[source].total += t.amount;
      sourceTotals[source].count++;
    }

    const sources = Object.entries(sourceTotals)
      .map(([name, data]) => ({ merchant: name, total: parseFloat(data.total.toFixed(2)), count: data.count }))
      .sort((a, b) => b.total - a.total);

    return NextResponse.json({
      transactions: filtered.slice(0, 100).map(t => ({
        id: t.id,
        description: t.description,
        merchant_name: t.merchant_name,
        amount: t.amount,
        category: normalizeIncomeTypeKey(t.resolved.incomeType),
        timestamp: t.timestamp,
      })),
      merchants: sources,
      totalTransactions: filtered.length,
      totalSpent: parseFloat(filtered.reduce((s, t) => s + t.amount, 0).toFixed(2)),
    });
  }

  // General Search Mode
  if (searchQuery) {
    const merchantTotals: Record<string, { total: number; count: number }> = {};
    for (const t of resolvedTransactions) {
      if (t.amount >= 0) continue;
      const merchant = normaliseMerchantName(pickRawMerchantSource(t.merchant_name, t.description));
      if (!merchantTotals[merchant]) merchantTotals[merchant] = { total: 0, count: 0 };
      merchantTotals[merchant].total += Math.abs(t.amount);
      merchantTotals[merchant].count++;
    }

    const merchantsArray = Object.entries(merchantTotals)
      .map(([name, data]) => ({ merchant: name, total: parseFloat(data.total.toFixed(2)), count: data.count }))
      .sort((a, b) => b.total - a.total);
      
    return NextResponse.json({
      transactions: resolvedTransactions.slice(0, 150).map(t => ({
        id: t.id,
        description: t.description,
        merchant_name: t.merchant_name,
        amount: t.amount,
        category: normalizeSpendingCategoryKey(t.resolved.spendingCategory) || normalizeIncomeTypeKey(t.resolved.incomeType),
        timestamp: t.timestamp,
        account_id: t.account_id,
        kind: t.resolved.kind,
      })),
      merchants: merchantsArray,
      totalTransactions: resolvedTransactions.length,
      totalSpent: parseFloat(resolvedTransactions.filter(t => t.amount < 0).reduce((s, t) => s + Math.abs(t.amount), 0).toFixed(2)),
    });
  }

  const targetCategory = normalizeSpendingCategoryKey(category);
  const filtered = resolvedTransactions.filter((txn) => {
    if (txn.resolved.kind !== 'spending' || !txn.resolved.spendingCategory) return false;
    if (!targetCategory) return true;
    return normalizeSpendingCategoryKey(txn.resolved.spendingCategory) === targetCategory;
  });

  // Signed spend (refunds resolved into this category net off), matching
  // the category total on the Money Hub card.
  const merchantTotals: Record<string, { total: number; count: number }> = {};
  for (const t of filtered) {
    const merchant = normaliseMerchantName(pickRawMerchantSource(t.merchant_name, t.description));
    if (!merchantTotals[merchant]) merchantTotals[merchant] = { total: 0, count: 0 };
    merchantTotals[merchant].total += -t.amount;
    merchantTotals[merchant].count++;
  }

  const merchants = Object.entries(merchantTotals)
    .filter(([, data]) => data.total > 0)
    .map(([name, data]) => ({ merchant: name, total: parseFloat(data.total.toFixed(2)), count: data.count }))
    .sort((a, b) => b.total - a.total);

  return NextResponse.json({
    transactions: filtered.slice(0, 100).map(t => ({
      id: t.id,
      description: t.description,
      merchant_name: t.merchant_name,
      amount: t.amount,
      category: normalizeSpendingCategoryKey(t.resolved.spendingCategory),
      timestamp: t.timestamp,
      kind: t.resolved.kind,
    })),
    merchants,
    totalTransactions: filtered.length,
    totalSpent: parseFloat(filtered.reduce((s, t) => s - t.amount, 0).toFixed(2)),
  });
  } catch (error) {
    console.error('Error fetching transactions:', error);
    return NextResponse.json({ error: errorMessage(error, '') || 'Failed to fetch transactions' }, { status: 500 });
  }
}
