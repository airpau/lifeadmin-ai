// Inbox providers and scheduled scans share one allowlist. Unsupported
// classifications must not cause a whole batch of findings to fail.
export const ALLOWED_FINDING_TYPES = new Set([
  'subscription',
  'bill',
  'contract',
  'dispute_response',
  'cancellation_confirmation',
  'price_increase',
  'refund_opportunity',
  'flight_delay',
  'debt_dispute',
  'tax_rebate',
  'renewal',
  'forgotten_subscription',
  'upcoming_payment',
  'deal_expiry',
  'trial_expiry',
  'insurance_renewal',
  'dd_advance_notice',
  'government',
]);

export function isStorableFindingType(type: unknown): type is string {
  return typeof type === 'string' && ALLOWED_FINDING_TYPES.has(type);
}

/** Shape the scanners hand us. Loose on purpose: the classifier's JSON
 *  is not a contract we control. */
export interface ScannedOpportunity {
  type?: string;
  provider?: string;
  emailId?: string;
  title?: string;
  description?: string;
  amount?: number;
  paymentAmount?: number | null;
  nextPaymentDate?: string | null;
  contractEndDate?: string | null;
  previousAmount?: number | null;
  priceChangeDate?: string | null;
  paymentFrequency?: string | null;
  confidence?: number;
  urgency?: string;
}

export function safeDate(value: string | null | undefined) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value) ? value : null;
}

/**
 * Builds an `email_scan_findings` row. Returns null when the type is
 * one the table would reject, so callers can filter rather than
 * discover it as a failed batch.
 */
export function toFindingRow(
  o: ScannedOpportunity,
  userId: string,
  sessionId: string,
  source: 'gmail' | 'outlook' | 'imap' = 'gmail',
): Record<string, unknown> | null {
  const type = o.type === 'utility_bill' ? 'bill'
    : o.type === 'insurance' ? 'insurance_renewal'
    : o.type === 'loan' || o.type === 'credit_card' ? 'contract'
    : o.type === 'overcharge' ? 'refund_opportunity' : o.type;
  if (!isStorableFindingType(type) || typeof o.title !== 'string' || !o.title.trim()) return null;
  const validFrequency = ['monthly', 'quarterly', 'yearly', 'one-time'].includes(o.paymentFrequency ?? '');
  const validUrgency = ['immediate', 'soon', 'routine'].includes(o.urgency ?? '');
  return {
    user_id: userId,
    source,
    scan_session_id: sessionId,
    finding_type: type,
    provider: o.provider || 'Unknown',
    email_id: o.emailId || null,
    title: o.title,
    description: o.description || null,
    amount: type === 'subscription' || type === 'forgotten_subscription' || type === 'bill'
      ? o.paymentAmount ?? o.amount ?? null : o.amount ?? o.paymentAmount ?? null,
    due_date: safeDate(o.nextPaymentDate),
    contract_end_date: safeDate(o.contractEndDate),
    previous_amount: o.previousAmount ?? null,
    price_change_date: safeDate(o.priceChangeDate),
    payment_frequency: validFrequency ? o.paymentFrequency : null,
    confidence: typeof o.confidence === 'number' && Number.isFinite(o.confidence) ? Math.round(o.confidence) : 70,
    urgency: validUrgency ? o.urgency : o.type === 'dispute_response' ? 'soon' : 'routine',
    status: 'new',
    metadata: o,
  };
}
