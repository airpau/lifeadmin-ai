const londonDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit',
});

// Contract end dates are calendar dates. Include the whole of today even
// after midnight, and count calendar days across the clocks changing.
export function contractWindow(now = new Date()) {
  const start = londonDay.format(now);
  const end = new Date(start + 'T00:00:00Z');
  end.setUTCDate(end.getUTCDate() + 30);
  return { start, end: end.toISOString().slice(0, 10) };
}

export type ScanOpportunity = {
  id: string;
  legacyTask?: boolean;
  provider?: string;
  paymentAmount?: number | string | null;
  amount?: number | string | null;
  paymentFrequency?: string | null;
};

export function reviewSubscription(finding: ScanOpportunity) {
  const params = new URLSearchParams({ new: '1' });
  if (finding.provider && finding.provider !== 'Unknown') params.set('provider', finding.provider);
  const amount = Number(finding.paymentAmount ?? finding.amount);
  if (Number.isFinite(amount) && amount > 0) params.set('amount', amount.toFixed(2));
  if (finding.paymentFrequency) params.set('billing_cycle', finding.paymentFrequency.toLowerCase());
  params.set(finding.legacyTask ? 'taskId' : 'findingId', finding.id);
  return '/dashboard/subscriptions?' + params.toString();
}

// Scanners may send cadences the tracker cannot store directly. Keep those
// suggestions editable and prefill their monthly equivalent.
export function suggestedBill(amount: string | null, frequency: string | null) {
  const cadence = frequency?.trim().toLowerCase();
  if ((cadence === 'weekly' || cadence === 'fortnightly') && amount && Number.isFinite(Number(amount))) {
    const periods = cadence === 'weekly' ? 52 : 26;
    return { amount: (Number(amount) * periods / 12).toFixed(2), billing_cycle: 'monthly' };
  }
  const cycle = cadence === 'annual' || cadence === 'annually' ? 'yearly' : cadence === 'one_time' ? 'one-time' : cadence;
  return { amount: amount ?? '', billing_cycle: cycle && ['yearly', 'quarterly', 'one-time'].includes(cycle) ? cycle : 'monthly' };
}

export function reviewOpportunity(finding: ScanOpportunity & { type?: string; title?: string; suggestedAction?: string }) {
  if (finding.type === 'dispute_response') return '/dashboard/disputes';
  if (finding.type === 'government' || finding.type === 'tax_rebate') return '/dashboard/forms';
  if (finding.type === 'cancellation_confirmation') return '/dashboard/subscriptions';
  if (['dispute', 'claim_refund', 'claim_compensation'].includes(finding.suggestedAction ?? '') ||
    ['overcharge', 'refund_opportunity', 'flight_delay', 'debt_dispute'].includes(finding.type ?? '')) {
    const query = new URLSearchParams({ new: '1', type: 'complaint' });
    if (finding.provider && finding.provider !== 'Unknown') query.set('company', finding.provider);
    if (finding.title) query.set('issue', finding.title);
    return '/dashboard/disputes?' + query.toString();
  }
  return reviewSubscription(finding);
}
