import { createClient } from '@supabase/supabase-js';
import { documentAlertIds } from '../src/lib/price-alerts/document-alerts';
import { visibleNotifications } from '../src/lib/notifications/visible';
import { isStorableFindingType, toFindingRow } from '../src/lib/email/scan-persistence';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NextRequest } from 'next/server';
import { proxy } from '../src/proxy';
import { isRetiredApi, isRetiredPage } from '../src/lib/retired-routes';
import { EVENT_CATALOG, RETIRED_EVENTS } from '../src/lib/notifications/events';
import { isAvailableChallenge } from '../src/lib/challenge-engine';
import { PLAN_LIMITS } from '../src/lib/plan-limits';

const retired = [
  '/api/auth/yapily', '/api/yapily/callback', '/api/yapily/institutions', '/api/yapily/initial-sync',
  '/api/bank/connection', '/api/bank/renew-consent', '/api/bank/sync-now', '/api/bank/disconnect',
  '/api/admin/yapily/test-consent-extension', '/api/admin/bank/restore',
  '/api/money-hub', '/api/money-hub/ledger', '/api/money-hub/user-categories/one',
  '/api/cron/bank-sync', '/api/cron/yapily-consent-abandonment', '/api/cron/consent-renewal',
  '/api/cron/sync-upcoming', '/api/cron/google-sheets-sync', '/api/cron/detect-subscriptions',
  '/api/cron/weekly-money-digest', '/api/cron/large-debit-alert', '/api/cron/income-received',
  '/api/cron/cancellation-verification', '/api/cron/apply-learned-rules',
  '/api/mcp/accounts', '/api/mcp/search', '/api/mcp/transactions', '/api/mcp/budget', '/api/mcp/net-worth',
  '/api/google-sheets/export', '/api/auth/google-sheets/callback', '/api/learn', '/api/price-alerts/detect', '/api/export/csv', '/api/reports/generate',
];

test('old API clients and callbacks stop before authentication or an upstream request', async () => {
  for (const path of retired) {
    for (const method of ['GET', 'POST']) {
      const response = await proxy(new NextRequest(`https://local.invalid${path}?state=dummy`, { method }));
      assert.equal(response.status, 410, path);
      assert.deepEqual(await response.json(), { error: 'This feature is no longer available.' });
    }
  }
});

test('retired bookmarks land on the dashboard without forwarding obsolete flags', async () => {
  for (const path of ['/dashboard/money-hub', '/dashboard/money-hub/upcoming', '/dashboard/spending',
    '/dashboard/settings/spaces', '/dashboard/admin/restore-bank-data', '/dashboard/insights/annual',
    '/dashboard/profile/report']) {
    const response = await proxy(new NextRequest(`https://local.invalid${path}?connectBank=true`));
    assert.equal(response.headers.get('location'), 'https://local.invalid/dashboard');
  }
});

test('supported features, historical data export and inbox scans remain available', () => {
  for (const path of ['/api/google-sheets/disconnect', '/api/price-alerts', '/api/account/export', '/api/account/delete', '/api/stripe/payment-method',
    '/api/subscriptions', '/api/subscriptions/scan-all', '/api/subscriptions/abc',
    '/api/mcp/disputes', '/api/mcp/subscriptions', '/api/mcp/documents', '/api/mcp/v1',
    '/api/auth/google', '/api/email/scan', '/api/gmail/scan', '/api/outlook/scan', '/api/notifications',
    '/api/cron/renewal-reminders', '/api/cron/document-filing', '/api/cron/email-monitor']) {
    assert.equal(isRetiredApi(path), false, path);
  }
  assert.equal(isRetiredPage('/dashboard/complaints'), false);
  assert.equal(isRetiredPage('/dashboard/export'), false);
});

test('Vercel never schedules a retired job', () => {
  const { crons } = JSON.parse(readFileSync('vercel.json', 'utf8')) as { crons: { path: string }[] };
  assert.deepEqual(crons.filter(c => isRetiredApi(c.path.split('?')[0])), []);
  assert.ok(crons.some(c => c.path === '/api/cron/renewal-reminders'));
});

test('retired alerts, rewards and plan entitlements are no longer offered', () => {
  assert.ok(EVENT_CATALOG.every(meta => !RETIRED_EVENTS.has(meta.event)));
  assert.ok(EVENT_CATALOG.some(meta => meta.event === 'renewal_reminder'));
  assert.equal(isAvailableChallenge({ type: 'action', verification_rule: { action: 'connect_bank' } }), false);
  assert.equal(isAvailableChallenge({ type: 'spending', verification_rule: {} }), false);
  assert.equal(isAvailableChallenge({ type: 'action', verification_rule: { action: 'review_subscriptions' } }), true);
  for (const limits of Object.values(PLAN_LIMITS)) {
    assert.equal(limits.maxBanks, 0);
    assert.ok(!limits.features.some(feature => ['open_banking', 'full_spending', 'budgets_goals'].includes(feature)));
  }
});

test('saved document alerts require a matching vault row and stay scoped to the signed-in user', async () => {
  const requested: URL[] = [];
  const db = createClient('https://local.invalid', 'dummy', { global: { fetch: async input => {
    const url = new URL(String(input));
    requested.push(url);
    return Response.json([{ price_alert_id: 'matched' }]);
  } } });
  assert.deepEqual(await documentAlertIds(db, 'alice'), ['matched']);
  assert.deepEqual(await documentAlertIds(db, 'alice', 'matched'), ['matched']);
  assert.equal(requested[0].pathname, '/rest/v1/document_price_rises');
  assert.equal(requested[0].searchParams.get('status'), 'eq.active');
  assert.equal(requested[1].searchParams.get('price_alert_id'), 'eq.matched');
  assert.ok(requested.every(url => url.searchParams.get('user_id') === 'eq.alice'));
});

test('notification counts and lists exclude the same obsolete notices before pagination', async () => {
  const requested: URL[] = [];
  const db = createClient('https://local.invalid', 'dummy', { global: { fetch: async input => {
    requested.push(new URL(String(input)));
    return Response.json([]);
  } } });
  await visibleNotifications(db, 'alice');
  await visibleNotifications(db, 'alice', true);
  for (const url of requested) {
    assert.equal(url.searchParams.get('user_id'), 'eq.alice');
    assert.match(url.searchParams.get('type') ?? '', /bank_connected/);
    assert.match(url.searchParams.getAll('or').join('|'), /money-hub/);
    url.searchParams.delete('select');
  }
  assert.equal(requested[0].href, requested[1].href);
  assert.equal(isStorableFindingType('bank_gap'), false);
  assert.equal(isStorableFindingType('subscription'), true);
});

test('all three inbox providers persist trials and valid dates even when a classifier field is malformed', () => {
  for (const source of ['gmail', 'outlook', 'imap'] as const) {
    const row = toFindingRow({
      type: 'trial_expiry', title: 'Trial ending', amount: 0, paymentAmount: 10,
      nextPaymentDate: '2028-02-29', priceChangeDate: '2027-02-29',
      urgency: 'unknown', paymentFrequency: 'unknown',
    }, 'alice', 'scan-one', source);
    assert.equal(row?.source, source);
    assert.equal(row?.due_date, '2028-02-29');
    assert.equal(row?.price_change_date, null);
    assert.equal(row?.amount, 0);
    assert.equal(row?.urgency, 'routine');
    assert.equal(row?.payment_frequency, null);
    assert.equal(toFindingRow({ type: 'bank_gap', title: 'Legacy' }, 'alice', 'scan-one', source), null);
  }
});
