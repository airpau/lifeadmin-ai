/**
 * Unified notification dispatcher.
 *
 * One call — sendNotification() — decides whether the user wants this
 * event on email, telegram, push or a mix, respects quiet hours, and
 * fans out to the right transports.
 *
 * Legacy notification code paths still exist (each cron hits Resend /
 * Telegram directly). They will be migrated to this dispatcher as they
 * are touched. Behaviour is backwards-compatible: if a user has no
 * row in `notification_preferences` for an event, the defaults from
 * events.ts apply — which match the previous hard-coded behaviour.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { EVENT_CATALOG, RETIRED_EVENTS, type NotificationEventType } from './events';
import { ALERT_PROFILE_FIELDS, proAlertAccess, providerAccepted } from './alert-access';

export type Channel = 'email' | 'telegram' | 'whatsapp' | 'push';

export interface EmailPayload {
  subject: string;
  html: string;
  to?: string; // overrides profile.email
  /**
   * Optional Reply-To. Callers migrating off a direct `resend.emails.send`
   * that set one pass it here so replies keep landing in the monitored
   * inbox rather than the unattended noreply address.
   */
  replyTo?: string;
}

export interface TelegramPayload {
  text: string; // Markdown-friendly — the bot already handles escaping
}

export interface WhatsAppPayload {
  /**
   * Free-form session text — only valid inside the 24h customer-service
   * window (i.e. the user has messaged us in the last 24h). Cheaper than
   * a template, no Meta fee.
   */
  text?: string;
  /**
   * Approved template name (matches `friendly_name` in Twilio Content
   * + `template_name` in `whatsapp_message_templates`). The provider
   * resolves this to a Twilio Content SID at send time.
   * Used outside the 24h window for proactive alerts. See
   * src/lib/whatsapp/template-registry.ts.
   */
  templateName?: string;
  /** Positional parameters that fill {{1}}, {{2}}, ... in the template. */
  templateParameters?: string[];
}

export interface PushPayload {
  title: string;
  body: string;
  deepLink?: string; // e.g. /dashboard/complaints#entry-<id>
  data?: Record<string, string>;
}

export interface DispatchInput {
  userId: string;
  event: NotificationEventType;
  email?: EmailPayload;
  telegram?: TelegramPayload;
  whatsapp?: WhatsAppPayload;
  push?: PushPayload;
  /** Non-transactional events respect email rate limits; default true */
  rateLimited?: boolean;
  /** Bypass quiet hours (only use for genuine urgencies) */
  bypassQuietHours?: boolean;
  /** Set by the send-time release cron so released alerts aren't re-deferred. */
  bypassDefer?: boolean;
}

export interface DispatchResult {
  delivered: Channel[];
  skipped: Array<{ channel: Channel; reason: string }>;
}

interface UserRouting {
  email: string | null;
  canUsePro: boolean;
  marketingConsent: boolean;
  chatMuted: (event: NotificationEventType) => boolean;
  quietStart: string | null;
  quietEnd: string | null;
  timezone: string;
  telegramChatId: number | null;
  whatsappPhone: string | null;
  prefs: Record<
    string,
    { email: boolean; telegram: boolean; whatsapp: boolean; push: boolean }
  >;
}

