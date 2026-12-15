import { errorMessage } from '@/lib/error-message';
import { isRetiredApi, retiredResponse } from '@/lib/retired-routes';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createClient as createAdmin } from '@supabase/supabase-js';
import {
  getAccounts,
  getAllTransactions,
  triageConsentFailure,
  yapilySleep,
  PER_CONSENT_CALL_DELAY_MS,
} from '@/lib/yapily';
import { resolveTransactionWindow } from '@/lib/yapily/sync-window';
import { decrypt } from '@/lib/encrypt';
import { snapshotAccounts, upsertYapilyTransactions, type AccountSnapshot } from '@/lib/yapily/connection-store';
import { recordConsentFailure, clearConsentFailures } from '@/lib/yapily/consent-failure-tracker';
import { staleClaimCutoff } from '@/lib/yapily/sync-scheduler';
import { detectRecurring } from '@/lib/detect-recurring';
import { getUserPlan } from '@/lib/get-user-plan';
import { isAtLeastPro } from '@/lib/tier-rank';
import { triggerSheetsExport } from '@/lib/trigger-sheets-export';
import {
  TIER_CONFIG,
  GLOBAL_DAILY_API_CEILING,
  getTodayApiCallCount,
  checkAndAlertCeiling,
  sendTelegramAlert,
} from '@/lib/bank-tier-config';

// Raised with the cron on 2026-08-21: Yapily's polling guidance adds a
// deliberate 5s gap between accounts on one consent, plus a retry
// ladder starting at 5s.
export const maxDuration = 300;

interface BankConnection {
  id: string;
  user_id: string;
  provider: string;
  consent_token: string | null;
  consent_expires_at: string | null;
  /** Yapily's underlying consent identifier — see bank-sync route.
   *  Lets a 401/403 be verified via GET /consents/{id} (build review
   *  step 6) instead of inferred from the error message. */
  yapily_consent_id: string | null;
  access_token: string | null;
  refresh_token: string | null;
  token_expires_at: string | null;
  account_ids: string[] | null;
  account_identifications_hashes: string[] | null;
  account_display_names: string[] | null;
  bank_name: string | null;
  status: string;
  last_synced_at: string | null;
  /** Yapily's 90-day PS21/19 reconfirmation deadline. Read by
   *  triageConsentFailure to tell a genuine reconfirmation from a
   *  bank-side teardown — they share a consent status. */
  consent_reconfirm_by: string | null;
  last_manual_sync_at: string | null;
}

