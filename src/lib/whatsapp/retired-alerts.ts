import { mentionsRetiredFeature } from '../retired-features';

// Old jobs can still have pending messages in the delivery and digest queues.
// Never release them, even when a summary has only a merchant and an amount.
const retiredAlerts = new Set([
  'budget_alert', 'budget_overrun', 'dd_warning', 'income_received',
  'large_upcoming_bill', 'money_received', 'overcharge_detected',
  'payday_summary', 'payment_outgoing', 'payment_received', 'unusual_charge',
  'unused_subscription', 'alert_unusual_charge', 'savings_goal_milestone',
]);

export function isRetiredAlert(row: {
  event_type?: string | null;
  template_name?: string | null;
  payload?: unknown;
}): boolean {
  const payload = row.payload && typeof row.payload === 'object'
    ? row.payload as Record<string, unknown> : {};
  const names = [row.event_type, row.template_name, payload.templateName, payload.template_name];
  if (names.some(name => typeof name === 'string' && retiredAlerts.has(name.replace(/^paybacker_/, '')))) {
    return true;
  }
  if (['money_in', 'money_out', 'budgets'].includes(String(payload.section))) return true;
  return mentionsRetiredFeature(JSON.stringify(payload));
}
