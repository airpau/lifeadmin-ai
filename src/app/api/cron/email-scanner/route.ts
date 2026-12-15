// Scheduled scans are restricted to active paid OAuth connections.
// They stage findings for review and never create a subscription.
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { OAUTH_CONNECTION_COLUMNS, PROVIDER_TYPE_ALIASES } from '@/lib/email/oauth-connections';
import { scanMailbox, type ScanOutcome } from '@/lib/email/scan-mailbox';
import { windowForTier } from '@/lib/email-scan-window';
import { isAtLeastEssential, isPlanTier } from '@/lib/tier-rank';

export const runtime = 'nodejs';
export const maxDuration = 300;
export const dynamic = 'force-dynamic';

const MAX_CONNECTIONS_PER_RUN = 100;
const MIN_HOURS_BETWEEN_SCANS = 12;

export async function GET(req: NextRequest) {
  const auth = req.headers.get('authorization') ?? '';
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const deadline = Date.now() + 240_000;
  const sb = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  );
  const cutoffIso = new Date(Date.now() - MIN_HOURS_BETWEEN_SCANS * 3_600_000).toISOString();
  const { data: conns, error } = await sb.from('email_connections')
    .select(`${OAUTH_CONNECTION_COLUMNS}, scan_frequency`)
    .eq('auth_method', 'oauth')
    .in('provider_type', [...PROVIDER_TYPE_ALIASES.google, ...PROVIDER_TYPE_ALIASES.outlook])
    .eq('status', 'active').is('archived_at', null)
    .in('scan_frequency', ['hourly', 'daily', 'weekly'])
    .or(`last_scanned_at.is.null,last_scanned_at.lt.${cutoffIso}`)
    .order('last_scanned_at', { ascending: true, nullsFirst: true })
    .limit(MAX_CONNECTIONS_PER_RUN);
  if (error) return NextResponse.json({ ok: false, error: 'Could not load connections.' }, { status: 500 });
  if (!conns?.length) return NextResponse.json({ ok: true, scanned: 0, reason: 'no eligible connections' });

  const { data: profiles, error: profileError } = await sb.from('profiles').select('id, subscription_tier')
    .in('id', Array.from(new Set(conns.map(c => c.user_id))));
  if (profileError) return NextResponse.json({ ok: false, error: 'Could not load plans.' }, { status: 500 });
  const tiers = new Map(profiles?.map(p => [p.id, p.subscription_tier]));
  const outcomes = [];
  let totalNewFindings = 0;
  for (const conn of conns) {
    const tier = tiers.get(conn.user_id);
    const detail = { connectionId: conn.id, userId: conn.user_id, provider: conn.provider_type, email: conn.email_address };
    const recent = conn.scan_frequency === 'weekly' && conn.last_scanned_at
      && Date.parse(conn.last_scanned_at) > Date.now() - 7 * 86_400_000;
    if (recent || !isPlanTier(tier) || !isAtLeastEssential(tier)) {
      outcomes.push({ ...detail, status: 'skipped', error: recent ? 'Not due' : 'Ineligible plan' });
      continue;
    }
    const result: ScanOutcome = await scanMailbox(sb, {
      ...conn, imap_host: null, imap_port: null, imap_username: null, imap_password_encrypted: null,
    }, { window: windowForTier(tier), scheduled: true, deadline });
    totalNewFindings += result.opportunities.length;
    outcomes.push({
      ...detail, status: result.status, error: result.error, emailsFound: result.emailsFound,
      emailsScanned: result.emailsScanned, newFindings: result.opportunities.length,
    });
  }
  const scanned = outcomes.filter(o => o.status === 'scanned').length;
  const partial = outcomes.filter(o => o.status === 'partial').length;
  const skipped = outcomes.filter(o => o.status === 'skipped').length;
  const errored = outcomes.length - scanned - partial - skipped;
  await sb.from('business_log').insert({
    category: scanned > 0 ? 'action' : 'milestone',
    title: 'Scheduled inbox scan',
    content: `Scanned ${scanned} inboxes, ${partial} partial, ${skipped} skipped, ${errored} errors. ${totalNewFindings} new findings.`,
    created_by: 'cron/email-scanner',
  });
  return NextResponse.json({
    ok: errored === 0 && partial === 0, considered: conns.length, scanned, skipped, partial, errored,
    totalNewFindings, outcomes: outcomes.slice(0, 50),
  });
}
