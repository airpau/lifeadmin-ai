// The browser and the forwarding endpoint enforce the same small schema.
// Never relay search parameters, form values, account identities or inbox content.
export const browserEvents = new Set([
  '$pageview', 'user_signup_submitted', 'user_signup_verify', 'guide_action_opened',
  'inbox_connected', 'inbox_scan_started', 'inbox_scan_finished', 'inbox_finding_opened', 'bill_saved',
  'dispute_created', 'dispute_resolved', 'cancellation_email_generated', 'cancellation_marked_sent',
  'deal_clicked', 'best_deal_clicked', 'for_business_view', 'for_business_submit_attempt',
  'for_business_submit_success', 'for_business_submit_error', 'upgrade_trigger_viewed',
  'upgrade_trigger_dismissed', 'upgrade_trigger_cta_click', 'upgrade_prompt_viewed',
  'upgrade_prompt_dismissed', 'upgrade_prompt_cta_clicked', 'upgrade_modal_viewed', 'upgrade_modal_cta_clicked',
]);

const options: Record<string, string[]> = {
  surface: ['overview', 'profile', 'subscriptions', '/for-business', 'pocket-agent'],
  result: ['success', 'partial', 'error'],
  source: ['manual', 'email'],
  destination: ['/dashboard/subscriptions', '/dashboard/disputes', '/dashboard/forms', '/check'],
  trigger_type: ['letter_limit', 'email_scan', 'price_increase'],
  tier: ['free', 'pro', 'plus', 'household', 'essential', 'premium'],
  variant: ['banner', 'modal', 'inline'],
};

export function pagePath(value: unknown): string {
  if (typeof value !== 'string') return '/';
  const [, section, slug] = value.split(/[?#]/, 1)[0].split('/');
  if (!section) return '/';
  if (!/^[a-z][a-z-]{0,44}$/.test(section)) return '/other';
  if (slug && ['blog', 'complaints', 'templates', 'dashboard', 'auth'].includes(section)
      && /^[a-z][a-z0-9-]{0,119}$/.test(slug) && !/[a-f0-9]{8}-[a-f0-9]{4}-/i.test(slug)) {
    return '/' + section + '/' + slug;
  }
  return '/' + section;
}

export function eventProperties(origin: string, input: unknown) {
  const properties = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  const path = pagePath(properties.$pathname);
  const safe: Record<string, string | boolean | number> = {
    $current_url: origin + path, $pathname: path, $host: new URL(origin).host, $lib: 'paybacker-web',
  };
  if (typeof properties.$referrer === 'string' && properties.$referrer) {
    try {
      const ref = new URL(properties.$referrer);
      if (['https:', 'http:'].includes(ref.protocol)) safe.$referrer = ref.origin;
    } catch { /* Discard invalid referrers. */ }
  }
  for (const [key, choices] of Object.entries(options)) {
    const value = properties[key];
    if (typeof value === 'string' && choices.includes(value)) safe[key] = value;
  }
  for (const key of ['$screen_width', '$screen_height', 'used', 'limit']) {
    const value = properties[key];
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value < 100000) safe[key] = value;
  }
  if (typeof properties.watchdog_link_created === 'boolean') safe.watchdog_link_created = properties.watchdog_link_created;
  return safe;
}
