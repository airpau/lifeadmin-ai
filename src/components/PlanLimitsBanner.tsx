'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, X, Sparkles } from 'lucide-react';
import { type PlanTier } from '@/lib/tier-rank';

interface PlanStatus {
  tier: PlanTier;
  limits: { maxEmails: number | null };
  usage: { emails: number };
  overLimit: { emails: boolean };
  gracePeriod: {
    fromTier: string;
    toTier: string;
    graceEndsAt: string;
    daysRemaining: number;
  } | null;
}

export default function PlanLimitsBanner() {
  const [status, setStatus] = useState<PlanStatus | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch('/api/plan-status', { credentials: 'include' })
      .then((r) => r.json())
      .then((d) => { if (alive && !d.error) setStatus(d); })
      .catch(() => { /* silent */ });
    return () => { alive = false; };
  }, []);

  if (!status?.overLimit?.emails || dismissed) return null;
  const grace = status.gracePeriod;
  const urgent = grace !== null && grace.daysRemaining <= 3;
  const toneCls = urgent
    ? 'bg-red-50 border-red-300'
    : 'bg-amber-50 border-amber-300';
  const iconCls = urgent ? 'text-red-600' : 'text-amber-600';
  const headerCls = urgent ? 'text-red-900' : 'text-amber-900';
  const bodyCls = urgent ? 'text-red-800' : 'text-amber-800';
  const buttonCls = urgent ? 'bg-red-600 hover:bg-red-700' : 'bg-amber-600 hover:bg-amber-700';

  const headline = grace
    ? (grace.daysRemaining > 0
        ? `${grace.daysRemaining} day${grace.daysRemaining === 1 ? '' : 's'} until extras auto-archive`
        : `Your grace period ended — extras will be archived on the next daily pass`)
    : 'You\'re over your plan limits';

  const deadlineLine = grace
    ? `After ${new Date(grace.graceEndsAt).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}, sync pauses for extra inboxes, starting with the newest. Upgrade or choose which inboxes to keep.`
    : 'Everything still works — nothing has been removed. Upgrade to keep it all, or disconnect the ones you no longer need.';

  return (
    <div className={`${toneCls} border rounded-xl p-4 mb-6 flex items-start gap-3`}>
      <AlertTriangle className={`h-5 w-5 ${iconCls} flex-shrink-0 mt-0.5`} />
      <div className="flex-1 min-w-0">
        <p className={`text-sm font-semibold ${headerCls} mb-1`}>{headline}</p>
        <p className={`text-sm ${bodyCls}`}>
          You have {status.usage.emails} connected inboxes. Your plan allows {status.limits.maxEmails}. {deadlineLine}
        </p>
        <div className="flex items-center gap-3 mt-3">
          <Link
            href="/pricing"
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg ${buttonCls} text-white text-xs font-semibold`}
          >
            <Sparkles className="h-3.5 w-3.5" /> View plans
          </Link>
          <Link href="/dashboard/profile?tab=accounts" className={`text-xs font-medium ${bodyCls} hover:opacity-80 underline`}>
            Manage connections
          </Link>
        </div>
      </div>
      <button onClick={() => setDismissed(true)} className={iconCls} title="Dismiss">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
