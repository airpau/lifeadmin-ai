'use client';

/**
 * /dashboard/settings/notifications
 *
 * Matrix settings page — rows = notification events, columns = channels
 * (email / telegram / whatsapp / push). Plus a quiet-hours picker that
 * applies to every channel, plus a Pocket Agent channel picker that
 * enforces the telegram⊕whatsapp mutex.
 *
 * - WhatsApp is Pro-only. Free / Essential see it greyed out with an
 *   upgrade hint. The API also enforces this — toggling WhatsApp on a
 *   non-Pro account is silently coerced to false server-side.
 * - Push is enabled in the UI so users can pre-configure before the
 *   mobile app ships; the dispatcher treats push as a no-op today.
 * - The Pocket Agent channel picker (telegram | whatsapp | none) is
 *   the master switch — picking WhatsApp deactivates the Telegram
 *   session and vice versa, so we only ever pay for one channel.
 */

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  type LucideIcon, Loader2, Mail, MessageCircle, Smartphone, Moon, Save,
  Bell, Calendar, BarChart3, Megaphone, ShieldCheck, CheckCircle2,
  Send, Lock, Sparkles,
} from 'lucide-react';
import { isAtLeastPro, type PlanTier } from '@/lib/tier-rank';
import { capture } from '@/lib/posthog';

type Channel = 'email' | 'telegram' | 'whatsapp' | 'push';
type PocketAgentChannel = 'telegram' | 'whatsapp' | 'none';

interface EventRow {
  event: string;
  label: string;
  description: string;
  group: 'alerts' | 'reminders' | 'summaries' | 'marketing' | 'service';
  allowedChannels: Channel[];
  proOnly: boolean;
  critical: boolean;
  channels: { email: boolean; telegram: boolean; whatsapp: boolean; push: boolean };
}

interface Payload {
  tier: PlanTier;
  pocketAgentChannel: PocketAgentChannel;
  whatsappPhone: string | null;
  events: EventRow[];
  quiet_hours_start: string | null;
  quiet_hours_end: string | null;
  timezone: string;
  whatsappMarketingConsent: boolean;
  newsletter_opted_in: boolean | null;
  digest_frequency: null | 'daily' | 'weekly' | 'off';
}

const GROUP_LABELS: Record<EventRow['group'], { label: string; icon: LucideIcon; blurb: string }> = {
  alerts:     { label: 'Alerts',           icon: Bell,         blurb: 'Inbox findings, price changes and dispute updates.' },
  reminders:  { label: 'Reminders',                  icon: Calendar,     blurb: 'Upcoming renewals, contract endings, dispute escalations.' },
  summaries:  { label: 'Daily & weekly summaries',   icon: BarChart3,    blurb: 'Recaps of tracked subscriptions and disputes.' },
  marketing:  { label: 'Offers & recommendations',   icon: Megaphone,    blurb: 'Switching deals and category-specific offers.' },
  service:    { label: 'Account & service',          icon: ShieldCheck,  blurb: 'Support replies, onboarding and service notices.' },
};

const GROUP_ORDER: EventRow['group'][] = ['alerts', 'reminders', 'summaries', 'marketing', 'service'];

