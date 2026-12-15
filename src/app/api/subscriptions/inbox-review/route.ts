import { NextResponse } from 'next/server';
import { inboxAccounts } from '@/components/dashboard/inbox';
import { inboxProposals } from '@/lib/subscriptions/inbox-review';
import { createClient } from '@/lib/supabase/server';

// This is a read of the member's existing findings. Opening the tracker never
// starts a scan, consumes a plan allowance or sends inbox contents to a model.
export async function GET() {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Sign in required' }, { status: 401 });

  const [accounts, findings, tracked] = await Promise.all([
    inboxAccounts(db, user.id),
    db.from('email_scan_findings')
      .select('id, provider, amount, payment_frequency, due_date, contract_end_date, status')
      .eq('user_id', user.id)
      .in('finding_type', ['subscription', 'forgotten_subscription'])
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(201),
    // Include all states in duplicate checks. A new suggestion must never
    // resurrect a dismissed, archived or previously cancelled subscription.
    db.from('subscriptions').select('provider_name, recurring_group', { count: 'exact' })
      .eq('user_id', user.id),
  ]);
  const incomplete = tracked.error || findings.error || (tracked.count ?? 0) > (tracked.data?.length ?? 0);
  return NextResponse.json({
    accounts: accounts.error ? null : accounts.data,
    proposals: incomplete ? null : inboxProposals(findings.data!.slice(0, 200), tracked.data!),
    moreFindings: (findings.data?.length ?? 0) > 200,
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}
