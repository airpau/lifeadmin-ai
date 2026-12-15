import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { messageText } from '../src/app/api/cron/message-text';
import { POST as checkout } from '../src/app/api/v1/checkout/route';
import { POST as pilot } from '../src/app/api/v1/free-pilot/route';
import { POST as setupPrices } from '../src/app/api/stripe/test/route';
import { subscriptionCounts } from '../mcp-server/src/subscription-counts';

function post(body: unknown, token = 'fixture') {
  return new NextRequest('https://local.invalid/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
}

test('model output can start with a thinking block and must include an answer', () => {
  const thinking = { type: 'thinking', thinking: '', signature: 'sample' } as const;
  assert.equal(messageText({ content: [thinking, { type: 'text', text: 'Answer', citations: null }] }), 'Answer');
  assert.throws(() => messageText({ content: [thinking] }), /no text/);
});

test('checkout rejects unsupported plans and malformed contact details before creating a session', async t => {
  const previous = process.env.STRIPE_SECRET_KEY;
  process.env.STRIPE_SECRET_KEY = 'sk_test_placeholder';
  t.after(() => {
    if (previous === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = previous;
  });
  for (const body of [null, { tier: 'starter' }, { tier: 'constructor' },
    { tier: ['enterprise'] }, { tier: 'growth', company: {} }, { tier: 'growth', name: 1 }]) {
    assert.equal((await checkout(post(body))).status, 400);
  }
});

test('free pilot rejects non-text fields before an API key can be issued', async () => {
  const valid = { name: 'Test', work_email: 'test@example.invalid', company: 'Test', use_case: 'Testing the pilot API validation' };
  for (const key of Object.keys(valid)) {
    assert.equal((await pilot(post({ ...valid, [key]: [valid.name] }))).status, 400);
  }
});

test('Stripe setup stops before writing when product discovery fails', async t => {
  const saved = { ...process.env };
  t.after(() => { process.env = saved; });
  process.env.CRON_SECRET = 'fixture';
  process.env.STRIPE_SECRET_KEY = 'sk_test_placeholder';
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    calls.push(init.method ?? 'GET');
    assert.equal(new URL(input).pathname, '/v1/products');
    return Response.json({ error: 'Unavailable' }, { status: 503 });
  });
  assert.equal((await setupPrices(post({}, 'other'))).status, 401);
  assert.equal((await setupPrices(post({}))).status, 502);
  assert.deepEqual(calls, ['GET']);
});

test('finance snapshot counts visible bills over seven UK calendar days with no customer rows', async t => {
  const requests: URL[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input);
    requests.push(url);
    assert.equal(init.method, 'HEAD');
    return new Response(null, { headers: { 'Content-Range': url.pathname.endsWith('/subscriptions') ? '*/4' : '*/0' } });
  });
  const counts = await subscriptionCounts({ url: 'https://local.invalid', key: 'test' },
    Date.parse('2026-10-23T23:30:00Z'), ['demo']);
  assert.deepEqual(counts, { subscriptions_expiring_soon: 0, upcoming_payments_next_7d: 4 });
  assert.equal(requests.length, 2);
  const due = requests.find(r => r.pathname.endsWith('/subscriptions'))!.searchParams;
  assert.deepEqual(due.getAll('next_billing_date'), ['gte.2026-10-24', 'lt.2026-10-31']);
  assert.equal(due.get('status'), 'eq.active');
  assert.equal(due.get('archived_at'), 'is.null');
  assert.equal(due.get('dismissed_at'), 'is.null');
  assert.equal(due.get('amount'), 'gt.0');
  assert.equal(due.get('user_id'), 'not.in.(demo)');
  assert.equal(requests.find(r => r.pathname.endsWith('/subscriptions_expiring_soon'))?.searchParams.get('select'), 'subscription_id');
});

test('finance snapshot distinguishes unavailable counts from zero bills', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  const counts = await subscriptionCounts({ url: 'https://local.invalid', key: 'test' }, Date.now(), []);
  assert.deepEqual(counts, { subscriptions_expiring_soon: 'unavailable', upcoming_payments_next_7d: 'unavailable' });
});
