/**
 * GET /api/email/browse-disputable
 *
 * Returns recent threads from every connected (non-archived) email
 * connection so the user can pick one to start a dispute from. The
 * "from email" entry on the New Dispute flow calls this.
 *
 * Optional query params:
 *   ?q=<text>   — keyword filter (subject + sender)
 *   ?days=<n>   — look-back window (default 90, max 365)
 *
 * We deliberately don\'t pre-filter for "looks disputable" — users
 * know which email they want to act on better than any heuristic.
 * Pure marketing emails get sorted naturally lower because users
 * scroll for the bill / debt / parking notice they remember.
 */

import type { EmailConnection } from '@/lib/dispute-sync/types';
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { refreshAccessToken as refreshGmailToken } from '@/lib/gmail';
import { refreshMicrosoftToken } from '@/lib/outlook';
import { decryptToken } from '@/lib/email/token-crypto';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

interface BrowsedThread {
  connectionId: string;
  emailAddress: string;
  provider: 'gmail' | 'outlook';
  threadId: string;
  subject: string;
  senderName: string;
  senderAddress: string;
  senderDomain: string;
  latestDate: string;
  messageCount: number;
  snippet: string;
}

async function ensureToken(conn: EmailConnection): Promise<string> {
  // Stored tokens may be encrypted at rest (src/lib/email/token-crypto.ts).
  const accessToken = decryptToken(conn.access_token);
  const refreshToken = decryptToken(conn.refresh_token);
  const expiresAt = conn.token_expiry ? new Date(conn.token_expiry).getTime() : 0;
  if (accessToken && expiresAt - Date.now() > 60_000) return accessToken;
  if (!refreshToken) throw new Error('No refresh token');
  if (conn.provider_type === 'google' || conn.provider_type === 'gmail') {
    const r = await refreshGmailToken(refreshToken);
    return r.access_token;
  }
  const r = await refreshMicrosoftToken(refreshToken);
  return r.access_token;
}