async function loadUserRouting(
  supabase: SupabaseClient,
  userId: string,
  event: NotificationEventType,
): Promise<UserRouting | null> {
  const [profileRes, telegramRes, whatsappRes, prefsRes, alertRes] = await Promise.all([
    supabase
      .from('profiles')
      .select(`email,quiet_hours_start,quiet_hours_end,notification_timezone,${ALERT_PROFILE_FIELDS}`)
      .eq('id', userId)
      .maybeSingle(),
    supabase
      .from('telegram_sessions')
      .select('telegram_chat_id, is_active')
      .eq('user_id', userId)
      .eq('is_active', true)
      .maybeSingle(),
    supabase
      .from('whatsapp_sessions')
      .select('whatsapp_phone, is_active, marketing_opt_in_at')
      .is('opted_out_at', null)
      .eq('user_id', userId)
      .eq('is_active', true)
      .maybeSingle(),
    supabase
      .from('notification_preferences')
      .select('event_type, email, telegram, whatsapp, push, pocket_agent_channel')
      .eq('user_id', userId),
    supabase.from('telegram_alert_preferences')
      .select('alerts_paused_until,proactive_alerts,price_increase_alerts,contract_expiry_alerts,renewal_reminders,dispute_followups')
      .eq('user_id', userId).maybeSingle(),
  ]);

  if (!profileRes.data || prefsRes.error) return null;
  const meta = EVENT_CATALOG.find(e => e.event === event);
  const canUsePro = (whatsappRes.data || meta?.proOnly)
    ? await proAlertAccess(supabase, profileRes.data)
    : false;
  const alert = alertRes.data;
  const disconnected = !!alertRes.error || prefsRes.data.some(row => row.pocket_agent_channel === 'none');
  const chatMuted = (kind: NotificationEventType) => {
    const proactive = EVENT_CATALOG.find(e => e.event === kind)?.group !== 'service' && kind !== 'dispute_reply';
    return disconnected ||
      (proactive && (alert?.proactive_alerts === false || Date.parse(alert?.alerts_paused_until ?? '') > Date.now())) ||
      (kind === 'price_increase' && alert?.price_increase_alerts === false) ||
      (kind === 'contract_expiry' && alert?.contract_expiry_alerts === false) ||
      (kind === 'renewal_reminder' && alert?.renewal_reminders === false) ||
      (kind === 'dispute_reminder' && alert?.dispute_followups === false);
  };

  const prefs: UserRouting['prefs'] = {};
  for (const row of prefsRes.data ?? []) {
    prefs[row.event_type] = {
      email: row.email,
      telegram: row.telegram,
      // Defensive: the column was added 2026-04-27. Older rows may not
      // have it populated yet — `whatsapp` defaults to false in the DB.
      whatsapp: (row as { whatsapp?: boolean }).whatsapp ?? false,
      push: row.push,
    };
  }

  return {
    email: profileRes.data.email ?? null,
    canUsePro, chatMuted,
    marketingConsent: !!whatsappRes.data?.marketing_opt_in_at,
    quietStart: profileRes.data.quiet_hours_start ?? null,
    quietEnd: profileRes.data.quiet_hours_end ?? null,
    timezone: profileRes.data.notification_timezone || 'Europe/London',
    telegramChatId: telegramRes.data?.telegram_chat_id ?? null,
    whatsappPhone: whatsappRes.data?.whatsapp_phone ?? null,
    prefs,
  };
}

/**
 * Returns true if the CURRENT time in the user's timezone falls
 * inside their quiet-hours window. Handles windows that cross
 * midnight (e.g. 22:00–07:00).
 */
function inQuietHours(routing: UserRouting): boolean {
  const { quietStart, quietEnd, timezone } = routing;
  if (!quietStart || !quietEnd) return false;
  try {
    const fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = fmt.formatToParts(new Date());
    const hh = parseInt(parts.find((p) => p.type === 'hour')?.value ?? '0', 10);
    const mm = parseInt(parts.find((p) => p.type === 'minute')?.value ?? '0', 10);
    const nowMin = hh * 60 + mm;

    const [qsH, qsM] = quietStart.split(':').map((x) => parseInt(x, 10));
    const [qeH, qeM] = quietEnd.split(':').map((x) => parseInt(x, 10));
    const startMin = qsH * 60 + qsM;
    const endMin = qeH * 60 + qeM;

    if (startMin <= endMin) {
      return nowMin >= startMin && nowMin < endMin;
    }
    // Window crosses midnight
    return nowMin >= startMin || nowMin < endMin;
  } catch {
    return false;
  }
}

/**
 * Decide which channels a notification should fan out to for this user.
 * Combines the event's default, any explicit pref row, and what the
 * caller actually provided payloads for.
 */
