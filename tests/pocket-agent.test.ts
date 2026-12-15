import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { inboxStatus, loadBrief, upcomingRenewals } from '../src/lib/pocket-agent/brief';
import { listActivePocketAgentSessions } from '../src/lib/pocket-agent/dispatch';
import { proAlertAccess, providerAccepted } from '../src/lib/notifications/alert-access';
import { allowedDigestRows, canSendPocketAlert } from '../src/lib/notifications/dispatch';
import { bulkEvents, pauseDate, validPauseDate, eventRows, trimTimeOfDay, validPreferences } from '../src/lib/notifications/preferences';
import { isAlertEnabled, setAlertEnabled } from '../src/lib/whatsapp/notification-prefs';

// Use the real PostgREST query builder against fixtures, never a live project.
function fixtures(tables: Record<string, unknown>, broken?: string) {
  const reads: URL[] = [];
  const writes: unknown[] = [];
  const db = createClient('https://example.invalid', 'test-only', {
    auth: { persistSession: false },
    global: { fetch: async (url, options) => {
      const u = new URL(String(url));
      const table = u.pathname.split('/').pop()!;
      reads.push(u);
      if (table === broken) return Response.json({ message: 'read failed' }, { status: 400 });
      if (options?.method === 'POST') {
        writes.push(JSON.parse(String(options.body)));
        return new Response(null, { status: 201 });
      }
      if (options?.method === 'HEAD') return new Response(null, { headers: { 'Content-Range': '0-1/2' } });
      return Response.json(tables[table] ?? []);
    } },
  });
  return { db, reads, writes };
}

const bill = {
  id: 'bill1', provider_name: 'Cloud storage', amount: '8.95', billing_cycle: 'monthly',
  status: 'active', next_billing_date: '2026-07-31', source: 'outlook_scan',
};
const now = new Date('2026-07-30T23:01:00Z');

test('brief uses UK calendar days, confirms one upcoming date per bill and never counts suggestions', () => {
  const { renewals, review } = upcomingRenewals([
    bill, { ...bill, id: 'copy', provider_name: ' cloud storage ' },
    { ...bill, provider_name: 'Unconfirmed', needs_review: true },
    { ...bill, provider_name: 'Check', detection_status: 'needs_review' },
    { ...bill, provider_name: 'Paid once', billing_cycle: 'one_time' },
    { ...bill, provider_name: 'Payroll' },
    { ...bill, provider_name: 'Nil', amount: null },
    { ...bill, provider_name: 'Malformed', amount: 'Infinity' },
    { ...bill, provider_name: 'Archived', archived_at: '2026-07-15' },
    { ...bill, provider_name: 'Inactive', status: 'cancelled' },
    { ...bill, provider_name: 'Void', detection_status: 'dismissed_by_system', needs_review: true },
    { ...bill, provider_name: 'Invalid date', next_billing_date: '2026-02-30' },
    { ...bill, provider_name: 'Far away', next_billing_date: '2026-08-30' },
    { ...bill, id: 'video', provider_name: 'Video', currency: 'usd', source: 'manual', next_billing_date: '2026-08-29' },
    { ...bill, id: 'old', provider_name: 'Broadband', next_billing_date: '2026-05-01' },
  ], now);
  assert.equal(review, 2);
  assert.deepEqual(renewals.map(r => [r.id, r.amount, r.days, r.currency, r.fromEmail]), [
    ['bill1', 8.95, 0, 'GBP', true], ['old', 8.95, 1, 'GBP', true], ['video', 8.95, 29, 'USD', false],
  ]);
});

test('inbox status separates reconnects, unscanned and active inboxes, excluding stale scan times', () => {
  assert.deepEqual(inboxStatus([
    { status: 'active', last_scanned_at: '2026-07-02T23:10:00Z' },
    { status: 'active', last_scanned_at: null },
    { status: 'needs_reauth', last_scanned_at: '2026-08-01' },
    { status: 'expired', last_scanned_at: null },
  ]), { connected: 2, needsAttention: 2, neverScanned: 1, lastScan: '2026-07-02T23:10:00.000Z' });
});

