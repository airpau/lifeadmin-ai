import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calendarReminder } from '../src/lib/subscriptions/calendar';
import {
  calendarDate, daysUntil, dueLabel, inboxProposals, needsReview, upcomingBills,
} from '../src/lib/subscriptions/inbox-review';
import { validSubscriptionDetails } from '../src/lib/subscriptions/tracker';

const now = new Date('2026-10-23T23:30:00Z'); // Already Saturday in the UK, with the clocks due to change.
const bill = {
  id: 'bill', provider_name: 'Home internet', amount: 20, billing_cycle: 'monthly',
  status: 'active', next_billing_date: '2026-10-24',
};
const finding = {
  id: 'new', provider: 'Home internet', amount: '22.50', payment_frequency: 'monthly',
  due_date: '2026-10-24', contract_end_date: '2027-02-12', status: 'new',
};

test('due days use the UK calendar across BST, UTC midnight and the autumn clock change', () => {
  assert.equal(daysUntil('2026-10-24', now), 0);
  assert.equal(dueLabel('2026-10-24', now), 'Today');
  assert.equal(dueLabel('2026-10-25', now), 'Tomorrow');
  assert.equal(daysUntil('2026-10-26', now), 2);
  assert.equal(daysUntil('2026-10-26', new Date('2026-10-25T23:30Z')), 1);
  assert.equal(daysUntil(null, now), null);
  assert.equal(dueLabel('2026-02-29', now), 'Date unknown');
  assert.equal(calendarDate('2028-02-29'), '2028-02-29');
});

test('the next 30 days count today, preserve distinct plans and sort by upcoming payment date', () => {
  const rows = [
    { ...bill, id: 'last', amount: 29, next_billing_date: '2026-11-22' },
    { ...bill, id: 'too-late', amount: 30, next_billing_date: '2026-11-23' },
    bill,
    { ...bill, id: 'duplicate', provider_name: ' HOME INTERNET ', amount: '20.00' },
    { ...bill, id: 'quarter', billing_cycle: 'quarterly', next_billing_date: '2026-11-03' },
  ];
  assert.deepEqual(upcomingBills(rows, now).map(row => row.id), ['bill', 'quarter', 'last']);
});

test('only active, dated, confirmed recurring payments enter the upcoming total', () => {
  const exceptions = [
    { next_billing_date: null }, { next_billing_date: '2026-10-23' }, { amount: 0 },
    { amount: 'bad amount' }, { status: 'cancelled' }, { status: 'paused' },
    { archived_at: '2026-10-12' }, { dismissed_at: '2026-10-23' },
    { billing_cycle: 'one_time' }, { billing_cycle: 'one-time' },
    { needs_review: true }, { detection_status: 'needs_review' }, { detection_status: 'dismissed_by_system' },
  ];
  assert.deepEqual(upcomingBills(exceptions.map(patch => ({ ...bill, ...patch })), now), []);
  assert.equal(needsReview({ detection_status: 'needs_review' }), true);
  assert.equal(needsReview({ needs_review: true }), true);
  assert.equal(needsReview({ needs_review: true, detection_status: 'dismissed_by_system' }), false);
  assert.equal(needsReview({ needs_review: true, archived_at: '2025-11-06' }), false);
  assert.equal(needsReview({ needs_review: true, status: 'cancelled' }), false);
});

test('the inbox does not suggest another copy of a saved provider, historical alias or dismissed item', () => {
  const rows = [
    finding, { ...finding, id: 'older', provider: 'Home-Internet' },
    { ...finding, id: 'dismissed', provider: 'Games', status: 'dismissed' },
    { ...finding, id: 'obsolete', provider: 'GAMES' },
    { ...finding, id: 'known', provider: 'Provider TV' },
    { ...finding, id: 'known-by-alias', provider: 'Previous Name' },
    { ...finding, id: 'actioned', provider: 'Mobile', status: 'actioned' },
    { ...finding, id: 'unknown', provider: 'Unknown' },
  ];
  assert.deepEqual(inboxProposals(rows, [{ provider_name: 'Provider-TV', recurring_group: 'previousname' }]), [{
    id: 'new', provider: 'Home internet', amount: 22.50, frequency: 'monthly',
    dueDate: '2026-10-24', contractEndDate: '2027-02-12',
  }]);
});

test('an email suggestion never invents a price or date and excludes private metadata', () => {
  const row = {
    ...finding, status: 'pending', metadata: { private: 'inbox' }, amount: 0,
    payment_frequency: null, due_date: '2026-02-31', contract_end_date: 'next month',
  };
  assert.deepEqual(inboxProposals([row], []), [{
    id: 'new', provider: 'Home internet', amount: null, frequency: null, dueDate: '', contractEndDate: '',
  }]);
  assert.equal(inboxProposals([{ ...row, amount: 'NaN' }], [])[0].amount, null);
});

test('saving and updating require real calendar dates and boolean confirmations', () => {
  assert.equal(validSubscriptionDetails(bill), true);
  assert.equal(validSubscriptionDetails({ ...bill, contract_end_date: '2026-02-29' }), false);
  assert.equal(validSubscriptionDetails({ next_billing_date: '2026-13-01' }, true), false);
  assert.equal(validSubscriptionDetails({ next_billing_date: '2026-10-24T12:00Z' }, true), false);
  assert.equal(validSubscriptionDetails({ needs_review: 'false' }, true), false);
  assert.equal(validSubscriptionDetails({ needs_review: false, next_billing_date: null }, true), true);
});

test('calendar exports are single private all-day reminders with safe folded content and stable IDs', () => {
  const item = { ...bill, provider_name: 'Media, TV; 🎬'.repeat(12) + '\r\nATTENDEE:other' };
  const data = calendarReminder(item, now);
  const expanded = data.replace(/\r\n /g, '');
  assert.ok(data.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
  assert.ok(expanded.includes('SUMMARY:Media\\, TV\\; 🎬'));
  assert.ok(expanded.includes('UID:bill-20261024@paybacker.co.uk'));
  assert.ok(expanded.includes('DTSTART;VALUE=DATE:20261024'));
  assert.ok(expanded.includes('TRIGGER:-P1D'));
  assert.ok(expanded.endsWith('END:VCALENDAR\r\n'));
  assert.doesNotMatch(expanded, /\nATTENDEE:|RRULE|£/);
  assert.throws(() => calendarReminder({ ...bill, next_billing_date: '2026-04-31' }));
});
