import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NextRequest } from 'next/server';
import { POST } from '../src/app/api/check/route';
import { CHECK_CATEGORIES } from '../src/lib/check/categories';
import { checkAmount, isIncidentDate } from '../src/lib/check/validation';
import { signupForDraft, rememberDraft, readDraft, forgetDraft, DRAFT_KEY } from '../src/lib/check/draft';
import { articleBody, isCurrentPost } from '../src/lib/blog-availability';

test('optional amounts accept UK formatting without silently changing the value', () => {
  for (const input of [null, undefined, '  ']) assert.equal(checkAmount(input), null);
  assert.equal(checkAmount('£ 1,250.50'), 1250.5);
  assert.equal(checkAmount(5), 5);
  for (const input of ['1,2', '1£2', '1 2', '23.456', -1, 0, '1e2', 1_000_000, [], {}]) {
    assert.equal(checkAmount(input), 'invalid');
  }
});

test('incident dates respect leap years and the UK day boundary', () => {
  const now = new Date('2026-06-01T23:30:00Z');
  for (const day of ['2024-02-29', '2026-06-02']) assert.ok(isIncidentDate(day, now));
  for (const day of ['2025-02-29', '2026-06-03', '2025-13-01']) assert.ok(!isIncidentDate(day, now));
});

test('only the matching tab draft is used and it expires after 30 minutes', () => {
  const storage = new Map<string, string>();
  const old = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    setItem: (key: string, value: string) => storage.set(key, value),
    getItem: (key: string) => storage.get(key),
    removeItem: (key: string) => storage.delete(key),
  } });
  try {
    rememberDraft({ type: 'complaint', issue: 'Private text', amount: '50' });
    assert.ok(!signupForDraft('check', 'complaint').includes('Private'));
    assert.equal(readDraft('complaint')?.amount, '50');
    assert.equal(readDraft('energy_dispute'), null);
    storage.set(DRAFT_KEY, JSON.stringify({ type: 'complaint', issue: 'Expired', expires: 1 }));
    assert.equal(readDraft('complaint'), null);
    storage.set(DRAFT_KEY, '{');
    assert.equal(readDraft('complaint'), null);
    forgetDraft();
    assert.ok(!storage.size);
  } finally {
    if (old) Object.defineProperty(globalThis, 'sessionStorage', old);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
  }
});

test('legacy blog CTA is replaced without hiding genuine consumer complaints', () => {
  const body = '<p>How to challenge a bank fee</p><p>Connect your bank to Paybacker and scan.</p><a href="/auth/signup" style="color:white">Scan My Bank Free →</a>';
  assert.match(articleBody(body), /How to challenge a bank fee/);
  assert.match(articleBody(body), /href="\/check"/);
  assert.doesNotMatch(articleBody(body), /connect your bank|scan my bank/i);
  assert.ok(isCurrentPost({ slug: 'bank-fraud-claim-guide', title: 'Bank fraud complaints' }));
  assert.ok(!isCurrentPost({ slug: 'find-hidden-subscriptions-uk' }));
  assert.ok(!isCurrentPost({ slug: 'legacy', title: 'Connect your bank to Paybacker' }));
});

test('checker returns structured errors, accepts every category without external services, and counts evidence once', async t => {
  const old = { ...process.env };
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54329';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test';
  let count = 1;
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string | Request, init: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    requests.push(url.pathname);
    if (url.pathname.endsWith('/rpc/increment_rate_limit')) {
      const payload = JSON.parse(String(init.body));
      assert.match(payload.p_ip_hash, /^[a-f0-9]{64}$/);
      assert.equal(payload.p_route, '/api/check');
      return Response.json(count);
    }
    if (url.pathname.endsWith('/legal_references')) return Response.json([]);
    return Response.json({});
  });
  const send = (value: unknown) => POST(new NextRequest('http://localhost/api/check', {
    method: 'POST', headers: { 'x-real-ip': '192.0.2.1' }, body: JSON.stringify(value),
  }));
  const base = { categoryId: CHECK_CATEGORIES[0].id, description: 'I received a duplicate bill for a service.' };
  try {
    for (const bad of [null, [], { ...base, amountGbp: '1,2' }, { ...base, incidentDate: '2026-02-30' }]) {
      assert.equal((await send(bad)).status, 400);
    }
    assert.equal((await send({ ...base, description: '£'.repeat(4200) })).status, 413);
    for (const category of CHECK_CATEGORIES) {
      const response = await send({ ...base, categoryId: category.id });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const result = await response.json();
      assert.equal(result.category.id, category.id);
      assert.ok(result.letter.includes('duplicate bill'));
      assert.deepEqual(result.citations, []);
    }
    const score = async (evidenceIds: string[]) => (await (await send({ ...base, evidenceIds })).json()).strength.score;
    assert.equal(await score(['bill']), await score(['bill', 'bill', 'bill', 'unknown']));
    count = 8;
    assert.equal((await send(base)).headers.get('x-ratelimit-remaining'), '0');
    count = 9;
    assert.equal((await send(base)).status, 429);
    assert.equal(requests.filter(x => x.endsWith('/increment_rate_limit')).length, CHECK_CATEGORIES.length + 9);
  } finally {
    for (const key of ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY']) {
      if (old[key] === undefined) delete process.env[key];
      else process.env[key] = old[key];
    }
  }
});
