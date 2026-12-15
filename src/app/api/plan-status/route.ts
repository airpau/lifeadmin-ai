import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getEffectiveTier, PLAN_LIMITS } from '@/lib/plan-limits';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function over(usage: number, limit: number | null): boolean {
  if (limit === null) return false;
  return usage > limit;
}

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const tier = await getEffectiveTier(user.id);
  const limits = PLAN_LIMITS[tier];

  const { count, error } = await supabase.from('email_connections')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', user.id)
    .eq('status', 'active')
    .is('archived_at', null);
  if (error) return NextResponse.json({ error: 'Could not load plan usage.' }, { status: 500 });
  const emails = count ?? 0;

  // Surface any active grace-period event so the banner can show a
  // countdown instead of just "you're over".
  const { data: grace } = await supabase
    .from('plan_downgrade_events')
    .select('id, from_tier, to_tier, grace_ends_at, downgraded_at')
    .eq('user_id', user.id)
    .is('resolved_at', null)
    .order('downgraded_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  const status = {
    tier,
    limits: { maxEmails: limits.maxEmails },
    usage: { emails },
    overLimit: { emails: over(emails, limits.maxEmails) },
    features: {
      export: limits.features.includes('export'),
      mcp: limits.features.includes('mcp'),
      priceAlertTelegram: limits.features.includes('price_alert_telegram'),
    },
    gracePeriod: grace && over(emails, limits.maxEmails)
      ? {
          fromTier: grace.from_tier,
          toTier: grace.to_tier,
          downgradedAt: grace.downgraded_at,
          graceEndsAt: grace.grace_ends_at,
          daysRemaining: Math.max(0, Math.ceil((new Date(grace.grace_ends_at).getTime() - Date.now()) / 86400_000)),
        }
      : null,
  };

  return NextResponse.json(status);
}
