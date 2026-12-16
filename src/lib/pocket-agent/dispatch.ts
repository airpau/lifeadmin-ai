import type { SupabaseClient } from '@supabase/supabase-js';
/**
 * Channel-agnostic Pocket Agent alert dispatcher.
 *
 * The Pocket Agent has two channels (Telegram + WhatsApp) and a
 * mutex enforcing only one is active per user. The detection
 * pipeline in /api/cron/telegram-alerts knows how to FIND alerts
 * but only knew how to SEND via Telegram. WhatsApp users (Paul, Pro
 * tier on WhatsApp since 2026-04-27) got nothing.
 *
 * This helper unifies the send path. Caller doesn't care which
 * channel the user is on — pass the alert type + structured payload
 * and we'll route to whichever session is active.
 *
 * Telegram path: existing sendProactiveAlert (rich Markdown +
 * inline buttons).
 *
 * WhatsApp path: Twilio template send via the registered template
 * matching the alert type. Templates in
 * src/lib/whatsapp/template-registry.ts are pre-approved by Meta.
 */

import { createClient } from '@supabase/supabase-js';
import { canSendPocketAlert } from '@/lib/notifications/dispatch';
import { ALERT_PROFILE_FIELDS, proAlertAccess, providerAccepted } from '@/lib/notifications/alert-access';
import { isWithinSessionWindow } from '@/lib/whatsapp/session-window';
import { canUseWhatsApp } from '@/lib/plan-limits';

type AdminClient = SupabaseClient;

export type AlertType =
  | 'price_increase'
  | 'contract_expiring'
  | 'budget_overrun'
  | 'dispute_followup'
  | 'subscription_renewing'
  | 'unusual_charge'
  | 'money_recovered'
  | 'dispute_agent_action';

export interface ActiveSession {
  user_id: string;
  channel: 'telegram' | 'whatsapp';
  /** Telegram chat_id when channel='telegram', E.164 phone when channel='whatsapp'. */
  destination: string | number;
}

/**
 * Pull every active Pocket Agent session, deduped to exactly ONE channel
 * per user — the user's preferred `notification_preferences.pocket_agent_channel`.
 *
 * The mutex RPC (`set_pocket_agent_channel`) is supposed to enforce that
 * only one of telegram_sessions / whatsapp_sessions has `is_active=true`
 * at a time, but historically that wasn't always the case (and there
 * are still code paths — opt-in flows pre-2026-04-27, manual SQL fixes
 * — that can leave both rows active). Defence-in-depth: if both happen
 * to be flagged active, we pick the user's preferred channel and silently
 * drop the other. Telegram + WhatsApp never both buzz a user.
 *
 * Resolution order per user:
 *   1. notification_preferences.pocket_agent_channel ('telegram'|'whatsapp'|'none')
 *      — if it says 'none', user gets nothing.
 *   2. Whichever single session is active (covers users who haven't
 *      ever touched the preference UI).
 *   3. If both are active and there's no preference row, prefer the
 *      most recently active channel (last_message_at) so we don't
 *      blast a long-dormant Telegram chat.
 *   4. WhatsApp is Pro-only, so a resolved WhatsApp pick is dropped
 *      when `canUseWhatsApp` is false, falling back to the user's
 *      Telegram session (free on every tier) if one is active.
 *
 * Paul's report on 2026-06-07 ("alert came through to both telegram and
 * whatsapp") was the original motivating bug for this dedup.
 */