test('brief is scoped to the current user, reads counts only for findings, never writes or exposes raw inbox data', async () => {
  const { db, reads, writes } = fixtures({ subscriptions: [{ ...bill, notes: 'private' }] });
  const brief = await loadBrief(db, 'user-id', now);
  assert.equal(brief.pendingFindings, 2);
  assert.equal(brief.renewals.length, 1);
  assert.equal(JSON.stringify(brief).includes('private'), false);
  assert.equal(writes.length, 0);
  assert.equal(reads.length, 3);
  for (const u of reads) assert.equal(u.searchParams.get('user_id'), 'eq.user-id');
  assert.equal(reads.find(u => u.pathname.endsWith('email_scan_findings'))?.searchParams.get('select'), 'id');
  await assert.rejects(loadBrief(fixtures({}, 'email_connections').db, 'u', now), /unavailable/);
});

const profile = { id: 'u', subscription_tier: 'pro', subscription_status: 'active', stripe_subscription_id: 's' };
const linked = {
  profiles: [profile],
  whatsapp_sessions: [{ user_id: 'u', whatsapp_phone: 'phone' }],
  telegram_sessions: [{ user_id: 'u', telegram_chat_id: 17 }],
};

test('session selection disqualifies expired phones, keeps Telegram fallback and honours explicit silence', async () => {
  const sessions = async (extra: Record<string, unknown>) =>
    (await listActivePocketAgentSessions(fixtures({ ...linked, ...extra }).db)).map(s => s.channel);
  assert.deepEqual(await sessions({ profiles: [{ ...profile, subscription_status: 'canceled' }] }), ['telegram']);
  assert.deepEqual(await sessions({ notification_preferences: [{ user_id: 'u', pocket_agent_channel: 'none' }] }), []);
  assert.deepEqual(await sessions({ telegram_sessions: [] }), ['whatsapp']);
  assert.deepEqual(await listActivePocketAgentSessions(fixtures(linked, 'notification_preferences').db), []);
});

test('Pro entitlement covers retries, Household seats and active trials but excludes lapsed trials', async () => {
  const { db } = fixtures({});
  assert.equal(await proAlertAccess(db, { ...profile, subscription_status: 'past_due' }), true);
  assert.equal(await proAlertAccess(db, { ...profile, subscription_tier: 'essential' }), false);
  assert.equal(await proAlertAccess(db, { ...profile, subscription_status: 'expired' }), false);
  const free = { id: 'u', subscription_tier: 'free' };
  assert.equal(await proAlertAccess(db, { ...free, trial_ends_at: '2020-01-01' }), false);
  assert.equal(await proAlertAccess(db, { ...free, trial_ends_at: '2100-01-01' }), true);
  const seat = fixtures({ household_members: [{ household_plans: { status: 'active' } }] });
  assert.equal(await proAlertAccess(seat.db, free), true);
});

test('direct proactive sends recheck destination, plan, pause, consent, event preferences and quiet hours', async () => {
  const allowed = (extra: Record<string, unknown>, broken?: string) =>
    canSendPocketAlert(fixtures({ ...linked, ...extra }, broken).db, 'u', 'renewal_reminder', 'whatsapp', 'phone');
  assert.equal(await allowed({}), true);
  assert.equal(await allowed({}, 'notification_preferences'), false);
  assert.equal(await allowed({}, 'telegram_alert_preferences'), false);
  assert.equal(await allowed({ whatsapp_sessions: [{ whatsapp_phone: 'new' }] }), false);
  assert.equal(await allowed({ telegram_alert_preferences: [{ alerts_paused_until: '2100-01-01' }] }), false);
  assert.equal(await allowed({ telegram_alert_preferences: [{ renewal_reminders: false }] }), false);
  assert.equal(await allowed({ notification_preferences: [{ event_type: 'renewal_reminder', whatsapp: false }] }), false);
  assert.equal(await allowed({ profiles: [{ ...profile, subscription_tier: 'free' }] }), false);
  const noon = new Date();
  const before = new Date(+noon - 3600000).toISOString().slice(11, 16);
  const after = new Date(+noon + 3600000).toISOString().slice(11, 16);
  assert.equal(await allowed({ profiles: [{ ...profile, notification_timezone: 'UTC', quiet_hours_start: before, quiet_hours_end: after }] }), false);
  assert.equal(await canSendPocketAlert(fixtures(linked).db, 'u', 'deal_alert', 'whatsapp', 'phone'), false);
  assert.equal(await canSendPocketAlert(fixtures(linked).db, 'u', 'unusual_charge', 'whatsapp', 'phone'), false);
});

