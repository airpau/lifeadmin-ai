import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { NextRequest, NextResponse } from 'next/server';
import { GET } from '../src/app/auth/callback/route';
import { returnPath, signupPath, validMobile, validPassword } from '../src/app/auth/flow';
import { proxy } from '../src/proxy';
import { createOAuthState, verifyOAuthState } from '../src/lib/oauth-state';

test('login, consent and callback keep links internal without breaking deep links', () => {
  for (const value of [null, '', '//example.org', 'https://example.org', '/\\example.org', '/x/..//example.org', '/auth/login', '/auth/callback?code=stale']) {
    assert.equal(returnPath(value), null);
  }
  const path = '/dashboard/complaints?type=bill&issue=price%20change#draft';
  assert.equal(returnPath(path), path);
  assert.equal(signupPath(path), '/dashboard/complaints?type=bill&issue=price+change&signup=1#draft');
  assert.equal(signupPath('/p?signup=0#terms'), '/p?signup=1#terms');
  assert.equal(signupPath(null), '/onboarding?signup=1');
});

test('recovery and signup require the same password criteria', () => {
  for (const invalid of ['short1', '12345678', 'password', '        ']) assert.equal(validPassword(invalid), false);
  assert.equal(validPassword('Eight123'), true);
});

test('optional mobile input counts digits, not punctuation', () => {
  for (const value of ['', '  ', '+44 7700 900000', '(07700) 900-000']) assert.equal(validMobile(value), true);
  for (const value of ['TTTTTTTT', '-------', '+1 23-45', '1234567890123456']) assert.equal(validMobile(value), false);
});

test('a failed sign-in offers a fresh attempt at the same destination', async () => {
  const failed = await GET(new NextRequest('https://example.test/auth/callback?error=expired&next=%2Fdashboard%2Fprofile'));
  assert.equal(failed.headers.get('location'), 'https://example.test/auth/login?error=callback&redirect=%2Fdashboard%2Fprofile');
  const recovery = await GET(new NextRequest('https://example.test/auth/callback?error=expired&next=%2Fauth%2Fupdate-password'));
  assert.equal(recovery.headers.get('location'), 'https://example.test/auth/reset-password?error=recovery');
});

test('proxy preserves opted-in attribution on a dashboard redirect and routes password codes to the shared exchange', async (t) => {
  const original = process.env;
  process.env = { ...original, NEXT_PUBLIC_SUPABASE_URL: 'https://test.invalid', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fixture', NEXT_PUBLIC_WAITLIST_MODE: 'false' };
  t.after(() => { process.env = original; });
  const landing = 'https://example.test/dashboard/profile?utm_source=test&awc=sample';
  const before = await proxy(new NextRequest(landing));
  assert.ok(before instanceof NextResponse);
  assert.equal(before.cookies.has('pb_utm_source'), false);
  assert.equal(before.cookies.has('awc'), false);
  const consent = encodeURIComponent(JSON.stringify({ analytics: false, marketing: true }));
  const signup = await proxy(new NextRequest(landing, { headers: { cookie: 'pb_consent=' + consent } }));
  assert.ok(signup instanceof NextResponse);
  assert.equal(signup.cookies.get('pb_utm_source')?.value, 'test');
  assert.equal(signup.cookies.get('awc')?.value, 'sample');
  assert.equal(new URL(signup.headers.get('location')!).searchParams.get('redirect'), '/dashboard/profile?utm_source=test&awc=sample');
  const email = await proxy(new NextRequest('https://example.test/auth/update-password?code=example'));
  const callback = new URL(email.headers.get('location')!);
  assert.equal(callback.pathname, '/auth/callback');
  assert.equal(callback.searchParams.get('next'), '/auth/update-password');
  assert.equal(callback.searchParams.get('code'), 'example');
});

test('mailbox connections remember onboarding only for a verified onboarding request', t => {
  const original = process.env;
  process.env = { ...original, OAUTH_STATE_SECRET: 'test-only' };
  t.after(() => { process.env = original; });
  for (const purpose of ['gmail', 'outlook'] as const) {
    for (const onboarding of [true, false]) {
      const { state, nonce } = createOAuthState('fixture', purpose, Date.now(), onboarding)!;
      const options = { sessionUserId: 'fixture', purpose, nonceCookie: nonce };
      const result = verifyOAuthState(state, options);
      assert.ok(result.ok);
      assert.equal(!!result.onboarding, onboarding);
      assert.equal(verifyOAuthState(state, { ...options, nonceCookie: null }).ok, false);
    }
  }
});