async function listGmailRecent(conn: EmailConnection, q: string, days: number, includeAll: boolean): Promise<BrowsedThread[]> {
  const token = await ensureToken(conn);
  const queryParts = [`newer_than:${days}d`];
  if (q) {
    // Gmail full-text query — combine subject, sender, and body
    // matches so a search for "ACI" finds threads where ACI appears
    // anywhere (sender, subject, or body) without the user knowing
    // Gmail\'s `subject:` / `from:` operators.
    const safe = q.replace(/[\\"]/g, '');
    queryParts.push(`(subject:${safe} OR from:${safe} OR ${safe})`);
  }
  // By default we include every category — even Promotions / Updates —
  // because users often want disputes on receipts (Updates) or
  // marketing-flagged renewal notices (Promotions). The previous
  // `-category:promotions -category:updates -category:social` filter
  // was hiding legitimate disputable mail (e.g. ACI debt notices that
  // Google routes into Updates). Pass ?strict=1 to opt back in.
  if (!includeAll) {
    queryParts.push('-category:social');
  }
  const listUrl = new URL('https://gmail.googleapis.com/gmail/v1/users/me/threads');
  listUrl.searchParams.set('q', queryParts.join(' '));
  listUrl.searchParams.set('maxResults', '40');
  const res = await fetch(listUrl.toString(), { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) return [];
  const list = await res.json();
  if (!list.threads?.length) return [];

  const ownAddr = (conn.email_address ?? '').toLowerCase().trim();
  const out: BrowsedThread[] = [];
  for (const t of list.threads as Array<{ id: string }>) {
    const detail = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/threads/${t.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=To`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!detail.ok) continue;
    const thr = await detail.json();
    const msgs = thr.messages ?? [];
    if (msgs.length === 0) continue;

    // Identify the "supplier" side of the thread by walking backwards
    // from the most recent message until we find one NOT sent by the
    // user. If every message is from the user (e.g. a complaint
    // letter that hasn\'t been replied to yet) we fall back to the
    // last message\'s To: address so domain-scan later still has a
    // valid supplier domain to search on.
    let supplierMsg: (typeof msgs)[number] | null = null;
    let fallbackTo: string | null = null;
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      const hdrs = (m.payload?.headers ?? []) as Array<{ name: string; value: string }>;
      const readH = (n: string) => hdrs.find((x) => x.name.toLowerCase() === n.toLowerCase())?.value ?? '';
      const fStr = readH('From');
      const fAddr = fStr.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/)?.[0]?.toLowerCase() ?? '';
      if (fAddr && fAddr !== ownAddr) { supplierMsg = m; break; }
      if (!fallbackTo) {
        const toStr = readH('To');
        fallbackTo = toStr.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/)?.[0]?.toLowerCase() ?? null;
      }
    }
    const rep = supplierMsg ?? msgs[msgs.length - 1];
    const repHdrs = (rep.payload?.headers ?? []) as Array<{ name: string; value: string }>;
    const h = (n: string) => repHdrs.find((x) => x.name.toLowerCase() === n.toLowerCase())?.value ?? '';
    const last = msgs[msgs.length - 1];
    const fromStr = h('From');
    let fromAddr = fromStr.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/)?.[0]?.toLowerCase() ?? '';
    let fromName = (fromStr.split('<')[0] || '').replace(/"/g, '').trim() || fromAddr;
    if (!supplierMsg && fallbackTo && fallbackTo !== ownAddr) {
      // Thread is entirely outbound; surface the recipient domain
      // so the Watchdog link ends up with the supplier domain
      // instead of the user\'s own.
      fromAddr = fallbackTo;
      fromName = fallbackTo;
    }
    out.push({
      connectionId: conn.id,
      emailAddress: conn.email_address,
      provider: 'gmail',
      threadId: thr.id,
      subject: h('Subject') || '(no subject)',
      senderName: fromName,
      senderAddress: fromAddr,
      senderDomain: fromAddr.split('@')[1] ?? '',
      latestDate: new Date(Number(last.internalDate ?? 0)).toISOString(),
      messageCount: msgs.length,
      snippet: thr.snippet ?? '',
    });
  }
  return out;
}

async function listOutlookRecent(conn: EmailConnection, q: string, days: number): Promise<BrowsedThread[]> {
  const token = await ensureToken(conn);
  const sinceIso = new Date(Date.now() - days * 86400_000).toISOString();
  const url = new URL('https://graph.microsoft.com/v1.0/me/messages');
  url.searchParams.set('$top', '25');
  url.searchParams.set('$select', 'id,conversationId,subject,from,receivedDateTime,bodyPreview');
  url.searchParams.set('$orderby', 'receivedDateTime desc');
  if (q) url.searchParams.set('$search', `"${q}"`);
  else url.searchParams.set('$filter', `receivedDateTime ge ${sinceIso}`);
  const res = await fetch(url.toString(), { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) return [];
  const data: { value?: Array<{
    conversationId: string; subject?: string; receivedDateTime: string; bodyPreview?: string;
    from?: { emailAddress?: { address?: string; name?: string } };
  }> } = await res.json();
  const seen = new Map<string, BrowsedThread>();
  for (const m of data.value ?? []) {
    const convId = m.conversationId;
    if (!convId || seen.has(convId)) continue;
    const fromAddr = (m.from?.emailAddress?.address ?? '').toLowerCase();
    const fromName = m.from?.emailAddress?.name ?? fromAddr;
    seen.set(convId, {
      connectionId: conn.id,
      emailAddress: conn.email_address,
      provider: 'outlook',
      threadId: convId,
      subject: m.subject || '(no subject)',
      senderName: fromName,
      senderAddress: fromAddr,
      senderDomain: fromAddr.split('@')[1] ?? '',
      latestDate: m.receivedDateTime,
      messageCount: 1,
      snippet: m.bodyPreview ?? '',
    });
  }
  return Array.from(seen.values());
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const q = (searchParams.get('q') ?? '').trim();
  // Default look-back bumped to 180 days — debt-collector and council
  // letters often sit unread for a few months before the user wants
  // to action them. Capped at 365 to keep API calls bounded.
  const days = Math.min(365, Math.max(7, parseInt(searchParams.get('days') ?? '180', 10) || 180));
  const strict = searchParams.get('strict') === '1';

  // Active, non-archived email connections only.
  const { data: connections } = await supabase
    .from('email_connections')
    .select('*')
    .eq('user_id', user.id)
    .eq('status', 'active')
    .is('archived_at', null);

  if (!connections || connections.length === 0) {
    return NextResponse.json({ threads: [], connections: [], reason: 'no_email_connection' });
  }

  const all: BrowsedThread[] = [];
  const errors: string[] = [];
  for (const conn of connections) {
    try {
      const provider = (conn.provider_type ?? '').toLowerCase();
      if (provider === 'google' || provider === 'gmail') {
        all.push(...await listGmailRecent(conn, q, days, !strict));
      } else if (provider === 'microsoft' || provider === 'outlook') {
        all.push(...await listOutlookRecent(conn, q, days));
      }
    } catch (err) {
      errors.push(`${conn.email_address}: ${err instanceof Error ? err.message : 'fetch failed'}`);
    }
  }

  // Dedupe identical emails surfacing in multiple inboxes. Paul
  // reported (2026-04-29) a search for "alice" returning the same
  // Enterprise Rent-a-Car email twice — once per Gmail connection
  // — because Gmail filter-forwarding had copied it between his two
  // Workspace inboxes. Both hits are technically real but show as
  // confusing duplicates. Collapse them by content fingerprint
  // (sender + subject + minute-rounded latestDate); merge the
  // inbox-list so we still tell the user which inboxes hold a copy.
  const dedupeKey = (t: BrowsedThread) =>
    [
      (t.senderAddress || '').toLowerCase(),
      (t.subject || '').toLowerCase().trim(),
      // Round to nearest minute — Gmail and Outlook can disagree on
      // sub-second timestamps for the same forwarded email.
      Math.floor(new Date(t.latestDate).getTime() / 60_000),
    ].join('|');

  const merged = new Map<string, BrowsedThread & { inInboxes: string[] }>();
  for (const t of all) {
    const key = dedupeKey(t);
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, { ...t, inInboxes: [t.emailAddress] });
    } else {
      // Already seen in another inbox. Add this inbox to the list and
      // keep the entry with the most messages (more complete history).
      if (!existing.inInboxes.includes(t.emailAddress)) {
        existing.inInboxes.push(t.emailAddress);
      }
      if (t.messageCount > existing.messageCount) {
        merged.set(key, { ...t, inInboxes: existing.inInboxes });
      }
    }
  }

  // Sort newest first; cap at 50 across all inboxes so the picker
  // stays usable on mobile.
  const out = Array.from(merged.values())
    .sort((a, b) => new Date(b.latestDate).getTime() - new Date(a.latestDate).getTime())
    .slice(0, 50);
  return NextResponse.json({
    threads: out,
    connections: connections.map((c) => ({ id: c.id, email_address: c.email_address, provider: c.provider_type })),
    errors: errors.length > 0 ? errors : undefined,
  });
}
