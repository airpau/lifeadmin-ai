import { expect, test, type Page } from '@playwright/test';

const email = 'member@example.test';

test.beforeEach(async ({ page }) => {
  // These tests never need an account, a message provider or external assets.
  await page.addInitScript(() => {
    document.cookie = 'pb_consent=' + encodeURIComponent(JSON.stringify({ analytics: false, marketing: false, functional: false })) + ';path=/';
  });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.pathname.startsWith('/auth/v1/')) {
      return route.abort();
    }
    return route.fallback();
  });
});

test('callback errors are visible and magic-link users can switch back to password', async ({ page }) => {
  let createdAccount: boolean | undefined;
  await page.route('**/auth/v1/otp**', route => {
    createdAccount = route.request().postDataJSON().create_user;
    return route.fulfill({ json: {} });
  });
  await page.goto('/auth/callback?error=expired&next=/dashboard/profile');
  await expect(page.getByRole('main').getByRole('alert')).toContainText('verify your sign-in');
  await expect(page.getByRole('link', { name: 'Sign up' })).toHaveAttribute('href', '/auth/signup?redirect=%2Fdashboard%2Fprofile');
  await page.getByRole('button', { name: 'Magic Link', exact: true }).click();
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Send magic link' }).click();
  await expect(page.getByRole('status')).toContainText(email);
  expect(createdAccount).toBe(false);
  await page.getByRole('button', { name: 'Back to sign in' }).click();
  await expect(page.getByLabel('Email address')).toHaveValue(email);
  await page.getByRole('button', { name: 'Show password' }).click();
  await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('type', 'text');
});

test('expired reset link allows a fresh request with a working return route', async ({ page }) => {
  let redirect: string | null = null;
  await page.route('**/auth/v1/recover**', route => {
    redirect = new URL(route.request().url()).searchParams.get('redirect_to');
    return route.fulfill({ json: {} });
  });
  await page.goto('/auth/update-password?error=expired');
  await expect(page.getByRole('main').getByRole('alert')).toContainText('expired');
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByRole('status')).toContainText(email);
  expect(redirect).toBe(new URL('/auth/update-password', page.url()).href);
  await page.getByRole('button', { name: 'Try a different email' }).click();
  await expect(page.getByLabel('Email address')).toBeEditable();
  await page.goto('/auth/update-password');
  await expect(page.getByRole('link', { name: 'Request a new reset link' })).toBeVisible();
  await expect(page.getByLabel('New password', { exact: true })).toHaveCount(0);
});

test('signup handles missing consent and preserves deep links through email confirmation', async ({ page }) => {
  let redirect: string | null = null;
  await page.route('**/auth/v1/signup**', route => {
    redirect = new URL(route.request().url()).searchParams.get('redirect_to');
    return route.fulfill({ json: { id: 'synthetic', email } });
  });
  await page.goto('/auth/signup?redirect=%2Fdashboard%2Fcomplaints%3Fnew%3D1');
  await page.getByRole('button', { name: 'Continue with Apple' }).click();
  await expect(page.getByLabel(/I agree to/)).toBeFocused();
  await page.getByLabel(/I agree to/).check();
  await page.getByLabel('First name').fill('Sample');
  await page.getByLabel('Last name').fill('Member');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('Sample123');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('status')).toContainText('confirmation link');
  expect(new URL(redirect!).searchParams.get('next')).toBe('/dashboard/complaints?new=1&signup=1');
});

// Set the synthetic session in the browser after navigation starts. The
// server uses dummy env and the browser's auth calls are intercepted.
async function mockSession(page: Page) {
  const user = { id: 'test-user', email, user_metadata: { terms_accepted_at: '2026-01-01' } };
  const session = { access_token: 'fixture', refresh_token: 'fixture', expires_at: Math.floor(Date.now() / 1000) + 3600, user };
  const storageKey = 'sb-127-auth-token'; // Local Supabase fixture in playwright.config.ts
  await page.addInitScript(({ key, value }) => {
    document.cookie = key + '=' + value + ';path=/';
  }, { key: storageKey, value: 'base64-' + Buffer.from(JSON.stringify(session)).toString('base64url') });
  await page.route('**/auth/v1/user**', route => route.fulfill({ json: user }));
}

test('confirmed account can correct a mismatch and save a new password', async ({ page }) => {
  await mockSession(page);
  await page.goto('/auth/update-password');
  await page.getByLabel('New password', { exact: true }).fill('Sample123');
  await page.getByLabel('Confirm new password').fill('Mismatch1');
  await page.getByRole('button', { name: 'Save new password' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('don’t match');
  await page.getByLabel('Confirm new password').fill('Sample123');
  const update = page.waitForRequest(r => r.url().includes('/auth/v1/user') && r.method() === 'PUT');
  await page.getByRole('button', { name: 'Save new password' }).click();
  await expect(page.getByRole('heading', { name: 'Password updated' })).toBeVisible();
  expect((await update).postDataJSON().password).toBe('Sample123');
});

test('onboarding can return to Account, skip and go back without inventing an inbox connection', async ({ page }) => {
  await mockSession(page);
  await page.route('**/rest/v1/**', route => route.fulfill({ json: [] }));
  await page.goto('/onboarding');
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important }' });
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'How would you like to start?' })).toBeVisible();
  await expect(main.getByRole('link', { name: /Add a subscription/ })).toHaveAttribute('href', '/dashboard/subscriptions?new=1');
  await expect(main).not.toContainText(/bank|money hub|yapily/i);
  await expect(main.getByRole('link', { name: /Gmail/ })).toHaveAttribute('href', '/api/auth/google?from=onboarding');
  await page.getByRole('button', { name: '← Back' }).click();
  await expect(main.getByRole('heading', { name: /Your account is ready/ })).toBeVisible();
  await main.getByRole('button', { name: /get started/ }).click();
  await main.getByRole('button', { name: 'Skip for now' }).click();
  await expect(main.getByRole('heading', { name: 'You’re all set' })).toBeVisible();
  await page.getByRole('button', { name: '← Back' }).click();
  await expect(main.getByRole('heading', { name: 'How would you like to start?' })).toBeVisible();
});

test('onboarding resumes from a connected inbox and recovers from a failed read', async ({ page }) => {
  await mockSession(page);
  let failure = true;
  await page.route('**/rest/v1/**', route => {
    if (route.request().url().includes('email_connections')) {
      return failure
        ? route.fulfill({ status: 403, json: { message: 'Unavailable' } })
        : route.fulfill({ json: [{ last_scanned_at: null }] });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto('/onboarding');
  await expect(page.getByRole('heading', { name: /couldn’t check/ })).toBeVisible();
  failure = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: 'Your inbox is connected' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open the email scanner' })).toHaveAttribute('href', '/dashboard#email-scanner');
});
