import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createCsv, exportColumns } from '../src/components/dashboard/csv';
import { markRows, notificationDestination } from '../src/components/dashboard/notifications';
import { isRetiredPage, isRetiredApi } from '../src/lib/retired-routes';
import { dashboardLocation, findPages } from '../src/components/dashboard/navigation';
import { contractWindow, reviewOpportunity, reviewSubscription, suggestedBill } from '../src/components/dashboard/overview';
import { subscriptionTotals } from '../src/lib/subscriptions/billing';
import ComplaintsLegacyRedirect from '../src/app/dashboard/complaints/page';

test('all page finder results exist, nested routes retain their parent navigation and admin is conditional', () => {
  const pages = findPages('', true);
  assert.equal(new Set(pages.map(page => page.href)).size, pages.length);
  for (const { href, label } of pages) {
    assert.ok(existsSync('src/app' + href + '/page.tsx'), href);
    assert.equal(dashboardLocation(href).label, label);
  }
  assert.equal(dashboardLocation('/dashboard/profile/').section, '/dashboard/profile');
  assert.equal(dashboardLocation('/dashboard/deals/123').label, 'Deals');
  assert.equal(dashboardLocation('/dashboard/admin-extra').section, undefined);
  assert.deepEqual(findPages('admin', false), []);
  assert.equal(findPages('admin', true).length, 1);
  assert.equal(findPages('  BILLS   manual ', false)[0].label, 'Subscriptions');
  assert.deepEqual(findPages('bank', true), []);
  assert.deepEqual(findPages('money hub', true), []);
  assert.equal(findPages('complaint', false)[0].href, '/dashboard/disputes');
});

test('legacy dispute links retain encoded values and repeated parameters', async () => {
  await assert.rejects(ComplaintsLegacyRedirect({
    searchParams: Promise.resolve({ company: 'Sky & BT', issue: '£5 rise', type: ['a', 'b'], missing: undefined }),
  }), (error: Error & { digest?: string }) =>
    Boolean(error.digest?.includes('/dashboard/disputes?company=Sky+%26+BT&issue=%C2%A35+rise&type=a&type=b;')));
});

test('overview totals use the tracked bill list alone', () => {
  const rows = [
    { provider_name: 'Example Broadband', billing_cycle: 'annual', amount: 120 },
    { provider_name: 'Example Broadband', billing_cycle: 'annual', amount: '120' },
    { provider_name: 'Gym', billing_cycle: 'weekly', amount: 3 },
    { provider_name: 'Former Gym', amount: 400, detection_status: 'dismissed_by_system' },
    { provider_name: 'Mortgage', category: 'mortgage', amount: 900 },
  ];
  const totals = subscriptionTotals(rows);
  assert.equal(totals.subscriptions_count, 2);
  assert.equal(totals.subscriptions_monthly, 23);
});

test('contract window includes the UK date at midnight and spans the autumn clock change', () => {
  assert.deepEqual(contractWindow(new Date('2026-09-30T23:10:00Z')), { start: '2026-10-01', end: '2026-10-31' });
});

test('scanner opens a prefilled subscription for review and keeps legacy task IDs distinct', () => {
  const finding = { id: 'finding-1', provider: 'A & B', paymentAmount: '9.5', paymentFrequency: 'Annual' };
  assert.equal(reviewSubscription(finding), '/dashboard/subscriptions?new=1&provider=A+%26+B&amount=9.50&billing_cycle=annual&findingId=finding-1');
  assert.equal(reviewSubscription({ id: 'task-2', legacyTask: true, amount: 0 }), '/dashboard/subscriptions?new=1&taskId=task-2');
});

test('exports restrict columns, preserve currency and quoting, and protect against spreadsheet formulas', () => {
  const csv = createCsv(exportColumns.subscriptions, [{
    provider_name: '  =HYPERLINK("x")', category: 'A, B\nC', amount: 0, id: 'private',
  }]);
  assert.ok(csv.startsWith('\uFEFF"Provider","Category","Amount (£)"'));
  assert.ok(csv.endsWith(`"'  =HYPERLINK(""x"")","A, B\nC","0","","","",""\r\n`));
  assert.ok(!csv.includes('private'));
  for (const text of ['@test', '+test', '-1+1', '\tvalue', '\rvalue', '＝test']) {
    assert.ok(createCsv({ key: 'Test' }, [{ key: text }]).endsWith(`"'${text}"\r\n`));
  }
  assert.ok(createCsv({ key: 'Test' }, [{ key: -1 }]).endsWith('"-1"\r\n'));
});

test('inbox links stay on active dashboard pages and reading one preserves previous timestamps', () => {
  const origin = 'https://local.invalid';
  const href = '/dashboard/disputes?find=abc#case';
  assert.equal(notificationDestination(origin + href, origin), href);
  for (const link of ['https://example.com/dashboard', '//example.com/dashboard', 'javascript:alert(1)',
    '/api/bank', '/dashboard/money-hub', '/dashboard/settings/spaces', '/dashboard/%73pending']) {
    assert.equal(notificationDestination(link, origin), null, link);
  }
  const rows = [{ id: 'one', read_at: '2026-01-01' }, { id: 'two', read_at: null }, { id: 'three', read_at: null }];
  const marked = markRows(rows, 'two');
  assert.equal(marked[0].read_at, '2026-01-01');
  assert.ok(marked[1].read_at);
  assert.equal(marked[2].read_at, null);
  assert.ok(markRows(rows).every(row => row.read_at));
});

test('active dashboard routes do not link to retired services or query removed data sources', () => {
  for (const root of ['src/app/dashboard', 'src/components/dashboard']) {
    for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
      if (!/\.tsx?$/.test(file) || isRetiredPage('/dashboard/' + file)) continue;
      const source = readFileSync(root + '/' + file, 'utf8');
      assert.doesNotMatch(source, /\byapily\b|money[ _-]?hub|connectBank|bank_connections|bank_transactions|get_subscription_total|open banking/i, file);
      for (const [path] of source.matchAll(/\/(?:api|dashboard)\/[a-z0-9_/-]+/gi)) {
        assert.ok(!isRetiredPage(path) && !isRetiredApi(path), file + ' links to ' + path);
      }
    }
  }
});

test('scanned billing frequencies prefill a valid review form without inflating weekly charges', () => {
  assert.deepEqual(suggestedBill('120', 'Annual'), { billing_cycle: 'yearly', amount: '120' });
  assert.deepEqual(suggestedBill('3', 'weekly'), { billing_cycle: 'monthly', amount: '13.00' });
  assert.deepEqual(suggestedBill('6', 'fortnightly'), { billing_cycle: 'monthly', amount: '13.00' });
  assert.deepEqual(suggestedBill(null, null), { billing_cycle: 'monthly', amount: '' });
});

test('reviewing an overcharge opens a dispute draft and response notifications avoid duplicate drafts', () => {
  assert.equal(reviewOpportunity({ id: 'a', type: 'overcharge', provider: 'A & B', title: 'Unexpected fee' }),
    '/dashboard/disputes?new=1&type=complaint&company=A+%26+B&issue=Unexpected+fee');
  assert.equal(reviewOpportunity({ id: 'b', type: 'dispute_response', suggestedAction: 'dispute' }), '/dashboard/disputes');
});
