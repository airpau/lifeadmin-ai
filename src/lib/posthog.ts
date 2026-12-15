import { hasConsent } from '@/lib/consent';
import { browserEvents, eventProperties } from '@/lib/analytics/browser-events';

const storageKey = 'pb_browser_id';
let memoryId: string | undefined;

function browserId() {
  // Legacy pb_distinct_id may be a Supabase account id. Never reuse it.
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved) return saved;
  } catch { /* Storage can be blocked. */ }
  memoryId ??= crypto.randomUUID();
  try { localStorage.setItem(storageKey, memoryId); } catch { /* Use an in-memory id. */ }
  return memoryId;
}

export function capture(event: string, properties?: Record<string, unknown>) {
  if (typeof window === 'undefined' || !browserEvents.has(event) || !hasConsent('analytics')) return;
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

export function reset() {
  memoryId = undefined;
  try {
    localStorage.removeItem(storageKey);
    localStorage.removeItem('pb_distinct_id');
  } catch { /* No access to storage. */ }
}
