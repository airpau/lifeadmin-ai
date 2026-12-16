import { cookies, headers } from 'next/headers';
import { after } from 'next/server';
import { readConsent } from '@/lib/consent';
import { dimensions, isBrowserId } from '@/lib/analytics/browser-events';

export const POSTHOG_HOST = process.env.POSTHOG_HOST || 'https://eu.i.posthog.com';
// The blank key explicitly disables capture, including in browser tests.
export const POSTHOG_KEY =
  process.env.POSTHOG_API_KEY?.trim() ??
  'phc_GNRV5alJCSp3SMcZzo4BgdTy0HcbttVIH4hakfBjv97';

const events = new Set([
  'user_signed_up', 'lead_captured', 'letter_generated', 'dispute_created', 'dispute_submitted',
  'dispute_outcome_recorded', 'escalation_pack_generated', 'escalation_pack_checkout_started',
  'public_case_check', 'mcp_token_generated', 'mcp_token_revoked',
]);

// Keep personal fields out of event payloads even if a caller passes them.
// Other than the consented signup funnel, these are standalone event counts.
export function serverEvent(event: string, rawConsent?: string, browser?: string | null, properties: Record<string, unknown> = {}) {
  if (!events.has(event) || !readConsent(rawConsent)?.analytics) return null;
  return {
    event,
    properties: {
      ...dimensions({ tier: properties.tier ?? properties.intended_tier, method: properties.signup_method,
        interval: properties.intended_billing_interval, source: properties.source }),
      distinct_id: event === 'user_signed_up' && isBrowserId(browser) ? browser : crypto.randomUUID(),
      $lib: 'paybacker-server', $process_person_profile: false, $geoip_disable: true,
    },
  };
}

// Only a request with current consent can authorise a user event. No account
// ids, supplier names, emails or monetary amounts are forwarded to PostHog.
export function captureServer(event: string, _legacyId: string, properties: Record<string, unknown> = {}): void {
  if (!POSTHOG_KEY || !events.has(event)) return;
  try {
    after(async () => {
      try {
        const prefs = (await cookies()).get('pb_consent')?.value;
        const browser = event === 'user_signed_up' ? (await headers()).get('x-pb-browser') : null;
        const payload = serverEvent(event, prefs, browser, properties);
        if (!payload) return;
        await fetch(POSTHOG_HOST + '/capture/', {
          method: 'POST', signal: AbortSignal.timeout(4000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ api_key: POSTHOG_KEY, ...payload }),
        });
      } catch { /* Analytics must not interrupt the action. */ }
    });
  } catch { /* No route-handler request context. */ }
}