function getAdmin() {
  return createAdmin(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

/**
 * POST /api/bank/sync-now
 *
 * Pro-only manual bank sync with rate limiting:
 * - 6-hour cooldown per connection
 * - Max 3 manual syncs per day total across all accounts
 * - Global 500-call/day API ceiling (shared with cron)
 *
 * Body: { connectionId?: string } — omit to sync all active connections
 */
export async function POST(request: NextRequest) {
  if (isRetiredApi('/api/bank/sync-now')) return retiredResponse();
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Pro-only feature.
  //
  // The hardcoded `user.email === 'sheva.tests.2026@outlook.com'` bypass
  // was a production backdoor — anyone controlling that mailbox got
  // Pro-gated Open Banking syncs against the shared API ceiling. It is
  // now limited to non-production environments only.
  const isTestUser =
    process.env.NODE_ENV !== 'production' &&
    user.email === 'sheva.tests.2026@outlook.com';
  //
  // isAtLeastPro, not !== 'pro' — Household is entitled to
  // on-demand sync exactly as Pro is.
  const plan = await getUserPlan(user.id);
  if (!isAtLeastPro(plan.tier) && !isTestUser) {
    const msg = plan.tier === 'essential'
      ? 'Manual sync is a Pro feature. Upgrade to Pro for on-demand syncing.'
      : 'Manual sync requires an Essential or Pro plan.';
    return NextResponse.json({ error: msg, upgradeRequired: true, upgradeUrl: '/pricing' }, { status: 403 });
  }

  const config = TIER_CONFIG.pro;

  // Check daily manual sync limit (3 per day)
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);

  const { count: todaySyncCount } = await supabase
    .from('bank_sync_log')
    .select('*', { count: 'exact', head: true })
    .eq('user_id', user.id)
    .eq('trigger_type', 'manual')
    .eq('status', 'success')
    .gte('created_at', todayStart.toISOString());

  if ((todaySyncCount ?? 0) >= config.manualSyncDailyLimit) {
    return NextResponse.json(
      {
        error: `You've reached your daily limit of ${config.manualSyncDailyLimit} manual syncs. Resets at midnight.`,
        rateLimited: true,
        dailyLimitReached: true,
      },
      { status: 429 }
    );
  }

  // Check global daily API ceiling
  const admin = getAdmin();
  const totalCallsToday = await getTodayApiCallCount(admin);

  if (totalCallsToday >= GLOBAL_DAILY_API_CEILING) {
    await sendTelegramAlert(
      `🚨 *Open Banking API ceiling reached*\n\n` +
      `Daily limit of ${GLOBAL_DAILY_API_CEILING} API calls hit.\n` +
      `Manual sync blocked. Resets at midnight UTC.`
    );
    return NextResponse.json(
      { error: 'Service temporarily limited. Please try again tomorrow.' },
      { status: 503 }
    );
  }

  // Parse optional connectionId from body
  let connectionId: string | undefined;
  try {
    const body = await request.json();
    connectionId = body?.connectionId;
  } catch {
    // No body — sync all connections
  }

  // Fetch syncable bank connection(s).
  //
  // This deliberately mirrors the daily cron's filter (see
  // api/cron/bank-sync/route.ts) rather than matching only 'active'.
  // Consent statuses roll as Open Banking consent ages, so a connection
  // spends real time in token_expired / expiring_soon. Filtering to
  // 'active' meant Sync now silently fired no Yapily call at all on
  // exactly the connections a user is trying to repair: they saw a
  // dead button and no explanation. Attempting the sync is also what
  // surfaces the 403, which drives the re-consent prompt.
  let connectionsQuery = supabase
    .from('bank_connections')
    .select('*')
    .eq('user_id', user.id)
    .in('status', ['active', 'token_expired', 'expiring_soon'])
    .eq('provider', 'yapily');

  if (connectionId) {
    connectionsQuery = connectionsQuery.eq('id', connectionId);
  }

  const { data: connections } = await connectionsQuery;

  if (!connections || connections.length === 0) {
    return NextResponse.json(
      { error: 'No bank connections found to sync. Connect a bank account to get started.' },
      { status: 400 },
    );
  }

  // Enforce 6-hour cooldown on the target connection(s)
  const cooldownMs = config.manualSyncCooldownHours * 60 * 60 * 1000;
  const primaryConn = connections[0];

  if (primaryConn.last_manual_sync_at) {
    const lastSyncTime = new Date(primaryConn.last_manual_sync_at).getTime();
    const cooldownRemaining = lastSyncTime + cooldownMs - Date.now();

    if (cooldownRemaining > 0) {
      const hoursLeft = Math.floor(cooldownRemaining / 3_600_000);
      const minsLeft = Math.floor((cooldownRemaining % 3_600_000) / 60_000);
      return NextResponse.json(
        {
          error: `Sync cooldown active. Available again in ${hoursLeft}h ${minsLeft}m.`,
          rateLimited: true,
          cooldownRemainingMs: cooldownRemaining,
        },
        { status: 429 }
      );
    }
  }

  // Run sync for each connection
  // (The fixed 89-day lookback that used to live here is gone — the
  //  window is now resolved per account. It also silently differed from
  //  the cron's 90, for no reason anyone recorded.)

  let totalSynced = 0;
  let totalReturned = 0;
  let apiCallsMade = 0;
  const now = new Date().toISOString();

  for (const conn of connections as BankConnection[]) {
    let transactionSyncSucceeded = false;
    // Diagnostic columns Paul added live 2026-05-15. Populated below
    // so a manual "Sync now" click leaves a log row with the same
    // observability as a cron run.
    let syncFromDate: string | null = null;
    let syncToDate: string | null = null;
    let connectionReturned = 0;
    let connectionSynced = 0;
    // True only when a per-account Yapily call returns a consent/token
    // expiry signal (see isYapilyConsentExpiryError). Generic 403s (e.g.
    // insufficient_rights, feature_not_supported) DO NOT flip this — they
    // mean the consent is healthy but the specific endpoint isn't
    // available, so the bank stays connected.
    let consentExpiryDetected = false;
    const accountErrors: string[] = [];

    // ── Claim the connection ──────────────────────────────────────
    //
    // Same guard as the cron (see api/cron/bank-sync/route.ts). The
    // 6-hour manual cooldown above stops a user spamming the button,
    // but it does nothing about a manual sync landing on top of a
    // scheduled one: both would then issue Yapily calls carrying the
    // SAME consent token at the same moment. Migle flagged that
    // specifically — it produces spurious 400s and can trip consent
    // expiry, which drops the bank connection entirely.
    //
    // Rather than fail the user's click, we let them know the sync is
    // already running.
    const { data: claimedRows } = await admin
      .from('bank_connections')
      .update({ sync_claimed_at: new Date().toISOString() })
      .eq('id', conn.id)
      .or(`sync_claimed_at.is.null,sync_claimed_at.lt.${staleClaimCutoff()}`)
      .select('id');

    if (!claimedRows || claimedRows.length === 0) {
      accountErrors.push('sync already in progress');
      console.log(`[sync-now] conn=${conn.id} already claimed — skipping`);
      continue;
    }

    try {
      if (!conn.consent_token) {
        await supabase
          .from('bank_connections')
          .update({ status: 'expired', updated_at: now })
          .eq('id', conn.id);

        await supabase.from('bank_sync_log').insert({
          user_id: user.id,
          connection_id: conn.id,
          trigger_type: 'manual',
          status: 'failed',
          api_calls_made: apiCallsMade,
          error_message: 'No consent token — reconnect required',
        });
        continue;
      }

      // Check consent expiry (Yapily consents are valid for 90 days)
      if (conn.consent_expires_at) {
        const expiresAt = new Date(conn.consent_expires_at).getTime();
        if (Date.now() >= expiresAt) {
          await supabase
            .from('bank_connections')
            .update({ status: 'expired', updated_at: now })
            .eq('id', conn.id);

          await supabase.from('bank_sync_log').insert({
            user_id: user.id,
            connection_id: conn.id,
            trigger_type: 'manual',
            status: 'failed',
            api_calls_made: apiCallsMade,
            error_message: 'Consent expired — reconnect required',
          });
          continue;
        }
      }

      const consentToken = decrypt(conn.consent_token);

      // GET /accounts at most once per connection — see the equivalent
      // note in cron/bank-sync/route.ts. Two independent backfill
      // guards used to fire two identical calls on the same consent
      // token, back to back.
      let _accountsPromise: ReturnType<typeof getAccounts> | null = null;
      const loadAccounts = () => {
        if (!_accountsPromise) {
          apiCallsMade++;
          _accountsPromise = getAccounts(consentToken);
        }
        return _accountsPromise;
      };

      let accountIds = conn.account_ids || [];
      if (accountIds.length === 0 || !conn.bank_name) {
        try {
          const accounts = await loadAccounts();
          const bankName = accounts[0]?.institution?.name || null;
          accountIds = accounts.map((a) => a.id);
          const displayNames = accounts.map((a) => a.accountNames?.[0]?.name || a.type || 'Account');
          await supabase.from('bank_connections').update({
            bank_name: bankName,
            account_display_names: displayNames,
            account_ids: accountIds,
          }).eq('id', conn.id);
        } catch (err) {
          console.error(`Sync: Yapily account refresh error for ${conn.id}:`, errorMessage(err, '') || err);
        }
      }

      if (accountIds.length === 0) {
        await supabase.from('bank_sync_log').insert({
          user_id: user.id,
          connection_id: conn.id,
          trigger_type: 'manual',
          status: 'failed',
          api_calls_made: apiCallsMade,
          error_message: 'No bank accounts available to sync',
        });
        continue;
      }

      // ── Backfill account_identifications_hashes if missing ──
      // (same logic as the cron — see bank-sync/route.ts for full rationale)
      let storedHashes: string[] = Array.isArray(conn.account_identifications_hashes)
        ? conn.account_identifications_hashes
        : [];
      let storedDisplayNames: string[] = Array.isArray(conn.account_display_names)
        ? conn.account_display_names
        : [];

      if (storedHashes.length === 0 || storedHashes.length < accountIds.length) {
        try {
          const accounts = await loadAccounts();
          const snapshots = snapshotAccounts(accounts);
          const newHashes = snapshots.map((s) => s.accountIdentificationsHash ?? '');
          const newDisplayNames = snapshots.map((s) => s.displayName);
          if (newHashes.length > 0 && newHashes.some((h) => h.length > 0)) {
            await admin
              .from('bank_connections')
              .update({
                account_identifications_hashes: newHashes,
                account_display_names: newDisplayNames,
                account_ids: snapshots.map((s) => s.yapilyAccountId),
                updated_at: now,
              })
              .eq('id', conn.id);
            storedHashes = newHashes;
            storedDisplayNames = newDisplayNames;
            accountIds = snapshots.map((s) => s.yapilyAccountId);
          }
        } catch (err) {
          console.error(`Manual sync: hash backfill failed for ${conn.id}:`, errorMessage(err));
          await supabase.from('bank_sync_log').insert({
            user_id: user.id,
            connection_id: conn.id,
            trigger_type: 'manual',
            status: 'failed',
            api_calls_made: apiCallsMade,
            error_message: `Hash backfill failed: ${errorMessage(err)}`,
          });
          continue;
        }
      }

      // Route through the connection-store so manual syncs use the
      // same dedup invariants as the OAuth callback's initial-sync.
      // The OLD upsert pattern keyed on (user_id, transaction_id) and
      // bypassed the stable_tx_hash partial unique index — Modelo
      // Sandbox happily reissued fresh transaction_ids on every call,
      // so each manual Sync click inserted ~2000 phantom duplicates
      // (Paul, 2026-04-28). Keying on stable_tx_hash + account hash
      // makes the second sync a pure no-op.
      // Full ISO 8601 datetime — Yapily rejects date-only strings on
      // the from / before pagination filters with HTTP 400 (see commit
      // 1e033d08 from 2026-05-07). The cron path was fixed then; this
      // manual-sync path was missed, so every "Sync now" click against
      // HSBC Business returned 0 transactions silently.
      // The window is resolved per account below, from the newest
      // stored transaction — see src/lib/yapily/sync-window.ts. It
      // still produces full ISO 8601 datetimes, which matters: Yapily
      // rejects date-only strings on from / before with HTTP 400.
      let accountsPolled = 0;

      for (let i = 0; i < accountIds.length; i++) {
        const accountId = accountIds[i];
        const accountHash = storedHashes[i] || null;
        if (!accountHash) {
          // Legacy connection from before Phase A — skip rather than
          // insert no-hash rows the partial UNIQUE index can't dedupe.
          // The user can reconnect to repopulate hashes.
          console.warn(`Sync: connection ${conn.id} account ${accountId} has no stored hash — skipping`);
          continue;
        }

        // Delay between calls on the same consent token (Migle,
        // 2026-08-21). Not applied before the first account, so a
        // single-account "Sync now" click stays snappy.
        if (accountsPolled > 0) await yapilySleep(PER_CONSENT_CALL_DELAY_MS);
        accountsPolled++;

        const window = await resolveTransactionWindow(admin, {
          userId: user.id,
          accountId,
        });
        const fromDate = window.from;
        const toDate = window.before;
        syncFromDate = fromDate;
        syncToDate = toDate;

        try {
          // Paginating fetch — see getAllTransactions for the cursor
          // walk. Necessary because Yapily's default page size capped
          // the first page; on accounts that crossed the threshold
          // (HSBC Business, Paul 2026-05-15) the most recent
          // transactions silently fell off.
          const transactions = await getAllTransactions(accountId, consentToken, {
            from: fromDate,
            before: toDate,
          });
          const pagesFetched = Math.max(1, Math.ceil(transactions.length / 1000));
          apiCallsMade += pagesFetched;
          transactionSyncSucceeded = true;
          connectionReturned += transactions.length;
          if (transactions.length === 0) continue;

          const accountSnapshot: AccountSnapshot = {
            yapilyAccountId: accountId,
            displayName: storedDisplayNames[i] || 'Account',
            accountIdentificationsHash: accountHash,
            accountIdentificationsRaw: [],
            currency: 'GBP',
          };
          const result = await upsertYapilyTransactions({
            userId: user.id,
            connectionId: conn.id,
            account: accountSnapshot,
            transactions,
          });
          totalSynced += result.inserted;
          connectionSynced += result.inserted;
          console.log(
            `[sync-now] conn=${conn.id} account=${accountId} returned=${transactions.length} inserted=${result.inserted} duplicate=${result.skippedAsDuplicate} noHash=${result.skippedNoHash}`,
          );
        } catch (err) {
          const errorMsg = `account ${accountId}: ${errorMessage(err, '') || err}`;
          const status = (err as Error & { status?: number })?.status;
          // Build review step 6 — same authoritative triage as the cron.
          const verdict = await triageConsentFailure(
            err,
            conn.yapily_consent_id,
            `[sync-now] conn=${conn.id}`,
            { reconfirmBy: conn.consent_reconfirm_by },
          );
          if (verdict === 'fatal') {
            consentExpiryDetected = true;
            console.error(`Sync: Yapily consent expiry on ${errorMsg}`);
            accountErrors.push(errorMsg);
            break;
          }
          if (verdict === 'recovered') {
            console.log(`Sync: consent extended mid-run for ${errorMsg} — will retry next run`);
            accountErrors.push(`${errorMsg} (consent extended, retry next run)`);
            break;
          }
          // Generic Yapily error (including 403 insufficient_rights and
          // 5xx) — log and continue. Connection stays 'active'.
          console.warn(`Sync: non-fatal Yapily error on ${errorMsg}${status ? ` (status=${status})` : ''}`);
          accountErrors.push(errorMsg);
        }
      }

    if (consentExpiryDetected) {
      // Threshold-gated: a single consent-expiry signal does NOT flip
      // status. It increments the counter; only the 3rd consecutive
      // signal flips to 'expired'. See CONSENT_FAILURE_THRESHOLD.
      const detail = accountErrors.join('; ');
      const failure = await recordConsentFailure(admin, conn.id);
      const errorLabel = failure.shouldFlipExpired
        ? 'Yapily consent expired (threshold reached)'
        : `Yapily consent error ${failure.count}/3`;

      if (failure.shouldFlipExpired) {
        await admin
          .from('bank_connections')
          .update({ status: 'expired', updated_at: now })
          .eq('id', conn.id);
      } else {
        console.warn(`Sync: Yapily consent-expiry signal ${failure.count}/3 for ${conn.id} — staying active until threshold`);
      }

      await insertSyncLog(admin, {
        user_id: user.id,
        connection_id: conn.id,
        trigger_type: 'manual',
        status: 'failed',
        api_calls_made: apiCallsMade,
        error_message: `${errorLabel}: ${detail}`,
        date_range_from: syncFromDate,
        date_range_to: syncToDate,
        transactions_synced: connectionReturned,
        transactions_new: 0,
      });
      continue;
    }

    if (!transactionSyncSucceeded) {
      const detail = accountErrors.length > 0 ? accountErrors.join('; ') : 'unknown error';
      await insertSyncLog(admin, {
        user_id: user.id,
        connection_id: conn.id,
        trigger_type: 'manual',
        status: 'failed',
        api_calls_made: apiCallsMade,
        error_message: `All account sync attempts failed: ${detail}`,
        date_range_from: syncFromDate,
        date_range_to: syncToDate,
        transactions_synced: connectionReturned,
        transactions_new: 0,
      });
      continue;
    }

    totalReturned += connectionReturned;

    // Update sync timestamps
    await supabase
      .from('bank_connections')
      .update({
        last_synced_at: now,
        last_manual_sync_at: now,
        updated_at: now,
      })
      .eq('id', conn.id);

    // Clear any accumulated consent-failure counter — a successful manual
    // sync proves the consent is healthy.
    await clearConsentFailures(admin, conn.id);

    // Log success — populates the diagnostic columns Paul added live
    // 2026-05-15 so a manual sync row is now indistinguishable in
    // observability terms from a cron row.
    await insertSyncLog(admin, {
      user_id: user.id,
      connection_id: conn.id,
      trigger_type: 'manual',
      status: 'success',
      api_calls_made: apiCallsMade,
      date_range_from: syncFromDate,
      date_range_to: syncToDate,
      transactions_synced: connectionReturned,
      transactions_new: connectionSynced,
    });
    } finally {
      // In `finally` because the block above exits via `continue` on
      // several paths. A claim left set would make this connection
      // invisible to the cron until the stale cutoff — a slow leak that
      // presents as "this user's bank just stopped syncing".
      await admin
        .from('bank_connections')
        .update({ sync_claimed_at: null })
        .eq('id', conn.id);
    }
  }

  // Post-sync DB processing: fix merchant names, auto-categorise, detect recurring
  const adminClient = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  await adminClient.rpc('deduplicate_bank_transactions', { p_user_id: user.id });
  await adminClient.rpc('fix_ee_card_merchant_names', { p_user_id: user.id });
  await adminClient.rpc('auto_categorise_transactions', { p_user_id: user.id });
  await adminClient.rpc('detect_and_sync_recurring_transactions', { p_user_id: user.id });

  // Also run JS-side recurring detection for broader pattern matching
  const recurringDetected = await detectRecurring(user.id, supabase);

  // Check if we've crossed the 80% ceiling alert threshold
  await checkAndAlertCeiling(totalCallsToday, totalCallsToday + apiCallsMade);

  // Push newly-synced transactions to the user's connected Google Sheet, if any.
  // Fire-and-forget — the sheet writes happen in the background and a missing
  // or errored Sheets connection must never affect the bank sync response.
  await triggerSheetsExport(adminClient, user.id);

  return NextResponse.json({
    synced: totalSynced,
    returned: totalReturned,
    api_calls: apiCallsMade,
    recurring_detected: recurringDetected,
  });
}

/**
 * Mirror of the cron-side helper in bank-sync/route.ts. Falls back
 * to the legacy column set when bank_sync_log doesn't have the
 * diagnostic columns yet (preview / local envs that haven't picked
 * up Paul's 2026-05-15 live ALTER).
 */
type SyncLogPayload = {
  user_id: string;
  connection_id: string;
  trigger_type: 'cron' | 'manual' | 'initial';
  status: 'success' | 'failed' | 'skipped';
  api_calls_made: number;
  error_message?: string;
  date_range_from?: string | null;
  date_range_to?: string | null;
  transactions_synced?: number;
  transactions_new?: number;
};

async function insertSyncLog(
  supabase: ReturnType<typeof getAdmin>,
  payload: SyncLogPayload,
): Promise<void> {
  const { error } = await supabase.from('bank_sync_log').insert(payload);
  if (!error) return;
  const code = (error as { code?: string }).code;
  if (code === '42703' || /column .* does not exist/i.test(error.message)) {
    console.warn(
      `[sync-now] bank_sync_log schema missing diagnostic columns — retrying with legacy payload: ${error.message}`,
    );
    const legacy = {
      user_id: payload.user_id,
      connection_id: payload.connection_id,
      trigger_type: payload.trigger_type,
      status: payload.status,
      api_calls_made: payload.api_calls_made,
      error_message: payload.error_message,
    };
    const { error: legacyErr } = await supabase.from('bank_sync_log').insert(legacy);
    if (legacyErr) {
      console.error('[sync-now] legacy bank_sync_log insert also failed:', legacyErr.message);
    }
    return;
  }
  console.error('[sync-now] bank_sync_log insert failed:', error.message);
}