export async function listActivePocketAgentSessions(
  supabase: AdminClient,
): Promise<ActiveSession[]> {
  const [{ data: tg }, { data: wa }, { data: prefs, error: prefsError }] = await Promise.all([
    supabase
      .from('telegram_sessions')
      .select('user_id, telegram_chat_id, last_message_at')
      .eq('is_active', true),
    supabase
      .from('whatsapp_sessions')
      .select('user_id, whatsapp_phone, last_message_at')
      .eq('is_active', true)
      .is('opted_out_at', null),
    supabase
      .from('notification_preferences')
      .select('user_id, pocket_agent_channel').not('pocket_agent_channel', 'is', null),
  ]);

  if (prefsError) return [];
  const prefByUser = new Map<string, 'telegram' | 'whatsapp' | 'none'>();
  for (const r of (prefs ?? []) as Array<{
    user_id: string;
    pocket_agent_channel: 'telegram' | 'whatsapp' | 'none' | null;
  }>) {
    if (r.pocket_agent_channel) prefByUser.set(r.user_id, r.pocket_agent_channel);
  }

  const tgByUser = new Map<
    string,
    { user_id: string; telegram_chat_id: number; last_message_at: string | null }
  >();
  for (const r of (tg ?? []) as Array<{
    user_id: string;
    telegram_chat_id: number;
    last_message_at: string | null;
  }>) {
    tgByUser.set(r.user_id, r);
  }
  const waByUser = new Map<
    string,
    { user_id: string; whatsapp_phone: string; last_message_at: string | null }
  >();
  for (const r of (wa ?? []) as Array<{
    user_id: string;
    whatsapp_phone: string;
    last_message_at: string | null;
  }>) {
    waByUser.set(r.user_id, r);
  }

  // Resolve live paid entitlements before selecting the winning channel.
  // A lapsed phone must not hide a valid Telegram session.
  const linked = [...waByUser.keys()];
  const entitled = new Set<string>();
  for (let start = 0; start < linked.length; start += 25) {
    const { data: profiles } = await supabase.from('profiles')
      .select(ALERT_PROFILE_FIELDS).in('id', linked.slice(start, start + 25));
    await Promise.all((profiles ?? []).map(async profile => {
      if (await proAlertAccess(supabase, profile)) entitled.add(profile.id);
    }));
  }
  for (const id of linked) if (!entitled.has(id)) waByUser.delete(id);

  const allUserIds = new Set<string>([...tgByUser.keys(), ...waByUser.keys()]);
  const sessions: ActiveSession[] = [];
  for (const userId of allUserIds) {
    const pref = prefByUser.get(userId);
    if (pref === 'none') continue;

    const tgRow = tgByUser.get(userId);
    const waRow = waByUser.get(userId);

    // Explicit preference wins.
    if (pref === 'telegram' && tgRow) {
      sessions.push({
        user_id: userId,
        channel: 'telegram',
        destination: tgRow.telegram_chat_id,
      });
      continue;
    }
    if (pref === 'whatsapp' && waRow) {
      sessions.push({
        user_id: userId,
        channel: 'whatsapp',
        destination: waRow.whatsapp_phone,
      });
      continue;
    }

    // No preference (or preference points at a channel that isn't
    // actually active). Pick whichever channel is active — and if
    // somehow both are, pick the one with the most recent
    // last_message_at. Defence-in-depth: a stale active=true on the
    // long-dormant channel will lose to the live one.
    if (tgRow && !waRow) {
      sessions.push({
        user_id: userId,
        channel: 'telegram',
        destination: tgRow.telegram_chat_id,
      });
    } else if (waRow && !tgRow) {
      sessions.push({
        user_id: userId,
        channel: 'whatsapp',
        destination: waRow.whatsapp_phone,
      });
    } else if (tgRow && waRow) {
      const tgLast = tgRow.last_message_at ? new Date(tgRow.last_message_at).getTime() : 0;
      const waLast = waRow.last_message_at ? new Date(waRow.last_message_at).getTime() : 0;
      if (waLast >= tgLast) {
        sessions.push({
          user_id: userId,
          channel: 'whatsapp',
          destination: waRow.whatsapp_phone,
        });
      } else {
        sessions.push({
          user_id: userId,
          channel: 'telegram',
          destination: tgRow.telegram_chat_id,
        });
      }
    }
  }

  // ── WhatsApp is Pro-only — enforce it here, not per caller ─────────
  // Opting in is gated (`/api/whatsapp/opt-in` 403s non-Pro), but nothing
  // deactivates `whatsapp_sessions` when a subscription lapses: the
  // `customer.subscription.deleted` webhook only writes `profiles`. So a
  // Pro user who links WhatsApp and later downgrades — or an onboarding
  // trial that simply expires — keeps `is_active = true` forever, and
  // every caller of this helper goes on sending paid Meta templates
  // (£0.003–£0.06 each) to a free account.
  //
  // `/api/cron/whatsapp-alerts` and `whatsapp-fanout.ts` already gate on
  // `canUseWhatsApp`, and ~15 telegram-* crons gate on
  // `isProPocketAgentEligible`, but `/api/cron/dispute-agent` and
  // `/api/cron/dispute-letter-followup` consume these sessions with no
  // tier check at all. Gating centrally closes both and keeps any future
  // caller safe by default.
  //
  // Telegram is free on every tier, so an ineligible WhatsApp pick falls
  // back to the user's Telegram session when one is active — they keep
  // getting the alert, just on the channel they're entitled to. Only a
  // user with no active Telegram session drops out entirely.
  const whatsappPicks = sessions.filter((s) => s.channel === 'whatsapp');
  if (whatsappPicks.length === 0) return sessions;

  const allowed = await Promise.all(
    whatsappPicks.map((s) => canUseWhatsApp(s.user_id)),
  );
  const blocked = new Set(
    whatsappPicks.filter((_, i) => !allowed[i]).map((s) => s.user_id),
  );
  if (blocked.size === 0) return sessions;

  return sessions.flatMap((s) => {
    if (s.channel !== 'whatsapp' || !blocked.has(s.user_id)) return [s];
    const tgRow = tgByUser.get(s.user_id);
    if (!tgRow) return [];
    return [
      {
        user_id: s.user_id,
        channel: 'telegram' as const,
        destination: tgRow.telegram_chat_id,
      },
    ];
  });
}

