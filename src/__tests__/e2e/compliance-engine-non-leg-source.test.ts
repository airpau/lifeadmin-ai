import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { loadFreshLegalRefs } from '../../lib/legal-data/freshness-gate';
import { THIRTY_DAYS_AGO, fixtures } from './_harness';

test('CMA sources remain available with a stale warning and no inline statute lookup', async t => {
  const ref = {
    id: 'ref-cma-42',
    law_name: 'CMA Case 42 — Energy Price Practices',
    section: null,
    source_url: 'https://www.gov.uk/cma-cases/energy-price-practices-2024',
    source_type: 'gov.uk/cma_case',
    verification_status: 'verified',
    summary: 'Sample case finding.',
    last_verified: THIRTY_DAYS_AGO,
    last_freshness_check_at: THIRTY_DAYS_AGO,
    is_stale: true,
  };
  const { tables, calls } = fixtures(t, ref);
  const result = await loadFreshLegalRefs([ref.id], { caller: 'b2c' });
  assert.ok(calls.every(url => !url.includes('gov.uk')));
  assert.equal(tables.legal_ref_corrections.length, 0);
  assert.equal(result.fresh.length, 0);
  assert.equal(result.stale[0].summary, ref.summary);
  assert.equal(result.provenance[0].ref_id, ref.id);
  assert.equal(result.provenance[0].source, 'gov-uk-content');
  assert.equal(result.provenance[0].is_stale, true);
  assert.equal(tables.legal_references[0].last_verified, THIRTY_DAYS_AGO);
  assert.notEqual(tables.legal_references[0].last_freshness_check_at, THIRTY_DAYS_AGO);
  await setImmediate();
  const audit = tables.legal_ref_freshness_audit;
  assert.equal(audit.length, 1);
  assert.equal(audit[0].was_fresh, false);
  assert.equal(audit[0].correction_proposed, false);
});
