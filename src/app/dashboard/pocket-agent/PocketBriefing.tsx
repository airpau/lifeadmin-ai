'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowUpRight, CalendarPlus, Inbox, RefreshCw, Settings2 } from 'lucide-react';
import { capture } from '@/lib/posthog';
import type { PocketBrief } from '@/lib/pocket-agent/brief';
import { downloadReminder } from '@/lib/subscriptions/calendar';
import { dueLabel } from '@/lib/subscriptions/inbox-review';

function displayPrice(amount: number, currency: string) {
  if (!/^[A-Z]{3}$/.test(currency)) return amount.toFixed(2);
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(amount);
}

function ukTime(value: string) {
  return new Date(value).toLocaleString('en-GB', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London',
  });
}

export function PocketBriefing() {
  const [brief, setBrief] = useState<PocketBrief | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(true);
  const [days, setDays] = useState(7);
  const [expanded, setExpanded] = useState(false);
  const [calendarError, setCalendarError] = useState(false);

  async function refresh(signal?: AbortSignal) {
    setBusy(true);
    setFailed(false);
    try {
      const res = await fetch('/api/pocket-agent/brief', { signal, cache: 'no-store' });
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (!data?.inboxes || !Array.isArray(data.renewals)) throw new Error();
      if (!signal?.aborted) setBrief(data);
    } catch {
      if (!signal?.aborted) setFailed(true);
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, []);

  const renewals = brief?.renewals.filter(item => item.days < days) ?? [];
  const gbpOnly = renewals.every(item => item.currency === 'GBP');
  const pence = renewals.reduce((total, item) => total + Math.round(item.amount * 100), 0);
  const inbox = brief?.inboxes;
  const connected = !!inbox?.connected;
  const pending = brief?.pendingFindings ?? 0;

  return (
    <section className="card p-4 sm:p-6" aria-labelledby="brief-title" aria-busy={busy}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="brief-title" className="text-lg font-bold text-slate-900">Your briefing</h2>
          <p className="text-xs text-slate-600" role="status">
            {busy ? 'Checking saved bills and inbox results…' : brief && <>Updated {ukTime(brief.asOf)} UK time</>}
          </p>
        </div>
        <button type="button" onClick={() => refresh()} disabled={busy} className="cta-ghost inline-flex items-center gap-2">
          <RefreshCw aria-hidden="true" size={15} className={busy ? 'animate-spin' : ''} /> {failed ? 'Try again' : 'Refresh'}
        </button>
      </div>
      {failed && <p role="alert" className="mt-3 text-sm text-rose-800">Couldn’t update your briefing. {brief && 'Showing your last results.'}</p>}
      {brief && inbox && (
        <>
          <div className="mt-5 rounded-2xl bg-emerald-50 p-4">
            <div className="flex items-center gap-2 font-semibold text-emerald-950">
              <Inbox aria-hidden="true" size={18} />
              {connected ? `${inbox.connected} inbox${inbox.connected === 1 ? '' : 'es'} connected`
                : inbox.needsAttention ? 'Reconnect your inbox' : 'Find bills in your email'}
            </div>
            <p className="mt-1 text-sm text-emerald-950">
              {connected && inbox.lastScan && <>Latest scan {ukTime(inbox.lastScan)} UK time. </>}
              {inbox.neverScanned > 0 && <>{inbox.neverScanned} awaiting a first scan. </>}
              {!connected && !inbox.needsAttention && 'Connect an inbox to review renewals, price changes and trial endings. You can also add bills yourself.'}
              {inbox.needsAttention > 0 && <>{inbox.needsAttention} inbox{inbox.needsAttention === 1 ? ' needs' : 'es need'} reconnecting. </>}
            </p>
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm font-semibold text-emerald-900">
              {inbox.needsAttention > 0 && <Link className="underline" href="/dashboard/profile?tab=accounts">Check connections</Link>}
              {!connected && !inbox.needsAttention && <Link className="underline" href="/dashboard/profile?tab=accounts&connect_email=true">Connect an inbox</Link>}
              {(connected || pending > 0) && (
                <Link className="underline" href="/dashboard#email-scanner">
                  {pending ? `Review ${pending} email finding${pending === 1 ? '' : 's'}` : 'Open email scanner'}
                </Link>
              )}
              <Link className="underline" href="/dashboard/subscriptions?new=1">Add a bill</Link>
            </div>
          </div>
          {brief.review > 0 && (
            <Link href="/dashboard/subscriptions?view=review" className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-950">
              Check {brief.review} suggested bill{brief.review !== 1 && 's'} before including {brief.review !== 1 ? 'them' : 'it'} in your totals
              <ArrowUpRight aria-hidden="true" className="shrink-0" size={17} />
            </Link>
          )}
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-semibold text-slate-900">Upcoming renewals</h3>
            <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-semibold" role="group" aria-label="Renewal period">
              {[7, 30].map(n => (
                <button type="button" key={n} aria-pressed={days === n} className={`rounded-lg px-3 py-2 ${days === n ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
                  onClick={() => {
                    if (days !== n) capture('pocket_briefing_period_changed');
                    setDays(n);
                    setExpanded(false);
                  }}>
                  {n} days
                </button>
              ))}
            </div>
          </div>
          <p className="mt-1 text-sm text-slate-600" aria-live="polite">
            {renewals.length ? (
              <>
                {gbpOnly && <strong className="mr-2 text-xl font-bold tabular-nums text-slate-950">{displayPrice(pence / 100, 'GBP')}</strong>}
                {renewals.length} tracked bill{renewals.length === 1 ? '' : 's'} due in the next {days} days. Each bill’s next date counts once.
              </>
            ) : `No confirmed renewals in the next ${days} days.`}
          </p>
          <ul className="mt-2 divide-y divide-slate-200">
            {(expanded ? renewals : renewals.slice(0, 5)).map(item => (
              <li key={item.id} className="flex items-center gap-3 py-3">
                <Link href={`/dashboard/subscriptions?focus=${encodeURIComponent(item.id)}`} className="flex min-w-0 flex-1 items-center justify-between gap-2 text-sm font-semibold text-slate-900 hover:underline">
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {item.provider}
                    <span className="block text-xs font-normal text-slate-600">{dueLabel(item.date, new Date(brief.asOf))}{item.fromEmail && ' · From email'}</span>
                  </span>
                  <span className="shrink-0 tabular-nums">{displayPrice(item.amount, item.currency)}</span>
                </Link>
                <button type="button" aria-label={`Download calendar reminder for ${item.provider}`} title="Download calendar reminder"
                  className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-emerald-800 hover:bg-emerald-50"
                  onClick={() => {
                    try {
                      downloadReminder({ id: item.id, provider_name: item.provider, next_billing_date: item.date });
                      capture('calendar_reminder_download_started');
                      setCalendarError(false);
                    } catch { setCalendarError(true); }
                  }}>
                  <CalendarPlus size={17} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
          {renewals.length > 5 && <button type="button" className="my-2 text-sm font-semibold text-emerald-800 underline" onClick={() => setExpanded(!expanded)}>{expanded ? 'Show fewer' : `Show all ${renewals.length}`}</button>}
          {!!renewals.length && <p className="text-xs text-slate-600">Use the calendar button and import the file to save a one-off reminder. Dates and amounts come from your tracker.</p>}
          {calendarError && <p role="alert" className="text-sm text-rose-800">Couldn’t download the reminder. Please try again.</p>}
        </>
      )}
      <div className="mt-5 flex flex-wrap gap-4 border-t border-slate-200 pt-4 text-sm font-semibold text-emerald-900">
        <Link href="/dashboard/subscriptions?view=upcoming" className="underline">View tracked bills</Link>
        <Link href="/dashboard/settings/notifications" className="inline-flex items-center gap-1 underline">
          <Settings2 size={15} aria-hidden="true" /> Alert preferences
        </Link>
      </div>
      <p className="mt-2 text-xs text-slate-600">Scheduled reminders are paused. Refresh checks your saved results. Use the email scanner to check for new messages.</p>
    </section>
  );
}
