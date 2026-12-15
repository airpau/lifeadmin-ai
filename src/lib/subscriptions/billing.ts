interface BillingTerms {
  amount?: number | string | null;
  billing_cycle?: string | null;
}

export function monthlySubscriptionCost({ amount, billing_cycle }: BillingTerms): number {
  const value = Number(amount);
  if (!Number.isFinite(value) || value <= 0) return 0;
  switch (billing_cycle?.toLowerCase()) {
    case 'one_time':
    case 'one-time': return 0;
    case 'annual':
    case 'annually':
    case 'yearly': return value / 12;
    case 'quarterly': return value / 3;
    case 'weekly': return value * 52 / 12;
    default: return value;
  }
}

// Use the unrounded monthly equivalent. Multiplying the rounded display
// amount by twelve loses pennies for many annual and quarterly plans.
export function cancellationSavings(terms: BillingTerms) {
  const monthly = monthlySubscriptionCost(terms);
  return { monthly: Number(monthly.toFixed(2)), annual: Number((monthly * 12).toFixed(2)) };
}

const londonDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit',
});

/** A billing date is a whole UK calendar day. Never skip a bill due today. */
export function nextBillingDate(date: string, cycle: string | null, now = new Date()): string {
  const today = londonDay.format(now);
  if (date >= today || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;

  const months = cycle === 'yearly' ? 12 : cycle === 'quarterly' ? 3 : cycle === 'monthly' ? 1 : 0;
  if (!months) return date;
  const [year, month, day] = date.split('-').map(Number);
  const [currentYear, currentMonth] = today.split('-').map(Number);
  const elapsed = (currentYear - year) * 12 + currentMonth - month;
  const steps = Math.ceil(elapsed / months);
  const occurrence = (step: number) => {
    const target = month - 1 + step * months;
    const lastDay = new Date(Date.UTC(year, target + 1, 0)).getUTCDate();
    return new Date(Date.UTC(year, target, Math.min(day, lastDay))).toISOString().slice(0, 10);
  };
  const candidate = occurrence(steps);
  return candidate < today ? occurrence(steps + 1) : candidate;
}

interface TrackedSubscription extends BillingTerms {
  category?: string | null;
  provider_name?: string | null;
  status?: string | null;
  dismissed_at?: string | null;
  archived_at?: string | null;
  detection_status?: string | null;
  needs_review?: boolean | null;
}

function* currentCommitments(rows: TrackedSubscription[]) {
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.status && row.status !== 'active') continue;
    if (row.needs_review || row.detection_status === 'needs_review') continue;
    if (row.dismissed_at || row.archived_at || row.detection_status === 'dismissed_by_system') continue;
    if (['one_time', 'one-time'].includes(row.billing_cycle ?? '')) continue;
    const name = row.provider_name?.trim().toLowerCase();
    const key = JSON.stringify([name, row.billing_cycle, Number(row.amount)]);
    if (name && seen.has(key)) continue;
    seen.add(key);
    yield row;
  }
}

export function annualSubscriptionTotal(rows: TrackedSubscription[]) {
  let total = 0;
  for (const row of currentCommitments(rows)) total += monthlySubscriptionCost(row) * 12;
  return Number(total.toFixed(2));
}

/** Compute commitments from the user's current tracker, including edits. */
export function subscriptionTotals(rows: TrackedSubscription[]) {
  const totals = {
    monthly_total: 0,
    subscriptions_monthly: 0, subscriptions_count: 0,
    mortgages_monthly: 0, mortgages_count: 0,
    loans_monthly: 0, loans_count: 0,
    council_tax_monthly: 0, council_tax_count: 0,
  };
  for (const row of currentCommitments(rows)) {
    const monthly = monthlySubscriptionCost(row);
    const category = row.category?.trim().toLowerCase();
    const group = category === 'mortgage' || category === 'mortgages' ? 'mortgages'
      : category === 'loan' || category === 'loans' ? 'loans'
      : category === 'council_tax' || category === 'tax' ? 'council_tax'
      : 'subscriptions';
    totals[`${group}_monthly`] += monthly;
    totals[`${group}_count`]++;
  }
  for (const group of ['subscriptions', 'mortgages', 'loans', 'council_tax'] as const) {
    const amount = Number(totals[`${group}_monthly`].toFixed(2));
    totals[`${group}_monthly`] = amount;
    totals.monthly_total += amount;
  }
  totals.monthly_total = Number(totals.monthly_total.toFixed(2));
  return totals;
}
