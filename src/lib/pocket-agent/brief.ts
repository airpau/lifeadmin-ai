import type { SupabaseClient } from '@supabase/supabase-js';
import { nextBillingDate } from '@/lib/subscriptions/billing';
import { calendarDate, daysUntil, needsReview, upcomingBills } from '@/lib/subscriptions/inbox-review';
import { isPayrollLike } from '@/lib/subscriptions/payroll-filter';
import { trackerRow } from '@/lib/subscriptions/tracker';

interface TrackedBill {
  id: string;
  provider_name: string;
  category?: string | null;
  amount: string | number | null;
  currency?: string | null;
  status: string;
  billing_cycle: string | null;
  next_billing_date: string | null;
  archived_at?: string | null;
  dismissed_at?: string | null;
  detection_status?: string | null;
  needs_review?: boolean | null;
  source?: string | null;
}

interface Inbox {
  status: string;
  last_scanned_at: string | null;
}

// One next date per confirmed recurring bill. Reuse tracker filters across
// daylight saving changes. Never infer spending from an email.
export function upcomingRenewals(bills: TrackedBill[], now: Date) {
  const visible = bills.filter(bill => !isPayrollLike(bill));
  const dated = visible.flatMap(bill => {
    const date = calendarDate(bill.next_billing_date);
    const amount = Number(bill.amount);
    if (!date || !bill.provider_name?.trim() || !bill.billing_cycle || !Number.isFinite(amount)) return [];
    return [{
      ...bill, amount, billing_cycle: bill.billing_cycle,
      next_billing_date: nextBillingDate(date, bill.billing_cycle, now),
    }];
  });
  const renewals = upcomingBills(dated, now).map(bill => ({
    id: bill.id,
    provider: bill.provider_name.trim(),
    amount: bill.amount,
    currency: bill.currency?.trim().toUpperCase() || 'GBP',
    date: bill.next_billing_date,
    days: daysUntil(bill.next_billing_date, now)!,
    fromEmail: trackerRow({ source: bill.source }).source === 'email',
  }));
  return { renewals, review: visible.filter(needsReview).length };
}

export function inboxStatus(rows: Inbox[]) {
  const active = rows.filter(row => row.status === 'active');
  const scans = active.map(row => Date.parse(row.last_scanned_at ?? '')).filter(Number.isFinite);
  return {
    connected: active.length,
    needsAttention: rows.filter(row => ['needs_reauth', 'expired'].includes(row.status)).length,
    neverScanned: active.length - scans.length,
    lastScan: scans.length ? new Date(Math.max(...scans)).toISOString() : null,
  };
}

// Reads only saved records, with the same signed-in RLS client as the
// tracker. A refresh never initiates a scan, an AI request or a delivery.
export async function loadBrief(db: SupabaseClient, userId: string, now = new Date()) {
  const [bills, inboxes, findings] = await Promise.all([
    db.from('subscriptions')
      .select('id,provider_name,category,amount,currency,status,billing_cycle,next_billing_date,source,needs_review,detection_status')
      .eq('user_id', userId).eq('status', 'active').is('dismissed_at', null).is('archived_at', null)
      .order('created_at', { ascending: false }),
    db.from('email_connections').select('status,last_scanned_at')
      .eq('user_id', userId).is('archived_at', null).in('status', ['active', 'needs_reauth', 'expired']),
    db.from('email_scan_findings').select('id', { count: 'exact', head: true })
      .eq('user_id', userId).neq('finding_type', 'bank_gap').in('status', ['new', 'pending']),
  ]);
  if (bills.error || inboxes.error || findings.error) throw new Error('Brief unavailable');
  return {
    asOf: now.toISOString(),
    ...upcomingRenewals(bills.data ?? [], now),
    inboxes: inboxStatus(inboxes.data ?? []),
    pendingFindings: findings.count ?? 0,
  };
}

export type PocketBrief = Awaited<ReturnType<typeof loadBrief>>;
