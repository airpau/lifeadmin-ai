import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { saveMailbox } from '../src/app/api/auth/callback/save-mailbox';

const grant = {
  provider: 'google' as const,
  userId: 'user-a',
  email: 'member@example.test',
  accessToken: 'sample',
  expiry: '2026-10-12T09:00:00Z',
};

for (const scenario of ['reconnect', 'new', 'failed']) {
  test(`mailbox save handles a ${scenario} write without deleting data`, async t => {
    const original = process.env;
    process.env = { ...original, EMAIL_ENCRYPTION_KEY: 'ab'.repeat(32) };
    t.after(() => { process.env = original; });
    const calls: { method: string; url: URL; body: Record<string, unknown> }[] = [];
    const client = createClient('http://127.0.0.1:54329', 'fixture', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input, init) => {
          calls.push({ method: init!.method!, url: new URL(String(input)), body: JSON.parse(String(init!.body)) });
          if (scenario === 'failed') return Response.json({ message: 'failed', code: 'fixture' }, { status: 400 });
          return Response.json(scenario === 'new' ? [] : [{ id: 'existing' }]);
        },
      },
    });
    const { error } = await saveMailbox(client, grant);
    assert.equal(!!error, scenario === 'failed');
    assert.deepEqual(calls.map(call => call.method), scenario === 'new' ? ['PATCH', 'POST'] : ['PATCH']);
    const { url, body } = calls[0];
    assert.equal(url.searchParams.get('user_id'), 'eq.user-a');
    assert.equal(url.searchParams.get('email_address'), 'eq.member@example.test');
    assert.equal(url.searchParams.get('provider_type'), 'in.(google,gmail)');
    assert.equal(url.searchParams.get('auth_method'), 'eq.oauth');
    assert.match(String(body.access_token), /^enc:v1:/);
    assert.ok(!('refresh_token' in body) && !('last_scanned_at' in body));
    if (scenario === 'new') assert.equal(calls[1].body.email_address, grant.email);
  });
}