export function NotificationsManager() {
  const router = useRouter();
  const [original, setOriginal] = useState<Payload | null>(null);
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [switchingChannel, setSwitchingChannel] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/notification-preferences', { credentials: 'include', cache: 'no-store' });
      if (!res.ok) throw new Error(`${res.status}`);
      const payload = await res.json();
      setData(payload);
      setOriginal(payload);
    } catch (e) {
      setError((e instanceof Error && e.message) || 'Failed to load');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const changes = data?.events.filter((row, index) => {
    const before = original?.events[index]?.channels;
    return !before || (Object.keys(row.channels) as Channel[]).some(key => before[key] !== row.channels[key]);
  }) ?? [];
  const quietChanged = data?.quiet_hours_start !== original?.quiet_hours_start || data?.quiet_hours_end !== original?.quiet_hours_end;
  const dirty = !!changes.length || quietChanged;

  const toggleAll = (channel: Channel, enable: boolean) => {
    if (!data) return;
    setData({
      ...data,
      events: data.events.map((e) => {
        if (!e.allowedChannels.includes(channel) || (e.proOnly && !isAtLeastPro(data.tier))) return e;
        if (enable && e.group === 'marketing') return e;
        return { ...e, channels: { ...e.channels, [channel]: enable } };
      }),
    });
  };

  const toggle = (event: string, channel: Channel) => {
    if (!data) return;
    setData({
      ...data,
      events: data.events.map((e) =>
        e.event === event ? { ...e, channels: { ...e.channels, [channel]: !e.channels[channel] } } : e,
      ),
    });
  };

  const setQuietHour = (key: 'quiet_hours_start' | 'quiet_hours_end', value: string) => {
    setData((prev) => (prev ? { ...prev, [key]: value || null } : prev));
  };

  const setQuietWindow = (start: string | null, end: string | null) => {
    setData((prev) =>
      prev ? { ...prev, quiet_hours_start: start, quiet_hours_end: end } : prev,
    );
  };

  const switchPocketAgent = async (target: PocketAgentChannel) => {
    if (!data || data.pocketAgentChannel === target) return;
    if (target !== 'none') {
      if (!dirty || confirm('Leave without saving your changed alert settings?')) {
        router.push('/dashboard/pocket-agent?channel=' + target + '#channels');
      }
      return;
    }
    if (!confirm('Disconnect your current Pocket Agent chat?')) return;
    setSwitchingChannel(true);
    setError(null);
    try {
      const res = await fetch('/api/pocket-agent/channel', {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel: target }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `Switch failed (${res.status})`);
      setData(prev => prev ? { ...prev, pocketAgentChannel: 'none', whatsappPhone: null, whatsappMarketingConsent: false } : prev);
    } catch (e) {
      setError((e instanceof Error && e.message) || 'Switch failed');
    } finally {
      setSwitchingChannel(false);
    }
  };

  const save = async () => {
    if (!data) return;
    if (quietChanged && (!!data.quiet_hours_start !== !!data.quiet_hours_end ||
        (data.quiet_hours_start && data.quiet_hours_start === data.quiet_hours_end))) {
      setError('Choose different start and end times, or clear both.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/notification-preferences', {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          events: changes.map((e) => ({
            event: e.event,
            email: e.channels.email,
            telegram: e.channels.telegram,
            whatsapp: e.channels.whatsapp,
            push: e.channels.push,
          })),
          ...(quietChanged && {
            quiet_hours_start: data.quiet_hours_start,
            quiet_hours_end: data.quiet_hours_end,
          }),
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Save failed (${res.status})`);
      }
      setOriginal(data);
      setSaved(true);
      capture('alert_preferences_saved');
      setTimeout(() => setSaved(false), 2500);
    } catch (e) {
      setError((e instanceof Error && e.message) || 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const setNewsletterOptIn = async (next: boolean) => {
    setData((prev) => prev ? { ...prev, newsletter_opted_in: next } : prev);
    try {
      const res = await fetch('/api/notification-preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ newsletter_opted_in: next }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Update failed (${res.status})`);
      }
    } catch (e) {
      setData((prev) => prev ? { ...prev, newsletter_opted_in: !next } : prev);
      setError((e instanceof Error && e.message) || 'Could not update newsletter preference');
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center p-8">
        <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="p-8">
        <p role="alert" className="text-red-700 text-sm">Couldn’t load your settings.</p>
        <button type="button" className="underline" onClick={load}>Try again</button>
      </div>
    );
  }

  // isAtLeastPro, not === 'pro' — Household carry the full
  // Pro entitlement set, WhatsApp included.
  const isPro = isAtLeastPro(data.tier);

  return (
    <div className="w-full">
      <h2 style={{fontSize:18,fontWeight:700,letterSpacing:"-.01em",margin:"0 0 10px"}}>
        Notification preferences
      </h2>
      <p className="text-sm text-slate-500 mb-6">
        Choose your alert channels and quiet hours. Scheduled reminders and digests are paused.{' '}
        <Link href="/dashboard/pocket-agent" className="font-semibold text-emerald-800 underline">Check your briefing</Link> for upcoming bills and saved email results.
      </p>

      {/* Weekly newsletter — opt-OUT by default. Every confirmed
          Paybacker user is in the audience unless they flip this off
          (or use the one-click footer link in any send). The toggle
          writes profiles.newsletter_unsubscribed_at and the
          newsletter_audience view filters on it. */}
      {data.newsletter_opted_in !== null && <section className="bg-white border border-slate-200 rounded-2xl p-5 mb-6">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-emerald-100 flex-shrink-0">
            <Mail className="h-5 w-5 text-emerald-700" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Weekly newsletter</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  UK consumer-rights wins, recent law changes, the Paybacker Index, and one quick action you can take that week. Free for every Paybacker member.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={data.newsletter_opted_in}
                onClick={() => setNewsletterOptIn(!data.newsletter_opted_in)}
                className={[
                  'relative inline-flex h-7 w-12 items-center rounded-full transition-colors flex-shrink-0',
                  data.newsletter_opted_in ? 'bg-emerald-600' : 'bg-slate-300',
                ].join(' ')}
              >
                <span
                  className={[
                    'inline-block h-5 w-5 rounded-full bg-white shadow transform transition-transform',
                    data.newsletter_opted_in ? 'translate-x-6' : 'translate-x-1',
                  ].join(' ')}
                />
                <span className="sr-only">Toggle weekly newsletter</span>
              </button>
            </div>
            <p className="text-[11px] text-slate-400 mt-2">
              {data.newsletter_opted_in
                ? "You're subscribed. Toggle off to opt out — every send also has a one-click unsubscribe link in the footer."
                : 'Opted out. Toggle on to subscribe.'}
            </p>
          </div>
        </div>
      </section>}

      {/* Daily digest frequency */}
      {data.digest_frequency !== null && <section className="bg-white border border-slate-200 rounded-2xl p-5 mb-6">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-emerald-100 flex-shrink-0">
            <BarChart3 className="h-5 w-5 text-emerald-700" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Daily digest</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  One consolidated email with price increases, switching deals, and personalised savings alerts.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 mt-3">
              {([
                { key: 'daily', label: 'Daily', desc: 'Every morning' },
                { key: 'weekly', label: 'Weekly', desc: 'Wednesday only' },
                { key: 'off', label: 'Off', desc: 'No digest emails' },
              ] as const).map((opt) => {
                const active = data.digest_frequency === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={async () => {
                      setData((prev) => prev ? { ...prev, digest_frequency: opt.key } : prev);
                      try {
                        const res = await fetch('/api/notification-preferences', {
                          method: 'PUT',
                          headers: { 'Content-Type': 'application/json' },
                          credentials: 'include',
                          body: JSON.stringify({ digest_frequency: opt.key }),
                        });
                        if (!res.ok) throw new Error();
                      } catch {
                        setData((prev) => prev ? { ...prev, digest_frequency: data.digest_frequency } : prev);
                        setError('Could not update digest frequency');
                      }
                    }}
                    className={[
                      'text-left px-4 py-2.5 rounded-xl border-2 transition flex-1 min-w-[100px]',
                      active ? 'border-emerald-500 bg-emerald-50' : 'border-slate-200 bg-white hover:border-slate-300',
                    ].join(' ')}
                  >
                    <div className="text-sm font-semibold text-slate-900">{opt.label}</div>
                    <div className="text-xs text-slate-500 mt-0.5">{opt.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>}

      {/* Pocket Agent channel picker — telegram XOR whatsapp */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 mb-6">
        <div className="flex items-center gap-3 mb-3">
          <div className="p-2 rounded-lg bg-slate-100">
            <Sparkles className="h-5 w-5 text-slate-700" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-900">Pocket Agent channel</h2>
            <p className="text-xs text-slate-500">
              Pick one — your Pocket Agent talks to you on either Telegram or WhatsApp, never both. Switching disconnects the other automatically.
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {([
            { key: 'telegram',  label: 'Telegram',  blurb: 'Free on every plan.', icon: MessageCircle, locked: false },
            { key: 'whatsapp',  label: 'WhatsApp',  blurb: isPro ? 'Pro only — included in your plan.' : 'Pro only — upgrade to enable.', icon: Send,           locked: !isPro },
            { key: 'none',      label: 'None',      blurb: 'Disconnect chat.',  icon: Bell,           locked: false },
          ] as const).map((opt) => {
            const Icon = opt.icon;
            const active = data.pocketAgentChannel === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                onClick={() => !opt.locked && switchPocketAgent(opt.key as PocketAgentChannel)}
                aria-pressed={active}
                disabled={opt.locked || switchingChannel || saving}
                className={[
                  'text-left p-4 rounded-xl border-2 transition',
                  active ? 'border-emerald-500 bg-emerald-50' : 'border-slate-200 bg-white hover:border-slate-300',
                  opt.locked ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer',
                ].join(' ')}
              >
                <div className="flex items-center justify-between mb-2">
                  <Icon className="h-5 w-5 text-slate-700" />
                  {opt.locked && <Lock className="h-4 w-4 text-slate-400" />}
                  {active && <CheckCircle2 className="h-5 w-5 text-emerald-600" />}
                </div>
                <div className="text-sm font-semibold text-slate-900">{opt.label}</div>
                <div className="text-xs text-slate-500 mt-1">{opt.blurb}</div>
              </button>
            );
          })}
        </div>
        {!isPro && (
          <p className="text-xs text-slate-500 mt-3">
            <Link href="/pricing?from=whatsapp" className="text-emerald-600 hover:underline">Upgrade to Pro</Link> to use the WhatsApp Pocket Agent.
          </p>
        )}
        {data.pocketAgentChannel === 'whatsapp' && data.whatsappPhone && (
          <p className="text-xs text-slate-500 mt-3">
            Connected to WhatsApp number <strong>{data.whatsappPhone}</strong>.
          </p>
        )}
        {data.pocketAgentChannel === 'whatsapp' && !data.whatsappPhone && (
          <p className="text-xs text-amber-600 mt-3">
            WhatsApp selected — finish connecting your number from the <Link href="/dashboard/pocket-agent?channel=whatsapp#channels" className="underline">Pocket Agent page</Link>.
          </p>
        )}
      </section>

      {/* Quiet hours */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 mb-6">
        <div className="flex items-center justify-between gap-3 mb-3">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-slate-100">
              <Moon className="h-5 w-5 text-slate-700" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">Quiet hours</h2>
              <p className="text-xs text-slate-500">Mute non-urgent push, Telegram and WhatsApp reminders during this window. Email preferences stay the same.</p>
            </div>
          </div>
          <span
            className={
              data.quiet_hours_start && data.quiet_hours_end
                ? 'text-[11px] uppercase tracking-wider bg-emerald-100 text-emerald-700 font-semibold px-2 py-1 rounded'
                : 'text-[11px] uppercase tracking-wider bg-slate-100 text-slate-500 font-semibold px-2 py-1 rounded'
            }
          >
            {data.quiet_hours_start && data.quiet_hours_end ? 'On' : 'Off'}
          </span>
        </div>

        {/* Presets */}
        <div className="flex flex-wrap gap-2 mb-3">
          {[
            { label: 'Sleep (22:00 – 07:00)', start: '22:00', end: '07:00' },
            { label: 'Late nights (23:00 – 08:00)', start: '23:00', end: '08:00' },
            { label: 'Work hours only (09:00 – 18:00)', start: '18:00', end: '09:00' },
          ].map((preset) => {
            const active = data.quiet_hours_start === preset.start && data.quiet_hours_end === preset.end;
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => setQuietWindow(preset.start, preset.end)}
                className={
                  'text-xs px-3 py-1.5 rounded-full border transition-colors ' +
                  (active
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-700 font-semibold'
                    : 'bg-white border-slate-300 text-slate-700 hover:border-slate-400')
                }
              >
                {preset.label}
              </button>
            );
          })}
          {(data.quiet_hours_start || data.quiet_hours_end) && (
            <button
              type="button"
              onClick={() => setQuietWindow(null, null)}
              className="text-xs px-3 py-1.5 rounded-full border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
            >
              Disable quiet hours
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3 max-w-md">
          <label className="text-sm">
            <span className="block text-slate-500 text-xs mb-1">Start</span>
            <input
              type="time"
              value={data.quiet_hours_start ?? ''}
              onChange={(e) => setQuietHour('quiet_hours_start', e.target.value)}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-slate-900"
            />
          </label>
          <label className="text-sm">
            <span className="block text-slate-500 text-xs mb-1">End</span>
            <input
              type="time"
              value={data.quiet_hours_end ?? ''}
              onChange={(e) => setQuietHour('quiet_hours_end', e.target.value)}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-slate-900"
            />
          </label>
        </div>

        <p className="text-xs text-slate-500 mt-3">
          Timezone: <span className="font-semibold text-slate-700">{data.timezone}</span>{' '}
          {data.quiet_hours_start && data.quiet_hours_end ? (
            <>
              · Quiet between{' '}
              <strong>{data.quiet_hours_start}</strong> and <strong>{data.quiet_hours_end}</strong>.
            </>
          ) : (
            <>· Leave both times blank to turn quiet hours off.</>
          )}
        </p>
      </section>

      {/* Quick actions */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 mb-6">
        <h2 className="text-base font-semibold text-slate-900 mb-3">Quick actions</h2>
        <p className="mb-3 text-xs text-slate-600">All on excludes offers and recommendations. Push alerts require a registered device.</p>
        <div className="flex flex-wrap gap-2">
          {(['email', 'telegram', 'whatsapp', 'push'] as Channel[]).map((ch) => {
            const lockedByTier = ch === 'whatsapp' && !isPro;
            if (lockedByTier) return null;
            return (
              <div key={ch} className="flex gap-1 items-center bg-slate-50 border border-slate-200 rounded-lg p-1">
                <span className="text-xs uppercase tracking-wider text-slate-500 font-medium px-2">{ch}</span>
                <button
                  type="button"
                  onClick={() => toggleAll(ch, true)}
                  className="px-2 py-1 text-xs rounded hover:bg-emerald-100 hover:text-emerald-700 text-slate-600 transition-colors"
                >
                  All on
                </button>
                <button
                  type="button"
                  onClick={() => toggleAll(ch, false)}
                  className="px-2 py-1 text-xs rounded hover:bg-rose-100 hover:text-rose-700 text-slate-600 transition-colors"
                >
                  All off
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Event matrix grouped */}
      {GROUP_ORDER.map((groupKey) => {
        const rows = data.events.filter((e) => e.group === groupKey);
        if (rows.length === 0) return null;
        const groupMeta = GROUP_LABELS[groupKey];
        const Icon = groupMeta.icon;
        return (
          <section key={groupKey} className="bg-white border border-slate-200 rounded-2xl p-5 mb-6">
            <div className="flex items-center gap-3 mb-4">
              <div className="p-2 rounded-lg bg-slate-100">
                <Icon className="h-5 w-5 text-slate-700" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-900">{groupMeta.label}</h2>
                <p className="text-xs text-slate-500">{groupMeta.blurb}</p>
              </div>
            </div>

            {groupKey === 'marketing' && isPro && !data.whatsappMarketingConsent && (
              <p className="mb-4 text-xs text-slate-600">WhatsApp offers require separate consent in{' '}
                <Link className="underline" href="/dashboard/settings/whatsapp">WhatsApp settings</Link>.
              </p>
            )}
            <div className="divide-y divide-slate-100">
              {rows.map(row => (
                <div key={row.event} className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      {row.label}
                      {row.proOnly && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-800">Pro</span>}
                    </h3>
                    <p className="text-xs text-slate-600">{row.description}</p>
                  </div>
                  <div className="grid grid-cols-4 gap-1" role="group" aria-label={row.label}>
                    {(['email', 'telegram', 'whatsapp', 'push'] as const).map(channel => {
                      const Icon = { email: Mail, telegram: MessageCircle, whatsapp: Send, push: Smartphone }[channel];
                      const label = { email: 'Email', telegram: 'Telegram', whatsapp: 'WhatsApp', push: 'Push' }[channel];
                      const locked = !isPro && (row.proOnly || channel === 'whatsapp');
                      const disabled = locked || !row.allowedChannels.includes(channel);
                      const checked = !disabled && row.channels[channel];
                      return (
                        <label key={channel}
                          className={`flex flex-col items-center justify-center gap-1 rounded-lg px-1 py-2 text-[11px] font-medium sm:w-[68px] ${disabled ? 'bg-slate-50 text-slate-400' : checked ? 'cursor-pointer bg-emerald-50 text-emerald-900' : 'cursor-pointer bg-slate-50 text-slate-600'}`}>
                          {locked ? <Lock aria-hidden="true" size={14} /> : <Icon aria-hidden="true" size={14} />}
                          {label}
                          <input type="checkbox" disabled={disabled || saving} checked={checked}
                            aria-label={`${row.label} via ${channel}${locked ? ' (Pro only)' : ''}`}
                            onChange={() => toggle(row.event, channel)}
                            className="h-4 w-4 accent-emerald-700" />
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </section>
        );
      })}

      {/* Sticky save bar */}
      <div className="sticky bottom-20 sm:bottom-4 flex items-center justify-between gap-3 bg-white border border-slate-200 rounded-2xl px-4 py-3 shadow-lg">
        <div className="flex items-center gap-2">
          {saved && !dirty && (
            <span className="inline-flex items-center gap-1 text-sm text-emerald-600">
              <CheckCircle2 className="h-4 w-4" /> Saved
            </span>
          )}
          {error && <span role="alert" className="text-sm text-red-600">{error}</span>}
          {(!saved || dirty) && !error && (
            <span className="text-xs text-slate-500">{dirty ? 'Unsaved changes' : 'Settings up to date'}</span>
          )}
        </div>
        <button
          onClick={save}
          disabled={saving || !dirty}
          className="inline-flex shrink-0 items-center gap-2 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold text-sm disabled:opacity-50"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          Save preferences
        </button>
      </div>
    </div>
  );
}
