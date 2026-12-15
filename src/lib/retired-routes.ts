/**
 * Retired product surfaces. Keep the entire route family closed, including
 * cached clients, old callbacks and job URLs invoked outside Vercel Cron.
 * Account export/deletion are separate and still cover historical records.
 */
const retiredPages = [
  '/dashboard/money-hub', '/dashboard/spending', '/dashboard/settings/spaces',
  '/dashboard/admin/restore-bank-data', '/dashboard/insights/annual', '/dashboard/profile/report',
];

const retiredApis = [
  '/api/auth/yapily', '/api/yapily', '/api/bank', '/api/admin/bank', '/api/admin/yapily',
  '/api/user/dismiss-bank-prompt', '/api/money-hub', '/api/spaces', '/api/spending',
  '/api/export', '/api/auth/google-sheets', '/api/google-sheets/export', '/api/google-sheets/sync-now',
  '/api/learn', '/api/categorise', '/api/reports', '/api/price-alerts/detect', '/api/overcharge-assessments',
  '/api/mcp/accounts', '/api/mcp/transactions', '/api/mcp/search', '/api/mcp/budget', '/api/mcp/net-worth',
];

const retiredJobs = new Set([
  'verify-challenges', 'bank-sync', 'income-received', 'large-debit-alert', 'consent-renewal', 'yapily-consent-abandonment',
  'sync-upcoming', 'detect-subscriptions', 'google-sheets-sync', 'apply-learned-rules',
  'cancellation-verification', 'weekly-money-digest', 'overcharge-assessment', 'price-increases',
  'telegram-budget-alerts', 'telegram-payday-summary', 'telegram-unused-subscription-alert',
  'telegram-price-increase-detection', 'telegram-month-end-recap', 'telegram-morning-summary',
  'telegram-evening-summary', 'telegram-weekly-summary',
]);

function matches(path: string, roots: string[]) {
  return roots.some(root => path === root || path.startsWith(root + '/'));
}

export function isRetiredPage(path: string) {
  return matches(path, retiredPages);
}

export function isRetiredApi(path: string) {
  if (path.startsWith('/api/cron/')) return retiredJobs.has(path.split('/')[3]);
  return matches(path, retiredApis);
}

export function retiredResponse() {
  return Response.json({ error: 'This feature is no longer available.' }, { status: 410 });
}
