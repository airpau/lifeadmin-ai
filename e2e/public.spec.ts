import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.beforeEach(async ({ page }) => {
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.pathname === '/api/analytics') return route.abort();
    return route.fallback();
  });
});

test('mobile visitor can choose cookies, navigate, select a sample bill and change category', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Manage Preferences' }).click();
  const prefs = page.getByRole('dialog', { name: 'Cookie preferences' });
  await prefs.getByLabel(/Functional/).check();
  await prefs.getByText('Save Preferences').click();
  await expect(prefs).not.toBeVisible();
  const consent = (await page.context().cookies()).find(c => c.name === 'pb_consent');
  expect(JSON.parse(decodeURIComponent(consent!.value))).toMatchObject({ functional: true, analytics: false, marketing: false });
  await page.getByLabel('Open menu').click();
  const menu = page.getByRole('dialog', { name: 'Site navigation' });
  await expect(menu.getByText('Pricing')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(page.getByLabel('Open menu')).toBeFocused();
  await expect(page.getByLabel('Open chat')).toBeHidden();
  await page.route('**/api/stripe/sync', route => route.fulfill({ json: { tier: 'free' } }));
  await page.getByLabel('Open menu').click();
  await menu.getByRole('button', { name: 'Chat with support' }).click();
  await expect(page.getByLabel('Message to support')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Message to support')).toBeHidden();
  await page.getByRole('button', { name: 'Energy', exact: true }).click();
  await expect(page.getByText('£119.00')).toBeVisible();
  await page.getByRole('link', { name: /Check my energy case/ }).click();
  await expect(page.getByRole('heading', { name: 'Energy bill', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Change category' }).click();
  await page.getByRole('button', { name: /Broadband/ }).click();
  await expect(page.getByLabel('Describe the problem')).toBeVisible();
  await expect(page.locator('#cookie-notice')).toHaveCount(0);
  await page.getByLabel('Open menu').click();
  await menu.getByText('Pricing').click();
  await expect(page).toHaveURL(/\/pricing$/);
  await expect(menu).toBeHidden();
});

test('case check recovers from downtime, shows the letter immediately and keeps text off the URL', async ({ page }) => {
  let attempt = 0;
  const details = 'This is private information about my bill';
  await page.route('**/api/check', route => {
    if (attempt++ === 0) return route.fulfill({ status: 502, body: 'Unavailable' });
    return route.fulfill({ json: {
      category: { label: 'Broadband', regulator: 'Example', ombudsman: 'Example', ombudsmanUrl: 'https://example.org/' },
      strength: { score: 36, band: 'low', bandLabel: 'More information needed', signals: [], improvements: [] },
      sourcing: { droppedNonAuthority: 0 }, nextSteps: [], citations: [], letter: 'Dear provider, ' + details,
    } });
  });
  await page.goto('/check?category=broadband_complaint');
  await page.getByRole('button', { name: 'Reject All' }).click();
  const submit = page.getByRole('button', { name: /Check my case/ });
  await expect(submit).toBeDisabled();
  await page.getByLabel('Describe the problem').fill(details);
  await page.getByLabel('Account or reference number').fill('example-123');
  await page.getByLabel('How much is in dispute?').fill('£3,2');
  await submit.click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('positive amount');
  await page.getByLabel('How much is in dispute?').fill('£32.01');
  await submit.click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('try again');
  await expect(page.getByLabel('Describe the problem')).toHaveValue(details);
  await submit.click();
  await page.getByRole('button', { name: /Draft my letter/ }).click();
  await expect(page.getByText('Dear provider, ' + details)).toBeVisible();
  await page.getByRole('link', { name: /Create an account to continue/ }).click();
  await expect(page).toHaveURL(/auth\/signup/);
  expect(decodeURIComponent(page.url())).not.toMatch(/private|example-123|32.01/);
  const draft = await page.evaluate(() => sessionStorage.getItem('pb_case_draft'));
  expect(JSON.parse(draft!)).toMatchObject({ type: 'broadband_complaint', issue: details, amount: '32.01' });
  expect(draft).not.toContain('example-123');
});

test('pricing presents monthly and yearly amounts without offering discontinued services', async ({ page }) => {
  await page.goto('/pricing');
  await page.getByRole('button', { name: 'Reject All' }).click();
  const yearly = page.getByRole('radio', { name: /Yearly/ });
  await yearly.click();
  await expect(yearly).toBeChecked();
  await expect(page.locator('.pricing-grid').first()).toContainText('£44.99');
  await page.getByRole('radio', { name: 'Monthly' }).click();
  await expect(page.locator('.pricing-grid').first()).toContainText('£4.99');
  await expect(page.locator('body')).not.toContainText(/Yapily|Money Hub|bank sync|Open Banking|2 years/i);
});

for (const route of ['/', '/check', '/pricing', '/how-it-works']) {
  test('accessible public page on a small screen ' + route, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(route);
    await page.getByRole('button', { name: 'Reject All' }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await expect(page.locator('body')).not.toContainText(/Yapily|Money Hub|bank sync|Open Banking|bank account|connect your bank/i);
    const scan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(scan.violations.map(v => [v.id, ...v.nodes.slice(0, 3).map(n => n.target)])).toEqual([]);
  });
}
