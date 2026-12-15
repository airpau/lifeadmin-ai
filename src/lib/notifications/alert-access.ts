import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveHouseholdTier } from '@/lib/household';
import { isProPocketAgentEligible, type EligibilityProfile } from '@/lib/telegram/eligibility';
import { normalizeTier } from '@/lib/tier-utils';

export const ALERT_PROFILE_FIELDS = 'id,subscription_tier,subscription_status,stripe_subscription_id,trial_ends_at,trial_expired_at,trial_converted_at';

// A linked phone can outlive the subscription. Use the proactive alert
// rules, including Stripe retries, unconverted trials and Household seats.
export async function proAlertAccess(db: SupabaseClient, profile: EligibilityProfile & { id: string }) {
  const tier = normalizeTier(profile.subscription_tier);
  if (isProPocketAgentEligible({ ...profile, subscription_tier: tier })) return true;
  if (profile.trial_ends_at && !profile.trial_expired_at && !profile.trial_converted_at &&
      Date.parse(profile.trial_ends_at) > Date.now() && !profile.stripe_subscription_id) {
    return isProPocketAgentEligible({ ...profile, subscription_tier: 'pro' });
  }
  return tier === 'free' && await resolveHouseholdTier(db, profile.id) === 'household';
}

export function providerAccepted(id: string | undefined) {
  return !!id && !/^(blocked|deferred|suppressed):/.test(id);
}
