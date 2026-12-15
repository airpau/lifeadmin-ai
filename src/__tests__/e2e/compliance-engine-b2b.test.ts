import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { NextRequest } from 'next/server';
import { generateKey } from '../../lib/b2b/auth';
import { CURRENT, OLD, fixtures, statuteRow } from './_harness';

test('B2B dispute refreshes a stale citation, drafts from verified text and meters once per request', async t => {
  const ref = await statuteRow();
  const { tables, prompts } = fixtures(t, ref);
  const key = generateKey();
  tables.b2b_api_keys.push({
    id: 'key-1', tier: 'growth', monthly_limit: 100, revoked_at: null,
    key_prefix: key.prefix, key_hash: key.hash, owner_email: null,
  });

  const { POST } = await import('../../app/api/v1/disputes/route');
  const submit = () => POST(new NextRequest('https://app.test/api/v1/disputes', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${key.plaintext}`,
      'content-type': 'application/json',
      'idempotency-key': 'test-dispute-01',
    },
    body: JSON.stringify({
      scenario: 'Energy supplier charged above the contracted rate for March and April.',
      amount: 142.5,
    }),
  }));

  const response = await submit();
  const result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result));
  const [entry] = result.legal_basis_freshness;
  assert.equal(entry.ref_id, ref.id);
  assert.equal(entry.source, 'legislation.gov.uk');
  assert.equal(entry.is_stale, false);
  assert.ok(Date.parse(entry.last_verified_at) > Date.parse(ref.last_verified));
  assert.ok(prompts.some(prompt => prompt.includes('Verify this UK legal citation')));
  assert.ok(prompts.some(prompt => prompt.includes(CURRENT)));
  assert.ok(result.draft_letter_excerpt.includes(CURRENT));
  assert.ok(!JSON.stringify(result).includes(OLD));

  await setImmediate();
  const audit = tables.legal_ref_freshness_audit;
  assert.equal(audit.length, 1);
  assert.equal(audit[0].ref_id, ref.id);
  assert.equal(audit[0].caller, 'b2b');
  assert.equal(audit[0].was_fresh, true);

  // This endpoint meters through b2b_api_usage. A cached replay is free.
  const replay = await submit();
  assert.equal(replay.status, 200);
  assert.deepEqual(await replay.json(), result);
  assert.equal(tables.b2b_api_usage.length, 1);
  assert.equal(tables.b2b_api_usage[0].endpoint, '/v1/disputes');
  assert.equal(tables.b2b_api_usage[0].key_id, 'key-1');
  assert.equal(tables.b2b_api_usage[0].status_code, 200);
});