test('setting validation rejects coercion, duplicates and invalid quiet windows before saving', () => {
  const row = { event: 'price_increase' as const, email: true, telegram: true, whatsapp: true, push: true };
  assert.equal(validPreferences({ events: [row] }), true);
  assert.equal(validPreferences({ events: [{ ...row, whatsapp: 'false' }] }), false);
  assert.equal(validPreferences({ events: [row, row] }), false);
  assert.equal(validPreferences({ events: [{ ...row, event: 'unusual_charge' }] }), false);
  assert.equal(validPreferences({ quiet_hours_start: '24:00', quiet_hours_end: '02:00' }), false);
  assert.equal(validPreferences({ quiet_hours_start: '08:00', quiet_hours_end: '08:00:00' }), false);
  assert.equal(validPreferences({ quiet_hours_start: '22:00:00', quiet_hours_end: '08:00' }), true);
  assert.equal(validPreferences({ quiet_hours_start: null, quiet_hours_end: null }), true);
  assert.equal(trimTimeOfDay('23:00:00'), '23:00');
  assert.equal(eventRows('u', [row], false)[0].whatsapp, false);
  assert.equal(eventRows('u', [{ ...row, event: 'onboarding' }], true)[0].telegram, false);
  assert.deepEqual(eventRows('u', [{ ...row, event: 'morning_summary' }], false), []);
});

test('WhatsApp toggle keeps other channel defaults, read failures cannot authorise or overwrite settings', async () => {
  const { db, writes } = fixtures({});
  await setAlertEnabled(db, 'u', 'whatsapp_morning_summary', false);
  assert.equal((writes[0] as { email: boolean }).email, false);
  const unavailable = fixtures({}, 'notification_preferences');
  assert.equal(await isAlertEnabled(unavailable.db, 'u', 'whatsapp_dispute_reply'), false);
  assert.equal((await setAlertEnabled(unavailable.db, 'u', 'whatsapp_dispute_reply', true)).ok, false);
  assert.deepEqual(unavailable.writes, []);
  for (const id of ['blocked:x', 'deferred:x', 'suppressed:x', undefined]) assert.equal(providerAccepted(id), false);
  assert.equal(providerAccepted('accepted-id'), true);
});


test('an evening digest rechecks each queued item and excludes offers and newly muted reminders', async () => {
  const prefs = [{ event_type: 'renewal_reminder', whatsapp: false }];
  const { db } = fixtures({ ...linked, notification_preferences: prefs });
  const rows = ['subscription_renewing', 'price_increase', 'deal_alert', 'not_a_real_event'].map(event_type => ({ event_type }));
  assert.deepEqual(await allowedDigestRows(db, 'u', 'phone', rows), [{ event_type: 'price_increase' }]);
  prefs.push({ event_type: 'evening_summary', whatsapp: false });
  assert.deepEqual(await allowedDigestRows(db, 'u', 'phone', rows), []);
});


test('bulk alert changes preserve separate consent and mandatory notices', () => {
  for (const channel of ['whatsapp', 'telegram', 'email', 'push'] as const) {
    assert.ok(bulkEvents(channel, true).length);
    assert.ok(bulkEvents(channel, true).every(event => event.group !== 'marketing'));
    assert.ok(bulkEvents(channel, false).every(event => !event.mandatory));
  }
});

test('the dashboard and chat save the same real UTC pause dates', () => {
  const now = new Date('2026-02-28T20:35:23Z');
  assert.equal(pauseDate(1, now), '2026-03-01');
  assert.ok(validPauseDate(pauseDate(30, now), now));
  for (const date of [undefined, '2026-02-28', '2026-02-29', '2026-03-31', '2026-03-03T20:35:23Z']) {
    assert.equal(validPauseDate(date, now), false);
  }
});