export interface DispatchResult {
  ok: boolean;
  channel: 'telegram' | 'whatsapp';
  messageId?: string;
  error?: string;
}

/**
 * Channel-agnostic send. Caller passes a structured alert and we
 * route to the right channel using the session info. Failures are
 * logged but never throw — the cron continues to the next alert.
 *
 * Telegram payload shape preserves the existing rich-format the
 * Telegram cron uses (title + detail + recommendation + buttons).
 *
 * WhatsApp payload uses the Meta-approved template per alert type
 * and fills its named variables. Template SIDs are in
 * src/lib/whatsapp/template-registry.ts.
 */
export async function dispatchPocketAgentAlert(args: {
  session: ActiveSession;
  alertType: AlertType;
  /** Used by Telegram path for the inline-button issue id. */
  detectedIssueId: string;
  /** Telegram-only — rich text. WhatsApp uses templateVars instead. */
  telegram?: {
    title: string;
    detail: string;
    recommendation?: string | null;
    amount_impact?: number;
  };
  /** WhatsApp template variables — keyed by var name in the
   * template registry. Missing vars throw on send. */
  whatsappVars?: Record<string, string | number>;
}): Promise<DispatchResult> {
  const { session, alertType, detectedIssueId, telegram, whatsappVars } = args;
  if (alertType === 'budget_overrun' || alertType === 'unusual_charge') {
    return { ok: false, channel: session.channel, error: 'Alert unavailable' };
  }

  const event = ({
    price_increase: 'price_increase',
    contract_expiring: 'contract_expiry',
    dispute_followup: 'dispute_reminder',
    subscription_renewing: 'renewal_reminder',
    money_recovered: 'money_recovered',
    dispute_agent_action: 'dispute_agent_action',
  } as const)[alertType];
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key || !await canSendPocketAlert(createClient(url, key), session.user_id, event, session.channel, session.destination)) {
    return { ok: false, channel: session.channel, error: 'Alert unavailable for this session' };
  }

  if (session.channel === 'telegram') {
    if (!telegram) {
      return { ok: false, channel: 'telegram', error: 'no telegram payload provided' };
    }
    try {
      const { sendProactiveAlert } = await import('@/lib/telegram/user-bot');
      const { ok, messageId } = await sendProactiveAlert({
        chatId: Number(session.destination),
        issue: {
          id: detectedIssueId,
          title: telegram.title,
          detail: telegram.detail,
          recommendation: telegram.recommendation ?? null,
          amount_impact: telegram.amount_impact,
          issue_type: alertType,
        },
      });
      return { ok, channel: 'telegram', messageId: messageId != null ? String(messageId) : undefined };
    } catch (e) {
      return { ok: false, channel: 'telegram', error: e instanceof Error ? e.message : String(e) };
    }
  }

  // WhatsApp path — smart-route by the 24h customer-service window.
  //
  // Inside the window (user texted us in the last 24h): we can send
  // free-form text — no Meta template needed, no approval gate. This
  // unblocks the long-tail "template pending Meta approval" gap that
  // was silently swallowing every non-morning-brief alert (price
  // increases, renewals, unusual charges, dispute-agent actions,
  // money-recovered, budget overruns, dispute-followups) for users
  // who chat with the Pocket Agent regularly. The morning brief
  // already had this fallback in src/lib/whatsapp/morning-brief.ts;
  // this is the same pattern applied uniformly.
  //
  // Outside the window: fall through to the existing template path.
  // If the in-window text send fails for any reason (e.g. the window
  // closed between our check and the send — Twilio returns 63016),
  // we ALSO fall through to template so the alert still has a path.
  if (session.channel === 'whatsapp') {
    if (!whatsappVars) {
      const err = 'no whatsapp vars provided';
      await logWhatsAppDispatchOutcome({ session, alertType, ok: false, error: err, templateName: null });
      return { ok: false, channel: 'whatsapp', error: err };
    }
    const templateName = templateForAlertType(alertType);
    if (!templateName) {
      const err = `no whatsapp template registered for alert type ${alertType}`;
      await logWhatsAppDispatchOutcome({ session, alertType, ok: false, error: err, templateName: null });
      return { ok: false, channel: 'whatsapp', error: err };
    }

    // ── Intelligence layer: consult before firing ────────────────────
    // Phase 0 of the closed-loop architecture (see
    // docs/CLOSED_LOOP_ARCHITECTURE.md). If this alert template has been
    // emitted ≥ 30 times AND its precision is ≤ 15%, the intelligence
    // layer tells us to suppress. Critical alert types bypass this
    // automatically inside the SDK (matches EVENT_CATALOG critical=true).
    const { recordAction, consultLedger, logAutoSuppression } =
      await import('@/lib/intelligence');
    const intelCtx: {
      userId: string | null;
      actor: 'system';
      actionKind: string;
      subjectKind: string;
      subjectId: string;
      predicted: Record<string, unknown>;
      metadata: Record<string, unknown>;
    } = {
      userId: session.user_id,
      actor: 'system' as const,
      actionKind: 'alert_sent',
      subjectKind: 'alert_template',
      subjectId: templateName,
      predicted: { alertType, detectedIssueId, hasWhatsappVars: !!whatsappVars },
      metadata: { dispatcher: 'pocket-agent', telegram_payload: !!telegram },
    };
    const decision = await consultLedger(intelCtx);
    if (!decision.emit) {
      await logAutoSuppression(intelCtx, decision);
      const err = `suppressed by intelligence layer (${decision.reason}, precision=${decision.precision_pct}%)`;
      await logWhatsAppDispatchOutcome({
        session,
        alertType,
        ok: false,
        error: err,
        templateName,
      });
      return { ok: false, channel: 'whatsapp', error: err };
    }
    // P5-3 — when the decision came from the exploration tier (would
    // have been suppressed otherwise) tag the emit so the aggregator
    // can compare exploration engagement vs measured baseline. Phase 0
    // matches outcomes by (subject_kind, subject_id) so the tag flows
    // through naturally on the recordOutcome side.
    if (decision.exploration) {
      intelCtx.metadata = {
        ...intelCtx.metadata,
        exploration: true,
        exploration_precision_pct: decision.precision_pct,
        exploration_sample: decision.sample,
      };
    }
    await recordAction(intelCtx);

    // ── Single daily digest (WHATSAPP_SINGLE_DAILY_DIGEST) ───────────
    // None of the Pocket Agent alert types is time-critical enough to
    // interrupt the day (price rises, renewals, unusual charges, dispute
    // updates, budget overruns, money recovered), so with the flag on
    // they are queued straight into tomorrow's morning brief. Queuing here
    // rather than in the send facade also covers templates Meta has not
    // approved yet, which would otherwise be dropped below. Falls through
    // to the normal path if the queue write fails, so nothing is lost.
    const { isSingleDailyDigestEnabled } = await import('@/lib/whatsapp/daily-digest');
    if (isSingleDailyDigestEnabled()) {
      const { enqueueDigestItem, renderTemplatePreview } = await import(
        '@/lib/whatsapp/alert-queue'
      );
      const providerForDigest =
        whatsappVars['merchant'] ??
        whatsappVars['service'] ??
        whatsappVars['supplier'] ??
        whatsappVars['provider'];
      const line =
        (telegram?.title?.trim() ? `${telegram.title.trim()}. ${telegram.detail.trim()}` : null) ??
        buildInWindowAlertText(alertType, undefined, whatsappVars) ??
        renderTemplatePreview(templateName, Object.values(whatsappVars).map(String)) ??
        alertType.replace(/_/g, ' ');
      const amountForDigest = Number(
        whatsappVars['amount'] ??
          whatsappVars['new_price'] ??
          whatsappVars['amount_recovered'] ??
          telegram?.amount_impact ??
          0,
      );
      const outcome = await enqueueDigestItem(null, {
        userId: session.user_id,
        eventType: alertType,
        line,
        amount: Number.isFinite(amountForDigest) ? amountForDigest : undefined,
        provider: providerForDigest != null ? String(providerForDigest) : null,
        url: digestUrlForAlertType(alertType, detectedIssueId),
        templateName,
        dedupKey: `${alertType}_${detectedIssueId}`,
      });
      if (outcome !== 'error') {
        const messageId = `deferred:single_daily_digest`;
        await logWhatsAppDispatchOutcome({
          session,
          alertType,
          ok: true,
          templateName,
          providerMessageId: messageId,
        });
        return { ok: true, channel: 'whatsapp', messageId };
      }
    }

    // ── In-window text attempt ───────────────────────────────────────
    const inWindow = await isInsideServiceWindow(session.user_id);
    if (inWindow) {
      const inWindowText = buildInWindowAlertText(alertType, telegram, whatsappVars);
      if (inWindowText) {
        try {
          const { sendWhatsAppText } = await import('@/lib/whatsapp');
          const result = await sendWhatsAppText({
            to: String(session.destination),
            text: inWindowText,
          });
          await logWhatsAppOutbound({
            session,
            templateName: null,
            providerMessageId: result.providerMessageId,
            previewText: inWindowText.slice(0, 200),
            messageType: 'text',
          });
          await logWhatsAppDispatchOutcome({
            session,
            alertType,
            ok: true,
            templateName: null,
            providerMessageId: result.providerMessageId,
          });
          return {
            ok: true,
            channel: 'whatsapp',
            messageId: result.providerMessageId,
          };
        } catch (e) {
          // Free-form text failed — typically Twilio 63016 if the 24h
          // window expired between our check and the send. Fall
          // through to template; we logged the failure cause is the
          // template branch will record its own outcome too.
          const errMsg = e instanceof Error ? e.message : String(e);
          console.warn(
            `[pocket-agent/dispatch] in-window text send failed for user ${session.user_id}, falling back to template:`,
            errMsg,
          );
        }
      }
    }

    // ── Template path (out-of-window OR in-window fallback) ──────────
    try {
      // Send via the existing twilio-provider, which resolves the
      // template SID from the registry (added 2026-04-28 fallback).
      // Template parameters are positional — we get the template
      // shape from the registry to order them correctly.
      const { sendWhatsAppTemplate } = await import('@/lib/whatsapp');
      const { TEMPLATES } = await import('@/lib/whatsapp/template-registry');
      const { getTemplateSid } = await import('@/lib/whatsapp/template-sids');
      const liveSid = await getTemplateSid(templateName);
      if (!liveSid) {
        // Pre-flight guard: template not approved by Meta yet. Skip the
        // Twilio call entirely (it would 4xx) and dedup the log so we
        // don't get a retry storm in business_log when the dispute-agent
        // cron loops over many users with the same unapproved template.
        const err = `template not yet approved`;
        const skipped = await logSkippedDispatch({
          templateName,
          userId: session.user_id,
        });
        if (!skipped.alreadyLogged) {
          await logWhatsAppDispatchOutcome({
            session,
            alertType,
            ok: false,
            error: err,
            templateName,
          });
        }
        return { ok: false, channel: 'whatsapp', error: err };
      }
      const tpl = (TEMPLATES as Record<string, { vars: readonly string[] }>)[templateName];
      const positional = tpl.vars.map((name) => {
        const v = whatsappVars[name];
        if (v === undefined) {
          throw new Error(`whatsapp template ${templateName} missing var "${name}"`);
        }
        return String(v);
      });
      // Digest metadata: when the facade defers this send to the 18:00
      // evening digest, provider + url make the digest bullet link to the
      // SPECIFIC page (e.g. the dispute detail) instead of the generic
      // "open paybacker.co.uk/dashboard" tail some template previews end
      // with. Free-text only — the approved template body is untouched.
      const providerName =
        whatsappVars['merchant'] ?? whatsappVars['service'] ?? whatsappVars['supplier'] ?? whatsappVars['provider'];
      const result = await sendWhatsAppTemplate(
        {
          to: String(session.destination),
          templateName,
          parameters: positional,
        },
        {
          userId: session.user_id,
          eventType: alertType,
          dedupKey: `${alertType}_${detectedIssueId}`,
          provider: providerName != null ? String(providerName) : undefined,
          url: digestUrlForAlertType(alertType, detectedIssueId),
        },
      );
      if (!providerAccepted(result.providerMessageId)) {
        return { ok: false, channel: 'whatsapp', error: 'Delivery suppressed or deferred' };
      }
      // 2026-04-30 — log every send to whatsapp_message_log so
      // future silence is visible. Previously only the
      // dispute_followup path wrote outbound rows, which is why
      // the founder's price_increase / renewal_imminent alerts
      // were never visible in the table even when they fired.
      await logWhatsAppOutbound({
        session,
        templateName,
        providerMessageId: result.providerMessageId,
        previewText: positional.join(' | '),
      });
      await logWhatsAppDispatchOutcome({
        session,
        alertType,
        ok: true,
        templateName,
        providerMessageId: result.providerMessageId,
      });
      return { ok: true, channel: 'whatsapp', messageId: result.providerMessageId };
    } catch (e) {
      const errMsg = e instanceof Error ? e.message : String(e);
      // Twilio rejects sends for unapproved/paused Meta templates with
      // 4xx errors. Without this log line, the cron silently swallows
      // the failure and the founder gets nothing — which is exactly
      // what was happening on 2026-04-30. Surface every failure.
      await logWhatsAppDispatchOutcome({
        session,
        alertType,
        ok: false,
        error: errMsg,
        templateName,
      });
      return { ok: false, channel: 'whatsapp', error: errMsg };
    }
  }

  return { ok: false, channel: session.channel, error: 'unknown channel' };
}

