import { expect, test } from '@playwright/test';
import { isRetiredApi } from '../src/lib/retired-routes';

// Match the synthetic member returned by the server-side session fixture.
const user = {
  id: 'fixture', email: 'member@example.test',
  user_metadata: { terms_accepted_at: '2026-01-01', welcome_sent_at: '2026-01-01', first_name: 'Emma' },
};
test('a member with no connections can save a bill, retry a failed save and continue a private case', async ({ page, context, baseURL }) => {
  const session = { access_token: 'fixture', refresh_token: 'fixture', expires_at: Math.floor(Date.now() / 1000) + 3600, user };
  await context.addCookies([
    { url: baseURL!, name: 'sb-127-auth-token', value: 'base64-' + Buffer.from(JSON.stringify(session)).toString('base64url') },
    { url: baseURL!, name: 'pb_consent', value: encodeURIComponent(JSON.stringify({ analytics: false, marketing: false, functional: false })) },
  ]);
  const retired: string[] = [];
  const errors: string[] = [];
  const subscriptions: Record<string, unknown>[] = [];
  let attempts = 0;
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const request = route.request();
    const { hostname, pathname } = new URL(request.url());
    if (isRetiredApi(pathname) || /yapily|money-hub|bank_connections/.test(request.url())) retired.push(pathname);
    if (hostname !== '127.0.0.1') return route.abort();
    if (pathname === '/auth/v1/user') return route.fulfill({ json: user });
    if (pathname === '/rest/v1/profiles') return route.fulfill({ json: { first_name: 'Emma', subscription_tier: 'pro' } });
    if (pathname === '/rest/v1/subscriptions') return route.fulfill({ json: subscriptions });
    if (pathname.startsWith('/rest/')) return route.fulfill({ json: [], headers: { 'content-range': '*/0' } });
    if (!pathname.startsWith('/api/')) return route.continue();
    if (pathname === '/api/subscriptions') {
      if (request.method() === 'POST') {
        if (attempts++ === 0) return route.fulfill({ status: 503, json: {} });
        subscriptions.push({ ...request.postDataJSON(), id: 'subscription-one', status: 'active' });
        return route.fulfill({ status: 201, json: subscriptions[0] });
      }
      return route.fulfill({ json: subscriptions });
    }
    return route.fulfill({ json: { subscriptions: [], alerts: [], disputes: [], notifications: [], count: 0 } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/dashboard/subscriptions?new=1');
  const form = page.getByRole('dialog', { name: 'Add subscription' });
  await expect(form).toBeVisible();
  await form.getByLabel('Provider Name').fill('Example Broadband');
  await form.getByLabel('Amount').fill('240');
  await form.getByLabel('Billing Cycle').selectOption('yearly');
  const save = form.getByRole('button', { name: 'Add subscription' });
  await save.click();
  await expect(form.getByText(/could not be added/)).toBeVisible();
  await expect(form.getByLabel('Provider Name')).toHaveValue('Example Broadband');
  await save.click();
  await expect(form).toBeHidden();
  expect(subscriptions).toMatchObject([{ amount: 240, source: 'manual', billing_cycle: 'yearly' }]);
  await expect(page.locator('body')).toContainText('£20.00');
  await page.goto('/dashboard');
  await expect(page.locator('body')).toContainText('£20.00');
  await expect(page.locator('body')).not.toContainText(/Yapily|Money Hub|connect your bank|bank sync/i);
  await expect(page.locator('img:visible').first()).toHaveJSProperty('complete', true);
  expect(await page.locator('img:visible').first().evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: test.info().outputPath('dashboard-mobile.png') });
  await expect(page.getByLabel('Open chat')).toBeHidden();
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('button', { name: 'Chat with support' }).click();
  await expect(page.getByLabel('Message to support')).toBeFocused();
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1366, height: 875 });
  await page.screenshot({ path: test.info().outputPath('dashboard-desktop.png') });
  await page.evaluate(() => sessionStorage.setItem('pb_case_draft', JSON.stringify({
    type: 'broadband_complaint', issue: 'My example bill was too high', amount: '12', expires: Date.now() + 60_000,
  })));
  await page.goto('/dashboard/disputes?new=1&type=broadband_complaint&draft=1');
  await expect(page.getByPlaceholder(/Explain what went wrong/)).toHaveValue('My example bill was too high');
  expect(await page.evaluate(() => sessionStorage.getItem('pb_case_draft'))).toBeNull();
  expect(retired).toEqual([]);
  expect(errors).toEqual([]);
});
