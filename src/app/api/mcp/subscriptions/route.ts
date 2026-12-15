import { annualSubscriptionTotal, subscriptionTotals } from '@/lib/subscriptions/billing';
// src/app/api/mcp/subscriptions/route.ts
// MCP: list a user's tracked subscriptions and recurring contracts.
// Read-only. Auth via Bearer token.

import { NextRequest } from 'next/server';
import { createClient as createAdmin } from '@supabase/supabase-js';
import { authenticateMcp, isAuthSuccess, mcpJson } from '@/lib/mcp-auth';

export const runtime = 'nodejs';

function admin() {
  return createAdmin(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );
}

export async function GET(req: NextRequest) {
  const auth = await authenticateMcp(req);
  if (!isAuthSuccess(auth)) return auth;

  const sp = req.nextUrl.searchParams;
  const includeDismissed = sp.get('include_dismissed') === 'true';

  let q = admin()
    .from('subscriptions')
    .select(
      'id, provider_name, category, amount, currency, billing_cycle, next_billing_date, last_used_date, usage_frequency, status, contract_type, contract_start_date, contract_end_date, auto_renews, early_exit_fee, provider_type, current_tariff, dismissed_at, archived_at, detection_status, needs_review, created_at',
    )
    .eq('user_id', auth.userId)
    .order('amount', { ascending: false });

  if (!includeDismissed) q = q.is('dismissed_at', null);

  const { data, error } = await q;
  if (error) return mcpJson({ error: error.message }, { status: 500 });

  const rows = data ?? [];

  return mcpJson({
    count: rows.length,
    monthly_total_gbp: subscriptionTotals(rows).monthly_total,
    annual_total_gbp: annualSubscriptionTotal(rows),
    subscriptions: rows,
  });
}