/**
 * Map detection alert types to the WhatsApp template that carries
 * them. Returns null when there's no Meta-approved template for the
 * alert type — the caller should skip the WhatsApp send and rely
 * on the Telegram cron's queued evening digest path.
 */
/**
 * Best-effort write to whatsapp_message_log so every outbound
 * template send is visible in the table — not just dispute_followup.
 * Fire-and-forget. Uses its own admin Supabase client (the dispatch
 * helper is called from contexts where we don't have a Supabase
 * handle to thread through).
 */
async function logWhatsAppOutbound(args: {
  session: ActiveSession;
  templateName: string | null;
  providerMessageId?: string;
  previewText: string;
  /** 'template' for templated sends, 'text' for in-window free-form sends.
   *  Defaults to 'template' for backward-compat with existing call sites. */
  messageType?: 'template' | 'text';
}): Promise<void> {
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return;
    const sb = createClient(url, key);
    const messageType = args.messageType ?? 'template';
    const prefix =
      messageType === 'text'
        ? '[Pocket Agent in-window text]'
        : `[Pocket Agent template: ${args.templateName ?? '—'}]`;
    await sb.from('whatsapp_message_log').insert({
      user_id: args.session.user_id,
      whatsapp_phone: String(args.session.destination),
      direction: 'outbound',
      message_type: messageType,
      template_name: args.templateName,
      message_text: `${prefix} ${args.previewText}`.slice(0, 500),
      provider: 'twilio',
      provider_message_id: args.providerMessageId ?? null,
    });
  } catch (e) {
    // Logging must never break the send path.
    console.warn('[pocket-agent/dispatch] whatsapp_message_log insert failed:', e);
  }
}

