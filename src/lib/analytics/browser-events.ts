// Shared by the browser and the forwarding endpoint. Never relay query
// strings, form values, account identities, financial values or inbox content.
export const browserEvents = new Set([
  '$pageview', 'user_signup_submitted', 'user_signup_verify', 'guide_action_opened',
  'cta_clicked', 'product_interaction', 'case_check_started', 'case_check_finished',
  'draft_letter_opened', 'draft_letter_copied', 'pricing_plan_selected', 'checkout_started', 'paid_plan_confirmed', 'plan_change_confirmed',
  'inbox_connected', 'inbox_scan_started', 'inbox_scan_finished', 'inbox_finding_opened', 'bill_saved',
  'pocket_briefing_period_changed', 'calendar_reminder_download_started', 'pocket_chat_setup_started', 'alert_preferences_saved',
  'dispute_resolved', 'cancellation_email_generated', 'cancellation_marked_sent',
  'deal_clicked', 'best_deal_clicked', 'for_business_view', 'for_business_submit_attempt',
  'for_business_submit_success', 'for_business_submit_error', 'upgrade_trigger_viewed',
  'upgrade_trigger_dismissed', 'upgrade_trigger_cta_click', 'upgrade_prompt_viewed',
  'upgrade_prompt_dismissed', 'upgrade_prompt_cta_clicked', 'upgrade_modal_viewed', 'upgrade_modal_cta_clicked',
]);

export const destinations = [
  '/', '/check', '/auth/signup', '/auth/login', '/how-it-works', '/pocket-agent', '/pricing',
  '/about', '/blog', '/solutions', '/tools', '/templates', '/complaints', '/deals', '/for-business',
  '/dashboard', '/dashboard/profile', '/dashboard/pocket-agent', '/dashboard/subscriptions',
  '/dashboard/disputes', '/dashboard/forms', '/dashboard/complaints', '/dashboard/contract-vault',
  '/dashboard/settings/notifications', '/upgrade', '/onboarding',
];
export function destinationPath(path: string) {
  if (path.startsWith('/blog/')) return '/blog';
  if (path.startsWith('/solutions/')) return '/solutions';
  return destinations.includes(path) ? path : null;
}

export const actions = [
  'sample_changed', 'faq_opened', 'demo_started', 'billing_changed', 'period_changed', 'feature_voted',
];
const options: Record<string, string[]> = {
  surface: ['overview', 'profile', 'subscriptions', '/for-business', 'pocket-agent'],
  placement: ['hero', 'navigation', 'example', 'features', 'pricing', 'pocket', 'faq', 'footer', 'article', 'sidebar'],
  action: [...actions, 'section_opened'],
  section: ['pocket-agent', 'how', 'pricing', 'deals', 'setup'],
  result: ['success', 'partial', 'error'],
  source: ['manual', 'email'],
  destination: destinations,
  trigger_type: ['letter_limit', 'email_scan', 'price_increase'],
  tier: ['free', 'pro', 'plus', 'household', 'essential', 'premium'],
  interval: ['monthly', 'yearly'],
  method: ['email', 'google', 'apple', 'microsoft'],
  variant: ['banner', 'modal', 'inline'],
};

const routes = new Set([
  ...destinations, '/brief', '/careers', '/cookie-policy', '/docs', '/dispute-success-rates',
  '/for-business/coverage', '/for-business/docs', '/for-business/thanks', '/ico-notice',
  '/legal', '/privacy-policy', '/status', '/switch', '/terms-of-service', '/wins',
  '/dashboard/brief', '/dashboard/contracts', '/dashboard/deals', '/dashboard/documents',
  '/dashboard/export', '/dashboard/insights', '/dashboard/notifications', '/dashboard/overview',
  '/dashboard/rewards', '/dashboard/settings', '/dashboard/settings/billing', '/dashboard/tutorials',
  '/dashboard/upgrade', '/broadband-overcharging', '/cancel-gym-membership', '/council-tax-challenge',
  '/debt-collection-letter', '/debt-collection-response', '/dispute-energy-bill', '/dvla-vehicle',
  '/flight-delay-compensation', '/hidden-subscriptions', '/hmrc-tax-rebate', '/insurance-complaint',
  '/mobile-contract-dispute', '/nhs-complaint', '/parking-appeal', '/unfair-bank-charges',
]);

export function pagePath(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith('/')) return null;
  const path = value.split(/[?#]/, 1)[0].replace(/\/$/, '') || '/';
  if (routes.has(path)) return path;
  const [, section, slug] = path.split('/');
  // Only the public article section carries a slug. Other dynamic paths
  // (including account IDs) are grouped under their known parent section.
  if (section === 'blog' && /^[a-z][a-z0-9-]{0,119}$/.test(slug ?? '')
      && !/[a-f0-9]{8}-[a-f0-9]{4}-|[a-z0-9]{24}|\d{7}/i.test(slug)) return '/blog/' + slug;
  if (['blog', 'complaints', 'deals', 'docs', 'legal', 'solutions', 'templates', 'tools'].includes(section)) {
    return '/' + section;
  }
  const parent = '/dashboard/' + slug;
  if (section === 'dashboard' && routes.has(parent)) return parent;
  // Do not track callbacks, reset links, API keys, private shares, admin pages or unknown URLs.
  return null;
}

export function dimensions(input: unknown) {
  const properties = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  const safe: Record<string, string> = {};
  for (const [key, choices] of Object.entries(options)) {
    const value = properties[key];
    if (typeof value === 'string' && choices.includes(value)) safe[key] = value;
  }
  return safe;
}

// Return a fixed origin, never an arbitrary hostname, query or referring page.
// Keep search referrals separate from direct traffic without storing a search term.
const searchOrigins = [
  'https://www.google.co.uk', 'https://www.google.com', 'https://www.bing.com',
  'https://duckduckgo.com', 'https://search.yahoo.com', 'https://uk.search.yahoo.com',
  'https://search.brave.com', 'https://www.ecosia.org',
];

export function searchReferrer(value: string): string {
  if (!value) return '';
  try {
    const { hostname } = new URL(value);
    return searchOrigins.find(origin => new URL(origin).hostname.replace(/^www\./, '') === hostname.replace(/^www\./, '')) ?? '';
  } catch { return ''; }
}

export function eventProperties(origin: string, input: unknown) {
  const properties = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  const path = pagePath(properties.$pathname);
  const safe: Record<string, string | boolean | number> = {
    ...dimensions(properties), $host: new URL(origin).host, $lib: 'paybacker-web',
  };
  if (path) {
    safe.$current_url = origin + path;
    safe.$pathname = path;
  }
  if (typeof properties.$referrer === 'string' && properties.$referrer) {
    try {
      const ref = new URL(properties.$referrer);
      if (['https:', 'http:'].includes(ref.protocol)) safe.$referrer = ref.origin;
    } catch { /* Discard invalid referrers. */ }
  }
  for (const key of ['$screen_width', '$screen_height', 'used', 'limit']) {
    const value = properties[key];
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value < 100000) safe[key] = value;
  }
  if (typeof properties.watchdog_link_created === 'boolean') safe.watchdog_link_created = properties.watchdog_link_created;
  return safe;
}

export function isBrowserId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
