import { calendarDate } from './inbox-review';

const internalFields = [
  'bank_description', 'connection_id', 'recurring_group', 'detection_reason',
  'apple_original_transaction_id', 'google_purchase_token',
];

/** Keep historical subscriptions editable without exposing private import or payment metadata. */
export function trackerRow(row: Record<string, unknown>) {
  const result = { ...row };
  for (const field of internalFields) delete result[field];
  if (result.contract_end_source === 'bank_detected') result.contract_end_source = null;
  if (['outlook_scan', 'gmail_scan', 'imap_scan', 'email_scan'].includes(String(result.source))) result.source = 'email';
  if (result.source && result.source !== 'email' && result.source !== 'manual') result.source = 'imported';
  return result;
}

export function validSubscriptionDetails(input: Record<string, unknown>, partial = false) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  const { provider_name, amount, billing_cycle } = input;
  if ((!partial || provider_name !== undefined) &&
    (typeof provider_name !== 'string' || !provider_name.trim())) return false;
  if ((!partial || amount !== undefined) &&
    ((typeof amount !== 'number' && typeof amount !== 'string') ||
      !String(amount).trim() || !Number.isFinite(Number(amount)) || Number(amount) < 0)) return false;
  if ((!partial || billing_cycle !== undefined) &&
    (typeof billing_cycle !== 'string' || !['monthly', 'quarterly', 'yearly', 'one-time'].includes(billing_cycle))) return false;
  for (const field of ['next_billing_date', 'contract_end_date', 'contract_start_date']) {
    if (input[field] != null && !calendarDate(input[field])) return false;
  }
  if (input.needs_review !== undefined && typeof input.needs_review !== 'boolean') return false;
  return true;
}