/**
 * Best-effort 24h customer-service window check, mirroring
 * `isInsideWhatsAppServiceWindow` in src/lib/whatsapp/morning-brief.ts.
 *
 * Inside the window we can send free-form text without a Meta-approved
 * template. The morning brief already uses this primitive; we lift it
 * here so the alert dispatcher uses the same heuristic.
 *
 * Returns false on any error — we'd rather fall through to the template
 * path than silently drop a send because the lookup failed.
 */
async function isInsideServiceWindow(userId: string): Promise<boolean> {
  // Delegates to the single source in src/lib/whatsapp/session-window.ts
  // (2026-08-16). Behaviour is unchanged: user-scoped inbound lookup over
  // the last 24h, false on any error.
  return isWithinSessionWindow({ userId });
}

/**
 * Render an alert as plain WhatsApp text for in-window delivery.
 *
 * Prefers the `telegram` payload when present — it's already richly
 * formatted by the cron (title + detail + recommendation), so we
 * just join the parts. Falls back to a per-alert-type formatter that
 * builds copy from `whatsappVars` so callers that only supply
 * template vars still get an in-window send.
 *
 * Returns null when neither input is sufficient — caller will fall
 * through to the template path.
 *
 * Wording deliberately mirrors the template bodies (reply-keyword
 * CTAs in particular) so the user sees the same shape whether the
 * alert lands in-window or out-of-window. The free-form text strips
 * the Meta variable-position constraints, so we can be a touch more
 * natural with phrasing.
 */
