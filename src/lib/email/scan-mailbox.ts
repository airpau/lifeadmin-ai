import type { SupabaseClient } from '@supabase/supabase-js';
import { scanEmailsForOpportunities, type Opportunity } from '@/lib/gmail';
import { scanOutlookForOpportunities } from '@/lib/outlook';
import { clampSinceToWindow, type EmailScanWindow } from '@/lib/email-scan-window';
import { scanImap, type ImapCredentials } from './imap-analysis';
import {
  getScanAccessToken, markConnectionNeedsReauth, scanProviderOf, type OAuthConnectionRow,
} from './oauth-connections';
import { saveScan } from './save-scan';

export type Mailbox = OAuthConnectionRow & ImapCredentials;
export interface ScanOptions {
  window: EmailScanWindow;
  deadline: number;
  full?: boolean;
  preview?: boolean;
  scheduled?: boolean;
  onClassify?: () => Promise<void>;
}

export type ScanOutcome = {
  provider_email: string;
  provider_type: string;
  status: 'scanned' | 'partial' | 'skipped' | 'needs_reauth' | 'error';
  error?: string;
  emailsFound: number;
  emailsScanned: number;
  billsAdded?: number;
  opportunities: Opportunity[];
};

export function incomplete(
  conn: Mailbox, status: 'skipped' | 'needs_reauth' | 'error', error: string,
): ScanOutcome {
  return {
    provider_email: conn.email_address, provider_type: conn.provider_type, status, error,
    emailsFound: 0, emailsScanned: 0, opportunities: [],
  };
}

const reconnect = 'Reconnect this inbox to continue scanning.';
const retry = 'Could not finish scanning this inbox. Please try again later.';

export async function scanMailbox(db: SupabaseClient, conn: Mailbox, options: ScanOptions): Promise<ScanOutcome> {
  if (['expired', 'needs_reauth'].includes(conn.status)) return incomplete(conn, 'needs_reauth', reconnect);
  if (conn.status !== 'active') return incomplete(conn, 'skipped', 'This inbox is inactive.');
  const provider = conn.auth_method === 'imap' ? 'imap'
    : conn.auth_method === 'oauth' ? scanProviderOf(conn.provider_type) : null;
  if (!provider) return incomplete(conn, 'skipped', 'This inbox type does not support scanning.');
  if (options.deadline - Date.now() < 60_000) {
    return incomplete(conn, 'skipped', 'The scan ran out of time before reaching this inbox. Please try again.');
  }
  // Save the start, never the end. Messages arriving during the scan still need review.
  const startedAt = new Date().toISOString();
  const sinceISO = clampSinceToWindow(
    !options.full && conn.last_full_scanned_at ? conn.last_scanned_at : null, options.window,
  );
  const params = {
    userId: conn.user_id, sinceISO, lookbackDays: options.window.days,
    fetchDeadlineAt: options.deadline - 45_000, onClassify: options.onClassify,
  };
  const connection = () => db.from('email_connections');
  try {
    let result;
    if (provider === 'imap') {
      result = await scanImap(conn, params);
    } else {
      const token = await getScanAccessToken(db, conn);
      if (!token.ok) return token.reason === 'needs_reauth'
        ? incomplete(conn, 'needs_reauth', reconnect) : incomplete(conn, 'error', retry);
      result = provider === 'google'
        ? await scanEmailsForOpportunities(token.accessToken, params)
        : await scanOutlookForOpportunities(token.accessToken, params);
    }
    const { emailsFound, emailsScanned } = result;
    const source = provider === 'google' ? 'gmail' : provider;
    let partial = !!result.partial;
    let billsAdded = 0;
    let opportunities = result.opportunities;
    if (!options.preview) {
      // Recheck consent after a potentially long read.
      const { data: active, error } = await connection().select('id').eq('id', conn.id)
        .eq('user_id', conn.user_id).eq('status', 'active').is('archived_at', null).maybeSingle();
      if (error) return incomplete(conn, 'error', retry);
      if (!active) return incomplete(conn, 'skipped', 'This inbox is no longer active.');
      opportunities = await saveScan(db, conn.user_id, conn.id, source, opportunities, options.scheduled, count => {
        billsAdded = count;
      });
      const stamp = partial
        ? { last_error: 'Inbox scan incomplete. Please retry.', last_error_at: new Date().toISOString() }
        : {
            last_scanned_at: startedAt, ...(!sinceISO ? { last_full_scanned_at: startedAt } : {}),
            emails_scanned: (conn.emails_scanned ?? 0) + emailsScanned,
            last_error: null, last_error_at: null,
          };
      const { error: stampError, data: updated } = await connection().update(stamp)
        .eq('id', conn.id).eq('user_id', conn.user_id).eq('status', 'active')
        .is('archived_at', null).select('id').maybeSingle();
      if (stampError || !updated) partial = true;
    }
    return {
      provider_email: conn.email_address, provider_type: conn.provider_type,
      emailsFound, emailsScanned, opportunities, billsAdded,
      status: partial ? 'partial' : 'scanned',
      ...(partial ? { error: 'This scan was incomplete. Please try this inbox again.' } : {}),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (/AUTHENTICATIONFAILED|Invalid credentials|Gmail access denied \(401\)|Microsoft mailbox search failed \(401\)/i.test(message)) {
      await markConnectionNeedsReauth(db, conn.id, reconnect);
      return incomplete(conn, 'needs_reauth', reconnect);
    }
    await connection().update({ last_error: retry, last_error_at: new Date().toISOString() })
      .eq('id', conn.id).eq('user_id', conn.user_id).eq('status', 'active').is('archived_at', null);
    return incomplete(conn, 'error', retry);
  }
}

export function scanReport(results: ScanOutcome[]) {
  const summary = results.map(({ opportunities, ...rest }) => ({ ...rest, count: opportunities.length }));
  const accounts = summary.map(({ provider_email, status, emailsFound, emailsScanned, error, count }) =>
    ({ email: provider_email, status, emailsFound, emailsScanned, error, opportunities: count }));
  const opportunities = results.flatMap(r => r.opportunities);
  const inboxesScanned = results.filter(r => r.status === 'scanned').length;
  const inboxesPartial = results.filter(r => r.status === 'partial').length;
  const success = inboxesScanned + inboxesPartial > 0;
  const needsReauth = results.every(r => r.status === 'needs_reauth');
  return {
    status: success ? 200 : needsReauth ? 401 : 502,
    body: {
      summary, accounts, opportunities, opportunityCount: opportunities.length,
      inboxesScanned, inboxesPartial, inboxesAttempted: results.length,
      billsAdded: results.reduce((total, r) => total + (r.billsAdded ?? 0), 0),
      emailsFound: results.reduce((total, r) => total + r.emailsFound, 0),
      emailsScanned: results.reduce((total, r) => total + r.emailsScanned, 0),
      partial: success && inboxesScanned < results.length,
      scannedAt: new Date().toISOString(),
      ...(!success ? { error: needsReauth ? reconnect : 'No inbox could be scanned. Check the inbox details and try again.' } : {}),
    },
  };
}
