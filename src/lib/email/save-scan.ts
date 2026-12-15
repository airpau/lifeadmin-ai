import { createHash, randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Opportunity } from '@/lib/gmail';
import { deriveRecurringGroup } from '@/lib/subscription-key';
import { toFindingRow, safeDate } from './scan-persistence';

type Source = 'gmail' | 'outlook' | 'imap';
export type SavedFinding = Opportunity & { findingId: string };
type Provider = { provider_name: string | null; recurring_group: string | null };
type PriorFinding = {
  email_id: string | null; title: string; finding_type: string;
  provider: string; status: string; source: string;
  id?: string; amount?: number | null; payment_frequency?: string | null;
  due_date?: string | null; contract_end_date?: string | null;
  charge?: unknown; plan_warning?: unknown;
};

function normalise(text: string) {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

function isPlan(type: string) {
  return type === 'subscription' || type === 'forgotten_subscription';
}

// A payment on the 31st can also fall on 30 April or 28 February. Dates
// in different months agree if they fit one billing day and cadence.
function alignedDates(dates: Set<string>, cycle: string | undefined) {
  if (dates.size < 2) return true;
  const months = cycle === 'yearly' ? 12 : cycle === 'quarterly' ? 3 : 1;
  const parts = [...dates].map(date => date.split('-').map(Number));
  const anchor = Math.max(...parts.map(([, , day]) => day));
  return parts.every(([year, month, day]) => {
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return (month - parts[0][1]) % months === 0 && day === Math.min(anchor, last);
  });
}

const cancellation = 'Check whether this plan was cancelled';
const conflict = 'Check conflicting payment details';

// Compare before retry deduplication. A previous scan may already have
// recorded the cancellation, or staged a conflicting charge for review.
function planWarnings(found: Opportunity[], previous: PriorFinding[] = []) {
  const warnings = new Map<string, string>();
  const plans = new Map<string, {
    amounts: Set<number>; cycles: Set<string>; dates: Set<string>; ends: Set<string>;
  }>();
  function add(provider: string, type: string, amount?: number | null, cycle?: string | null,
    due?: string | null, end?: string | null) {
    const key = deriveRecurringGroup(provider);
    if (!key) return;
    if (type === 'cancellation_confirmation') warnings.set(key, cancellation);
    if (!isPlan(type) && type !== 'price_increase' && type !== 'renewal') return;
    const plan = plans.get(key) ?? {
      amounts: new Set<number>(), cycles: new Set<string>(), dates: new Set<string>(), ends: new Set<string>(),
    };
    if (Number(amount) > 0) plan.amounts.add(Math.round(Number(amount) * 100));
    if (cycle) plan.cycles.add(cycle);
    const date = safeDate(due);
    if (date) plan.dates.add(date);
    const expiry = safeDate(end);
    if (expiry) plan.ends.add(expiry);
    plans.set(key, plan);
  }
  for (const o of found) add(o.provider, o.type, o.paymentAmount, o.paymentFrequency, o.nextPaymentDate, o.contractEndDate);
  for (const row of previous) {
    if (row.finding_type === 'cancellation_confirmation' || row.status === 'new' || row.status === 'pending') {
      // A review prompt deliberately has no price or dates. Keep the warning
      // until it is reviewed, even if the next scan only sees one receipt.
      const key = deriveRecurringGroup(row.provider);
      if (key && isPlan(row.finding_type)) {
        if (row.plan_warning === 'cancellation') warnings.set(key, cancellation);
        if (row.plan_warning === 'conflict' && !warnings.has(key)) warnings.set(key, conflict);
      }
      // For price changes and renewals, amount may be a refund or zero.
      const amount = typeof row.charge === 'number' && row.charge > 0 ? row.charge : row.amount;
      add(row.provider, row.finding_type, amount, row.payment_frequency, row.due_date, row.contract_end_date);
    }
  }
  for (const [key, plan] of plans) {
    if (warnings.has(key)) continue;
    if (plan.amounts.size > 1 || plan.cycles.size > 1 || plan.ends.size > 1 ||
        !alignedDates(plan.dates, plan.cycles.values().next().value)) warnings.set(key, conflict);
  }
  return warnings;
}

/** Preserve prior decisions even when later scans spell the provider differently. */
export function newSubscriptionRows(
  opportunities: Opportunity[], existing: Provider[], userId: string, source: Source,
  warnings = planWarnings(opportunities),
) {
  const seen = new Set(existing.flatMap(s => [deriveRecurringGroup(s.recurring_group), deriveRecurringGroup(s.provider_name)]));
  const rows = [];
  const latest = [...opportunities].sort((a, b) => (b.nextPaymentDate ?? '').localeCompare(a.nextPaymentDate ?? ''));
  for (const o of latest) {
    const key = deriveRecurringGroup(o.provider);
    if (!key || key === 'unknown' || seen.has(key) || warnings.has(key)) continue;
    if (o.type !== 'subscription' || !o.verifiedCharge || o.confidence < 80) continue;
    if (!o.paymentAmount || o.paymentAmount <= 0 || !Number.isFinite(o.paymentAmount)) continue;
    if (!['monthly', 'quarterly', 'yearly'].includes(o.paymentFrequency ?? '')) continue;
    const end = safeDate(o.contractEndDate);
    if (end && end < new Date().toISOString().slice(0, 10)) continue;
    seen.add(key);
    rows.push({
      user_id: userId,
      provider_name: o.provider,
      amount: Math.round(o.paymentAmount * 100) / 100,
      billing_cycle: o.paymentFrequency,
      status: 'active',
      source: source + '_scan',
      category: o.category || 'other',
      next_billing_date: safeDate(o.nextPaymentDate),
      contract_end_date: end,
      contract_end_source: end ? 'ai_extracted' : null,
      notes: o.description,
      recurring_group: key,
    });
  }
  return rows;
}

/** Stable UUIDs allow concurrent retries to use ON CONFLICT DO NOTHING without a schema change. */
export function findingId(userId: string, connectionId: string, o: Opportunity) {
  const identity = [userId, connectionId, o.type, o.emailId || normalise(o.title)];
  const hex = createHash('sha256').update(JSON.stringify(identity)).digest('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), '8' + hex.slice(13, 16), 'a' + hex.slice(17, 20), hex.slice(20, 32)].join('-');
}

export function freshFindings(
  found: Opportunity[], previous: PriorFinding[], source: Source,
) {
  const ids = new Set(previous.filter(row => row.source === source && row.email_id)
    .map(row => row.email_id + '|' + row.finding_type));
  const titles = new Set(previous.filter(row => !row.email_id || row.status === 'dismissed')
    .map(row => normalise(row.title)));
  const allTitles = new Set(previous.map(row => normalise(row.title)));
  const dismissed = new Set(previous.filter(row => row.status === 'dismissed' || row.status === 'actioned')
    .filter(row => row.finding_type === 'subscription' || row.finding_type === 'forgotten_subscription')
    .map(row => deriveRecurringGroup(row.provider)));
  return found.filter(o => {
    const subscription = o.type === 'subscription' || o.type === 'forgotten_subscription';
    if (subscription && dismissed.has(deriveRecurringGroup(o.provider))) return false;
    const title = normalise(o.title);
    const id = o.emailId + '|' + o.type;
    if (titles.has(title) || (o.emailId ? ids.has(id) : allTitles.has(title))) return false;
    if (o.emailId) ids.add(id);
    allTitles.add(title);
    return true;
  });
}

export async function saveScan(
  db: SupabaseClient,
  userId: string,
  connectionId: string,
  source: Source,
  found: Opportunity[],
  scheduled = false,
  onBillsAdded?: (count: number) => void,
): Promise<SavedFinding[]> {
  if (!found.length) return [];
  const previous: PriorFinding[] = [];
  for (;;) {
    const { data, error } = await db.from('email_scan_findings')
      .select(`id, email_id, title, provider, finding_type, source, status, amount, payment_frequency,
        due_date, contract_end_date, charge:metadata->paymentAmount, plan_warning:metadata->planWarning`)
      .eq('user_id', userId).order('id').range(previous.length, previous.length + 499);
    if (error) throw new Error('Could not check previous inbox results.');
    previous.push(...(data ?? []));
    if (!data || data.length < 500) break;
  }
  const candidates = freshFindings(found, previous, source);
  if (!candidates.length) return [];
  const sessionId = (scheduled ? 'cron_' : 'scan_') + randomUUID();
  const warnings = planWarnings(found, previous);
  const findings = candidates.map(o => {
    const finding = { ...o, findingId: findingId(userId, connectionId, o) };
    const warning = isPlan(o.type) && warnings.get(deriveRecurringGroup(o.provider) ?? '');
    if (!warning) return finding;
    // Keep the source evidence for review without prefilling disputed
    // values into a new bill or presenting a stale charge as verified.
    return {
      ...finding, verifiedCharge: false, title: warning + ' · ' + o.provider,
      planWarning: warning === cancellation ? 'cancellation' : 'conflict',
      description: [o.title, o.description].filter(Boolean).join('. '),
      amount: 0, paymentAmount: null, paymentFrequency: null, nextPaymentDate: null, contractEndDate: null,
    };
  });
  const handled = new Set<string | null>();
  if (candidates.some(o => isPlan(o.type))) {
    // Check every status, including archived, dismissed, cancelled and manual bills.
    const { data: providers, error } = await db.from('subscriptions').select('provider_name, recurring_group')
      .eq('user_id', userId);
    if (error) throw new Error('Could not check existing bills.');
    for (const provider of providers ?? []) {
      handled.add(deriveRecurringGroup(provider.provider_name));
      handled.add(deriveRecurringGroup(provider.recurring_group));
    }
    const rows = scheduled ? [] : newSubscriptionRows(candidates, providers ?? [], userId, source, warnings);
    if (rows.length) {
      // Partial unique indexes match active rows only. Ignore a concurrent
      // insertion of the same bill without dropping unrelated providers.
      const { error } = await db.from('subscriptions').insert(rows);
      let added = 0;
      if (error?.code === '23505') {
        for (const row of rows) {
          const { error } = await db.from('subscriptions').insert(row);
          if (error && error.code !== '23505') throw new Error('Could not save tracked bills.');
          if (!error) added++;
        }
      } else if (error) throw new Error('Could not save tracked bills.');
      else added = rows.length;
      onBillsAdded?.(added);
      for (const row of rows) handled.add(row.recurring_group);
    }
    // An earlier, uncertain receipt can have been resolved by today's
    // verified charge. Remove its duplicate add prompt from the overview.
    const resolved = previous.flatMap(row => {
      const key = deriveRecurringGroup(row.provider);
      return row.id && key && handled.has(key) && isPlan(row.finding_type)
        && ['new', 'pending'].includes(row.status) ? [row.id] : [];
    });
    for (let i = 0; i < resolved.length; i += 100) {
      const { error } = await db.from('email_scan_findings').update({ status: 'actioned' })
        .eq('user_id', userId).in('status', ['new', 'pending']).in('id', resolved.slice(i, i + 100));
      if (error) throw new Error('Could not refresh previous inbox results.');
    }
  }

  const rows = findings.flatMap(o => {
    const row = toFindingRow(o, userId, sessionId, source);
    if (!row) return [];
    // Keep evidence for a tracked bill without presenting an add form for
    // the same bill. Price changes and renewal notices still need review.
    const key = deriveRecurringGroup(o.provider);
    if (isPlan(o.type) && key && handled.has(key)) row.status = 'actioned';
    return [{ ...row, id: o.findingId }];
  });
  if (!rows.length) return [];
  const { data, error } = await db.from('email_scan_findings')
    .upsert(rows, { onConflict: 'id', ignoreDuplicates: true }).select('id');
  if (error) throw new Error('Could not save inbox results.');
  const inserted = new Set((data ?? []).map(row => row.id));
  const saved = findings.filter(o => inserted.has(o.findingId));
  // Findings are the source of truth. Mirroring as tasks resurrected dismissed alerts.
  if (!scheduled && source === 'gmail' && saved.length) {
    await mirrorGmail(db, userId, saved).catch(() => console.warn('[email-scan] Secondary notification failed'));
  }
  return saved;
}

async function mirrorGmail(db: SupabaseClient, userId: string, saved: SavedFinding[]) {
  const disputes = saved.filter(o => o.type === 'dispute_response');
  if (disputes.length) {
    const { data } = await db.from('disputes').select('id, provider_name')
      .eq('user_id', userId).not('status', 'in', '(resolved,dismissed)');
    const rows = disputes.map(o => {
      const matching = data?.filter(d => d.provider_name?.toLowerCase() === o.provider.toLowerCase());
      return {
        user_id: userId,
        dispute_id: matching?.length === 1 ? matching[0].id : null,
        email_id: o.emailId || null, provider: o.provider, subject: o.title,
        email_date: new Date().toISOString(), correspondence_type: o.correspondenceType || 'unknown',
        summary: o.description || null, suggested_action: o.suggestedAction || 'dispute', status: 'new',
      };
    });
    const { error } = await db.from('dispute_correspondence').insert(rows);
    if (error) console.warn('[email-scan] Could not mirror correspondence', error.code);
  }
  const notices = saved.filter(o => o.type === 'cancellation_confirmation');
  if (notices.length) {
    const { data } = await db.from('subscriptions').select('id, provider_name')
      .eq('user_id', userId).eq('status', 'pending_cancellation').is('dismissed_at', null).is('archived_at', null);
    const rows = notices.flatMap(o => {
      const matched = data?.filter(s => s.provider_name?.toLowerCase() === o.provider.toLowerCase());
      return matched?.length === 1 ? [{
        user_id: userId, subscription_id: matched[0].id, provider: o.provider,
        confirmation_email_id: o.emailId || null, confirmation_detected_at: new Date().toISOString(),
        effective_date: safeDate(o.nextPaymentDate), status: 'confirmed',
      }] : [];
    });
    if (rows.length) {
      const { error } = await db.from('cancellation_tracking').insert(rows);
      if (error) console.warn('[email-scan] Could not mirror cancellation notices', error.code);
    }
  }
  const { data: session } = await db.from('telegram_sessions').select('telegram_chat_id')
    .eq('user_id', userId).eq('is_active', true).maybeSingle();
  if (!session?.telegram_chat_id) return;
  const { queueTelegramAlert } = await import('@/lib/telegram/queue');
  const monthKey = new Date().toISOString().slice(0, 7);
  for (const [type, prefix, limit] of [
    ['price_increase', 'price', 3], ['bill', 'bill', 3], ['dispute_response', 'dispute', 2],
  ] as const) {
    for (const o of saved.filter(o => o.type === type).slice(0, limit)) {
      const key = o.provider.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 40);
      await queueTelegramAlert(db, {
        userId, chatId: Number(session.telegram_chat_id),
        alertType: type === 'bill' ? 'bill_detected' : type,
        providerName: o.provider, amount: o.paymentAmount ?? undefined,
        amountChange: o.paymentAmount && o.previousAmount ? o.paymentAmount - o.previousAmount : undefined,
        referenceKey: `scan_${prefix}_${key}_${monthKey}`, sourceId: o.findingId,
        metadata: { source: 'email_scan', urgency: o.urgency, correspondenceType: o.correspondenceType },
      });
    }
  }
}
