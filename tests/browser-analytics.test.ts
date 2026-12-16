import test from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { POST } from '../src/app/api/analytics/route';
import { destinationPath, eventProperties, pagePath, searchReferrer } from '../src/lib/analytics/browser-events';
import { serverEvent } from '../src/lib/posthog-server';
import { readConsent } from '../src/lib/consent';

const origin = 'https://example.test';
const consent = encodeURIComponent(JSON.stringify({ analytics: true, marketing: false }));

test('analytics skips callback, credential, private and unrecognised routes', async t => {
  const send = t.mock.method(globalThis, 'fetch', async () => new Response('{}'));
  for (const path of [
    '/auth/callback?code=secret', '/auth/update-password', '/auth/reset-password', '/api/oauth/callback',
    '/shared/pack/secret', '/dashboard/api-keys/reveal', '/dashboard/admin/analytics', '/private-user',
    '/dashboard/someone', '/unsubscribe?token=private', '//external.example',
  ]) {
    assert.equal(pagePath(path), null);
    const result = await POST(new NextRequest(origin + '/api/analytics', {
      method: 'POST', headers: { cookie: 'pb_consent=' + consent },
      body: JSON.stringify({ event: '$pageview', distinct_id: crypto.randomUUID(), properties: { $pathname: path } }),
    }));
    assert.equal(result.status, 204);
  }
  assert.equal(send.mock.callCount(), 0);
  assert.equal(pagePath('/auth/signup?email=example@private#code'), '/auth/signup');
  assert.equal(pagePath('/dashboard/deals/' + crypto.randomUUID()), '/dashboard/deals');
  assert.equal(pagePath('/blog/' + crypto.randomUUID()), '/blog');
});

test('interaction fields are restricted to named choices and destination paths', () => {
  assert.equal(destinationPath('/blog/some-slug'), '/blog');
  assert.equal(destinationPath('/solutions/some-slug'), '/solutions');
  assert.equal(destinationPath('/shared/secret'), null);
  const safe = eventProperties(origin, {
    $pathname: '/pocket-agent?secret', placement: 'example', action: 'sample_changed',
    destination: '/check?secret', result: 'raw error', section: 'secret', tier: 'pro', interval: 'monthly',
    email: 'secret', company: 'secret', body: 'secret', input: 'secret',
  });
  assert.equal(safe.placement, 'example');
  assert.equal(safe.action, 'sample_changed');
  assert.equal(safe.tier, 'pro');
  assert.equal(safe.interval, 'monthly');
  assert.doesNotMatch(JSON.stringify(safe), /secret|raw error/);
});

test('server actions require consent and cannot attach personal fields to conversions', () => {
  const browser = crypto.randomUUID();
  for (const raw of [undefined, 'bad', '{}', '{"analytics":"true"}', '{"analytics":false,"marketing":true}']) {
    assert.equal(serverEvent('user_signed_up', raw, browser), null);
  }
  assert.equal(readConsent('{"analytics":true,"marketing":"yes"}')?.marketing, false);
  assert.equal(serverEvent('arbitrary', consent, browser), null);
  const data = { email: 'private', supplier: 'private', user_id: 'private', distinct_id: 'private',
    amount_gbp: 12345, signup_method: 'google', source: 'private' };
  const signup = serverEvent('user_signed_up', consent, browser, data);
  assert.equal(signup?.properties.distinct_id, browser);
  assert.match(JSON.stringify(signup), /google/);
  assert.doesNotMatch(JSON.stringify(signup), /private|amount_gbp/);
  const dispute = serverEvent('dispute_created', consent, browser, data);
  assert.notEqual(dispute?.properties.distinct_id, browser);
  assert.doesNotMatch(JSON.stringify(dispute), /private|amount_gbp/);
});

test('search referrals omit search terms and ignore unrecognised hosts', () => {
  assert.equal(searchReferrer('https://google.co.uk/search?q=private'), 'https://www.google.co.uk');
  assert.equal(searchReferrer('https://www.bing.com/?q=private'), 'https://www.bing.com');
  assert.equal(searchReferrer('https://google.com.example.net/'), '');
  assert.equal(searchReferrer('https://private.example.net/'), '');
  assert.equal(searchReferrer('invalid'), '');
});

test('marketing consent and the original host are required to apply a landing campaign', async () => {
  const { POST: sync } = await import('../src/app/api/analytics/attribution/route');
  const send = (source: string, marketing: boolean) => sync(new NextRequest('http://127.0.0.1:3567/api/analytics/attribution', {
    method: 'POST', body: 'utm_medium=paid&awc=click&private=invalid',
    headers: {
      origin: source, host: '127.0.0.1:3567',
      cookie: 'pb_consent=' + encodeURIComponent(JSON.stringify({ analytics: false, marketing })),
    },
  }));
  for (const rejected of [await send('https://other.test', true), await send('http://127.0.0.1:3567', false)]) {
    assert.equal(rejected.cookies.getAll().length, 0);
  }
  const valid = await send('http://127.0.0.1:3567', true);
  assert.equal(valid.cookies.get('awc')?.httpOnly, true);
  assert.equal(valid.cookies.get('pb_utm_medium')?.value, 'paid');
  assert.equal(valid.cookies.getAll().length, 2);
});
