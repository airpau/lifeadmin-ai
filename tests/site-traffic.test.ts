import { test } from 'node:test';
import assert from 'node:assert/strict';
import nextHeaders from 'next/headers';
import { AuthClient } from '@supabase/supabase-js';
import { readSiteTraffic } from '../src/lib/analytics/site-traffic';
import { GET } from '../src/app/api/admin/analytics/route';

const originalEnv = process.env;
test.beforeEach(() => {
  process.env = {
    ...originalEnv,
    POSTHOG_PERSONAL_API_KEY: '  fixture-read-key ',
    POSTHOG_PROJECT_ID: '',
    POSTHOG_HOST: 'https://capture.invalid',
    NEXT_PUBLIC_SUPABASE_URL: 'https://test.invalid',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fixture',
  };
});
test.afterEach(() => { process.env = originalEnv; });

const current = ['current', 60, 24, 8, 12, 4, 2, 1, 0, 3];
const previous = ['previous', 36, 1, 1, 1, 1, 1, 1, 1, 0];

test('only the aggregate EU pageview query is sent and small browser groups stay hidden', async t => {
  const send = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ results: [previous, current], other: 'untrusted extra field' }));
  const report = await readSiteTraffic(2);
  assert.equal(send.mock.callCount(), 1);
  const [url, options] = send.mock.calls[0].arguments;
  assert.equal(url, 'https://eu.posthog.com/api/projects/145782/query/');
  assert.ok(options);
  assert.equal(new Headers(options.headers).get('authorization'), 'Bearer fixture-read-key');
  assert.equal(options.method, 'POST');
  assert.equal(options.redirect, 'error');
  assert.equal(options.cache, 'no-store');
  assert.ok(options.signal);
  const { query } = JSON.parse(String(options.body));
  assert.equal(query.kind, 'HogQLQuery');
  assert.match(query.query, /event = '\$pageview'/);
  assert.match(query.query, /properties\.\$host = 'paybacker\.co\.uk'/);
  assert.match(query.query, /uniqExact\(distinct_id\)/);
  assert.match(query.query, /INTERVAL 60 DAY/);
  assert.match(query.query, /INTERVAL 30 DAY/);
  assert.match(query.query, /INTERVAL 48 HOUR/);
  assert.doesNotMatch(query.query, /\$current_url|\/dashboard|person\.|email/);
  assert.equal(report.status, 'ready');
  assert.equal(report.stale, false);
  assert.deepEqual(report.current, {
    views: 60, browsers: 24, google: 8, home: 12, check: 4, signup: 2, pocket: null, pricing: null,
  });
  assert.ok(Object.values(report.previous).every(n => n === null));
  assert.doesNotMatch(JSON.stringify(report), /untrusted|fixture-read-key|36/);
});

test('missing or quiet windows give a stale signal without exposing visit times or isolated views', async t => {
  process.env.POSTHOG_PROJECT_ID = '24680';
  let results: unknown[] = [];
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json({ results }));
  for (results of [[], [previous], [['current', 50, 2, 2, 2, 1, 0, 0, 0, 0]]]) {
    const report = await readSiteTraffic(3);
    assert.equal(report.status, 'ready');
    assert.equal(report.stale, true);
    assert.ok(Object.values(report.current).every(n => n === null));
  }
  assert.equal(send.mock.calls[0].arguments[0], 'https://eu.posthog.com/api/projects/24680/query/');
});

test('an absent read key never uses the capture key and errors do not become zeros', async t => {
  const send = t.mock.method(globalThis, 'fetch', async () => { throw new Error('sensitive upstream error'); });
  process.env.POSTHOG_PERSONAL_API_KEY = '';
  process.env.POSTHOG_API_KEY = 'write-key';
  assert.deepEqual(await readSiteTraffic(2), { status: 'unconfigured' });
  process.env.POSTHOG_PERSONAL_API_KEY = 'fixture';
  process.env.POSTHOG_PROJECT_ID = '../secret';
  assert.deepEqual(await readSiteTraffic(2), { status: 'unavailable' });
  assert.equal(send.mock.callCount(), 0);
  process.env.POSTHOG_PROJECT_ID = '123';
  assert.deepEqual(await readSiteTraffic(2), { status: 'unavailable' });
  for (const result of [
    Response.json({ detail: 'sensitive' }, { status: 403 }),
    Response.json({ results: [], error: 'sensitive' }),
    Response.json({ results: [current, current] }),
    Response.json({ results: [['private-url', 3]] }),
    Response.json({ results: [['current', 5, 2, 0, 8, 0, 0, 0, 0, 0]] }),
    new Response('not JSON'),
  ]) {
    send.mock.mockImplementation(async () => result);
    assert.deepEqual(await readSiteTraffic(2), { status: 'unavailable' });
  }
});

test('the traffic branch is behind the same admin check and skips the platform queries', async t => {
  t.mock.method(nextHeaders, 'cookies', async () => ({ getAll: () => [] }));
  let email = 'other@example.test';
  t.mock.method(AuthClient.prototype, 'getUser', async () => ({ data: { user: { email } } }));
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json({ results: [current] }));
  const request = new Request('https://fixture.invalid/api/admin/analytics?section=traffic');
  assert.equal((await GET(request)).status, 403);
  assert.equal(send.mock.callCount(), 0);
  email = 'aireypaul@googlemail.com';
  const response = await GET(request);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal((await response.json()).status, 'ready');
  assert.equal(send.mock.callCount(), 1);
});
