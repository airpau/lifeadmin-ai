'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ArrowRight, Inbox, Loader2, ScanSearch } from 'lucide-react';
import ScanWindowNotice, { type ScanWindowNoticeData } from '@/components/scanner/ScanWindowNotice';
import { formatGBP } from '@/lib/format';
import { accountLabel, type InboxAccount, type InboxFinding, type ScanReport } from './inbox';
import { reviewOpportunity } from './overview';
import { capture } from '@/lib/posthog';

interface Props {
  accounts: InboxAccount[];
  findings: InboxFinding[];
  total: number;
  scanning: boolean;
  dismissing: string | null;
  loadingMore: boolean;
  feedback: ScanReport | null;
  notice: ScanWindowNoticeData | null;
  scan: () => void;
  dismiss: (row: InboxFinding) => void;
  loadMore: () => void;
}

export default function InboxReview({ accounts, findings, total, scanning, dismissing, loadingMore, feedback, notice, scan, dismiss, loadMore }: Props) {
  const [limit, setLimit] = useState(3);
  const active = accounts.filter(a => a.status === 'active');
  const inactive = accounts.filter(a => a.status !== 'active');
  const connected = active.length > 0;
  const busy = scanning || loadingMore || dismissing !== null;
  const newest = active[0];
  return (
    <section className="card inbox-review" id="email-scanner" aria-labelledby="inbox-title">
      <div className="inbox-header">
        <span className="inbox-icon"><Inbox size={23} aria-hidden="true" /></span>
        <div className="inbox-caption">
          <h2 id="inbox-title">{connected ? 'Email scanner' : 'Find bills in your inbox'}</h2>
          <p>{newest ? `${active.length} connected · ${accountLabel(newest)}` : 'Use a receipt or renewal email to get started. You can always add a bill by hand.'}</p>
        </div>
        {connected ? (
          <button type="button" onClick={() => { setLimit(3); scan(); }} disabled={busy} className="cta">
            {scanning ? <Loader2 size={16} className="animate-spin" /> : <ScanSearch size={16} />}
            {scanning ? 'Scanning…' : 'Scan now'}
          </button>
        ) : (
          <Link className="cta" href={inactive.length ? '/dashboard/profile?tab=accounts' : '/dashboard/profile?tab=accounts&connect_email=true'}>
            {inactive.length ? 'Reconnect email' : 'Connect email'} <ArrowRight size={15} />
          </Link>
        )}
      </div>
      {connected && <p>Verified recurring charges go into your tracker. Review other bills, price changes and refunds here.</p>}
      {!!inactive.length && <p className="inbox-attention">{inactive.length} inbox{inactive.length === 1 ? ' needs' : 'es need'} reconnecting. <Link href="/dashboard/profile?tab=accounts">Check accounts</Link></p>}
      <div aria-live="polite">
        {scanning && <p>Checking your connected inboxes. Keep this page open while the scan runs.</p>}
        {feedback && <div className={feedback.kind === 'success' ? 'inbox-result' : 'inbox-attention'}>
          {feedback.message}
          {!!feedback.failed.length && <> Couldn’t finish checking {feedback.failed.join(', ')}.</>}
          {feedback.kind !== 'success' && <> <Link href="/dashboard/profile?tab=accounts">Check connections</Link></>}
        </div>}
      </div>
      <ScanWindowNotice notice={notice} compact />
      {findings.length > 0 && (
        <>
          <div className="inbox-count">To review <span>{total}</span></div>
          <ul>
            {findings.slice(0, limit).map(item => {
              const href = reviewOpportunity(item);
              const price = Number(item.amount);
              const meta = [item.provider === 'Unknown' ? null : item.provider, item.type.replaceAll('_', ' '),
                price > 0 && Number.isFinite(price) ? formatGBP(price) : null, item.paymentFrequency,
                item.dueDate ? 'Due ' + new Date(item.dueDate).toLocaleDateString('en-GB', {
                  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London',
                }) : null].filter(Boolean);
              return (
                <li key={item.id}>
                  <div className="inbox-caption">
                    <strong>{item.title}</strong>
                    <p>{meta.join(' · ')}</p>
                    {item.description && item.description !== item.title && (
                      <details><summary>Why this was flagged</summary><p>{item.description}</p></details>
                    )}
                  </div>
                  <div className="inbox-buttons">
                    <Link className="cta-ghost" href={href} aria-label={`Review ${item.title}`}
                      onClick={() => capture('inbox_finding_opened', { destination: href.split('?')[0] })}>
                      {href.startsWith('/dashboard/disputes?') ? 'Start a dispute' : 'Review'}
                    </Link>
                    <button type="button" disabled={busy} onClick={() => dismiss(item)} aria-label={`Dismiss ${item.title}`}>
                      {dismissing === item.id ? 'Dismissing…' : 'Dismiss'}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="inbox-buttons">
            {Math.min(findings.length, limit) < total && (
              <button type="button" disabled={busy} onClick={() => {
                if (limit >= findings.length) loadMore();
                setLimit(prev => prev + 10);
              }}>{loadingMore ? 'Loading…' : 'Show more findings'}</button>
            )}
            {limit > 3 && <button type="button" onClick={() => setLimit(3)}>Show fewer</button>}
          </div>
        </>
      )}
      <div className="inbox-links">
        <Link href="/dashboard/profile?tab=accounts">Manage inboxes</Link>
        <Link href="/dashboard/subscriptions">Tracked bills</Link>
        <Link href="/dashboard/pocket-agent">Pocket Agent</Link>
        <Link href="/dashboard/settings/notifications">Alert preferences</Link>
      </div>
    </section>
  );
}
