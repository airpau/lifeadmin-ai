import { deriveRecurringGroup } from '../subscription-key';

type ReviewState = {
  status?: string | null;
  archived_at?: string | null;
  dismissed_at?: string | null;
  detection_status?: string | null;
  needs_review?: boolean | null;
};

export function needsReview(row: ReviewState): boolean {
  return (!row.status || row.status === 'active') && !row.archived_at && !row.dismissed_at &&
    row.detection_status !== 'dismissed_by_system' &&
    (row.detection_status === 'needs_review' || row.needs_review === true);
}

export function calendarDate(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(value) ? value : '';
}

const ukDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function daysUntil(value: string | null | undefined, now = new Date()): number | null {
  const day = calendarDate(value);
  return day ? (Date.parse(day) - Date.parse(ukDate.format(now))) / 86_400_000 : null;
}

export function dueLabel(value: string, now = new Date()) {
  const days = daysUntil(value, now);
  if (days === null) return 'Date unknown';
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return new Date(value).toLocaleDateString('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  });
}

export function upcomingBills<T extends ReviewState & {
  provider_name: string; amount: number | string; billing_cycle: string;
  next_billing_date: string | null;
}>(rows: T[], now = new Date()): T[] {
  const seen = new Set<string>();
  return rows.filter(row => {
    if (row.status !== 'active' || row.archived_at || row.dismissed_at ||
        row.detection_status === 'dismissed_by_system' || needsReview(row) ||
        ['one_time', 'one-time'].includes(row.billing_cycle) || !(Number(row.amount) > 0)) return false;
    const days = daysUntil(row.next_billing_date, now);
    if (days === null || days < 0 || days >= 30) return false;
    const key = JSON.stringify([row.provider_name?.trim().toLowerCase(), row.billing_cycle, Number(row.amount)]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => a.next_billing_date!.localeCompare(b.next_billing_date!));
}

export type InboxProposal = {
  id: string;
  provider: string;
  amount: number | null;
  frequency: string | null;
  dueDate: string;
  contractEndDate: string;
};

type StoredFinding = {
  id: string;
  provider: string | null;
  amount: unknown;
  payment_frequency: string | null;
  due_date: string | null;
  contract_end_date: string | null;
  status: string;
};

// Findings are ordered newest first. A later dismissal supersedes older
// copies of the same bill, including copies seen in a different inbox.
export function inboxProposals(
  rows: StoredFinding[],
  subscriptions: { provider_name: string | null; recurring_group: string | null }[],
): InboxProposal[] {
  const seen = new Set(subscriptions.flatMap(row => [
    deriveRecurringGroup(row.provider_name), deriveRecurringGroup(row.recurring_group),
  ]));
  const proposals: InboxProposal[] = [];
  for (const row of rows) {
    const provider = row.provider?.trim();
    const key = deriveRecurringGroup(provider);
    if (!provider || !key || key === 'unknown' || seen.has(key)) continue;
    seen.add(key);
    if (row.status !== 'new' && row.status !== 'pending') continue;
    const value = Number(row.amount);
    proposals.push({
      id: row.id,
      provider,
      amount: Number.isFinite(value) && value > 0 ? value : null,
      frequency: row.payment_frequency,
      dueDate: calendarDate(row.due_date),
      contractEndDate: calendarDate(row.contract_end_date),
    });
  }
  return proposals;
}
