import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { ADMIN_EMAIL } from '@/lib/admin-auth';
import { createClient as createAdminClient } from '@supabase/supabase-js';
import { checkFreeScanGate, checkUsageLimit, incrementUsage } from '@/lib/plan-limits';
import { checkClaudeRateLimit, recordClaudeCall } from '@/lib/claude-rate-limit';
import { buildScanWindowNotice, windowForTier } from '@/lib/email-scan-window';
import { researchCancellationForProvider } from '@/lib/cancellation-provider';
import { OAUTH_CONNECTION_COLUMNS, PROVIDER_TYPE_ALIASES, type OAuthScanProvider } from './oauth-connections';
import { incomplete, scanMailbox, scanReport, type ScanOutcome } from './scan-mailbox';

interface ScanRequest {
  provider?: OAuthScanProvider;
  connectionId?: string;
  full?: boolean;
  preview?: boolean;
}

const fail = (status: number, error: string, details = {}) =>
  NextResponse.json({ error, summary: [], accounts: [], opportunities: [], ...details }, { status });

/** A single user action shares plan and time limits across all selected inboxes. */
export async function runScan(request: ScanRequest) {
  const deadline = Date.now() + 240_000;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return fail(401, 'Unauthorized');

  const admin = createAdminClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!.trim(), process.env.SUPABASE_SERVICE_ROLE_KEY!.trim(),
  );
  const isAdmin = user.email === ADMIN_EMAIL;
  const usage = await checkUsageLimit(user.id, 'scan_run');
  const scanWindow = windowForTier(usage.tier);
  let remaining = Infinity;
  if (!isAdmin) {
    if (usage.tier === 'free') {
      const gate = await checkFreeScanGate(user.id);
      if (!gate.allowed) return fail(429, 'Free plans include one inbox scan every 30 days.', {
        upgrade_url: '/pricing', nextAvailableISO: gate.nextAvailableISO, lastScanISO: gate.lastScanISO,
      });
    }
    if (!usage.allowed) return fail(403, 'Monthly scan limit reached.', {
      upgradeRequired: true, used: usage.used, limit: usage.limit,
    });
    const limit = await checkClaudeRateLimit(user.id, usage.tier);
    if (!limit.allowed) return fail(429, 'Analysis limit reached. Please try again later.');
    remaining = limit.remaining;
  }

  // Only current, user-owned connections can authorise a read,
  // including on single-provider routes.
  let query = admin.from('email_connections')
    .select(`${OAUTH_CONNECTION_COLUMNS}, imap_host, imap_port, imap_username, imap_password_encrypted`)
    .eq('user_id', user.id).is('archived_at', null)
    .in('status', ['active', 'needs_reauth', 'expired'])
    .order('last_scanned_at', { ascending: true, nullsFirst: true });
  if (request.connectionId) query = query.eq('id', request.connectionId);
  if (request.provider) {
    query = query.eq('auth_method', 'oauth').in('provider_type', PROVIDER_TYPE_ALIASES[request.provider]);
  }
  const { data: connections, error } = await query;
  if (error) return fail(500, 'Could not load your inboxes. Please try again.');
  if (!connections?.length) return request.connectionId
    ? fail(404, 'Connection not found.') : fail(400, 'Connect an inbox before scanning.');

  const results: ScanOutcome[] = [];
  for (const conn of connections) {
    if (remaining <= 0 && conn.status === 'active') {
      results.push(incomplete(conn, 'skipped', 'Analysis limit reached. Please try again later.'));
      continue;
    }
    results.push(await scanMailbox(admin, conn, {
      ...request, window: scanWindow, deadline,
      onClassify: async () => {
        if (isAdmin) return;
        remaining--;
        await recordClaudeCall(user.id, usage.tier);
      },
    }));
  }
  const { status, body } = scanReport(results);
  if (!isAdmin && body.inboxesScanned) await incrementUsage(user.id, 'scan_run');

  const subscriptions = body.opportunities
    .filter(o => ['subscription', 'forgotten_subscription', 'contract'].includes(o.type))
    .map(o => ({
      provider_name: o.provider, amount: o.paymentAmount, billing_cycle: o.paymentFrequency,
      category: o.category, confidence: o.confidence, contract_end_date: o.contractEndDate,
      is_ending_soon: o.urgency === 'soon' || o.urgency === 'immediate',
      cancel_suggestion: o.suggestedAction === 'cancel', notes: o.description,
    }));
  if (!request.preview && !request.provider && !request.connectionId) {
    const providers = new Set(body.opportunities.filter(o => o.type === 'subscription'
      && o.verifiedCharge && o.confidence >= 80).map(o => o.provider));
    for (const name of providers) void researchCancellationForProvider(name).catch(() => {});
  }
  return NextResponse.json({
    ...body, scanWindow,
    ...(request.preview ? { subscriptions, providersFound: new Set(subscriptions.map(s => s.provider_name)).size } : {}),
    scanWindowNotice: status === 200
      ? buildScanWindowNotice(scanWindow, request.preview ? subscriptions.length : body.opportunityCount) : null,
  }, { status });
}
