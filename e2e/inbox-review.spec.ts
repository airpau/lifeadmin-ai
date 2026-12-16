import { expect, test, type BrowserContext } from '@playwright/test';

async function signIn(context: BrowserContext, baseURL?: string, analytics = false) {
  const user = {
    id: 'fixture', email: 'member@example.test',
    user_metadata: { terms_accepted_at: '2026-01-01', welcome_sent_at: '2026-01-01', first_name: 'Emma' },
  };
  const session = { access_token: 'fixture', refresh_token: 'fixture', expires_at: Math.floor(Date.now() / 1000) + 3600, user };
  await context.addCookies([
    { url: baseURL!, name: 'sb-127-auth-token', value: 'base64-' + Buffer.from(JSON.stringify(session)).toString('base64url') },
    { url: baseURL!, name: 'pb_consent', value: encodeURIComponent(JSON.stringify({ analytics, marketing: false, functional: false })) },
  ]);
  return user;
}

test('a mobile member can review a mixed scan, paginate and recover from a failed dismissal', async ({ page, context, baseURL }) => {
  const user = await signIn(context, baseURL);
  const accounts = ['imap', 'outlook'].map((provider_type, i) => ({
    id: String(i), provider_type, email_address: 'inbox' + i + '@example.test', status: 'active', last_scanned_at: null,
  }));
  const findings = Array.from({ length: 31 }, (_, i) => ({
    id: 'item-' + i, title: 'Example renewal ' + i, finding_type: 'subscription', provider: 'Example ' + i,
    amount: 12.95, payment_frequency: 'monthly', due_date: '2027-03-01', description: 'Price on latest invoice',
  }));
  let scans = 0;
  let dismissals = 0;
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const request = route.request();
    const { hostname, pathname, searchParams } = new URL(request.url());
    if (hostname !== '127.0.0.1') return route.abort();
    if (pathname === '/auth/v1/user') return route.fulfill({ json: user });
    if (pathname === '/rest/v1/profiles') return route.fulfill({ json: { first_name: 'Emma', subscription_tier: 'pro' } });
    if (pathname === '/rest/v1/email_connections') return route.fulfill({ json: accounts });
    if (pathname === '/rest/v1/email_scan_findings' && scans) {
      const offset = Number(searchParams.get('offset') ?? 0);
      const rows = findings.slice(offset, offset + 30);
      return route.fulfill({ json: rows, headers: { 'access-control-expose-headers': 'content-range', 'content-range': offset + '-' + (offset + rows.length - 1) + '/' + findings.length } });
    }
    if (pathname.startsWith('/rest/')) return route.fulfill({ json: [], headers: { 'content-range': '*/0' } });
    if (!pathname.startsWith('/api/')) return route.continue();
    if (pathname === '/api/subscriptions/scan-all' && request.method() === 'POST') {
      scans++;
      return route.fulfill({ json: { partial: true, summary: [
        { status: 'scanned', count: 32, billsAdded: 1, provider_email: accounts[0].email_address },
        { status: 'needs_reauth', error: 'Reconnect', provider_email: accounts[1].email_address },
      ] } });
    }
    if (pathname === '/api/email-scan-findings/item-0/action' && request.postDataJSON()?.action === 'dismissed') {
      return route.fulfill({ status: ++dismissals === 1 ? 503 : 200, json: { ok: dismissals === 2 } });
    }
    return route.fulfill({ json: { subscriptions: [], alerts: [], disputes: [], notifications: [], count: 0 } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/dashboard#email-scanner');
  const inbox = page.locator('#email-scanner');
  await expect(inbox).toContainText('2 connected');
  expect(scans).toBe(0);
  await inbox.getByRole('button', { name: 'Scan now' }).click();
  await expect(inbox).toContainText('Scanned 1 of 2 inboxes in full. Added 1 bill to your tracker. 31 items waiting for review.');
  await expect(inbox).toContainText('inbox1@example.test');
  const link = inbox.getByRole('link', { name: 'Review Example renewal 0', exact: true });
  await expect(link).toHaveAttribute('href', /next_billing_date=2027-03-01&findingId=item-0/);
  await inbox.getByText('Why this was flagged').first().click();
  await expect(inbox.getByText('Price on latest invoice').first()).toBeVisible();
  await expect(inbox.locator('li')).toHaveCount(3);
  for (let i = 0; i < 4; i++) await inbox.getByRole('button', { name: 'Show more findings' }).click();
  await expect(inbox.locator('li')).toHaveCount(31);
  await expect(inbox.getByText('Example renewal 30', { exact: true })).toBeVisible();
  const dismiss = inbox.getByRole('button', { name: 'Dismiss Example renewal 0', exact: true });
  await dismiss.click();
  await expect(page.getByText(/Couldn’t dismiss this finding/)).toBeVisible();
  await expect(link).toBeVisible();
  await dismiss.click();
  await expect(link).toBeHidden();
  await expect(inbox.locator('li')).toHaveCount(30);
  expect(scans).toBe(1);
  expect(await inbox.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBeTruthy();
  expect(errors).toEqual([]);
});

test('consenting on the first guide records it once, strips parameters and links to the matching check', async ({ page }) => {
  const events: { event: string; distinct_id: string; properties: { $pathname: string } }[] = [];
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1') return route.abort();
    if (url.pathname !== '/api/analytics') return route.continue();
    events.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto('/blog/online-shopping-rights-uk?email=private%40example.test#private');
  await page.getByRole('button', { name: 'Manage Preferences' }).click();
  const prefs = page.getByRole('dialog', { name: 'Cookie preferences' });
  expect(events).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('pb_browser_id'))).toBeNull();
  await prefs.getByLabel(/Analytics/).check();
  await prefs.getByText('Save Preferences').click();
  await expect.poll(() => events.length).toBe(1);
  expect(events[0].properties.$pathname).toBe('/blog/online-shopping-rights-uk');
  await page.evaluate(() => window.dispatchEvent(new Event('consent-updated')));
  const action = page.locator('.post-cta').getByRole('link', { name: 'Check my refund options' });
  await action.click();
  await expect(page.getByRole('heading', { name: 'Faulty goods or refund refused', exact: true })).toBeVisible();
  await expect.poll(() => events.filter(e => e.event === '$pageview').length).toBe(2);
  expect(events.map(e => e.event)).toContain('guide_action_opened');
  expect(JSON.stringify(events)).not.toContain('private');
  expect(new Set(events.map(e => e.distinct_id)).size).toBe(1);
  await page.evaluate(() => {
    document.cookie = 'pb_consent=' + encodeURIComponent(JSON.stringify({ analytics: false })) + ';path=/';
    window.dispatchEvent(new Event('consent-updated'));
  });
  await expect.poll(() => page.evaluate(() => localStorage.getItem('pb_browser_id'))).toBeNull();
  for (const [slug, href] of [['cancel-gym-membership-guide', 'gym_membership'], ['water-bill-too-high', 'complaint']]) {
    await page.goto('/blog/' + slug);
    await expect(page.locator('.post-cta a').first()).toHaveAttribute('href', '/check?category=' + href);
  }
  expect(events.filter(e => e.event === '$pageview')).toHaveLength(2);
});

test('Pocket Agent filters saved renewals, downloads a reminder and lets the member retry saving one preference', async ({ page, baseURL, context }) => {
  const user = await signIn(context, baseURL, true);
  await page.setViewportSize({ width: 390, height: 844 });
  const saved: { events: { event: string; email: boolean }[] }[] = [];
  const unexpected: string[] = [];
  const mutes: (string | null)[] = [];
  const events: { event: string }[] = [];
  let setupStarted = false;
  await page.route('**/*', route => {
    const request = route.request();
    const { hostname, pathname } = new URL(request.url());
    if (hostname !== '127.0.0.1') return route.abort();
    if (pathname === '/auth/v1/user') return route.fulfill({ json: user });
    if (pathname === '/rest/v1/profiles') return route.fulfill({ json: { first_name: 'Emma', subscription_tier: 'pro' } });
    if (pathname.startsWith('/rest/')) return route.fulfill({ json: [] });
    if (!pathname.startsWith('/api/')) return route.continue();
    if (pathname === '/api/analytics') {
      events.push(request.postDataJSON());
      return route.fulfill({ json: { ok: true } });
    }
    if (pathname === '/api/pocket-agent/brief') return route.fulfill({ json: {
      asOf: '2027-01-01T12:00:00Z', pendingFindings: 2, review: 1,
      inboxes: { connected: 1, needsAttention: 1, neverScanned: 0, lastScan: '2027-01-01T10:15:00Z' },
      renewals: [
        { id: 'early', provider: 'Example Gym', days: 0, date: '2027-01-01', amount: 14.99, currency: 'GBP', fromEmail: true },
        { id: 'late', provider: 'Example Mobile', days: 7, date: '2027-01-08', amount: 5, currency: 'GBP', fromEmail: false },
      ],
    } });
    if (pathname === '/api/telegram/link-code') return route.fulfill({ json: {
      linked: !setupStarted, session: { linked_at: '2027-01-01', last_message_at: null, telegram_username: null },
    } });
    if (pathname === '/api/whatsapp/link-code') {
      if (request.method() === 'POST') setupStarted = true;
      return route.fulfill({ json: {
        linked: false, canUse: true, senderPhone: '',
        pendingCode: setupStarted ? { code: 'ABC234', expires_at: new Date(Date.now() + 600_000).toISOString() } : null,
      } });
    }
    if (pathname === '/api/notification-preferences') {
      if (request.method() === 'PATCH') {
        mutes.push(request.postDataJSON().alerts_paused_until);
        return route.fulfill({ json: request.postDataJSON() });
      }
      if (request.method() === 'PUT') {
        saved.push(request.postDataJSON());
        return saved.length === 1 ? route.fulfill({ status: 503, json: { error: 'Example save error' } }) : route.fulfill({ json: { ok: true } });
      }
      return route.fulfill({ json: {
        tier: 'pro', pocketAgentChannel: 'none', timezone: 'Europe/London', quiet_hours_start: null, quiet_hours_end: null,
        digest_frequency: null, newsletter_opted_in: false, whatsappMarketingConsent: false,
        events: [{ event: 'renewal_reminder', label: 'Renewal reminder', group: 'reminders', description: 'A bill is due.',
          allowedChannels: ['email'], proOnly: false, critical: false, channels: { email: true, telegram: false, push: false, whatsapp: false } }],
      } });
    }
    if (/scan-all|send-message|send-alert/.test(pathname)) unexpected.push(pathname);
    return route.fulfill({ json: { linked: false, canUse: true, count: 0, notifications: [], alerts: [], senderPhone: '' } });
  });
  await page.goto('/dashboard/pocket-agent');
  const briefing = page.getByRole('region', { name: 'Your briefing' });
  await expect(briefing.getByText('Example Gym', { exact: false }).first()).toBeVisible();
  await expect(briefing).not.toContainText('Example Mobile');
  await expect(briefing.getByRole('link', { name: 'Review 2 email findings' })).toHaveAttribute('href', '/dashboard#email-scanner');
  await briefing.getByRole('button', { name: '7 days' }).click();
  await briefing.getByRole('button', { name: '30 days' }).click();
  await expect(briefing).toContainText('Example Mobile');
  await expect(briefing).toContainText('£19.99');
  const download = page.waitForEvent('download');
  await briefing.getByRole('button', { name: 'Download calendar reminder for Example Gym' }).click();
  expect((await download).suggestedFilename()).toMatch(/\.ics$/);
  await page.getByRole('button', { name: /^Until / }).first().click();
  await expect(page.getByText(/Chat reminders muted until/)).toBeVisible();
  await page.getByRole('button', { name: 'Remove mute' }).click();
  await expect(page.getByText('Mute proactive chat reminders')).toBeVisible();
  expect(mutes).toEqual([expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), null]);
  await page.getByRole('button', { name: /^WhatsApp/ }).click();
  await page.getByRole('button', { name: 'Generate link code' }).click();
  await expect(page.getByText('LINK ABC234', { exact: true })).toBeVisible();
  await briefing.getByRole('link', { name: 'Alert preferences' }).click();
  const setting = page.getByLabel('Renewal reminder via email');
  await expect(setting).toBeChecked();
  await setting.uncheck();
  const save = page.getByRole('button', { name: 'Save preferences' });
  await save.click();
  await expect(page.getByText('Example save error')).toBeVisible();
  await expect(setting).not.toBeChecked();
  await save.click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  expect(saved).toHaveLength(2);
  expect(saved[0].events).toEqual([expect.objectContaining({ event: 'renewal_reminder', email: false })]);
  expect(saved[1]).toEqual(saved[0]);
  const expected = [
    'alert_preferences_saved', 'calendar_reminder_download_started',
    'pocket_briefing_period_changed', 'pocket_chat_setup_started',
  ];
  await expect.poll(() => events.map(e => e.event).filter(event => expected.includes(event)).sort()).toEqual(expected);
  expect(JSON.stringify(events)).not.toMatch(/Example Gym|Example Mobile|14\.99|ABC234|member@example|2027-01-01/);
  expect(unexpected).toEqual([]);
});

