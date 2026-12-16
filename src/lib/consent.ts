export type ConsentCategory = 'analytics' | 'marketing' | 'functional';

export interface ConsentPreferences {
  analytics: boolean;
  marketing: boolean;
  functional: boolean;
  timestamp: string;
}

const COOKIE_NAME = 'pb_consent';
const COOKIE_MAX_AGE = 365 * 24 * 60 * 60; // 1 year

export function readConsent(raw?: string): ConsentPreferences | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw.startsWith('{') ? raw : decodeURIComponent(raw));
    if (!value || typeof value.analytics !== 'boolean') return null;
    return {
      analytics: value.analytics,
      marketing: value.marketing === true,
      functional: value.functional === true,
      timestamp: typeof value.timestamp === 'string' ? value.timestamp : '',
    };
  } catch {
    return null;
  }
}

export function getConsent(): ConsentPreferences | null {
  if (typeof document === 'undefined') return null;
  try {
    return readConsent(document.cookie.match(/(?:^|; *)pb_consent=([^;]*)/)?.[1]);
  } catch { return null; } // Cookie access can be disabled.
}

export function subscribeToConsent(notify: () => void) {
  // Other tabs and restored pages can see a changed or expired cookie.
  const events = ['consent-updated', 'focus', 'pageshow'];
  for (const name of events) window.addEventListener(name, notify);
  return () => {
    for (const name of events) window.removeEventListener(name, notify);
  };
}

export function setConsent(prefs: Omit<ConsentPreferences, 'timestamp'>): void {
  const value: ConsentPreferences = { ...prefs, timestamp: new Date().toISOString() };
  document.cookie = `${COOKIE_NAME}=${encodeURIComponent(JSON.stringify(value))};path=/;max-age=${COOKIE_MAX_AGE};SameSite=Lax`;
}

export function hasConsentBeenGiven(): boolean {
  return getConsent() !== null;
}

export function hasConsent(category: ConsentCategory): boolean {
  const prefs = getConsent();
  return prefs?.[category] === true;
}

export function acceptAll(): void {
  setConsent({ analytics: true, marketing: true, functional: true });
}

export function rejectAll(): void {
  setConsent({ analytics: false, marketing: false, functional: false });
}