function resolveChannels(
  routing: UserRouting,
  event: NotificationEventType,
  hasPayload: Record<Channel, boolean>,
): Channel[] {
  const meta = EVENT_CATALOG.find((e) => e.event === event);
  if (!meta || (meta.proOnly && !routing.canUsePro)) return [];
  const wants = routing.prefs[event] ?? {
    email: meta.defaultEmail,
    telegram: meta.defaultTelegram,
    whatsapp: meta.defaultWhatsapp,
    push: meta.defaultPush,
  };

  // Pocket-agent mutex: a user can have telegram OR whatsapp but never
  // both active. The DB-level trigger enforces this, but resolving here
  // means even if both somehow exist (during a switch race) we only
  // route to one. WhatsApp wins because it's the explicit Pro choice.
  const pocketAgent: 'telegram' | 'whatsapp' | null = routing.canUsePro && routing.whatsappPhone
    ? 'whatsapp'
    : routing.telegramChatId
      ? 'telegram'
      : null;

  const out: Channel[] = [];
  if (wants.email && hasPayload.email && routing.email) out.push('email');
  if (
    !routing.chatMuted(event) && wants.telegram &&
    hasPayload.telegram &&
    routing.telegramChatId &&
    pocketAgent === 'telegram'
  ) {
    out.push('telegram');
  }
  if (
    !routing.chatMuted(event) && wants.whatsapp &&
    (meta.group !== 'marketing' || routing.marketingConsent) &&
    hasPayload.whatsapp &&
    routing.whatsappPhone &&
    pocketAgent === 'whatsapp'
  ) {
    out.push('whatsapp');
  }
  if (wants.push && hasPayload.push) out.push('push');
  return out.filter(channel => meta.allowedChannels.includes(channel));
}

// Crons with their own templates must re-check the live destination and
// settings immediately before dispatch. A session snapshot can go stale.
export async function canSendPocketAlert(
  db: SupabaseClient, userId: string, event: NotificationEventType,
  channel: 'telegram' | 'whatsapp', destination: string | number,
): Promise<boolean> {
  const routing = await loadUserRouting(db, userId, event);
  if (!routing || inQuietHours(routing)) return false;
  const current = channel === 'telegram' ? routing.telegramChatId : routing.whatsappPhone;
  if (!current || String(current) !== String(destination)) return false;
  return resolveChannels(routing, event, {
    email: false, push: false, telegram: channel === 'telegram', whatsapp: channel === 'whatsapp',
  }).includes(channel);
}

// The recipient may have opted out between the original detection and
// the evening send. Check the digest and each bundled event, loading a
// single settings snapshot per recipient. Marketing has its own flow.
export async function allowedDigestRows<T extends { event_type: string | null }>(
  db: SupabaseClient, userId: string, phone: string, rows: T[],
): Promise<T[]> {
  const routing = await loadUserRouting(db, userId, 'evening_summary');
  if (!routing || routing.whatsappPhone !== phone || inQuietHours(routing)) return [];
  const allowed = (event: NotificationEventType) => resolveChannels(routing, event, {
    email: false, push: false, telegram: false, whatsapp: true,
  }).includes('whatsapp');
  if (!allowed('evening_summary')) return [];
  const aliases = new Map<string, NotificationEventType>([
    ['subscription_renewing', 'renewal_reminder'], ['contract_expiring', 'contract_expiry'],
    ['dispute_followup', 'dispute_reminder'],
  ]);
  return rows.filter(row => {
    const event = aliases.get(row.event_type ?? '') ?? row.event_type;
    const meta = EVENT_CATALOG.find(e => e.event === event);
    return !!meta && meta.group !== 'marketing' && allowed(meta.event);
  });
}

async function sendEmail(email: string, payload: EmailPayload): Promise<boolean> {
  try {
    const { resend, FROM_EMAIL } = await import('@/lib/resend');
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to: payload.to ?? email,
      subject: payload.subject,
      html: payload.html,
      ...(payload.replyTo ? { replyTo: payload.replyTo } : {}),
    });
    return !error;
  } catch (err) {
    console.error('[notifications] email send failed:', err);
    return false;
  }
}

/**
 * Send a WhatsApp message via the active provider (Twilio or Meta direct).
 *
 * Two modes:
 *   - text-only (free, inside the 24h customer-service window)
 *   - template (Meta-approved, costs us per send, works any time)
 *
 * For proactive alerts initiated by us (no recent inbound), the caller
 * MUST supply a `templateSid`. If only `text` is given and we're outside
 * the 24h window, Meta will reject the message — Twilio surfaces this
 * as a 63016 / 63018 error. The caller logs it; we don't crash.
 */
