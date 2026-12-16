import { test } from 'node:test';
import assert from 'node:assert/strict';
import robots from '../src/app/robots';
import sitemap from '../src/app/sitemap';
import { GET as index } from '../src/app/llms.txt/route';
import { GET as reference } from '../src/app/llms-full.txt/route';
import { BASE_URL, BLOG_STATIC_SLUGS, assertSitemapNotBlocked } from '../src/lib/site-routes';
import { mentionsRetiredFeature } from '../src/lib/retired-features';

test('public discovery lists canonical articles once and only uses known publication dates', async t => {
  const env = process.env;
  process.env = { ...env, NEXT_PUBLIC_SUPABASE_URL: 'https://fixture.invalid', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fixture' };
  t.after(() => { process.env = env; });
  const published = '2026-01-23T10:11:12.000Z';
  const rows = [
    { slug: 'a-new-guide', title: 'A new guide', published_at: published },
    { slug: 'a-new-guide', title: 'Duplicate result' },
    { slug: 'missing-date', title: 'Undated guide', published_at: null },
    { slug: 'bad-date', title: 'Another guide', published_at: 'bad date' },
    { slug: BLOG_STATIC_SLUGS[0], title: 'Already published as a static page' },
    { slug: 'find-hidden-subscriptions-uk', title: 'Redirect' },
    { slug: 'retired-promotion', excerpt: 'Connect your bank account.' },
    { slug: '../dashboard', title: 'Not a slug' },
  ];
  const requests: URL[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    requests.push(new URL(input));
    return Response.json(rows);
  });
  const entries = await sitemap();
  const urls = entries.map(e => e.url);
  const paths = urls.map(url => new URL(url).pathname);
  assert.equal(new Set(urls).size, urls.length);
  assert.ok(urls.every(url => new URL(url).origin === BASE_URL));
  assert.deepEqual(assertSitemapNotBlocked(paths), []);
  for (const path of ['/', '/status', '/check', '/pocket-agent', '/solutions/subscriptions',
    '/solutions/email-scanner', '/solutions/contract-alerts', '/unfair-bank-charges',
    '/blog/bad-date', '/blog/missing-date', ...BLOG_STATIC_SLUGS.map(slug => '/blog/' + slug)]) {
    assert.ok(paths.includes(path), path);
  }
  for (const path of ['/dispute-success-rates', '/preview/homepage', '/blog/find-hidden-subscriptions-uk',
    '/blog/retired-promotion', '/blog/../dashboard', '/solutions/money-hub']) {
    assert.ok(!paths.includes(path), path);
  }
  assert.deepEqual(entries.filter(e => e.lastModified).map(e => [e.url, e.lastModified]),
    [[BASE_URL + '/blog/a-new-guide', published]]);
  for (const get of [index, reference]) {
    const text = await (await get()).text();
    assert.match(text, /\/blog\/a-new-guide/);
    assert.match(text, /\/pocket-agent/);
    assert.match(text, /\/solutions\/subscriptions/);
    assert.match(text, /IMAP/);
    assert.doesNotMatch(text, /30, 14, and 7 days|retired-promotion|find-hidden-subscriptions-uk|\.\.\/dashboard/);
    assert.equal(mentionsRetiredFeature(text), false);
  }
  assert.equal(requests.length, 3);
  assert.ok(requests.every(url => url.searchParams.get('status') === 'eq.published'));
  assert.deepEqual(requests.map(url => url.searchParams.get('limit')), [null, '40', '60']);
});

test('every crawler group points to the public sitemap and avoids private and transactional routes', () => {
  const { rules, sitemap: url } = robots();
  assert.equal(url, BASE_URL + '/sitemap.xml');
  assert.ok(Array.isArray(rules) && rules.length > 0);
  for (const rule of rules) {
    assert.equal(rule.allow, '/');
    assert.ok(Array.isArray(rule.disallow));
    for (const path of ['/dashboard', '/api', '/auth', '/preview', '/shared', '/household/join', '/for-business/thanks']) {
      assert.ok(rule.disallow.includes(path), path);
    }
  }
});
