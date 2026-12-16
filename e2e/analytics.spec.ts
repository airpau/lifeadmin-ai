import { test, expect } from '@playwright/test';

type Event = { event: string; distinct_id: string; properties: Record<string, string> };

test('public journeys measure one view per page and stop when analytics is withdrawn', async ({ page }) => {
  const events: Event[] = [];
  const vendorRequests: string[] = [];
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1') {
      if (/googletagmanager|facebook|dwin1/.test(url.hostname)) vendorRequests.push(url.href);
      return route.abort();
    }
    if (url.pathname !== '/api/analytics') return route.continue();
    events.push(route.request().postDataJSON());
    return route.fulfill({ status: 204 });
  });
  const views = () => events.filter(e => e.event === '$pageview').map(e => e.properties.$pathname);
  const actions = () => events.filter(e => e.event === 'product_interaction').map(e => e.properties.action);
  await page.goto('/?utm_source=secret&gclid=secret&awc=secret');
  await page.getByRole('button', { name: 'Manage Preferences' }).click();
  expect(events).toEqual([]);
  expect(vendorRequests).toEqual([]);
  expect((await page.context().cookies()).some(c => /^(awc|pb_gclid|pb_utm_source)$/.test(c.name))).toBe(false);
  const prefs = page.getByRole('dialog', { name: 'Cookie preferences' });
  await prefs.getByLabel(/Analytics/).check();
  await prefs.getByText('Save Preferences').click();
  await expect.poll(views).toEqual(['/']);
  await page.getByRole('button', { name: 'Energy', exact: true }).click();
  await page.getByRole('button', { name: 'Energy', exact: true }).click();
  await page.locator('[data-track=hero] a[href="#pocket-agent"]').click();
  await expect.poll(actions).toEqual(['sample_changed', 'section_opened']);
  await page.locator('[data-track=pocket] a[href="/pocket-agent"]').click();
  await expect.poll(views).toEqual(['/', '/pocket-agent']);
  const ctas = events.filter(e => e.event === 'cta_clicked');
  expect(ctas.map(e => [e.properties.placement, e.properties.destination])).toEqual([['pocket', '/pocket-agent']]);
  await page.locator('input[type=radio][data-action=sample_changed]:not(:checked)').first().evaluate(node => (node as HTMLInputElement).click());
  await expect.poll(actions).toEqual(['sample_changed', 'section_opened', 'sample_changed']);
  expect(new Set(events.map(e => e.distinct_id)).size).toBe(1);
  expect(JSON.stringify([events, vendorRequests])).not.toMatch(/secret|facebook|dwin1/);
  const consent = async (analytics: boolean) => page.evaluate(value => {
    document.cookie = 'pb_consent=' + encodeURIComponent(JSON.stringify({ analytics: value })) + ';path=/';
    window.dispatchEvent(new Event('consent-updated'));
  }, analytics);
  await consent(false);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('pb_browser_id'))).toBeNull();
  await expect(page.locator('iframe[title="Page analytics"]')).toHaveCount(0);
  const count = events.length;
  await page.getByRole('navigation').getByRole('link', { name: 'Pricing' }).click();
  await expect(page).toHaveURL(/\/pricing$/);
  expect(events).toHaveLength(count);
  await consent(true);
  await consent(true);
  await expect.poll(views).toEqual(['/', '/pocket-agent', '/pricing']);
  expect(events.at(-1)?.distinct_id).not.toBe(events[0].distinct_id);
});

test('first-visit campaign attribution requires marketing consent and clears on withdrawal', async ({ page }) => {
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.hostname !== '127.0.0.1' || url.pathname === '/api/analytics' ? route.abort() : route.continue();
  });
  const campaign = async () => (await page.context().cookies())
    .filter(cookie => ['pb_utm_source', 'awc'].includes(cookie.name)).map(cookie => cookie.name).sort();
  await page.goto('/?utm_source=sample&awc=example&private=ignored');
  expect(await campaign()).toEqual([]);
  await page.getByRole('button', { name: 'Manage Preferences' }).click();
  const prefs = page.getByRole('dialog', { name: 'Cookie preferences' });
  const request = page.waitForRequest('**/api/analytics/attribution');
  await prefs.getByLabel(/Marketing/).check();
  await prefs.getByText('Save Preferences').click();
  expect((await request).postData()).not.toContain('private');
  await expect.poll(campaign).toEqual(['awc', 'pb_utm_source']);
  expect(await page.evaluate(() => localStorage.getItem('pb_browser_id'))).toBeNull();
  await page.getByRole('button', { name: 'Cookie Settings' }).click();
  await prefs.getByLabel(/Marketing/).uncheck();
  await prefs.getByText('Save Preferences').click();
  await expect.poll(campaign).toEqual([]);
});
