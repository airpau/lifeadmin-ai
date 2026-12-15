import type { ScanOpportunity } from './overview';
import type { createClient } from '@/lib/supabase/client';

export type InboxAccount = {
  id: string;
  email_address: string;
  provider_type: string;
  status: string;
  last_scanned_at: string | null;
};
export type InboxFinding = ScanOpportunity & {
  type: string;
  title: string;
  description: string;
  suggestedAction: string;
};

type StoredFinding = {
  id: string;
  finding_type: string;
  title: string;
  description: string | null;
  provider: string | null;
  amount: number | null;
  payment_frequency: string | null;
  due_date: string | null;
  metadata: Record<string, unknown> | null;
};

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

export function toInboxFinding(row: StoredFinding): InboxFinding {
  const metadata = row.metadata ?? {};
  const amount = row.amount ?? metadata.paymentAmount ?? metadata.amount;
  return {
    id: row.id,
    type: row.finding_type || text(metadata.type) || 'opportunity',
    title: row.title || text(metadata.title) || 'Inbox item',
    description: row.description || text(metadata.description),
    provider: row.provider || text(metadata.provider) || 'Unknown',
    amount: typeof amount === 'number' || typeof amount === 'string' ? amount : null,
    paymentFrequency: row.payment_frequency || text(metadata.paymentFrequency) || null,
    dueDate: row.due_date,
    suggestedAction: text(metadata.suggestedAction) || 'track',
  };
}

type Client = ReturnType<typeof createClient>;
export function inboxAccounts(db: Client, userId: string) {
  return db.from('email_connections').select('id, email_address, provider_type, status, last_scanned_at')
    .eq('user_id', userId).is('archived_at', null).in('status', ['active', 'needs_reauth', 'expired'])
    .order('last_scanned_at', { ascending: false, nullsFirst: false });
}

export function inboxPage(db: Client, userId: string, offset = 0) {
  return db.from('email_scan_findings')
    .select('id, finding_type, title, description, provider, amount, payment_frequency, due_date, metadata', { count: 'exact' })
    .eq('user_id', userId).neq('finding_type', 'bank_gap').in('status', ['new', 'pending'])
    .order('created_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + 29);
}

export function accountLabel(account: InboxAccount) {
  if (account.status !== 'active') return 'Reconnect needed';
  const date = account.last_scanned_at && new Date(account.last_scanned_at);
  if (!date || !Number.isFinite(date.getTime())) return 'Ready for first scan';
  return 'Last scanned ' + date.toLocaleString('en-GB', {
    timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

export type ScanSummary = { billsAdded?: number; status?: string; provider_email?: string; error?: string; count?: number };
export type ScanReport = { kind: 'success' | 'partial' | 'error'; message: string; failed: string[] };

export function addedBillsMessage(summary: ScanSummary[]) {
  const count = summary.reduce((sum, row) => sum + (row.billsAdded ?? 0), 0);
  if (!count) return '';
  return count === 1 ? ' Added 1 bill to your tracker.' : ' Added ' + count + ' bills to your tracker.';
}

export function scanReport(summary: ScanSummary[], expected: number, total: number | null): ScanReport {
  const complete = summary.filter(row => !row.error && (!row.status || row.status === 'scanned')).length;
  const incomplete = summary.filter(row => row.status === 'partial').length;
  const failed = summary.filter(row => row.error || (row.status && row.status !== 'scanned'))
    .map(row => row.provider_email || 'An inbox');
  const attempted = Math.max(expected, summary.length);
  if (!complete && !incomplete) {
    return { kind: 'error', failed, message: 'No inbox could be scanned. Check your connections and try again.' };
  }
  const result = total === null ? 'Reload to check the latest results.'
    : total === 0 ? 'No items waiting for review.' : `${total} item${total === 1 ? '' : 's'} waiting for review.`;
  const progress = incomplete ? ` ${incomplete} partially scanned.` : '';
  return {
    kind: complete < attempted || total === null ? 'partial' : 'success',
    failed,
    message: `Scanned ${complete} of ${attempted} inbox${attempted === 1 ? '' : 'es'} in full.` + progress + addedBillsMessage(summary) + ' ' + result,
  };
}
