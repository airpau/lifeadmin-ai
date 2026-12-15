import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getUserPlan } from '@/lib/get-user-plan';
import { TIER_CONFIG } from '@/lib/bank-tier-config';

export async function GET() {
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const plan = await getUserPlan(user.id);
  const tierConfig = TIER_CONFIG[plan.tier];

  const [activeResult, expiredResult] = await Promise.all([
    supabase
      .from('bank_connections')
      .select('id, provider_id, status, last_synced_at, last_manual_sync_at, connected_at, account_ids, bank_name, account_display_names')
      .eq('user_id', user.id)
      .eq('status', 'active')
      .order('connected_at', { ascending: false }),

    // Match all expired-like statuses so the UI can show reconnect prompts
    supabase
      .from('bank_connections')
      .select('id, provider_id, status, last_synced_at, connected_at, account_ids, bank_name, account_display_names')
      .eq('user_id', user.id)
      .in('status', ['expired', 'token_expired', 'expired_legacy', 'expiring_soon', 'revoked'])
      .order('connected_at', { ascending: false }),
  ]);

  const connections = activeResult.data || [];
  const expired = expiredResult.data || [];
  const connection = connections.length > 0 ? connections[0] : null;

  return NextResponse.json({
    connection,
    connections,
    expired,
    hasExpired: expired.length > 0,
    // Tier context for UI rendering
    tier: plan.tier,
    maxConnections: tierConfig.maxConnections === Infinity ? null : tierConfig.maxConnections,
    manualSyncAllowed: tierConfig.manualSyncAllowed,
  });
}
