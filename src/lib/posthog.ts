import { hasConsent } from '@/lib/consent';
import { browserEvents, eventProperties, isBrowserId, pagePath } from '@/lib/analytics/browser-events';

const storageKey = 'pb_browser_id';
let memoryId: string | undefined;

function browserId() {
  // Legacy pb_distinct_id may be a Supabase account id. Never reuse it.
  try {
    const saved = localStorage.getItem(storageKey);
    if (isBrowserId(saved)) return saved;
  } catch { /* Storage can be blocked. */ }
  memoryId ??= crypto.randomUUID();
  try { localStorage.setItem(storageKey, memoryId); } catch { /* Use an in-memory id. */ }
  return memoryId;
}

// Attach the same random id to the idempotent welcome request only.
// Never use an account identifier to join a confirmed signup to its journey.
export function signupAnalyticsHeaders(): Record<string, string> {
  if (typeof window === 'undefined' || !hasConsent('analytics') || !pagePath(location.pathname)) return {};
  try { return { 'x-pb-browser': browserId() }; } catch { return {}; }
}

export function capture(event: string, properties?: Record<string, unknown>) {
  if (typeof window === 'undefined' || !browserEvents.has(event) || !hasConsent('analytics') || !pagePath(location.pathname)) return;
  try {
    void fetch('/api/analytics', {
      method: 'POST', keepalive: true, referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event, distinct_id: browserId(),
        properties: eventProperties(window.location.origin, {
          ...properties, $pathname: window.location.pathname, $referrer: document.referrer,
          $screen_width: window.screen.width, $screen_height: window.screen.height,
        }),
      }),
    }).catch(() => {});
  } catch { /* Optional analytics must never interrupt the user's action. */ }
}

// A checkout return is not a transaction. Only count an active matching
// plan after this tab actually initiated checkout, once, within the same hour.
const checkoutKey = 'pb_pending_checkout';
export function markCheckout(tier: string, interval: string) {
  if (!hasConsent('analytics')) return;
  capture('checkout_started', { tier, interval });
  try {
    sessionStorage.setItem(checkoutKey, JSON.stringify({ tier, interval, expires: Date.now() + 3_600_000 }));
  } catch { /* The checkout redirect must work without storage. */ }
}

export function confirmCheckout(tier: string) {
  try {
    const pending = sessionStorage.getItem(checkoutKey);
    sessionStorage.removeItem(checkoutKey);
    if (!pending || !hasConsent('analytics')) return;
    const checkout = JSON.parse(pending);
    if (checkout.tier === tier && checkout.expires > Date.now()) {
      capture('paid_plan_confirmed', { tier, interval: checkout.interval });
    }
  } catch { /* Ignore stale or unavailable storage. */ }
}

export function reset() {
  memoryId = undefined;
  try { sessionStorage.removeItem(checkoutKey); } catch { /* No access to storage. */ }
  try {
    localStorage.removeItem(storageKey);
    localStorage.removeItem('pb_distinct_id');
  } catch { /* No access to storage. */ }
}
