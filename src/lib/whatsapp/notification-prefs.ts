/**
 * WhatsApp notification preference helpers.
 *
 * The user-facing WhatsApp alert keys (matching the toggles on the
 * /dashboard/profile?tab=notifications surface) map onto the underlying
 * `notification_preferences.event_type` rows. Calling sites use the
 * stable `WhatsAppAlertKey` strings so they don't need to know which
 * event_type backs them.
 *
 * Missing rows inherit the event defaults. Read failures never
 * authorise an alert.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { getEventMeta, type NotificationEventType } from '@/lib/notifications/events';

/** Stable user-facing key for each WhatsApp alert toggle. */
export type WhatsAppAlertKey =
  | 'whatsapp_price_increase'
  | 'whatsapp_renewal_reminder'
  | 'whatsapp_trial_ending'
  | 'whatsapp_better_deal'
  | 'whatsapp_weekly_recovery'
  | 'whatsapp_letter_ready'
  | 'whatsapp_money_recovered'
  | 'whatsapp_reconnect_required'
  | 'whatsapp_morning_summary'
  | 'whatsapp_dispute_reply'
  | 'whatsapp_dispute_agent_action';

/** Stable alert-key → underlying notification event_type mapping. */
export const ALERT_KEY_TO_EVENT: Record<WhatsAppAlertKey, NotificationEventType> = {
  whatsapp_price_increase: 'price_increase',
  whatsapp_renewal_reminder: 'renewal_reminder',
  whatsapp_trial_ending: 'trial_ending',
  whatsapp_better_deal: 'deal_alert',
  whatsapp_weekly_recovery: 'recovery_weekly',
  whatsapp_letter_ready: 'complaint_letter_ready',
  whatsapp_money_recovered: 'money_recovered',
  whatsapp_reconnect_required: 'reconnect_required',
  whatsapp_morning_summary: 'morning_summary',
  whatsapp_dispute_reply: 'dispute_reply',
  whatsapp_dispute_agent_action: 'dispute_agent_action',
};

export const ALL_WHATSAPP_ALERT_KEYS = Object.keys(ALERT_KEY_TO_EVENT) as WhatsAppAlertKey[];

/**
 * Returns the per-user record of `{ whatsapp_xxx: boolean }` for every
 * known WhatsApp alert key.
 */
export async function getUserNotificationPrefs(
  supabase: SupabaseClient,
  userId: string,
): Promise<Record<WhatsAppAlertKey, boolean>> {
  const { data, error } = await supabase
    .from('notification_preferences')
    .select('event_type, whatsapp')
    .eq('user_id', userId);

  if (error) throw new Error('Could not load WhatsApp preferences');
  const eventState = new Map<string, boolean>();
  for (const row of data ?? []) {
    eventState.set(row.event_type as string, row.whatsapp === true);
  }

  const out = {} as Record<WhatsAppAlertKey, boolean>;
  for (const key of ALL_WHATSAPP_ALERT_KEYS) {
    const event = ALERT_KEY_TO_EVENT[key];
    out[key] = eventState.get(event) ?? getEventMeta(event)?.defaultWhatsapp ?? false;
  }
  return out;
}

/**
 * Cheap point-check used by send-sites. Returns TRUE when no explicit
 * row exists (opt-out semantics). Returns FALSE only when the user has
 * a row that explicitly sets `whatsapp = false`.
 */
export async function isAlertEnabled(
  supabase: SupabaseClient,
  userId: string,
  alertKey: WhatsAppAlertKey,
): Promise<boolean> {
  const event = ALERT_KEY_TO_EVENT[alertKey];
  if (!event) return false;
  const { data, error } = await supabase
    .from('notification_preferences')
    .select('whatsapp')
    .eq('user_id', userId)
    .eq('event_type', event)
    .maybeSingle();
  if (error) return false;
  return data ? data.whatsapp === true : !!getEventMeta(event)?.defaultWhatsapp;
}

/** Bulk pref upsert — UI calls this to flip a single toggle. */
export async function setAlertEnabled(
  supabase: SupabaseClient,
  userId: string,
  alertKey: WhatsAppAlertKey,
  enabled: boolean,
): Promise<{ ok: boolean; error?: string }> {
  const event = ALERT_KEY_TO_EVENT[alertKey];
  const meta = getEventMeta(event);
  if (!meta?.allowedChannels.includes('whatsapp')) return { ok: false, error: 'unknown alert key' };
  // Preserve existing per-channel flags for the row by reading first,
  // then upserting back. If the row is brand new we use the event's
  // catalog defaults for the non-WhatsApp channels.
  const { data: existing, error: readError } = await supabase
    .from('notification_preferences')
    .select('email, telegram, push')
    .eq('user_id', userId)
    .eq('event_type', event)
    .maybeSingle();

  if (readError) return { ok: false, error: 'Could not read existing preferences' };
  const upsert = {
    user_id: userId,
    event_type: event,
    email: existing?.email ?? meta.defaultEmail,
    telegram: existing?.telegram ?? meta.defaultTelegram,
    push: existing?.push ?? meta.defaultPush,
    whatsapp: enabled,
    updated_at: new Date().toISOString(),
  };
  const { error } = await supabase
    .from('notification_preferences')
    .upsert(upsert, { onConflict: 'user_id,event_type' });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}