function buildInWindowAlertText(
  alertType: AlertType,
  telegram?: {
    title: string;
    detail: string;
    recommendation?: string | null;
    amount_impact?: number;
  },
  whatsappVars?: Record<string, string | number>,
): string | null {
  if (telegram) {
    const parts = [telegram.title.trim(), telegram.detail.trim()];
    if (telegram.recommendation && telegram.recommendation.trim()) {
      parts.push(telegram.recommendation.trim());
    }
    return parts.filter(Boolean).join('\n\n');
  }
  if (!whatsappVars) return null;
  const v = (k: string): string | null =>
    whatsappVars[k] != null ? String(whatsappVars[k]) : null;
  switch (alertType) {
    case 'price_increase': {
      const merchant = v('merchant') ?? 'a merchant';
      const sub = v('subscription_name') ?? 'your subscription';
      const oldP = v('old_price') ?? v('old_amount') ?? '?';
      const newP = v('new_price') ?? v('new_amount') ?? '?';
      const pct = v('pct_increase') ?? v('percent_higher');
      return `Price alert — ${merchant} has increased ${sub} from £${oldP} to £${newP}${pct ? ` — a ${pct}% rise` : ''}. Reply DISPUTE to challenge it or DISMISS to ignore.`;
    }
    case 'contract_expiring':
    case 'subscription_renewing': {
      const merchant = v('merchant') ?? v('service') ?? 'your contract';
      const date = v('renewal_date');
      const days = v('days_left');
      const amount = v('amount') ?? v('monthly_cost') ?? '?';
      const when = date ? `on ${date}` : days ? `in ${days} days` : 'soon';
      return `Heads up — ${merchant} renews ${when} for £${amount}. Reply CANCEL if you want to stop it, or KEEP to leave it running.`;
    }
    case 'money_recovered': {
      const amount = v('amount_recovered') ?? v('amount') ?? '?';
      const supplier = v('supplier') ?? v('merchant') ?? 'a supplier';
      const total = v('total_recovered') ?? v('lifetime_total');
      const totalLine = total ? ` Your total recovered with Paybacker is now £${total}.` : '';
      return `Great news — £${amount} recovered from ${supplier}!${totalLine} Reply DISPUTES to see all your cases.`;
    }
    case 'dispute_followup': {
      const merchant = v('merchant') ?? 'A supplier';
      const summary = v('summary') ?? 'replied to your dispute';
      const url = v('thread_url');
      return `${merchant} replied to your dispute: "${summary}".${url ? `\n\nOpen the thread: ${url}` : ''}\n\nReply REPLY to draft a response.`;
    }
    case 'dispute_agent_action': {
      const type = v('dispute_type') ?? 'your';
      const supplier = v('supplier') ?? v('merchant') ?? 'a supplier';
      const amount = v('amount') ?? '?';
      const action = v('action_description') ?? v('action_summary') ?? 'an action is needed';
      const keyword = v('reply_keyword') ?? v('cta') ?? 'GO';
      return `Your ${type} dispute with ${supplier} for £${amount} needs attention — ${action}. Reply ${keyword} to proceed or SKIP to leave it for now.`;
    }
    default:
      return null;
  }
}

