import Link from 'next/link';
import { Inbox, Loader2, Mail } from 'lucide-react';
import { accountLabel } from '@/components/dashboard/inbox';
import ScanWindowNotice from '@/components/scanner/ScanWindowNotice';
import { formatGBP } from '@/lib/format';
import { dueLabel, type InboxProposal } from '@/lib/subscriptions/inbox-review';
import type { useTrackerInbox } from './useTrackerInbox';

const accountsLink = '/dashboard/profile?tab=accounts';
const connectLink = accountsLink + '&connect_email=true';

export function InboxPanel({ inbox }: { inbox: ReturnType<typeof useTrackerInbox> }) {
  const { review, feedback, scanning, dismissing, scan, refresh } = inbox;
  const active = review?.accounts?.filter(a => a.status === 'active');
  const reconnect = review?.accounts?.some(a => a.status !== 'active');
  const hasInbox = Boolean(active?.length);
  const needsSetup = Boolean(active && !hasInbox);
  const unavailable = review && (!review.accounts || !review.proposals);
  return (
    <section aria-label="Inbox tracking" className="mb-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-4">
        <span className="hidden size-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-800 sm:flex">
          <Inbox aria-hidden className="size-5" />
        </span>
        <div className="min-w-0 flex-auto basis-48">
          <h2 className="text-base font-bold text-slate-900">
            {hasInbox ? 'Track bills by email' : reconnect ? 'Reconnect your inbox' : 'Find subscriptions in your inbox'}
          </h2>
          <p className="mt-1 max-w-prose text-sm text-slate-600">
            {needsSetup ? 'Connect an email account to scan receipts and renewal notices. You can also enter bills manually.'
              : 'Scan when you choose. Clear recurring charges go into your tracker. You decide which other suggestions to keep.'}
          </p>
          {hasInbox && <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-700">
            <span className="inline-flex items-center gap-1 font-medium text-emerald-800">
              <Mail aria-hidden className="size-3.5" />
              {active!.length} connected
            </span>
            <span>{accountLabel(active![0])}</span>
            <Link href={accountsLink} className="font-semibold underline">{reconnect ? 'Reconnect other inboxes' : 'Manage inboxes'}</Link>
          </div>}
        </div>
        {needsSetup ? (
          <Link className="cta" href={reconnect ? accountsLink : connectLink}>{reconnect ? 'Reconnect email' : 'Connect email'}</Link>
        ) : (
          <button className="cta" disabled={scanning || !!dismissing || !review} onClick={scan}>
            {scanning ? <Loader2 aria-hidden className="animate-spin" /> : <Inbox aria-hidden />}
            {scanning ? 'Scanning…' : 'Scan inbox'}
          </button>
        )}
      </div>

      {unavailable && (
        <div role="alert" className="mt-3 text-sm text-amber-900">
          Couldn’t load all inbox details.{' '}
          <button className="font-semibold underline" onClick={refresh}>Retry</button>
          {' · '}<Link className="underline" href={accountsLink}>Check connections</Link>
        </div>
      )}
      {scanning ? <p role="status" className="mt-3 text-sm text-slate-700">Looking for subscription payments and renewal dates. This can take a few minutes.</p>
        : feedback && (
          <>
            <div role="status" className={`mt-4 rounded-xl p-3 text-sm ${feedback.warning ? 'bg-amber-50 text-amber-950' : 'bg-emerald-50 text-emerald-950'}`}>
              <p className="font-semibold">{feedback.message}</p>
              <ul>
                {feedback.results.map((result, index) => (
                  <li key={index} className="mt-1 break-words">
                    {result.provider_email} · {result.status === 'needs_reauth'
                      ? <Link href={accountsLink} className="font-medium underline">Reconnect inbox</Link>
                      : result.status === 'partial' ? 'Partly scanned'
                      : result.error || (result.status && result.status !== 'scanned') ? 'Couldn’t scan'
                      : <>{result.count} {result.count === 1 ? 'finding' : 'findings'}{typeof result.emailsScanned === 'number' ? ` in ${result.emailsScanned} emails` : ''}</>}
                  </li>
                ))}
              </ul>
              <Link href="/dashboard#email-scanner" className="mt-2 inline-block font-medium underline">View all inbox findings</Link>
            </div>
            <ScanWindowNotice compact notice={feedback.notice} />
          </>
        )}
    </section>
  );
}

export function ProposalList({ proposals, inbox, onReview }: {
  proposals: InboxProposal[];
  inbox: ReturnType<typeof useTrackerInbox>;
  onReview: (item: InboxProposal) => void;
}) {
  if (!proposals.length && !inbox.review?.moreFindings) return null;
  return (
    <section aria-label="Email suggestions" className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 p-4">
      <h2 className="font-semibold text-slate-900">Email suggestions</h2>
      <p className="mb-3 mt-1 text-sm text-slate-700">Review the amount and billing cycle first. Only saved bills count towards your totals.</p>
      <ul className="space-y-2">
        {proposals.map(item => (
          <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-100 bg-white px-3 py-2">
            <div className="min-w-0">
              <h3 className="break-words font-semibold text-slate-900">{item.provider}</h3>
              <p className="text-sm text-slate-600">
                {item.amount === null ? 'Check amount' : formatGBP(item.amount)}
                {' · '}{item.frequency || 'Check billing cycle'}
                {item.dueDate && ' · ' + dueLabel(item.dueDate)}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <button type="button" className="cta-ghost" disabled={inbox.scanning || !!inbox.dismissing} onClick={() => onReview(item)}>
                Review &amp; add
              </button>
              <button type="button" disabled={inbox.scanning || !!inbox.dismissing} onClick={() => inbox.dismiss(item.id)}
                className="min-h-11 text-sm font-medium text-slate-600 hover:underline">
                {inbox.dismissing === item.id ? 'Dismissing…' : 'Dismiss'}
              </button>
            </div>
          </li>
        ))}
      </ul>
      {inbox.review?.moreFindings && <Link href="/dashboard#email-scanner" className="mt-3 block text-sm underline">See older inbox findings</Link>}
    </section>
  );
}
