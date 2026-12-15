import { useCallback, useEffect, useRef, useState } from 'react';
import { capture } from '@/lib/posthog';
import { addedBillsMessage, type InboxAccount } from '@/components/dashboard/inbox';
import type { ScanWindowNoticeData } from '@/components/scanner/ScanWindowNotice';
import type { InboxProposal } from '@/lib/subscriptions/inbox-review';

type InboxReview = {
  accounts: InboxAccount[] | null;
  proposals: InboxProposal[] | null;
  moreFindings?: boolean;
};

type ScanResult = {
  provider_email: string;
  status?: string;
  count: number;
  billsAdded?: number;
  emailsScanned?: number;
  error?: string;
};

export type ScanFeedback = {
  message: string;
  results: ScanResult[];
  warning: boolean;
  notice?: ScanWindowNoticeData;
};

function failureMessage(status: number, results: ScanResult[] = []) {
  if (status === 401 && results.length && results.every(row => row.status === 'needs_reauth')) {
    return 'Reconnect your email account to continue scanning.';
  }
  if (status === 400) return 'Connect an inbox first, or add a subscription manually.';
  if (status === 401) return 'Sign in again to scan your inbox.';
  if (status === 403 || status === 429) return 'Scanning is limited right now. Check your plan or try again later.';
  return 'Couldn’t complete the scan. Check your email connections and try again.';
}

export function useTrackerInbox(refreshBills: () => Promise<void>) {
  const [review, setReview] = useState<InboxReview | null>(null);
  const [scanning, setScanning] = useState(false);
  const [feedback, setFeedback] = useState<ScanFeedback | null>(null);
  const latestRead = useRef(0);
  const busy = useRef(false);
  const [dismissing, setDismissing] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const revision = ++latestRead.current;
    try {
      const response = await fetch('/api/subscriptions/inbox-review');
      if (!response.ok) throw new Error('Inbox overview unavailable');
      const data = await response.json();
      if (revision !== latestRead.current) return;
      setReview({
        accounts: Array.isArray(data.accounts) ? data.accounts : null,
        proposals: Array.isArray(data.proposals) ? data.proposals : null,
        moreFindings: data.moreFindings === true,
      });
    } catch {
      if (revision === latestRead.current) setReview({ accounts: null, proposals: null });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function scan() {
    if (busy.current) return;
    busy.current = true;
    setScanning(true);
    setFeedback(null);
    capture('inbox_scan_started', { surface: 'subscriptions' });
    let result = 'error';
    try {
      const response = await fetch('/api/subscriptions/scan-all', { method: 'POST' });
      const body = await response.json().catch(() => null);
      const results: ScanResult[] = Array.isArray(body?.summary) ? body.summary : [];
      const completed = results.filter(row => !row.error && (!row.status || row.status === 'scanned')).length;
      const partial = body?.partial || completed < results.length;
      if (response.ok && results.length) result = partial ? 'partial' : 'success';
      const message = !response.ok || !results.length ? failureMessage(response.status, results)
        : partial ? 'Some inboxes need attention. Check the results below before retrying.'
        : 'Scan complete. Check your tracked subscriptions and any suggestions below.';
      setFeedback({
        message: message + addedBillsMessage(results), results, warning: !response.ok || !results.length || partial,
        notice: response.ok ? body?.scanWindowNotice : null,
      });
    } catch {
      setFeedback({ warning: true, results: [], message: failureMessage(0) });
    } finally {
      capture('inbox_scan_finished', { surface: 'subscriptions', result });
      // Even a failed scan may have saved part of a multi-account run.
      await Promise.all([refresh(), refreshBills()]);
      busy.current = false;
      setScanning(false);
    }
  }

  async function dismiss(id: string) {
    if (busy.current) return;
    busy.current = true;
    setDismissing(id);
    try {
      const response = await fetch('/api/email-scan-findings/' + encodeURIComponent(id) + '/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'dismissed' }),
      });
      if (!response.ok) throw new Error('Could not dismiss');
      setReview(current => current && {
        ...current, proposals: current.proposals?.filter(item => item.id !== id) ?? null,
      });
      await refresh();
    } catch {
      setFeedback({ warning: true, results: [], message: 'Couldn’t dismiss this suggestion. Please try again.' });
    } finally {
      setDismissing(null);
      busy.current = false;
    }
  }

  return { review, scanning, feedback, dismissing, scan, dismiss, refresh };
}
