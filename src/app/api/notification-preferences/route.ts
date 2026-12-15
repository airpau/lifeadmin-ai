/**
 * GET  — read the current user's notification preferences (merged
 *        with defaults from the event catalog), the user's tier (so
 *        the UI can lock WhatsApp behind Pro), and the active Pocket
 *        Agent channel (telegram | whatsapp | none).
 * PUT  — replace preferences for one or many events, plus optional
 *        quiet hours update.
 *
 * All routes require a verified member. Session and mute tables have
 * restricted access, so scope server-side queries to that member only.
 *
 * The `whatsapp` channel was added 2026-04-27. It's Pro-only because
 * every Meta template send costs us money. The dispatcher silently
 * skips WhatsApp for non-Pro users even if they've toggled it on, but
 * we also reject the toggle here so the UI stays honest.
 */

import { createClient as createAdmin } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { eventRows, validPauseDate, validPreferences, trimTimeOfDay, type ChannelState } from '@/lib/notifications/preferences';
import { EVENT_CATALOG } from '@/lib/notifications/events';
import { isAtLeastPro } from '@/lib/tier-rank';
import { getEffectiveTier } from '@/lib/plan-limits';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const [prefsRes, profileRes, tgRes, waRes, alertPrefsRes, newsletterRes, digestRes] = await Promise.all([
    supabase
      .from('notification_preferences')
      .select('event_type, email, telegram, whatsapp, push')
      .eq('user_id', user.id),
    supabase
      .from('profiles')
      .select('quiet_hours_start, quiet_hours_end, notification_timezone')
      .eq('id', user.id)
      .maybeSingle(),
    admin
      .from('telegram_sessions')
      .select('is_active')
      .eq('user_id', user.id)
      .eq('is_active', true)
      .maybeSingle(),
    admin
      .from('whatsapp_sessions')
      .select('is_active, whatsapp_phone, marketing_opt_in_at')
      .is('opted_out_at', null)
      .eq('user_id', user.id)
      .eq('is_active', true)
      .maybeSingle(),
    // alerts_paused_until lives on telegram_alert_preferences. Bot's
    // pause_alerts_until tool writes it; this page surfaces a banner
    // + "Resume now" button when it's in the future.
    admin
      .from('telegram_alert_preferences')
      .select('alerts_paused_until')
      .eq('user_id', user.id)
      .maybeSingle(),
    // Read optional migrations independently. Their absence must never
    // erase a quiet window or silently present a default marketing opt-in.
    supabase.from('profiles').select('newsletter_unsubscribed_at').eq('id', user.id).maybeSingle(),
    supabase.from('profiles').select('digest_frequency').eq('id', user.id).maybeSingle(),
  ]);
  if (!profileRes.data || prefsRes.error || tgRes.error || waRes.error || alertPrefsRes.error) {
    return NextResponse.json({ error: 'Unable to check alert settings' }, { status: 503 });
  }

  const tier = await getEffectiveTier(user.id);
  const pocketAgentChannel: 'telegram' | 'whatsapp' | 'none' = waRes.data
    ? 'whatsapp'
    : tgRes.data
      ? 'telegram'
      : 'none';

  const overrides = new Map<string, ChannelState>();
  for (const row of prefsRes.data ?? []) {
    overrides.set(row.event_type, {
      email: row.email,
      telegram: row.telegram,
      whatsapp: (row as { whatsapp?: boolean }).whatsapp ?? false,
      push: row.push,
    });
  }

  const events = EVENT_CATALOG.map((meta) => ({
    event: meta.event,
    label: meta.label,
    description: meta.description,
    group: meta.group,
    allowedChannels: meta.allowedChannels,
    proOnly: !!meta.proOnly,
    critical: !!meta.critical,
    channels: overrides.get(meta.event) ?? {
      email: meta.defaultEmail,
      telegram: meta.defaultTelegram,
      whatsapp: meta.defaultWhatsapp,
      push: meta.defaultPush,
    },
  }));

  return NextResponse.json({
    tier,
    pocketAgentChannel,
    whatsappMarketingConsent: !!waRes.data?.marketing_opt_in_at,
    whatsappPhone: waRes.data?.whatsapp_phone ?? null,
    events,
    // Postgres `time` columns serialise as "HH:MM:SS" but the
    // `<input type="time">` UI control and the client-side preset
    // comparison both want "HH:MM". Strip the seconds so the saved
    // value re-loads cleanly into the picker on next visit (and the
    // active preset highlights as expected). Without this trim, the
    // user's quiet-hours selection appeared not to stick.
    quiet_hours_start: trimTimeOfDay(profileRes.data?.quiet_hours_start),
    quiet_hours_end: trimTimeOfDay(profileRes.data?.quiet_hours_end),
    timezone: profileRes.data?.notification_timezone ?? 'Europe/London',
    alerts_paused_until: alertPrefsRes.data?.alerts_paused_until ?? null,
    // Newsletter (Thu 11:00 UTC) is opt-OUT by default — the
    // newsletter_audience view sends to every confirmed user unless
    // they've set newsletter_unsubscribed_at. So the toggle reads
    // "subscribed" unless explicitly opted out. The signup-time
    // marketing_opt_in flag is no longer load-bearing for the
    // newsletter audience (kept on user_metadata for the consent
    // audit trail and for any future opt-IN-only marketing).
    newsletter_opted_in: newsletterRes.data ? !newsletterRes.data.newsletter_unsubscribed_at : null,
    digest_frequency: digestRes.data ? digestRes.data.digest_frequency ?? 'daily' : null,
  });
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const until = body?.alerts_paused_until;
  if (until !== null && !validPauseDate(until)) {
    return NextResponse.json({ error: 'Choose a date within the next 30 days.' }, { status: 400 });
  }
  const admin = createAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const { data, error } = await admin.from('telegram_alert_preferences')
    .upsert({
      user_id: user.id,
      alerts_paused_until: until,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id' })
    .select('alerts_paused_until').single();
  if (error) return NextResponse.json({ error: 'Could not save pause' }, { status: 500 });
  return NextResponse.json({ ok: true, alerts_paused_until: data.alerts_paused_until });
}

export async function PUT(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body: unknown = await request.json().catch(() => null);
  if (!validPreferences(body)) {
    return NextResponse.json({ error: 'Check your settings and choose distinct start and end times for quiet hours.' }, { status: 400 });
  }

  // Event preferences never confer WhatsApp marketing consent. That
  // requires the separate, explicit opt-in on the WhatsApp settings page.
  if (body.events?.length) {
    const rows = eventRows(user.id, body.events, isAtLeastPro(await getEffectiveTier(user.id)));
    if (rows.length) {
      const { error } = await supabase.from('notification_preferences')
        .upsert(rows, { onConflict: 'user_id,event_type' });
      if (error) return NextResponse.json({ error: 'Could not save alert settings' }, { status: 500 });
    }
  }

  const profile: Record<string, string | null> = {};
  if (body.quiet_hours_start !== undefined) {
    profile.quiet_hours_start = trimTimeOfDay(body.quiet_hours_start);
    profile.quiet_hours_end = trimTimeOfDay(body.quiet_hours_end);
  }
  if (body.digest_frequency !== undefined) profile.digest_frequency = body.digest_frequency;
  if (body.newsletter_opted_in !== undefined) {
    profile.newsletter_unsubscribed_at = body.newsletter_opted_in ? null : new Date().toISOString();
  }
  if (Object.keys(profile).length) {
    const { error } = await supabase.from('profiles').update(profile).eq('id', user.id).select('id').single();
    if (error) return NextResponse.json({ error: 'Could not save profile settings' }, { status: 500 });
  }
  if (body.newsletter_opted_in !== undefined) {
    // The audience query reads the profile. A failed secondary metadata
    // update must not revert the visible state of an already-saved opt-out.
    const mirrored = await supabase.auth.updateUser({ data: { marketing_opt_in: body.newsletter_opted_in } })
      .then(({ error }) => !error).catch(() => false);
    if (!mirrored) return NextResponse.json({ ok: true, metadataSynced: false });
  }
  return NextResponse.json({ ok: true });
}
