import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { POST } from '../src/app/api/analytics/route';
import { accountLabel, scanReport, toInboxFinding } from '../src/components/dashboard/inbox';
import { findPages } from '../src/components/dashboard/navigation';
import { contractDays, contractSummary, reviewOpportunity } from '../src/components/dashboard/overview';
import { eventProperties } from '../src/lib/analytics/browser-events';

test('a failed or incomplete scan never reports an empty inbox as a full success', () => {
  assert.equal(scanReport([], 2, 0).kind, 'error');
  assert.equal(scanReport([{ status: 'needs_reauth' }], 1, 0).kind, 'error');
  assert.equal(scanReport([{ status: 'scanned' }], 1, null).kind, 'partial');
  assert.equal(scanReport([{ status: 'scanned' }], 2, 0).kind, 'partial');
  const one = scanReport([{ status: 'partial', error: 'timeout', provider_email: 'b@example.test' }], 1, 3);
  assert.equal(one.kind, 'partial');
  assert.match(one.message, /1 partially scanned.*3 items/);
  const mixed = scanReport([{ status: 'scanned' }, { status: 'skipped', provider_email: 'second' }], 2, 1);
  assert.equal(mixed.kind, 'partial');
  assert.deepEqual(mixed.failed, ['second']);
  assert.match(mixed.message, /1 of 2 inboxes.*1 item waiting/);
  assert.equal(scanReport([{ status: 'scanned' }], 1, 0).kind, 'success');
  assert.match(scanReport([{ status: 'scanned', billsAdded: 1 }], 1, 0).message, /Added 1 bill to your tracker. No items/);
});

test('inbox review keeps stored evidence, a valid due date and the correct review destination', () => {
  const row = toInboxFinding({
    id: 'fixture', provider: 'ABC & Co', finding_type: 'renewal', title: 'Renewal',
    amount: 29, due_date: '2027-03-20', payment_frequency: 'Annual', description: null,
    metadata: { amount: 0, description: 'On your renewal notice' },
  });
  assert.equal(row.description, 'On your renewal notice');
  const link = new URL(reviewOpportunity(row), 'https://example.test');
  assert.equal(link.searchParams.get('provider'), 'ABC & Co');
  assert.equal(link.searchParams.get('amount'), '29.00');
  assert.equal(link.searchParams.get('next_billing_date'), '2027-03-20');
  assert.equal(link.searchParams.get('findingId'), 'fixture');
  assert.equal(reviewOpportunity({ ...row, type: 'dispute_response' }), '/dashboard/disputes');
  const account = { id: 'demo', provider_type: 'gmail', email_address: 'demo@example.test', status: 'active', last_scanned_at: null };
  assert.match(accountLabel(account), /first scan/);
  assert.match(accountLabel({ ...account, last_scanned_at: '2026-06-30T23:45:00Z' }), /1 Jul 2026/);
  assert.match(accountLabel({ ...account, status: 'expired' }), /Reconnect/);
  assert.equal(findPages('scan inbox', false)[0].href, '/dashboard');
  assert.equal(findPages('alerts email', false)[0].href, '/dashboard/settings/notifications');
});

test('Vault dates cover the entire London day and honour the edited bill over a linked upload', () => {
  const now = new Date('2026-03-29T22:59:00Z');
  assert.equal(contractDays('2026-03-29', now), 0);
  assert.equal(contractDays('2026-03-29', new Date('2026-03-29T23:01:00Z')), -1);
  assert.equal(contractDays('2026-04-28', now), 30);
  const result = contractSummary([
    { id: 'bill', contract_end_date: '2026-03-29' },
    { id: 'hidden', contract_end_date: '2026-03-30', archived_at: '2026-03-01' },
    { id: 'ignored', contract_end_date: '2026-03-30', detection_status: 'dismissed_by_system' },
  ], [
    { id: 'doc', subscription_id: 'bill', contract_end_date: '2026-04-01' },
    { id: 'next', contract_end_date: '2026-04-28' },
    { id: 'later', contract_end_date: '2026-04-29' },
    { id: 'past', contract_end_date: '2026-03-28' },
  ], now);
  assert.deepEqual(result, { tracked: 4, ending: 2, next: '2026-03-29' });
});

test('analytics drops identity, free text, financial values, deep IDs and URL secrets', () => {
  const safe = eventProperties('https://example.test', {
    $pathname: '/dashboard/disputes/secret?email=secret', $current_url: 'secret',
    $referrer: 'https://www.google.com/search?q=secret', $host: 'secret',
    distinct_id: 'secret', $set: { email: 'secret' }, company: 'secret', provider: 'secret',
    source: 'email', surface: 'secret', amount: 1200, result: 'partial',
  });
  assert.equal(safe.$pathname, '/dashboard/disputes');
  assert.equal(safe.$referrer, 'https://www.google.com');
  assert.equal(safe.source, 'email');
  assert.equal(safe.result, 'partial');
  assert.doesNotMatch(JSON.stringify(safe), /1200|secret/);
});

test('analytics endpoint checks consent and the event schema before forwarding', async t => {
  const send = t.mock.method(globalThis, 'fetch', async () => new Response('{}'));
  const id = crypto.randomUUID();
  const event = { event: '$pageview', distinct_id: id, properties: { $pathname: '/blog/test?secret', distinct_id: 'spoof' } };
  function request(cookie?: string, data: unknown = event) {
    return POST(new NextRequest('https://example.test/api/analytics', {
      method: 'POST', headers: cookie ? { cookie: 'pb_consent=' + cookie } : {}, body: JSON.stringify(data),
    }));
  }
  for (const cookie of [undefined, 'bad', '{"analytics":"true"}', '{"analytics":false}']) {
    assert.equal((await request(cookie)).status, 204);
  }
  const allowed = encodeURIComponent('{"analytics":true}');
  assert.equal((await request(allowed, null)).status, 400);
  assert.equal((await request(allowed, { ...event, event: '$identify' })).status, 400);
  assert.equal(send.mock.callCount(), 0);
  const response = await request(allowed);
  if (process.env.POSTHOG_API_KEY === '') {
    assert.equal(response.status, 204);
    assert.equal(send.mock.callCount(), 0);
    return;
  }
  assert.equal(response.status, 200);
  assert.equal(send.mock.callCount(), 1);
  const payload = JSON.parse(String(send.mock.calls[0].arguments[1]?.body));
  assert.equal(payload.properties.distinct_id, id);
  assert.equal(payload.properties.$current_url, 'https://example.test/blog/test');
});
