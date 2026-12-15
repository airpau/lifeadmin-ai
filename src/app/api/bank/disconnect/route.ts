import { isRetiredApi, retiredResponse } from '@/lib/retired-routes';
/**
 * POST /api/bank/disconnect
 *
 * Body: {
 *   connectionId?: string;
 *   accountId?: string;     // optional — scope to one account inside a multi-account consent
 *   mode?: 'keep_history' | 'delete_transactions' | 'erase_all';
 *   reason?: string;
 * }
 *
 * Three modes for handling the user's transaction history when they
 * remove a bank:
 *
 *   keep_history (default)
 *     Just revokes the consent. Transactions stay visible in the Money
 *     Hub forever — useful when the user closed the card but wants the
 *     spending history retained for analysis.
 *
 *   delete_transactions
 *     Revokes consent AND sets deleted_at on every transaction tied to
 *     the connection. The 30-day purge cron later removes them
 *     permanently. Until then, the user can restore via
 *     /api/bank/restore. Useful when switching banks and not caring
 *     about the old data.
 *
 *   erase_all
 *     Revokes consent, hard-deletes every transaction tied to the
 *     connection, hard-deletes the connection row, audit-logged
 *     irrevocably. Used for GDPR right-to-erasure requests. Cannot
 *     be undone.
 *
 * Per-account scoping (`accountId`):
 *   Yapily often groups multiple accounts (current, savings,
 *   credit card) under one consent — Paul's modelo-sandbox connection
 *   shows three. When the caller supplies `accountId`, we narrow every
 *   operation to that single account: txns are filtered by account_id,
 *   the account is removed from `bank_connections.account_ids`, and the
 *   connection row is left active for the remaining accounts. If the
 *   account list goes empty as a result, we revoke the whole connection
 *   the same way the legacy connection-level path does.
 *
 * All paths write to bank_disconnect_audit with the row count + the
 * account scope so we have a paper trail.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createClient as createAdmin } from '@supabase/supabase-js';
import { deleteConsent } from '@/lib/yapily';

type DisconnectMode = 'keep_history' | 'delete_transactions' | 'erase_all';

function getAdmin() {
  return createAdmin(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );
}

/**
 * Best-effort revoke of the upstream Yapily consent. We never block local
 * cleanup on this — if Yapily is down, we still want the user's bank
 * disappearing from their dashboard. Logged failures get surfaced via the
 * standard error path (Sentry / Telegram alerts) so we can chase them.
 *
 * 404 from Yapily means the consent is already gone, which is the exact
 * end-state we're trying to achieve, so deleteConsent() treats it as
 * success (no throw).
 */