test('Contract Vault recovers, counts a linked file once and separates annual and unconfirmed charges', async ({ page, baseURL, context }) => {
  const user = await signIn(context, baseURL);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format();
  const bill = { id: 'annual', provider_name: 'Example Cover', billing_cycle: 'yearly', amount: 120, contract_end_date: today, status: 'active' };
  let fail = true;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/*', route => {
    const { hostname, pathname } = new URL(route.request().url());
    if (hostname !== '127.0.0.1') return route.abort();
    if (pathname === '/auth/v1/user') return route.fulfill({ json: user });
    if (pathname === '/rest/v1/profiles') return route.fulfill({ json: { first_name: 'Emma', subscription_tier: 'pro' } });
    if (pathname === '/rest/v1/subscriptions') return route.fulfill({ json: [bill, { ...bill, id: 'pending', needs_review: true }] });
    if (pathname.startsWith('/rest/')) return route.fulfill({ json: [] });
    if (pathname === '/api/contracts') return fail
      ? route.fulfill({ status: 503, json: {} })
      : route.fulfill({ json: [{ id: 'upload', provider_name: 'Example Cover', file_name: 'Cover.pdf', subscription_id: bill.id, contract_end_date: today }] });
    if (pathname.startsWith('/api/')) return route.fulfill({ json: { count: 0, notifications: [], alerts: [] } });
    return route.continue();
  });
  await page.goto('/dashboard/contract-vault');
  await expect(page.getByText(/couldn’t load your contracts/)).toBeVisible();
  fail = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Contracts tracked').locator('..').locator('.k-val')).toHaveText('1');
  await expect(page.getByText('Ending in 30 days').locator('..').locator('.k-val')).toHaveText('1');
  await expect(page.getByText('Monthly equivalent').locator('..')).toContainText('£10.00');
  const card = page.getByRole('link', { name: /Example Cover/ });
  await expect(card).toHaveAttribute('href', '/dashboard/subscriptions?focus=annual');
  await expect(card).toContainText('Ends today');
});