/**
 * Surface dispatch outcome (success + failure) in business_log so
 * the founder + alert-tester agent can spot silent regressions.
 *
 * Why: prior to 2026-04-30 the cron called sendWhatsAppTemplate, got
 * a Twilio 4xx for unapproved/paused templates, caught the exception,
 * returned ok=false — and nothing else. No business_log row, no
 * outbound row, no Telegram ping. Founder got zero alerts and didn't
 * know why. This helper closes the visibility gap.
 */
async function logWhatsAppDispatchOutcome(args: {
  session: ActiveSession;
  alertType: AlertType;
  ok: boolean;
  error?: string;
  templateName: string | null;
  providerMessageId?: string;
}): Promise<void> {
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return;
    const sb = createClient(url, key);
    const status = args.ok ? 'ok' : 'failed';
    const title = args.ok
      ? `WhatsApp template sent: ${args.templateName ?? args.alertType}`
      : `WhatsApp template send FAILED: ${args.templateName ?? args.alertType}`;
    const content = JSON.stringify({
      user_id: args.session.user_id,
      phone: String(args.session.destination),
      alert_type: args.alertType,
      template_name: args.templateName,
      provider_message_id: args.providerMessageId,
      error: args.error,
    });
    await sb.from('business_log').insert({
      category: `whatsapp_dispatch_${status}`,
      title,
      content,
    });
  } catch (e) {
    console.warn('[pocket-agent/dispatch] business_log insert failed:', e);
  }
}