async function revokeYapilyConsentIfPossible(
  consentId: string | null | undefined,
  connectionId?: string | null,
): Promise<void> {
  if (!consentId) return; // legacy connection without yapily_consent_id — nothing to revoke
  const admin = getAdmin();
  const attemptedAt = new Date().toISOString();
  try {
    await deleteConsent(consentId);
    // Success (including Yapily's 404, which deleteConsent treats as
    // already-gone). Clear any queued retry from a previous attempt.
    if (connectionId) {
      await admin
        .from('bank_connections')
        .update({
          pending_yapily_revoke: false,
          revoke_last_attempt_at: attemptedAt,
          revoke_last_error: null,
        })
        .eq('id', connectionId);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'unknown';
    console.error(`[bank.disconnect] yapily deleteConsent failed for ${consentId}: ${msg}`);
    // Build review step 8: do NOT let this fail silently. The row is about
    // to be marked revoked locally while the consent is still live at the
    // bank — queue it so the daily consent-renewal cron keeps trying. The
    // error text carries Yapily's tracingId (see yapilyRequest), which is
    // what support would need.
    if (connectionId) {
      const { error: flagErr } = await admin
        .from('bank_connections')
        .update({
          pending_yapily_revoke: true,
          revoke_last_attempt_at: attemptedAt,
          revoke_last_error: msg.slice(0, 500),
        })
        .eq('id', connectionId);
      if (flagErr) {
        // Last resort — if we can't even queue it, make the log loud.
        console.error(
          `[bank.disconnect] CRITICAL: could not queue revoke retry for connection=${connectionId} consent=${consentId}. Consent may remain live at the bank. ${flagErr.message}`,
        );
      }
    } else {
      console.error(
        `[bank.disconnect] revoke failed for consent=${consentId} with no connectionId to queue against — consent may remain live at the bank`,
      );
    }
  }
}

export async function POST(request: NextRequest) {
  if (isRetiredApi('/api/bank/disconnect')) return retiredResponse();
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const connectionId: string | undefined = body?.connectionId;
  const accountId: string | undefined = body?.accountId?.trim() || undefined;
  const mode: DisconnectMode = body?.mode === 'delete_transactions'
    ? 'delete_transactions'
    : body?.mode === 'erase_all'
      ? 'erase_all'
      : 'keep_history';

  if (!connectionId) {
    // Legacy "revoke everything" path for callers that don't pass an id.
    // Stays at keep_history semantics for backwards compatibility.
    // Best-effort revoke each consent on Yapily's side too — we can't
    // tell from here which provider each row uses, so we just attempt
    // the call and let yapily_consent_id being null short-circuit it.
    const adminBulk = getAdmin();
    const { data: bulkRows } = await adminBulk
      .from('bank_connections')
      .select('id, yapily_consent_id')
      .eq('user_id', user.id)
      .in('status', ['active', 'expired', 'token_expired', 'expired_legacy', 'expiring_soon']);
    if (bulkRows?.length) {
      // Pass the row id so a failed upstream revoke gets queued for retry
      // rather than vanishing into a log line (build review step 8).
      await Promise.all(
        bulkRows.map((r) => revokeYapilyConsentIfPossible(r.yapily_consent_id, r.id)),
      );
    }
    const { error } = await supabase
      .from('bank_connections')
      .update({ status: 'revoked', updated_at: new Date().toISOString() })
      .eq('user_id', user.id)
      .in('status', ['active', 'expired', 'token_expired', 'expired_legacy', 'expiring_soon']);
    if (error) return NextResponse.json({ error: 'Failed to disconnect' }, { status: 500 });
    import('@/lib/posthog-server')
      .then(({ captureServer }) => {
        captureServer('bank_disconnected', user.id, {
          mode: 'keep_history',
          scope: 'all_connections',
        });
      })
      .catch(() => { /* non-fatal */ });
    return NextResponse.json({ ok: true, mode: 'keep_history' });
  }

  // Look up the connection so we can record bank_name/provider in the
  // audit row (especially important for erase_all where we then delete
  // the row) and revoke the upstream Yapily consent.
  const admin = getAdmin();
  const { data: conn, error: connErr } = await admin
    .from('bank_connections')
    .select('id, user_id, bank_name, provider, status, account_ids, account_display_names, yapily_consent_id')
    .eq('id', connectionId)
    .eq('user_id', user.id)
    .maybeSingle();
  if (connErr || !conn) {
    return NextResponse.json({ error: 'Connection not found' }, { status: 404 });
  }

  // If accountId is provided, validate it's actually one of the
  // connection's accounts. Refusing here protects against support-agent
  // typos leaking activity into the wrong scope and stops a stale UI
  // from sending a now-removed accountId.
  const allAccountIds: string[] = Array.isArray(conn.account_ids) ? conn.account_ids : [];
  const allAccountNames: string[] = Array.isArray(conn.account_display_names) ? conn.account_display_names : [];
  if (accountId && !allAccountIds.includes(accountId)) {
    return NextResponse.json({ error: `Account ${accountId} is not on connection ${connectionId}` }, { status: 404 });
  }
  const accountIndex = accountId ? allAccountIds.indexOf(accountId) : -1;
  const accountDisplayName = accountIndex >= 0 ? (allAccountNames[accountIndex] ?? null) : null;

  // Decide whether this op should also revoke the connection row
  // entirely. Three cases:
  //   - No accountId provided: classic connection-level disconnect.
  //   - accountId provided AND it's the only account on the connection:
  //     after removing it, the consent is empty → revoke.
  //   - accountId provided AND there are other accounts left: keep
  //     the connection active for the remainder.
  const isAccountScoped = !!accountId;
  const remainingAccountIds = isAccountScoped ? allAccountIds.filter((id) => id !== accountId) : [];
  const remainingAccountNames = isAccountScoped
    ? allAccountIds
        .map((id, i) => (id === accountId ? null : allAccountNames[i] ?? null))
        .filter((n): n is string => n !== null)
    : [];
  const willRevokeConnection = !isAccountScoped || remainingAccountIds.length === 0;

  // If this disconnect is going to revoke the entire connection (rather
  // than just trim one account off a multi-account consent), revoke the
  // upstream Yapily consent too. We do this BEFORE the local mutations
  // so a Yapily-side success isn't followed by a local failure that
  // leaves us out of sync. Per Migle's compliance requirement (29 Apr
  // call): user-initiated disconnect must reach Yapily, not just flip
  // local rows.
  if (willRevokeConnection) {
    await revokeYapilyConsentIfPossible(conn.yapily_consent_id, connectionId);
  }

  let transactionsAffected = 0;

  // Helper that applies the chosen mode-specific filter to the
  // bank_transactions query. Both the count and the mutation paths
  // need the same filter so we avoid count/mutation drift.
  const applyTxnScope = <Q extends { eq: (col: string, val: string) => Q }>(q: Q) => {
    let query = q.eq('user_id', user.id).eq('connection_id', connectionId);
    if (isAccountScoped && accountId) {
      query = query.eq('account_id', accountId);
    }
    return query;
  };

  if (mode === 'delete_transactions' || mode === 'erase_all') {
    let countQuery = admin
      .from('bank_transactions')
      .select('id', { count: 'exact', head: true })
      .is('deleted_at', null);
    countQuery = applyTxnScope(countQuery);
    const { count } = await countQuery;
    transactionsAffected = count ?? 0;
  }

  const now = new Date().toISOString();

  if (mode === 'erase_all') {
    // Hard delete transactions first (FK).
    let delQuery = admin.from('bank_transactions').delete();
    delQuery = applyTxnScope(delQuery);
    const { error: txErr } = await delQuery;
    if (txErr) {
      return NextResponse.json({ error: `Erase failed at transactions: ${txErr.message}` }, { status: 500 });
    }
    if (willRevokeConnection) {
      // Whole consent goes — drop the connection row entirely.
      const { error: connDelErr } = await admin
        .from('bank_connections')
        .delete()
        .eq('id', connectionId)
        .eq('user_id', user.id);
      if (connDelErr) {
        return NextResponse.json({ error: `Erase failed at connection: ${connDelErr.message}` }, { status: 500 });
      }
    } else {
      // Account-scoped erase: keep the connection for remaining
      // accounts, just trim the lists so the gone account stops
      // surfacing in any UI driven off bank_connections.
      const { error: connUpdErr } = await admin
        .from('bank_connections')
        .update({
          account_ids: remainingAccountIds,
          account_display_names: remainingAccountNames,
          updated_at: now,
        })
        .eq('id', connectionId)
        .eq('user_id', user.id);
      if (connUpdErr) {
        return NextResponse.json({ error: `Erase failed at connection update: ${connUpdErr.message}` }, { status: 500 });
      }
    }
  } else if (mode === 'delete_transactions') {
    let updQuery = admin.from('bank_transactions').update({ deleted_at: now }).is('deleted_at', null);
    updQuery = applyTxnScope(updQuery);
    const { error: txErr } = await updQuery;
    if (txErr) {
      return NextResponse.json({ error: `Soft-delete failed: ${txErr.message}` }, { status: 500 });
    }
    if (willRevokeConnection) {
      const { error: connErr2 } = await admin
        .from('bank_connections')
        .update({ status: 'revoked', updated_at: now })
        .eq('id', connectionId)
        .eq('user_id', user.id);
      if (connErr2) {
        return NextResponse.json({ error: `Revoke failed: ${connErr2.message}` }, { status: 500 });
      }
    } else {
      const { error: connUpdErr } = await admin
        .from('bank_connections')
        .update({
          account_ids: remainingAccountIds,
          account_display_names: remainingAccountNames,
          updated_at: now,
        })
        .eq('id', connectionId)
        .eq('user_id', user.id);
      if (connUpdErr) {
        return NextResponse.json({ error: `Trim accounts failed: ${connUpdErr.message}` }, { status: 500 });
      }
    }
  } else {
    // keep_history mode
    if (willRevokeConnection) {
      // Classic connection-level revoke — txns left visible.
      const { error: connErr2 } = await admin
        .from('bank_connections')
        .update({ status: 'revoked', updated_at: now })
        .eq('id', connectionId)
        .eq('user_id', user.id);
      if (connErr2) {
        return NextResponse.json({ error: `Revoke failed: ${connErr2.message}` }, { status: 500 });
      }
    } else {
      // Account-scoped keep_history: connection stays active for the
      // other accounts; we just trim this account out of the consent
      // arrays. Existing transactions for the removed account stay
      // queryable until the user explicitly deletes them.
      const { error: connUpdErr } = await admin
        .from('bank_connections')
        .update({
          account_ids: remainingAccountIds,
          account_display_names: remainingAccountNames,
          updated_at: now,
        })
        .eq('id', connectionId)
        .eq('user_id', user.id);
      if (connUpdErr) {
        return NextResponse.json({ error: `Trim accounts failed: ${connUpdErr.message}` }, { status: 500 });
      }
    }
  }

  // Audit log every disconnect, even keep_history, so we have a single
  // source of truth for "when did the user remove which bank with what
  // intent?" — useful for support, GDPR proofs, and product analytics.
  await admin.from('bank_disconnect_audit').insert({
    user_id: user.id,
    connection_id: mode === 'erase_all' && willRevokeConnection ? null : connectionId,
    bank_name: conn.bank_name,
    provider: conn.provider,
    mode,
    transactions_affected: transactionsAffected,
    reason: body?.reason ?? null,
    account_id: accountId ?? null,
    account_display_name: accountDisplayName,
  });

  // PostHog server-side funnel event — a user removed a bank (or trimmed
  // one account off a multi-account consent). Captures the churn signal
  // and which disconnect mode they chose. Fire-and-forget.
  import('@/lib/posthog-server')
    .then(({ captureServer }) => {
      captureServer('bank_disconnected', user.id, {
        mode,
        provider: conn.provider || 'yapily',
        bank_name: conn.bank_name || null,
        connection_revoked: willRevokeConnection,
        account_scoped: isAccountScoped,
        transactions_affected: transactionsAffected,
      });
    })
    .catch(() => { /* non-fatal */ });

  return NextResponse.json({
    ok: true,
    mode,
    transactionsAffected,
    bankName: conn.bank_name,
    accountId: accountId ?? null,
    accountDisplayName,
    connectionRevoked: willRevokeConnection,
    remainingAccountCount: isAccountScoped ? remainingAccountIds.length : 0,
  });
}
