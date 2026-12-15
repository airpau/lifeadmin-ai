import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { loadFreshLegalRefs } from '../../lib/legal-data/freshness-gate';
import { generateComplaintLetter } from '../../lib/agents/complaints-agent';
import { CURRENT, OLD, SOURCE, XML, fixtures, statuteRow } from './_harness';

test('B2C defers changed legislation to review and drafts from the approved reference', async t => {
  const stale = await statuteRow(XML.replace(CURRENT, OLD));
  const { tables, calls, prompts } = fixtures(t, stale);
  const check = () => loadFreshLegalRefs([stale.id], { caller: 'b2c', disputeId: 'case-01' });
  const changed = await check();
  assert.ok(calls.includes(SOURCE + '/data.xml'));
  assert.equal(changed.fresh.length, 0);
  assert.equal(changed.stale[0].id, stale.id);
  assert.equal(changed.provenance[0].is_stale, true);
  assert.equal(tables.legal_references[0].is_stale, true);
  assert.equal(tables.legal_references[0].summary, stale.summary);
  assert.equal(tables.legal_references[0].source_xml_hash, stale.source_xml_hash);
  assert.equal(tables.legal_ref_corrections.length, 1);
  const proposal = tables.legal_ref_corrections[0];
  assert.equal(proposal.ref_id, stale.id);
  assert.equal(proposal.proposer, 'freshness-gate');
  assert.equal(proposal.status, 'pending');
  await setImmediate();
  const audit = tables.legal_ref_freshness_audit[0];
  assert.equal(audit.caller, 'b2c');
  assert.equal(audit.dispute_id, 'case-01');
  assert.equal(audit.was_fresh, false);
  assert.equal(audit.triggered_inline_refresh, true);
  assert.equal(audit.correction_proposed, true);

  await check();
  assert.equal(tables.legal_ref_corrections.length, 1, 'repeated requests cannot duplicate an open correction');

  // The gate may propose but must never approve a change. Simulate an
  // approved replacement only in the fixture, then check the draft path.
  proposal.status = 'approved';
  tables.legal_references[0] = await statuteRow();
  const checked = await check();
  assert.equal(checked.stale.length, 0);
  assert.equal(checked.provenance[0].is_stale, false);
  const approved = checked.fresh[0];
  assert.ok(approved.summary?.includes(CURRENT));
  const draft = await generateComplaintLetter({
    companyName: 'Example Supplier',
    issueDescription: 'The March bill includes an incorrect charge.',
    desiredOutcome: 'Correct the bill',
    verifiedLegalRefs: `${approved.law_name} — ${approved.summary}`,
    letterType: 'complaint',
  });
  assert.ok(prompts.some(prompt => prompt.includes(CURRENT)));
  assert.ok(prompts.every(prompt => !prompt.includes(OLD)));
  assert.ok(draft.letter.includes(CURRENT));
  assert.ok(!draft.letter.includes(OLD));
});

for (const [reason, fixture] of [
  ['a network failure', new Error('synthetic unavailable source')],
  ['an unrelated section', XML.replace('section-49', 'section-50')],
] as const) {
  test(`B2C keeps the old reference stale after ${reason}`, async t => {
    const stale = await statuteRow();
    const { tables, calls } = fixtures(t, stale, fixture);
    const result = await loadFreshLegalRefs([stale.id], { caller: 'b2c' });
    assert.ok(calls.includes(SOURCE + '/data.xml'));
    assert.equal(result.fresh.length, 0);
    assert.equal(result.stale[0].id, stale.id);
    assert.equal(result.provenance[0].is_stale, true);
    assert.equal(result.provenance[0].last_verified_at, stale.last_verified);
    assert.deepEqual(tables.legal_references, [stale]);
    assert.equal(tables.legal_ref_corrections.length, 0);
    await setImmediate();
    const audit = tables.legal_ref_freshness_audit[0];
    assert.equal(audit.triggered_inline_refresh, true);
    assert.equal(audit.correction_proposed, false);
  });
}

test('the post-draft audit honours allowStale without a second refresh', async t => {
  const stale = await statuteRow();
  const { tables, calls } = fixtures(t, stale);
  const result = await loadFreshLegalRefs([stale.id], { caller: 'b2c', allowStale: true });
  assert.equal(result.provenance[0].is_stale, true);
  assert.ok(!calls.includes(SOURCE + '/data.xml'));
  assert.deepEqual(tables.legal_references, [stale]);
  await setImmediate();
  assert.equal(tables.legal_ref_freshness_audit[0].triggered_inline_refresh, false);
});