/**
 * Dedup helper for "template not yet approved" skips. The dispute-agent
 * cron can loop over hundreds of disputes per tick — without dedup, every
 * loop iteration writes a business_log row for the same unapproved
 * template, producing the retry storm seen on 2026-04-29 (10 rows in 11s
 * for `paybacker_dispute_agent_action`). We piggyback on the existing
 * compliance_alerts_sent table — its UNIQUE alert_key gives us
 * one-log-per-(template, user, day) for free.
 *
 * Returns { alreadyLogged: true } when the (template_name, user_id, today)
 * skip is already recorded for the day — caller should suppress the
 * business_log write. Returns { alreadyLogged: false } on first write.
 */
async function logSkippedDispatch(args: {
  templateName: string;
  userId: string;
}): Promise<{ alreadyLogged: boolean }> {
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return { alreadyLogged: false };
    const sb = createClient(url, key);
    const day = new Date().toISOString().slice(0, 10);
    const alertKey = `wa-skip:${args.templateName}:${args.userId}:${day}`;
    const { error } = await sb
      .from('compliance_alerts_sent')
      .insert({
        alert_key: alertKey,
        channel: 'whatsapp_skip',
        metadata: {
          template_name: args.templateName,
          user_id: args.userId,
          reason: 'template_not_approved',
        },
      });
    // 23505 = unique_violation → already logged today.
    if (error && (error.code === '23505' || /duplicate key/i.test(error.message))) {
      return { alreadyLogged: true };
    }
    return { alreadyLogged: false };
  } catch {
    // On dedup-helper failure, fall through to regular logging — better
    // to log twice than miss a real signal.
    return { alreadyLogged: false };
  }
}

/**
 * Specific dashboard destination for a deferred (evening-digest) alert.
 * Dispute-shaped alerts deep-link to the dispute detail page via the
 * detected issue id; the rest map to their dashboard section.
 */
function digestUrlForAlertType(alertType: AlertType, detectedIssueId: string): string {
  switch (alertType) {
    case 'dispute_agent_action':
    case 'dispute_followup':
      return `paybacker.co.uk/dashboard/disputes/${detectedIssueId}`;
    case 'money_recovered':
      return 'paybacker.co.uk/dashboard/disputes';
    case 'price_increase':
    case 'contract_expiring':
    case 'subscription_renewing':
      return 'paybacker.co.uk/dashboard/subscriptions';
    default:
      return 'paybacker.co.uk/dashboard';
  }
}

function templateForAlertType(alertType: AlertType): string | null {
  switch (alertType) {
    case 'price_increase':
      return 'paybacker_alert_price_increase';
    case 'contract_expiring':
    case 'subscription_renewing':
      return 'paybacker_alert_renewal';
    case 'money_recovered':
      return 'paybacker_money_recovered';
    case 'dispute_followup':
      // Use the dispute_reply template's SID — same shape (merchant /
      // summary / link) and is already Meta-approved.
      return 'paybacker_dispute_reply';
    case 'dispute_agent_action':
      return 'paybacker_dispute_agent_action';
    default:
      return null;
  }
}

