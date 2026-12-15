import { trackerRow, validSubscriptionDetails } from '../src/lib/subscriptions/tracker';
import { applySubscriptionChanges } from '../src/lib/subscriptions/bulk';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { annualSubscriptionTotal, nextBillingDate, monthlySubscriptionCost, subscriptionTotals, cancellationSavings } from '../src/lib/subscriptions/billing';

test('today is still due and UK midnight rolls the date even during summer time', () => {
  assert.equal(nextBillingDate('2026-07-31', 'monthly', new Date('2026-07-31T22:59:59Z')), '2026-07-31');
  assert.equal(nextBillingDate('2026-07-31', 'monthly', new Date('2026-07-31T23:00:00Z')), '2026-08-31');
});

test('month ends and leap years clamp to the last real day of the billing month', () => {
  const feb = new Date('2026-02-10T13:00:00Z');
  assert.equal(nextBillingDate('2026-01-31', 'monthly', feb), '2026-02-28');
  assert.equal(nextBillingDate('2024-02-29', 'yearly', feb), '2026-02-28');
  assert.equal(nextBillingDate('2023-01-31', 'quarterly', feb), '2026-04-30');
});

test('an old date can advance beyond 24 cycles, while one-time and future dates stay put', () => {
  const now = new Date('2026-12-15T12:00:00Z');
  assert.equal(nextBillingDate('2021-01-14', 'monthly', now), '2027-01-14');
  assert.equal(nextBillingDate('2021-01-15', 'monthly', now), '2026-12-15');
  assert.equal(nextBillingDate('2021-01-14', 'one-time', now), '2021-01-14');
  assert.equal(nextBillingDate('2027-03-12', 'quarterly', now), '2027-03-12');
});

test('monthly costs compare like for like without annualising one-off payments', () => {
  assert.equal(monthlySubscriptionCost({ amount: '30', billing_cycle: 'quarterly' }), 10);
  assert.equal(monthlySubscriptionCost({ amount: 'not known', billing_cycle: 'monthly' }), 0);
  assert.deepEqual(cancellationSavings({ amount: 79.99, billing_cycle: 'yearly' }), { monthly: 6.67, annual: 79.99 });
  assert.deepEqual(cancellationSavings({ amount: 25, billing_cycle: 'quarterly' }), { monthly: 8.33, annual: 100 });
  assert.deepEqual(cancellationSavings({ amount: 100, billing_cycle: 'one-time' }), { monthly: 0, annual: 0 });
});


test('a bulk change keeps HTTP and network failures selected and continues to the next row', async () => {
  const visited: string[] = [];
  const failed = await applySubscriptionChanges(['a', 'b', 'c', 'd'], async id => {
    visited.push(id);
    if (id === 'b') throw new Error('offline');
    return { ok: id !== 'c' };
  });
  assert.deepEqual(visited, ['a', 'b', 'c', 'd']);
  assert.deepEqual([...failed], ['b', 'c']);
});

test('the tracker can calculate every bill bucket without any external connection', () => {
  const base = { provider_name: 'Streaming', amount: '60', billing_cycle: 'yearly', status: 'active' };
  const result = subscriptionTotals([
    base, { ...base, provider_name: ' streaming ' },
    { ...base, provider_name: 'Old', status: 'cancelled' },
    { ...base, provider_name: 'Archived', archived_at: '2026-01-01' },
    { ...base, provider_name: 'Dismissed', dismissed_at: '2026-01-01' },
    { ...base, provider_name: 'Not recurring', detection_status: 'dismissed_by_system' },
    { ...base, provider_name: 'Ticket', billing_cycle: 'one-time' },
    { ...base, provider_name: 'Suggestion', needs_review: true },
    { ...base, provider_name: 'Unverified', detection_status: 'needs_review' },
    { ...base, provider_name: 'House', category: 'mortgage', amount: 800, billing_cycle: 'monthly' },
    { ...base, provider_name: 'Loan', category: 'loans', amount: 180, billing_cycle: 'quarterly' },
    { ...base, provider_name: 'Council', category: 'council_tax', amount: 1200 },
  ]);
  assert.deepEqual(result, {
    monthly_total: 965, subscriptions_monthly: 5, subscriptions_count: 1,
    loans_monthly: 60, loans_count: 1, mortgages_monthly: 800, mortgages_count: 1,
    council_tax_monthly: 100, council_tax_count: 1,
  });
});

test('manual entry accepts an explicit free trial and rejects malformed or negative amounts', () => {
  const entry = { provider_name: 'Cinema', amount: '0.00', billing_cycle: 'monthly' };
  assert.equal(validSubscriptionDetails(entry), true);
  for (const amount of [' ', '5xyz', -1, Infinity, NaN, true, null]) {
    assert.equal(validSubscriptionDetails({ ...entry, amount }), false);
  }
  assert.equal(validSubscriptionDetails({ ...entry, billing_cycle: 'twice' }), false);
  assert.equal(validSubscriptionDetails({ provider_name: '   ' }, true), false);
  assert.equal(validSubscriptionDetails({ status: 'cancelled' }, true), true);
});

test('historical bills stay editable without sharing private import or payment fields', () => {
  const original = { id: 4, provider_name: 'Cinema', amount: 5, source: 'bank',
    bank_description: 'private', connection_id: 12, google_purchase_token: 'purchase',
    apple_original_transaction_id: 'tx', recurring_group: 'raw', detection_reason: 'historical' };
  assert.deepEqual(trackerRow(original), { id: 4, provider_name: 'Cinema', amount: 5, source: 'imported' });
  assert.equal(original.source, 'bank');
  assert.equal(trackerRow({ source: 'email' }).source, 'email');
});

test('annual commitments preserve pennies, omit cancellations and count different prices separately', () => {
  const annual = { provider_name: 'Music', amount: '79.99', billing_cycle: 'yearly', status: 'active' };
  const rows = [annual, { ...annual, amount: '80.00' }, { ...annual, amount: 90, status: 'cancelled' }];
  assert.equal(annualSubscriptionTotal(rows), 159.99);
  assert.equal(subscriptionTotals(rows).subscriptions_count, 2);
});
