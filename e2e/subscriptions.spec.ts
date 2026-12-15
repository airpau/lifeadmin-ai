import { expect, test } from '@playwright/test';

const user = {
  id: 'fixture', email: 'member@example.test',
  user_metadata: { terms_accepted_at: '2026-01-01', welcome_sent_at: '2026-01-01', first_name: 'Emma' },
};

test('a member can review an email suggestion, correct it, export a reminder and retry a confirmation', async ({ page, context, baseURL }) => {
  const session = { access_token: 'fixture', refresh_token: 'fixture', expires_at: Math.floor(Date.now() / 1000) + 3600, user };
  await context.addCookies([
    { url: baseURL!, name: 'sb-127-auth-token', value: 'base64-' + Buffer.from(JSON.stringify(session)).toString('base64url') },
    { url: baseURL!, name: 'pb_consent', value: encodeURIComponent(JSON.stringify({ analytics: false, marketing: false, functional: false })) },
  ]);

  const due = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
  const proposal = { id: 'finding-1', provider: 'Example Reader', amount: 70, frequency: 'yearly', dueDate: due, contractEndDate: '' };
  const subscriptions: Record<string, unknown>[] = [];
  const errors: string[] = [];
  const writes: unknown[] = [];
  const analytics: string[] = [];
  let scans = 0;
  let confirmations = 0;
  let reviewed = false;
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const request = route.request();
    const { hostname, pathname } = new URL(request.url());
    if (hostname !== '127.0.0.1') return route.abort();
    if (pathname === '/auth/v1/user') return route.fulfill({ json: user });
    if (pathname === '/rest/v1/profiles') return route.fulfill({ json: { first_name: 'Emma', subscription_tier: 'pro' } });
    if (pathname === '/rest/v1/subscriptions') return route.fulfill({ json: subscriptions });
    if (pathname.startsWith('/rest/')) return route.fulfill({ json: [], headers: { 'content-range': '*/0' } });
    if (!pathname.startsWith('/api/')) return route.continue();
    if (pathname === '/api/analytics') analytics.push(request.postData() ?? '');
    if (pathname === '/api/contract-alerts') return route.fulfill({ json: [] });
    if (pathname === '/api/subscriptions/inbox-review') return route.fulfill({ json: {
      accounts: [{ id: 'one', email_address: user.email, provider_type: 'gmail', status: 'active', last_scanned_at: '2026-10-08T11:00:00Z' }],
      proposals: reviewed ? [] : [proposal],
    } });
    if (pathname === '/api/subscriptions/scan-all') {
      scans++;
      if (scans === 1) return route.fulfill({ status: 401, json: {
        summary: [{ provider_email: user.email, status: 'needs_reauth', count: 0 }],
      } });
      if (scans === 2) return route.fulfill({ status: 401, json: { summary: [] } });
      return route.fulfill({ json: {
        partial: true, summary: [{ provider_email: user.email, status: 'partial', count: 1 }],
      } });
    }
    if (pathname === '/api/subscriptions') {
      if (request.method() === 'POST') {
        writes.push(request.postDataJSON());
        const bill = { ...request.postDataJSON(), id: 'reader', status: 'active' };
        subscriptions.push(bill);
        return route.fulfill({ status: 201, json: bill });
      }
      return route.fulfill({ json: subscriptions });
    }
    if (pathname === '/api/email-scan-findings/finding-1/action') {
      writes.push(request.postDataJSON());
      reviewed = true;
      return route.fulfill({ json: { success: true } });
    }
    if (pathname === '/api/subscriptions/music' && request.method() === 'PATCH') {
      if (++confirmations === 1) return route.fulfill({ status: 503, json: {} });
      const bill = subscriptions.find(item => item.id === 'music')!;
      Object.assign(bill, request.postDataJSON());
      return route.fulfill({ json: bill });
    }
    return route.fulfill({ json: { subscriptions: [], alerts: [], disputes: [], notifications: [], count: 0 } });
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/dashboard/subscriptions?new=1&provider=Example+Reader&amount=70&billing_cycle=yearly&findingId=finding-1&next_billing_date=' + due);
  const form = page.getByRole('dialog', { name: 'Add subscription' });
  await expect(form.getByLabel('Next Billing Date')).toHaveValue(due);
  await expect(page).toHaveURL(/\/dashboard\/subscriptions$/);
  await page.keyboard.press('Escape');
  await expect(form).toBeHidden();
  await expect(page.getByText(/Last scanned/)).toBeVisible();
  await expect(page.getByText('Monthly total').locator('..')).toContainText('£0.00');
  expect(scans).toBe(0);
  expect(writes).toEqual([]);

  const scan = page.getByRole('button', { name: 'Scan inbox' });
  await scan.click();
  await expect(page.getByRole('link', { name: 'Reconnect inbox' })).toHaveAttribute('href', '/dashboard/profile?tab=accounts');
  await expect(page.getByText(/Sign in again to scan/)).toHaveCount(0);
  await scan.click();
  await expect(page.getByText(/Sign in again to scan/)).toBeVisible();
  await scan.click();
  await expect(page.getByText(/Partly scanned/)).toBeVisible();
  expect(scans).toBe(3);
  await page.getByRole('button', { name: 'Review & add' }).click();
  await expect(form.getByLabel('Next Billing Date')).toHaveValue(due);
  await expect(form.getByLabel('Billing Cycle')).toHaveValue('yearly');
  await form.getByLabel('Amount').fill('79.99');
  await form.getByRole('button', { name: 'Add subscription' }).click();
  await expect(form).toBeHidden();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes).toMatchObject([
    { amount: 79.99, source: 'email', billing_cycle: 'yearly', next_billing_date: due, create_only: true },
    { action: 'actioned', action_type: 'add_to_subscriptions' },
  ]);
  await expect(page.getByText('Monthly total').locator('..')).toContainText('£6.67');
  await expect(page.getByText('Yearly total').locator('..')).toContainText('£79.99');
  await page.getByRole('button', { name: 'Due soon', exact: true }).click();
  await expect(page).toHaveURL(/view=upcoming/);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Add to calendar' }).click();
  expect((await download).suggestedFilename()).toBe('bill-' + due + '.ics');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await page.getByRole('button', { name: 'Add manually' }).click();
  await form.getByLabel('Provider Name').fill('EXAMPLE-READER');
  await expect(form.getByRole('button', { name: 'Edit the saved bill' })).toBeVisible();
  await expect(form.getByRole('button', { name: 'Add subscription' })).toBeDisabled();
  await page.keyboard.press('Escape');
  expect(writes).toHaveLength(2);

  subscriptions.push({
    id: 'music', provider_name: 'Music', amount: 12, billing_cycle: 'monthly',
    status: 'active', source: 'email', needs_review: true, next_billing_date: due,
  });
  await page.goto('/dashboard/subscriptions?focus=reader');
  await expect(page.locator('#bill-reader')).toBeVisible();
  await expect(page.locator('#bill-music')).toHaveCount(0);
  await expect(page.getByText('Monthly total').locator('..')).toContainText('£6.67');
  await page.getByRole('button', { name: 'Needs review', exact: true }).click();
  const confirm = page.getByRole('button', { name: 'This Is Mine' });
  await confirm.click();
  await expect(page.getByText(/Couldn’t confirm/)).toBeVisible();
  await confirm.click();
  await expect(page.getByText(/All caught up/)).toBeVisible();
  expect(subscriptions[1].needs_review).toBe(false);
  await expect(page.getByText('Monthly total').locator('..')).toContainText('£18.67');
  expect(scans).toBe(3);
  expect(analytics).toEqual([]);
  expect(errors).toEqual([]);
});