async function sendWhatsApp(
  phone: string,
  payload: WhatsAppPayload,
  ctx?: { userId?: string | null; eventType?: string; suppressible?: boolean },
): Promise<boolean> {
  try {
    if (payload.templateName) {
      const { sendWhatsAppTemplate } = await import('@/lib/whatsapp');
      const result = await sendWhatsAppTemplate(
        {
          to: phone,
          templateName: payload.templateName,
          parameters: payload.templateParameters ?? [],
        },
        ctx
          ? {
              userId: ctx.userId ?? null,
              eventType: ctx.eventType,
              suppressible: ctx.suppressible,
              // The dispatcher logs no whatsapp_message_log row of its own,
              // so the loop records one here for receipts + attribution.
              logMessage: true,
            }
          : undefined,
      );
      return providerAccepted(result.providerMessageId);
    }
    if (payload.text) {
      const { sendWhatsAppText } = await import('@/lib/whatsapp');
      await sendWhatsAppText({ to: phone, text: payload.text });
      return true;
    }
    return false;
  } catch (err) {
    console.error('[notifications] whatsapp send failed:', err);
    return false;
  }
}

async function sendTelegram(chatId: number, payload: TelegramPayload): Promise<boolean> {
  // Route via the user-facing Pocket Agent bot (TELEGRAM_USER_BOT_TOKEN)
  // when available, same precedence as sendProactiveAlert in
  // `src/lib/telegram/user-bot.ts`. Falling back to the admin bot
  // (TELEGRAM_BOT_TOKEN) was landing user-facing alerts — price
  // increases, renewal reminders, dispute replies — in the founder\'s
  // "Paybacker Assistant" admin chat instead of the customer\'s
  // "Paybacker" chat.
  const token = process.env.TELEGRAM_USER_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: payload.text, parse_mode: 'Markdown' }),
    });
    return res.ok;
  } catch (err) {
    console.error('[notifications] telegram send failed:', err);
    return false;
  }
}

/**
 * Push transport.
 *
 * Delegates to src/lib/push/dispatch-push.ts which fans the payload
 * out to every registered device (APNs for ios rows, FCM for android
 * rows), cleans up bad tokens, and logs the outcome to
 * notification_log. Lazy-imported so non-push code paths don't drag
 * apns2 + firebase-admin into the bundle.
 *
 * Required env vars (set in Vercel — task #41):
 *   APNS_KEY_ID, APNS_TEAM_ID, APNS_KEY_P8, APNS_BUNDLE_ID, APNS_HOST
 *   FCM_SERVICE_ACCOUNT_JSON
 *
 * Returns true if at least one device was reached. False keeps email
 * + telegram fallbacks active so users aren't silenced when push
 * fails (no devices, all tokens dead, FCM/APNs outage, etc.).
 */
async function sendPush(
  supabase: SupabaseClient,
  userId: string,
  payload: PushPayload,
): Promise<boolean> {
  try {
    const { dispatchPushToUser } = await import('@/lib/push/dispatch-push');
    return await dispatchPushToUser(supabase, userId, payload);
  } catch (err) {
    console.error('[notifications] push dispatch failed:', err);
    return false;
  }
}

