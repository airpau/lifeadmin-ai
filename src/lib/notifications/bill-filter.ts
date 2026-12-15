// PostgREST filter for reminder jobs whose copy and templates use GBP.
// Legacy rows without flags remain eligible until dismissed or muted.
// Apply before limiting the result set so hidden rows never displace bills.
export const REMINDER_BILL_FILTER = [
  'and(archived_at.is.null',
  'dismissed_at.is.null',
  'or(needs_review.is.null,needs_review.eq.false)',
  'or(detection_status.is.null,detection_status.not.in.(needs_review,dismissed_by_system))',
  'or(alerts_enabled.is.null,alerts_enabled.eq.true)',
  'or(currency.is.null,currency.eq.GBP)',
  'billing_cycle.not.in.(one_time,one-time)',
  'amount.gt.0)',
].join(',');
