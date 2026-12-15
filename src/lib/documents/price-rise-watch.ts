/**
 * Price-rise watch: the server side. Reads the user's vault, runs the
 * pure detector (price-rise.ts), records what it finds and feeds monthly
 * rises into the existing price increase alert system.
 *
 * Every finding is recorded once per pair of documents. Monthly rises
 * also feed dashboard alerts. Only alerts from earlier vault checks
 * can suppress these. Other billing cycles stay on the Documents page
 * because the dashboard expects monthly prices.
 *
 * Nothing here sends a notification directly. No AI call.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { londonToday, addDays } from '@/lib/documents/dates';
import { normaliseMerchantName } from '@/lib/merchant-normalise';
import { buildPriceAlertSuppressor } from '@/lib/price-alerts/suppression';
import { getEffectiveThreshold } from '@/lib/intelligence/detection-thresholds';
import {
  DEFAULT_ANNUAL_THRESHOLD_GBP,
  DEFAULT_PCT_THRESHOLD,
  alertCategoryFor,
  detectPriceRises,
  feedsPriceAlerts,
  priceRiseAction,
  type ExistingRise,
  type PriceDoc,
  type PriceRiseFinding,
} from '@/lib/documents/price-rise';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = SupabaseClient<any, any, any>;

/** How far back the watch reads: a little over two years. */
const LOOKBACK_DAYS = 800;

export interface PriceRiseRunResult {
  found: number;
  created: number;
  fedToAlerts: number;
}

/** The merchant name the existing alert system keys on. */
export function alertMerchantName(supplier: string): string {
  const n = normaliseMerchantName(supplier);
  return n && n !== 'Unknown' ? n : supplier.trim();
}

export async function runPriceRiseWatch(admin: Admin, userId: string, opts: { feedAlerts?: boolean } = {}): Promise<PriceRiseRunResult> {
  const feedAlerts = opts.feedAlerts ?? true;
  const since = addDays(londonToday(), -LOOKBACK_DAYS);
  const { data, error } = await admin
    .from('documents')
    .select('id, doc_type, supplier, amount, currency, doc_date, renewal_date, summary, filename, email_subject, status')
    .eq('user_id', userId)
    .eq('status', 'active')
    .in('doc_type', ['bill', 'statement', 'policy', 'contract', 'letter'])
    .not('amount', 'is', null)
    .not('supplier', 'is', null)
    .gte('doc_date', since)
    .order('doc_date', { ascending: true })
    .limit(3000);
  if (error) throw new Error(`price-rise watch: ${error.message}`);
  const docs = (data as PriceDoc[] | null) ?? [];

  // Lowest threshold first; the per-merchant auto-tune can only raise it.
  const candidates = detectPriceRises(docs, { pctThreshold: () => DEFAULT_PCT_THRESHOLD });
  if (candidates.length === 0) return { found: 0, created: 0, fedToAlerts: 0 };

  const findings: PriceRiseFinding[] = [];
  for (const f of candidates) {
    const threshold = await getEffectiveThreshold('price_increase', alertMerchantName(f.supplier), DEFAULT_PCT_THRESHOLD);
    if (f.increasePct > threshold || f.annualIncrease > DEFAULT_ANNUAL_THRESHOLD_GBP) findings.push(f);
  }

  const { data: existingRows, error: existingErr } = await admin
    .from('document_price_rises')
    .select('id, supplier_normalised, cadence, status, new_date, old_document_id, new_document_id, price_alert_id')
    .eq('user_id', userId)
    .order('new_date', { ascending: false })
    .limit(2000);
  if (existingErr) throw new Error(`price-rise watch: ${existingErr.message}`);
  const existing = (existingRows as ExistingRise[] | null) ?? [];
  const today = londonToday();

  let created = 0;
  let fed = 0;
  let isSuppressed: Awaited<ReturnType<typeof buildPriceAlertSuppressor>> | null = null;

  for (const f of findings) {
    const fields = {
      supplier: f.supplier,
      supplier_normalised: f.supplierNormalised,
      doc_type: f.docType,
      cadence: f.cadence,
      old_document_id: f.oldDoc.id,
      new_document_id: f.newDoc.id,
      old_amount: f.oldAmount,
      new_amount: f.newAmount,
      old_date: f.oldDate,
      new_date: f.newDate,
      increase_pct: f.increasePct,
      annual_increase: f.annualIncrease,
    };
    const action = priceRiseAction(f, existing, today);
    if (action.kind === 'skip') continue;
    if (action.kind === 'update') {
      // Still active: move it on to the newer documents. No second row,
      // and no second alert (the first one, if any, is still showing).
      await admin.from('document_price_rises').update(fields).eq('id', action.id).eq('user_id', userId);
      const r = existing.find((x) => x.id === action.id);
      if (r) Object.assign(r, { old_document_id: f.oldDoc.id, new_document_id: f.newDoc.id, new_date: f.newDate });
      continue;
    }
    const { data: row, error: insErr } = await admin
      .from('document_price_rises')
      .upsert({ user_id: userId, ...fields }, { onConflict: 'user_id,old_document_id,new_document_id', ignoreDuplicates: true })
      .select('id')
      .maybeSingle();
    if (insErr || !row) continue;
    created++;
    existing.push({ id: (row as { id: string }).id, supplier_normalised: f.supplierNormalised, cadence: f.cadence, status: 'active', new_date: f.newDate, old_document_id: f.oldDoc.id, new_document_id: f.newDoc.id, price_alert_id: null });

    // Only suppliers billed about monthly (typical gap of 45 days or less).
    if (!feedAlerts || !feedsPriceAlerts(f)) continue;
    isSuppressed = isSuppressed ?? (await buildPriceAlertSuppressor(
      admin, userId, new Set(existing.flatMap(r => r.price_alert_id ? [r.price_alert_id] : [])),
    ));
    const merchant = alertMerchantName(f.supplier);
    if (isSuppressed({ merchantNormalized: merchant, oldAmount: f.oldAmount, newAmount: f.newAmount })) continue;
    const { data: alert, error: alertErr } = await admin
      .from('price_increase_alerts')
      .insert({
        user_id: userId,
        merchant_name: f.supplier,
        merchant_normalized: merchant,
        old_amount: f.oldAmount,
        new_amount: f.newAmount,
        increase_pct: f.increasePct,
        annual_impact: f.annualIncrease,
        old_date: f.oldDate,
        new_date: f.newDate,
        category: alertCategoryFor(f.newDoc),
        status: 'active',
      })
      .select('id')
      .maybeSingle();
    if (alertErr || !alert) {
      console.warn('[documents.price-rise] alert insert failed:', alertErr?.message);
      continue;
    }
    fed++;
    await admin.from('document_price_rises').update({ price_alert_id: alert.id }).eq('id', (row as { id: string }).id).eq('user_id', userId);
  }

  return { found: findings.length, created, fedToAlerts: fed };
}

/** Best effort after filing: never throws, never blocks the caller's response for long. */
export async function priceRiseWatchAfterFiling(admin: Admin, userId: string, enabled: boolean, savedCount: number): Promise<PriceRiseRunResult | null> {
  if (!enabled || savedCount <= 0) return null;
  try {
    return await runPriceRiseWatch(admin, userId);
  } catch (err) {
    console.warn('[documents.price-rise] after filing failed:', err instanceof Error ? err.message : err);
    return null;
  }
}