export async function sendNotification(
  supabase: SupabaseClient,
  input: DispatchInput,
): Promise<DispatchResult> {
  if (RETIRED_EVENTS.has(input.event)) return { delivered: [], skipped: [] };
  const routing = await loadUserRouting(supabase, input.userId, input.event);
  if (!routing) {
    return { delivered: [], skipped: [{ channel: 'email', reason: 'user not found' }] };
  }

  const hasPayload: Record<Channel, boolean> = {
    email: !!input.email,
    telegram: !!input.telegram,
    whatsapp: !!input.whatsapp,
    push: !!input.push,
  };

  const channels = resolveChannels(routing, input.event, hasPayload);

  const quiet = !input.bypassQuietHours && inQuietHours(routing);
  const delivered: Channel[] = [];
  const skipped: Array<{ channel: Channel; reason: string }> = [];

  // Quiet-hours rule: push, telegram and whatsapp are suppressed (they
  // buzz the user's phone). Email still sends — it lives in an inbox
  // and is the polite quiet-hours fallback.
  // Single daily WhatsApp digest (WHATSAPP_SINGLE_DAILY_DIGEST, default
  // off): WhatsApp items are queued for tomorrow's morning brief, which is
  // itself outside quiet hours, so quiet hours must not drop them here.
  // MARKETING templates (paybacker_better_deal_found) are never folded
  // into the utility digest: different lawful basis (PECR). They keep the
  // existing consent + 24h frequency gate in the send facade.
  const { classifyWhatsAppSend, isSingleDailyDigestEnabled } = await import(
    '@/lib/whatsapp/daily-digest'
  );
  let singleDailyWhatsApp = isSingleDailyDigestEnabled();
  if (singleDailyWhatsApp && input.whatsapp?.templateName) {
    const { templateCategoryOf } = await import('@/lib/whatsapp/alert-queue');
    singleDailyWhatsApp =
      classifyWhatsAppSend({
        templateName: input.whatsapp.templateName,
        category: templateCategoryOf(input.whatsapp.templateName),
      }) === 'digest';
  }

  for (const channel of channels) {
    if (
      quiet &&
      (channel === 'push' ||
        channel === 'telegram' ||
        (channel === 'whatsapp' && !singleDailyWhatsApp))
    ) {
      skipped.push({ channel, reason: 'quiet hours' });
      continue;
    }

    if (channel === 'email' && input.email && routing.email) {
      if (await sendEmail(routing.email, input.email)) delivered.push('email');
      else skipped.push({ channel: 'email', reason: 'send failed' });
    } else if (channel === 'telegram' && input.telegram && routing.telegramChatId) {
      if (await sendTelegram(routing.telegramChatId, input.telegram)) delivered.push('telegram');
      else skipped.push({ channel: 'telegram', reason: 'send failed' });
    } else if (
      channel === 'whatsapp' &&
      input.whatsapp &&
      routing.whatsappPhone &&
      singleDailyWhatsApp
    ) {
      // One WhatsApp message a day: queue for the morning brief instead of
      // sending (text or template). Falls back to 'send failed' only if the
      // queue write itself fails.
      const { enqueueDigestItem, renderTemplatePreview } = await import(
        '@/lib/whatsapp/alert-queue'
      );
      const wa = input.whatsapp;
      const line =
        wa.text ??
        (wa.templateName
          ? renderTemplatePreview(wa.templateName, wa.templateParameters ?? [])
          : null) ??
        input.event.replace(/_/g, ' ');
      const outcome = await enqueueDigestItem(supabase, {
        userId: input.userId,
        eventType: input.event,
        line,
        templateName: wa.templateName ?? null,
        parameters: wa.templateParameters,
        dedupKey: `${input.event}:${(wa.templateParameters ?? [wa.text ?? '']).join('|')}`.slice(0, 200),
      });
      if (outcome !== 'error') delivered.push('whatsapp');
      else skipped.push({ channel: 'whatsapp', reason: 'digest queue failed' });
    } else if (channel === 'whatsapp' && input.whatsapp && routing.whatsappPhone) {
      // Phase 2 — send-time optimisation: hold non-urgent, non-critical alerts
      // for the user's learned best hour. The release cron re-dispatches with
      // bypassDefer:true. Deferral only ever holds FORWARD within the same day.
      if (!input.bypassDefer) {
        const { maybeDeferAlert } = await import('@/lib/whatsapp/send-time');
        const deferred = await maybeDeferAlert(supabase, {
          userId: input.userId,
          eventType: input.event,
          whatsapp: input.whatsapp,
        });
        if (deferred) {
          skipped.push({ channel: 'whatsapp', reason: 'deferred to preferred hour' });
          continue;
        }
      }
      const evMeta = EVENT_CATALOG.find((e) => e.event === input.event);
      const waCtx = {
        userId: input.userId,
        eventType: input.event,
        // Critical events (refunds, dispute replies, price hikes, reconnect…)
        // are never suppressed; everything else becomes eligible once the
        // intelligence ledger has ≥30 sends of signal at ≤15% precision.
        suppressible: !(evMeta?.critical ?? false),
      };
      if (await sendWhatsApp(routing.whatsappPhone, input.whatsapp, waCtx)) delivered.push('whatsapp');
      else skipped.push({ channel: 'whatsapp', reason: 'send failed' });
    } else if (channel === 'push' && input.push) {
      if (await sendPush(supabase, input.userId, input.push)) delivered.push('push');
      else skipped.push({ channel: 'push', reason: 'no transport yet' });
    }
  }

  return { delivered, skipped };
}
