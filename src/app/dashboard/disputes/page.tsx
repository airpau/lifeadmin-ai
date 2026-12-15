'use client';

import { useState, useEffect, useRef, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { readDraft, forgetDraft } from '@/lib/check/draft';
import {
  FileText, Sparkles, Download, Copy, CheckCircle, CheckCircle2, Clock, History,
  RotateCcw, RefreshCw, X, ThumbsUp, Pencil, Volume2, Loader2,
  Plus, MessageSquare, Phone, Mail, Upload, ChevronLeft, ChevronDown, Send,
  AlertCircle, MoreVertical, StickyNote, Shield, Paperclip, Eye,
  Trophy, PoundSterling, TrendingUp, Scale, Trash2, ArrowRight, Bell,
  ExternalLink,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { capture } from '@/lib/posthog';
import UpgradeModal from '@/components/UpgradeModal';
import { AI_LETTER_DISCLAIMER_HTML } from '@/lib/legal-disclaimer';
import ShareWinModal from '@/components/share/ShareWinModal';
import { shouldShowShareModal, hasSharedThisSession } from '@/lib/share-triggers';
import ShareMyWinModal from '@/components/disputes/ShareMyWinModal';
import EmailDisputeFinder from '@/components/dispute/EmailDisputeFinder';
import DisputeOverviewCard from '@/components/dispute/DisputeOverviewCard';
import EditDisputeDetailsModal from '@/components/dispute/EditDisputeDetailsModal';
import EmailCorrespondenceBody from '@/components/dispute/EmailCorrespondenceBody';
import LatestSupplierReplyCard from '@/components/dispute/LatestSupplierReplyCard';
import WatchdogCard from '@/components/dispute/WatchdogCard';
import { DisputeAgentBanner } from '@/components/disputes/DisputeAgentBanner';
import EscalationPackCard from '@/components/disputes/EscalationPackCard';
import EvidenceBundleCard from '@/components/disputes/EvidenceBundleCard';
import LetterModal from '@/components/disputes/LetterModal';
import AddCorrespondenceModal from '@/components/disputes/AddCorrespondenceModal';
import ResolveDisputeModal from '@/components/disputes/ResolveDisputeModal';
import type { Dispute, Correspondence, RightsPill, DisputeSummary, ThreadReplyContext } from '@/types/disputes';
import {
  ISSUE_TYPE_LABELS, CATEGORY_ALIAS, STATUS_CONFIG, ACTIVE_STATUSES,
  isResolved, isWon, ENTRY_TYPE_CONFIG, formatDate, timeAgo, letterAlreadyLogged,
} from '@/lib/dispute-helpers';

// ============================================================
// Dispute Progress Tracker
// ============================================================
function DisputeProgressTracker({ dispute, providerInfo }: {
  dispute: Dispute;
  providerInfo: any;
}) {
  const correspondence = dispute.correspondence || [];
  const hasLetter = correspondence.some(c => c.entry_type === 'ai_letter');
  const hasCompanyResponse = correspondence.some(c =>
    ['company_email', 'company_letter', 'company_response'].includes(c.entry_type)
  );
  const hasFollowUp = correspondence.filter(c => c.entry_type === 'ai_letter').length > 1;
  const isEscalatedStatus = ['escalated', 'ombudsman'].includes(dispute.status);
  const resolved = isResolved(dispute.status);

  let currentStage = 1;
  if (resolved) currentStage = 6;
  else if (isEscalatedStatus) currentStage = 5;
  else if (hasFollowUp && hasCompanyResponse) currentStage = 4;
  else if (hasCompanyResponse) currentStage = 3;
  else if (hasLetter) currentStage = 2; // includes hasFollowUp-without-response case

  const responseDays: number = providerInfo?.complaints_response_days ?? 14;
  const firstLetter = correspondence.find(c => c.entry_type === 'ai_letter');
  const deadlineDate = firstLetter
    ? new Date(new Date(firstLetter.entry_date).getTime() + responseDays * 24 * 60 * 60 * 1000)
    : null;
  const deadlinePassed = deadlineDate ? deadlineDate < new Date() : false;

  const outcomeLabel = resolved
    ? (dispute.status === 'resolved_won' || dispute.status === 'won' ? 'Won'
      : dispute.status === 'resolved_partial' || dispute.status === 'partial' ? 'Partial'
      : 'Not resolved')
    : null;

  const steps = [
    { stage: 1, label: 'Letter Sent', shortLabel: 'Letter', sub: null as string | null },
    {
      stage: 2,
      label: 'Awaiting Reply',
      shortLabel: 'Awaiting',
      sub: currentStage === 2 && deadlineDate
        ? (deadlinePassed ? 'Deadline passed' : `Due ${formatDate(deadlineDate.toISOString())}`)
        : null,
    },
    { stage: 3, label: 'Reply Received', shortLabel: 'Reply', sub: null as string | null },
    { stage: 4, label: 'Follow-up Sent', shortLabel: 'Follow-up', sub: null as string | null },
    {
      stage: 5,
      label: 'Escalated',
      shortLabel: 'Escalated',
      sub: currentStage === 5 && providerInfo?.ombudsman_name ? (providerInfo.ombudsman_name as string) : null,
    },
    { stage: 6, label: 'Resolved', shortLabel: 'Resolved', sub: outcomeLabel },
  ];

  const totalSteps = steps.length;
  // Fill ends at center of currentStage circle
  // Each step center at (i + 0.5) / totalSteps * 100%; fill = (currentStage - 1) / totalSteps * 100%
  const fillStartPct = (0.5 / totalSteps) * 100; // 8.33%
  const fillWidthPct = ((currentStage - 1) / totalSteps) * 100; // 0 to 83.33%

  return (
    <div className="card mb-6">
      <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-4">Dispute Progress</p>
      <div className="relative pb-1">
        {/* Background track */}
        <div
          className="absolute top-3 h-0.5 bg-slate-50"
          style={{ left: `${fillStartPct}%`, right: `${fillStartPct}%` }}
        />
        {/* Filled track */}
        {fillWidthPct > 0 && (
          <div
            className="absolute top-3 h-0.5 bg-emerald-500 transition-all duration-500"
            style={{ left: `${fillStartPct}%`, width: `${fillWidthPct}%` }}
          />
        )}
        {/* Steps */}
        <div className="flex justify-between">
          {steps.map((step) => {
            const done = resolved ? step.stage <= currentStage : step.stage < currentStage;
            const current = !done && step.stage === currentStage;
            return (
              <div key={step.stage} className="flex flex-col items-center" style={{ width: `${100 / totalSteps}%` }}>
                <div className={`relative z-10 w-6 h-6 rounded-full flex items-center justify-center border-2 transition-all ${
                  done
                    ? 'bg-emerald-500 border-emerald-500'
                    : current
                    ? 'bg-white border-amber-300'
                    : 'bg-white border-slate-200'
                }`}>
                  {done ? (
                    <svg className="h-3 w-3 text-slate-900" viewBox="0 0 12 12" fill="none">
                      <path d="M2 6l3 3 5-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  ) : current ? (
                    <div className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                  ) : (
                    <div className="w-1.5 h-1.5 rounded-full bg-slate-50" />
                  )}
                </div>
                <span className={`mt-2 text-center font-medium transition-all leading-tight px-0.5 ${
                  done ? 'text-emerald-600' : current ? 'text-amber-600' : 'text-slate-600'
                } text-[9px] sm:text-[10px]`}>
                  <span className="hidden sm:block">{step.label}</span>
                  <span className="sm:hidden">{step.shortLabel}</span>
                </span>
                {step.sub && (
                  <span className={`text-[8px] sm:text-[9px] mt-0.5 text-center leading-tight px-0.5 ${
                    deadlinePassed && step.stage === 2 ? 'text-orange-400' : 'text-slate-500'
                  }`}>
                    {step.sub}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ============================================================
// Preview Confirm Modal
// ============================================================
function PreviewConfirmModal({ formData, issueLabel, onConfirm, onClose }: {
  formData: {
    provider_name: string;
    issue_type: string;
    issue_summary: string;
    desired_outcome: string;
    disputed_amount: string;
    account_number: string;
  };
  issueLabel: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center p-4 pt-12">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        className="relative card w-full max-w-lg shadow-2xl"
      >
        <div className="flex items-center justify-between p-6 border-b border-slate-200/50">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Review your dispute</h2>
            <p className="text-slate-600 text-sm mt-0.5">Check the details before we write your letter</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="text-slate-600 hover:text-slate-900 inline-flex items-center justify-center h-11 w-11 shrink-0 rounded-lg hover:bg-slate-100 active:bg-slate-200 transition-colors">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="p-6 space-y-4">
          <div>
            <span className="text-xs px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 font-medium">
              {issueLabel}
            </span>
          </div>
          <p className="text-2xl font-bold text-slate-900">{formData.provider_name}</p>
          <div className="space-y-3">
            <div className="bg-white rounded-xl p-4">
              <p className="text-[10px] text-slate-500 uppercase tracking-wide mb-1">What happened</p>
              <p className="text-sm text-slate-600 leading-relaxed line-clamp-4">{formData.issue_summary}</p>
            </div>
            <div className="bg-white rounded-xl p-4">
              <p className="text-[10px] text-slate-500 uppercase tracking-wide mb-1">What you want</p>
              <p className="text-sm text-slate-600">{formData.desired_outcome}</p>
            </div>
            {(formData.disputed_amount || formData.account_number) && (
              <div className="flex gap-3">
                {formData.disputed_amount && (
                  <div className="bg-white rounded-xl p-4 flex-1">
                    <p className="text-[10px] text-slate-500 uppercase tracking-wide mb-1">Amount</p>
                    <p className="text-sm text-amber-600 font-semibold">£{formData.disputed_amount}</p>
                  </div>
                )}
                {formData.account_number && (
                  <div className="bg-white rounded-xl p-4 flex-1">
                    <p className="text-[10px] text-slate-500 uppercase tracking-wide mb-1">Account</p>
                    <p className="text-sm text-slate-600">{formData.account_number}</p>
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="bg-emerald-500/5 border border-emerald-500/20 rounded-xl px-4 py-3 flex items-start gap-2">
            <Sparkles className="h-4 w-4 text-emerald-600 flex-shrink-0 mt-0.5" />
            <p className="text-xs text-slate-600">
              Our AI will write a formal complaint letter citing the exact UK consumer law that protects you in this situation.
            </p>
          </div>
        </div>
        <div className="flex gap-3 p-6 pt-0 flex-shrink-0">
          <button
            onClick={onClose}
            className="px-5 py-3 bg-white hover:bg-slate-50 text-slate-600 rounded-lg transition-all text-sm font-medium"
          >
            Edit
          </button>
          <button
            onClick={onConfirm}
            className="flex-1 flex items-center justify-center gap-2 bg-gradient-to-r from-emerald-500 to-emerald-500 hover:from-emerald-500 hover:to-emerald-600 text-slate-900 font-semibold py-3 rounded-lg transition-all"
          >
            <Sparkles className="h-4 w-4" />
            Generate Letter
          </button>
        </div>
      </motion.div>
    </div>
  );
}

// ============================================================
// Collapsible section — simple accordion row used to demote the
// secondary panels (watchdog, provider info, evidence, escalation)
// below the fold without deleting them. Children mount lazily so
// collapsed panels don't fire their fetches until opened.
// ============================================================
function CollapsibleSection({ title, icon: Icon, defaultOpen = false, children }: {
  title: string;
  icon?: React.ComponentType<{ className?: string }>;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="card mb-3" style={{ padding: 0, overflow: 'hidden' }}>
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-2 px-4 py-3.5 text-left hover:bg-slate-50 transition-colors"
      >
        <span className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          {Icon && <Icon className="h-4 w-4 text-slate-500" />}
          {title}
        </span>
        <ChevronDown className={`h-4 w-4 text-slate-500 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div className="px-4 pb-4">{children}</div>}
    </div>
  );
}

// ============================================================
// Dispute Detail View — the thread
// ============================================================
function DisputeDetail({ disputeId, onBack }: { disputeId: string; onBack: () => void }) {
  const [dispute, setDispute] = useState<Dispute | null>(null);
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showResolveModal, setShowResolveModal] = useState(false);
  const [showShareMyWin, setShowShareMyWin] = useState(false);
  const detailSearchParams = useSearchParams();
  const [letterModal, setLetterModal] = useState<{ content: string; title: string; refs: string[]; pills?: RightsPill[] } | null>(null);
  const [showGenerate, setShowGenerate] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [statusDropdown, setStatusDropdown] = useState(false);
  const [statusUpdating, setStatusUpdating] = useState(false);
  const [contractUploading, setContractUploading] = useState(false);
  const [justExtracted, setJustExtracted] = useState(false);
  const [providerInfo, setProviderInfo] = useState<any>(null);
  // Collapse all but the most recent timeline entries by default so
  // long disputes are skimmable. User taps "Show full timeline" to
  // unfurl the rest.
  const [showFullHistory, setShowFullHistory] = useState(false);
  const [editingDetails, setEditingDetails] = useState(false);
  // Auto-refresh key for the two AI panels (agent action row + story).
  // Bumped whenever the dispute data changes (correspondence added,
  // letter saved, resolve completed, watchdog change) and by the single
  // Refresh control on the "What happens next" hero card, so both
  // panels refetch without their own manual refresh buttons.
  const [refreshKey, setRefreshKey] = useState(0);
  const [storyOpen, setStoryOpen] = useState(false);
  const [overviewNextAction, setOverviewNextAction] = useState<string | null>(null);

  const fetchDispute = async () => {
    try {
      // cache: 'no-store' is essential when this function is used as
      // the post-mutation refresh hook (Add Correspondence modal etc.).
      // Without it the browser/HTTP cache can return a stale response
      // that pre-dates the just-inserted row, making it look as
      // though the save silently failed. Paul reported this on the
      // OneStream manual paste 2026-04-28.
      const res = await fetch(`/api/disputes/${disputeId}`, { cache: 'no-store' });
      if (res.ok) setDispute(await res.json());
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const bumpRefresh = () => setRefreshKey(k => k + 1);

  // Post-mutation refresh: reload the dispute AND nudge the agent
  // action row + AI story to refetch via refreshKey.
  const refreshAll = () => {
    fetchDispute();
    bumpRefresh();
  };

  // Mark unread replies as read on first view so the disputes-list
  // "NEW REPLY · N" badge clears. Fire-and-forget — it's purely a
  // counter reset; failure mode is just the badge sticking around.
  useEffect(() => {
    fetch(`/api/disputes/${disputeId}/mark-read`, { method: 'POST' }).catch(() => {});
  }, [disputeId]);

  // Auto-open the Share My Win modal when arriving from a pocket-agent
  // win notification (?share=win) once the dispute payload is loaded
  // and confirms it's a won outcome.
  useEffect(() => {
    if (!dispute) return;
    if (detailSearchParams.get('share') !== 'win') return;
    if (isWon(dispute.status)) setShowShareMyWin(true);
  }, [dispute, detailSearchParams]);

  // Auto-open the Resolve Dispute modal when arriving from an outcome
  // check-in nudge (?resolve=<disputeId>, cron/outcome-checkin) once the
  // dispute payload is loaded and confirms it is still unresolved. The
  // param must match THIS dispute so a stale query string cannot open
  // the modal on the wrong case.
  useEffect(() => {
    if (!dispute) return;
    if (detailSearchParams.get('resolve') !== disputeId) return;
    if (!isResolved(dispute.status)) setShowResolveModal(true);
  }, [dispute, disputeId, detailSearchParams]);

  const FOLLOWUP_CAPTIONS = [
    { icon: '👀', text: 'Reading their response...' },
    { icon: '🧠', text: 'Analysing the conversation thread...' },
    { icon: '⚖️', text: 'Researching stronger legal arguments...' },
    { icon: '✍️', text: 'Drafting your follow-up letter...' },
    { icon: '🎯', text: 'Making your follow-up impossible to ignore...' },
  ];
  const [loadingCaption, setLoadingCaption] = useState(0);
  const latestLetterRef = useRef<HTMLDivElement>(null);
  const [previousLength, setPreviousLength] = useState(0);

  useEffect(() => {
    if (generating) {
      setLoadingCaption(0);
      const interval = setInterval(() => {
        setLoadingCaption(prev => (prev + 1) % FOLLOWUP_CAPTIONS.length);
      }, 3500);
      return () => clearInterval(interval);
    }
  }, [generating]);

  useEffect(() => {
    if (dispute?.correspondence) {
      if (dispute.correspondence.length > previousLength && previousLength > 0) {
        setTimeout(() => {
          latestLetterRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 300);
      }
      setPreviousLength(dispute.correspondence.length);
    }
  }, [dispute?.correspondence?.length]);

  useEffect(() => { fetchDispute(); }, [disputeId]);

  // Fetch provider info when dispute loads
  useEffect(() => {
    if (dispute?.provider_name) {
      fetch(`/api/provider-terms?provider=${encodeURIComponent(dispute.provider_name)}`)
        .then(r => r.json())
        .then(d => { if (d) setProviderInfo(d); })
        .catch(() => {});
    }
  }, [dispute?.provider_name]);

  const updateStatus = async (newStatus: string) => {
    setStatusUpdating(true);
    try {
      await fetch(`/api/disputes/${disputeId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus }),
      });
      setStatusDropdown(false);
      refreshAll();
    } catch {
      alert('Failed to update status.');
    } finally {
      setStatusUpdating(false);
    }
  };

  const generateFollowUp = async () => {
    if (!dispute) return;
    setGenerating(true);
    try {
      const res = await fetch('/api/complaints/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyName: dispute.provider_name,
          issueDescription: dispute.issue_summary,
          desiredOutcome: dispute.desired_outcome || 'Resolve the issue',
          amount: dispute.disputed_amount ? String(dispute.disputed_amount) : undefined,
          accountNumber: dispute.account_number || undefined,
          letterType: dispute.issue_type,
          disputeId: dispute.id,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({} as { error?: string }));
        throw new Error(data.error || `Letter engine returned HTTP ${res.status}. Try again in a moment.`);
      }

      const data = await res.json();
      setShowGenerate(false);

      // Immediately display the newly generated letter
      setLetterModal({
        content: data.letter,
        title: 'Your letter',
        refs: data.legalReferences || [],
        pills: data.rightsPills || [],
      });

      // A letter was just saved to the thread: refresh the dispute and
      // the AI panels together.
      refreshAll();
    } catch (error: any) {
      // Safari surfaces fetch network failures (Vercel 504, TLS, etc.)
      // as the cryptic "Load failed". Translate to something useful.
      const msg = error?.message ?? '';
      if (msg.toLowerCase().includes('load failed') || msg.toLowerCase().includes('failed to fetch')) {
        alert(
          'The letter engine took too long to respond. This usually clears in 30 seconds, please try again. ' +
          'If it keeps happening, the dispute thread may be very long; try generating from the most recent message only.',
        );
      } else {
        alert(msg || 'Failed to generate letter. Please try again.');
      }
    } finally {
      setGenerating(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="h-8 w-8 animate-spin text-emerald-600" />
      </div>
    );
  }

  if (!dispute) {
    return (
      <div className="text-center py-20">
        <p className="text-slate-600">Dispute not found</p>
        <button onClick={onBack} className="text-emerald-600 mt-2">Go back</button>
      </div>
    );
  }

  const statusConf = STATUS_CONFIG[dispute.status] || { label: dispute.status, className: 'bg-slate-100 text-slate-600' };

  // Build the "Reply in Gmail/Outlook" context from the most recent
  // supplier email on this dispute. If the user hasn't linked a
  // thread (or the supplier has only ever sent letters/calls), the
  // button hides itself.
  const latestSupplierEmail = (() => {
    const emails = (dispute?.correspondence ?? []).filter(
      (c) => c.entry_type === 'company_email' && c.supplier_web_link,
    );
    if (emails.length === 0) return null;
    return [...emails].sort((a, b) => {
      const ad = new Date((a.entry_date as any) || 0).getTime();
      const bd = new Date((b.entry_date as any) || 0).getTime();
      if (bd !== ad) return bd - ad;
      const ac = new Date((a as any).created_at || 0).getTime();
      const bc = new Date((b as any).created_at || 0).getTime();
      return bc - ac;
    })[0];
  })();

  const threadReplyContext = latestSupplierEmail?.supplier_web_link
    ? {
        webLink: latestSupplierEmail.supplier_web_link,
        senderAddress: latestSupplierEmail.sender_address ?? null,
        provider: ((dispute as any)?.user_has_outlook
          ? 'outlook'
          : (dispute as any)?.user_has_gmail
          ? 'google'
          : null) as 'google' | 'outlook' | null,
      }
    : undefined;

  // Newest at the top: overrides the API's ASC sort so the page reads
  // top-to-bottom from "what happened most recently" backwards through
  // history. Collapsed by default past the first few entries; "Show
  // full timeline" expands the rest.
  //
  // created_at is the tiebreaker so a row added now via the
  // manual-paste modal beats older same-date rows even if the user
  // back-dated the entry_date. Without this, a paste whose entry_date
  // got stamped to start-of-day UTC could sort below other same-day
  // events from earlier in the day.
  const COMPANY_ENTRY_TYPES = ['company_email', 'company_letter', 'company_response'];
  const orderedTimeline = [...(dispute.correspondence ?? [])].sort((a, b) => {
    const aDate = new Date((a.entry_date as any) || (a as any).occurred_at || 0).getTime();
    const bDate = new Date((b.entry_date as any) || (b as any).occurred_at || 0).getTime();
    if (bDate !== aDate) return bDate - aDate;
    const aCreated = new Date((a as any).created_at || 0).getTime();
    const bCreated = new Date((b as any).created_at || 0).getTime();
    return bCreated - aCreated;
  });
  const TIMELINE_HEAD = 3;
  const visibleTimeline = (orderedTimeline.length > TIMELINE_HEAD && !showFullHistory)
    ? orderedTimeline.slice(0, TIMELINE_HEAD)
    : orderedTimeline;
  const hiddenTimelineCount = Math.max(0, orderedTimeline.length - visibleTimeline.length);

  // Latest genuine watchdog-imported supplier reply. Pinned above the
  // timeline ONLY when the collapsed view would otherwise hide it (a
  // freshly saved letter can out-sort the reply by created_at tiebreak,
  // the bug Paul hit on OneStream 2026-04-29).
  const latestDetectedReply = orderedTimeline.find(
    (c) => COMPANY_ENTRY_TYPES.includes(c.entry_type) && (c as any).detected_from_email === true,
  ) ?? null;
  const pinLatestReply = !!latestDetectedReply
    && !visibleTimeline.some((e) => e.id === latestDetectedReply.id);

  // Does the user owe the supplier a reply? True when the newest
  // letter-or-reply in the thread is a company message the classifier
  // hasn't dismissed as an auto-ack.
  const newestThreadMessage = orderedTimeline.find(
    (c) => c.entry_type === 'ai_letter' || COMPANY_ENTRY_TYPES.includes(c.entry_type),
  );
  const hasUnansweredReply = !!newestThreadMessage
    && COMPANY_ENTRY_TYPES.includes(newestThreadMessage.entry_type)
    && newestThreadMessage.ai_respond_needed !== false;

  // Fallback CTA for the agent action row: if the agent has nothing
  // pending but the supplier is waiting on a reply, surface the AI
  // overview's next action so the hero card never says "all caught up"
  // while the story says a reply is needed.
  const agentFallback = !isResolved(dispute.status) && hasUnansweredReply
    ? {
        label: 'Write your reply',
        reason: overviewNextAction
          || `${dispute.provider_name} has replied and is waiting on your response.`,
        onClick: generateFollowUp,
      }
    : null;

  return (
    <div className="max-w-4xl">
      {letterModal && (
        <LetterModal
          content={letterModal.content}
          title={letterModal.title}
          legalRefs={letterModal.refs}
          rightsPills={letterModal.pills}
          disputeId={disputeId}
          providerName={dispute?.provider_name}
          onSentMarked={refreshAll}
          onClose={() => setLetterModal(null)}
          threadReply={threadReplyContext}
          alreadySent={letterAlreadyLogged(dispute, letterModal.content)}
        />
      )}

      {showAddModal && (
        <AddCorrespondenceModal
          disputeId={disputeId}
          onClose={() => setShowAddModal(false)}
          onAdded={refreshAll}
        />
      )}

      {showResolveModal && (
        <ResolveDisputeModal
          disputeId={disputeId}
          disputedAmount={dispute.disputed_amount}
          providerName={dispute.provider_name}
          onClose={() => setShowResolveModal(false)}
          onResolved={refreshAll}
        />
      )}

      <ShareMyWinModal
        disputeId={disputeId}
        open={showShareMyWin}
        onClose={() => setShowShareMyWin(false)}
      />


      {editingDetails && (
        <EditDisputeDetailsModal
          disputeId={disputeId}
          initial={{
            provider_name: dispute.provider_name,
            issue_type: dispute.issue_type,
            issue_summary: dispute.issue_summary,
            desired_outcome: dispute.desired_outcome,
            account_number: dispute.account_number,
            disputed_amount: dispute.disputed_amount,
          }}
          onClose={() => setEditingDetails(false)}
          onSaved={() => { setEditingDetails(false); fetchDispute(); }}
        />
      )}

      {/* 1. Compact header: back link, provider + dispute type, amount
          inline, status chip (tap to change status), edit tucked into
          an icon button. */}
      <button
        onClick={onBack}
        className="cta-ghost"
        style={{marginBottom:14,fontSize:12.5,padding:'6px 10px'}}
      >
        <ChevronLeft className="h-3.5 w-3.5" /> Back to all disputes
      </button>

      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="page-title" style={{ fontSize: 24, marginBottom: 2 }}>{dispute.provider_name}</h1>
          <p className="page-sub" style={{ display: 'flex', flexWrap: 'wrap', columnGap: 10, rowGap: 2, alignItems: 'center' }}>
            <span>{ISSUE_TYPE_LABELS[dispute.issue_type] || dispute.issue_type}</span>
            {dispute.disputed_amount && dispute.disputed_amount > 0 ? (
              <span className="text-amber-600 font-semibold">£{dispute.disputed_amount.toFixed(2)} disputed</span>
            ) : null}
            {dispute.money_recovered && dispute.money_recovered > 0 ? (
              <span className="text-emerald-600 font-semibold">£{Number(dispute.money_recovered).toFixed(2)} recovered</span>
            ) : null}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <div className="relative">
            <button
              onClick={() => !isResolved(dispute.status) && setStatusDropdown(!statusDropdown)}
              className={`text-xs px-3 py-1.5 rounded-full font-medium whitespace-nowrap ${isResolved(dispute.status) ? '' : 'cursor-pointer hover:opacity-80'} ${statusConf.className}`}
              title={isResolved(dispute.status) ? undefined : 'Change status'}
            >
              {statusUpdating ? (
                <Loader2 className="h-3 w-3 animate-spin inline mr-1" />
              ) : null}
              {statusConf.label}
            </button>
            {statusDropdown && !isResolved(dispute.status) && (
              <div className="absolute right-0 top-full mt-2 bg-white border border-slate-200/50 rounded-lg shadow-xl z-10 min-w-[200px]">
                <div className="px-3 py-2 border-b border-slate-200/50">
                  <p className="text-[10px] text-slate-500 uppercase tracking-wide font-semibold">Update Status</p>
                </div>
                {ACTIVE_STATUSES.map((key) => {
                  const conf = STATUS_CONFIG[key];
                  return (
                    <button
                      key={key}
                      onClick={() => updateStatus(key)}
                      className={`w-full text-left px-4 py-2.5 text-sm hover:bg-slate-50 transition-all flex items-center gap-2 ${
                        dispute.status === key ? 'text-amber-600' : 'text-slate-600'
                      }`}
                    >
                      <span className={`w-2 h-2 rounded-full flex-shrink-0 ${
                        key === 'open' ? 'bg-amber-500' :
                        key === 'in_progress' ? 'bg-blue-400' :
                        key === 'awaiting_response' ? 'bg-purple-400' :
                        key === 'escalated' ? 'bg-orange-400' :
                        'bg-red-400'
                      }`} />
                      {conf.label}
                      {dispute.status === key && <CheckCircle className="h-3 w-3 ml-auto" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <button
            onClick={() => setEditingDetails(true)}
            aria-label="Edit details"
            className="inline-flex items-center justify-center h-8 w-8 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 transition-colors"
            title="Edit provider, amount, summary and outcome"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 2. Progress steps */}
      <DisputeProgressTracker dispute={dispute} providerInfo={providerInfo} />

      {/* 3. What happens next: one hero card merging the dispute agent
          recommendation (action row) and the AI story (collapsed behind
          "Full story"). One Refresh control updates both. */}
      <div className="card mb-6">
        <div className="flex items-center justify-between gap-3 mb-3">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-slate-900" style={{ margin: 0 }}>What happens next</h2>
              <p className="text-xs text-slate-500" style={{ margin: 0 }}>Your dispute agent keeps this up to date</p>
            </div>
          </div>
          <button
            onClick={bumpRefresh}
            className="text-xs text-emerald-700 hover:text-emerald-900 inline-flex items-center gap-1 shrink-0"
            title="Refresh the recommendation and the story"
          >
            <RefreshCw className="h-3 w-3" />
            Refresh
          </button>
        </div>

        <DisputeAgentBanner disputeId={disputeId} refreshKey={refreshKey} fallback={agentFallback} />

        {isWon(dispute.status) && (
          <button
            onClick={() => setShowShareMyWin(true)}
            className="mt-3 text-xs px-3 py-1.5 rounded-lg font-semibold transition-all hover:opacity-90"
            style={{ background: '#34d399', color: '#0a1628' }}
          >
            🎉 Share My Win
          </button>
        )}

        <div className="mt-3 border-t border-slate-200/60 pt-3">
          <button
            type="button"
            onClick={() => setStoryOpen(o => !o)}
            aria-expanded={storyOpen}
            className="text-xs font-medium text-slate-600 hover:text-slate-900 inline-flex items-center gap-1"
          >
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${storyOpen ? 'rotate-180' : ''}`} />
            {storyOpen ? 'Hide the full story' : 'Full story'}
          </button>
          {/* Kept mounted while collapsed (hidden, not unmounted) so the
              hero can fall back to the story's next action and stay in
              sync with refreshKey even before it is first opened. */}
          <div className={storyOpen ? 'mt-3' : 'hidden'}>
            <DisputeOverviewCard
              disputeId={dispute.id}
              refreshKey={refreshKey}
              embedded
              onLoaded={(d) => setOverviewNextAction(d.next_action || null)}
            />
          </div>
        </div>
      </div>

      {/* 4. Timeline: main actions directly above the collapsed thread */}
      <div className="mb-6">
        <h2 className="text-lg font-bold text-slate-900 mb-3">Your dispute timeline</h2>

        {!isResolved(dispute.status) && (dispute.correspondence?.length ?? 0) > 0 && (
          <div className="flex flex-col sm:flex-row gap-2 mb-4">
            <button
              onClick={generateFollowUp}
              disabled={generating}
              className="flex items-center justify-center gap-2 px-4 py-2.5 cta font-semibold rounded-lg text-sm transition-all disabled:opacity-50 sm:flex-1"
            >
              {generating ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>{FOLLOWUP_CAPTIONS[loadingCaption].text}</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  <span>Write next letter</span>
                </>
              )}
            </button>
            <button
              onClick={() => setShowAddModal(true)}
              className="flex items-center justify-center gap-2 px-4 py-2.5 bg-white hover:bg-slate-50 text-slate-600 rounded-lg text-sm transition-all sm:flex-1"
            >
              <Plus className="h-4 w-4" /> Add their response
            </button>
            <button
              onClick={() => setShowResolveModal(true)}
              className="flex items-center justify-center gap-2 px-4 py-2.5 bg-amber-100 hover:bg-amber-200 text-amber-600 rounded-lg text-sm transition-all border border-amber-200 font-medium sm:flex-1"
            >
              <Trophy className="h-4 w-4" /> Resolve dispute
            </button>
          </div>
        )}

        {/* Latest supplier reply, pinned only when the collapsed
            timeline would otherwise hide it behind "Show full
            timeline" (fresh letter out-sorting the reply). */}
        {pinLatestReply && (
          <LatestSupplierReplyCard
            correspondence={dispute.correspondence ?? []}
            providerName={dispute.provider_name}
            userHasGmail={(dispute as any).user_has_gmail}
            userHasOutlook={(dispute as any).user_has_outlook}
            onDraftReply={generateFollowUp}
          />
        )}

        {(!dispute.correspondence || dispute.correspondence.length === 0) ? (
          <div className="card p-12 text-center">
            <MessageSquare className="h-16 w-16 text-slate-600 mx-auto mb-4" />
            <p className="text-slate-600 mb-2">No correspondence yet</p>
            <p className="text-slate-500 text-sm mb-6">Generate your first letter or add what the company has sent you</p>
            <div className="flex justify-center gap-3">
              <button
                onClick={() => setShowAddModal(true)}
                className="flex items-center gap-2 px-4 py-2.5 bg-white hover:bg-slate-50 text-slate-600 rounded-lg text-sm transition-all"
              >
                <Plus className="h-4 w-4" /> Add their response
              </button>
              <button
                onClick={generateFollowUp}
                disabled={generating}
                className="flex items-center gap-2 px-4 py-2.5 cta font-semibold rounded-lg text-sm transition-all disabled:opacity-50"
              >
                {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                Write your first letter
              </button>
            </div>
          </div>
        ) : (
          <>
          <div className="space-y-4">
            {visibleTimeline.map((entry, index) => {
              const config = ENTRY_TYPE_CONFIG[entry.entry_type] || ENTRY_TYPE_CONFIG.user_note;
              const Icon = config.icon;
              const isAiLetter = entry.entry_type === 'ai_letter';
              const isFromCompany = ['company_email', 'company_letter', 'company_response'].includes(entry.entry_type);
              const isJustAdded = Date.now() - new Date(entry.created_at).getTime() < 5 * 60 * 1000;

              return (
                <div
                  ref={index === 0 ? latestLetterRef : null}
                  key={entry.id}
                  className={`border rounded-2xl p-5 transition-all ${config.className} ${
                    isAiLetter ? 'cursor-pointer hover:border-emerald-500/50' : ''
                  } ${isJustAdded ? 'border-emerald-500 shadow-[0_0_15px_rgba(16,185,129,0.15)] ring-2 ring-emerald-500/20' : ''}`}
                  onClick={() => {
                    if (isAiLetter) {
                      setLetterModal({
                        content: entry.content,
                        title: entry.title || 'Your letter',
                        refs: entry.legal_references || [],
                        pills: entry.rights_pills || [],
                      });
                    }
                  }}
                >
                  <div className="flex items-start justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <Icon className={`h-4 w-4 ${isFromCompany ? 'text-orange-400' : isAiLetter ? 'text-emerald-600' : 'text-slate-600'}`} />
                      <span className={`text-sm font-medium ${isFromCompany ? 'text-orange-300' : isAiLetter ? 'text-emerald-500' : 'text-slate-600'}`}>
                        {config.label}
                      </span>
                      {entry.title && (
                        <span className="text-slate-500 text-sm">· {entry.title}</span>
                      )}
                      {entry.detected_from_email && (
                        <span className="text-[10px] bg-emerald-500/15 text-emerald-600 border border-emerald-500/20 px-1.5 py-0.5 rounded-full font-medium uppercase tracking-wide">
                          Auto-imported
                        </span>
                      )}
                      {/* Classifier-driven badge so auto-replies and acks
                          don\'t masquerade as substantive replies that need
                          action. `ai_respond_needed === false` = holding/ack;
                          true = real response the user should answer. */}
                      {isFromCompany && entry.ai_respond_needed === false && (
                        <span className="text-[10px] bg-slate-100 text-slate-600 border border-slate-300 px-1.5 py-0.5 rounded-full font-medium uppercase tracking-wide" title={entry.ai_rationale ?? undefined}>
                          Auto-reply · no action
                        </span>
                      )}
                      {isFromCompany && entry.ai_respond_needed === true && (
                        <span className="text-[10px] bg-amber-100 text-amber-700 border border-amber-300 px-1.5 py-0.5 rounded-full font-medium uppercase tracking-wide" title={entry.ai_rationale ?? undefined}>
                          Action needed
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-slate-600 text-xs flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {formatDate(entry.entry_date)}
                      </span>
                      {isJustAdded && (
                        <span className="text-[10px] bg-emerald-500 text-white px-1.5 py-0.5 rounded-full font-bold uppercase tracking-wide ml-2 animate-pulse">
                          Just added
                        </span>
                      )}
                      {entry.detected_from_email && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            const target = prompt('Move this reply to a different dispute.\n\nPaste the dispute ID you want to move it to (you can copy it from the URL of the other dispute).');
                            if (!target) return;
                            fetch(`/api/disputes/${dispute.id}/correspondence/${entry.id}`, {
                              method: 'PATCH',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ move_to_dispute_id: target.trim() }),
                            })
                              .then(async (r) => {
                                if (r.ok) {
                                  fetchDispute();
                                } else {
                                  const err = await r.json().catch(() => ({}));
                                  alert(err.error ?? 'Failed to move reply');
                                }
                              })
                              .catch(() => alert('Failed to move reply'));
                          }}
                          className="text-slate-600 hover:text-emerald-600 transition-colors p-0.5"
                          title="Move to a different dispute"
                        >
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      )}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          if (confirm('Remove this entry from the dispute history? This will also remove it from the AI context for future letters.')) {
                            fetch(`/api/correspondence/${entry.id}`, { method: 'DELETE' })
                              .then(r => { if (r.ok) fetchDispute(); })
                              .catch(() => {});
                          }
                        }}
                        className="text-slate-700 hover:text-red-400 transition-colors p-0.5"
                        title="Remove from history"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>

                  {isAiLetter ? (
                    <>
                      <pre className={`text-sm text-slate-600 whitespace-pre-wrap font-mono leading-relaxed ${index === 0 ? 'line-clamp-none' : 'line-clamp-6'}`}>
                        {entry.content}
                      </pre>
                      {/* Confidence indicator */}
                      <div className="flex items-center gap-4 mt-3 flex-wrap">
                        {entry.estimated_success != null && (
                          <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${
                            entry.estimated_success >= 80 ? 'bg-green-500/10 text-green-400' :
                            entry.estimated_success >= 50 ? 'bg-amber-100 text-amber-600' :
                            'bg-red-500/10 text-red-400'
                          }`}>
                            {entry.estimated_success >= 80 ? 'Strong case' :
                             entry.estimated_success >= 50 ? 'Good case' :
                             'Worth trying'} ({entry.estimated_success}%)
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setLetterModal({
                              content: entry.content,
                              title: entry.title || 'Your letter',
                              refs: entry.legal_references || [],
                              pills: entry.rights_pills || [],
                            });
                          }}
                          className="text-xs text-emerald-600 ml-auto hover:text-emerald-500 transition-colors"
                        >
                          Click to view full letter
                        </button>
                      </div>
                      {/* Your rights pills — use URL-linked pills when available */}
                      {((entry.rights_pills && entry.rights_pills.length > 0) || (entry.legal_references && entry.legal_references.length > 0)) && (
                        <div className="flex flex-wrap gap-1.5 mt-2" onClick={e => e.stopPropagation()}>
                          <span className="text-[10px] text-slate-500 mr-1 self-center">Your rights:</span>
                          {entry.rights_pills && entry.rights_pills.length > 0
                            ? entry.rights_pills.slice(0, 4).map((pill: RightsPill, i: number) => (
                                <a
                                  key={i}
                                  href={pill.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-[10px] bg-emerald-500/10 text-emerald-600 px-2 py-0.5 rounded-full border border-emerald-500/20 hover:bg-emerald-500/20 transition-colors inline-flex items-center gap-1"
                                  title={pill.strength === 'strong' ? 'Strong legal protection' : pill.strength === 'moderate' ? 'Moderate legal protection' : 'Legal reference'}
                                >
                                  <span className={`inline-block w-1.5 h-1.5 rounded-full ${
                                    pill.strength === 'strong' ? 'bg-green-500' :
                                    pill.strength === 'moderate' ? 'bg-orange-500' :
                                    'bg-gray-400'
                                  }`} />
                                  {pill.label}
                                </a>
                              ))
                            : (entry.legal_references || []).slice(0, 4).map((ref: string, i: number) => (
                                <span key={i} className="text-[10px] bg-emerald-500/10 text-emerald-600 px-2 py-0.5 rounded-full border border-emerald-500/20">
                                  {ref}
                                </span>
                              ))
                          }
                          {((entry.rights_pills?.length || entry.legal_references?.length) || 0) > 4 && (
                            <span className="text-[10px] text-slate-500 self-center">+{((entry.rights_pills?.length || entry.legal_references?.length) || 0) - 4} more</span>
                          )}
                        </div>
                      )}
                    </>
                  ) : isFromCompany ? (
                    <EmailCorrespondenceBody content={entry.content} />
                  ) : (
                    <p className="text-sm text-slate-600 whitespace-pre-wrap">{entry.content}</p>
                  )}

                  {/* Action row — Draft AI response, open the original
                      in the user's webmail, or start a blank reply via
                      mailto. Broader than isFromCompany so classifier
                      false-positives (auto-replies tagged as user_note
                      etc.) still surface the send/reply actions as long
                      as we know who sent it. */}
                  {(isFromCompany || entry.detected_from_email || entry.sender_address) && !isResolved(dispute.status) && (
                    <div className="mt-3 pt-3 border-t border-slate-200/30 flex flex-wrap gap-2">
                      {isFromCompany && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            generateFollowUp();
                          }}
                          disabled={generating}
                          className="flex items-center gap-2 px-4 py-2 bg-amber-100 hover:bg-amber-200 text-amber-600 rounded-lg text-sm transition-all border border-amber-200 font-medium"
                        >
                          {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                          Draft response to this
                        </button>
                      )}
                      {/* "Reply by email" mailto: button removed — it
                          routed through the OS default mail handler which
                          on macOS sends Gmail users to Mail.app. The
                          Gmail / Outlook deep-links below cover the
                          provider-specific cases. Users on other clients
                          can copy the sender address from the entry
                          metadata and paste into their own client. */}
                      {/* Gmail deep-link — only for Gmail users. Uses
                          the Gmail internal message ID we store as
                          supplier_message_id; mail.google.com accepts
                          that in the #inbox/<id> fragment. */}
                      {entry.supplier_message_id && dispute.user_has_gmail && (
                        <a
                          href={`https://mail.google.com/mail/u/0/#inbox/${entry.supplier_message_id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="flex items-center gap-2 px-4 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-lg text-sm transition-all font-medium"
                          title="Open this message in Gmail"
                        >
                          <ArrowRight className="h-4 w-4" />
                          Open in Gmail
                        </a>
                      )}
                      {/* Outlook deep-link — Microsoft Graph hands us a
                          per-message webLink that opens OWA. Captured
                          at sync time; older rows imported before
                          migration 20260424090000 have it null so this
                          gracefully hides. */}
                      {entry.supplier_web_link && dispute.user_has_outlook && (
                        <a
                          href={entry.supplier_web_link}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="flex items-center gap-2 px-4 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-lg text-sm transition-all font-medium"
                          title="Open this message in Outlook"
                        >
                          <ArrowRight className="h-4 w-4" />
                          Open in Outlook
                        </a>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {hiddenTimelineCount > 0 && (
              <button
                onClick={() => setShowFullHistory(true)}
                className="w-full text-center py-3 px-4 rounded-xl border border-dashed border-slate-300 hover:border-emerald-400 hover:bg-emerald-50/40 text-sm font-medium text-slate-600 hover:text-emerald-700 transition-all"
              >
                Show full timeline ({orderedTimeline.length} entries)
              </button>
            )}
            {showFullHistory && orderedTimeline.length > TIMELINE_HEAD && (
              <button
                onClick={() => setShowFullHistory(false)}
                className="w-full text-center py-2 px-4 text-xs font-medium text-slate-500 hover:text-slate-900"
              >
                Show recent only
              </button>
            )}
          </div>
          </>
        )}
      </div>


      {/* 5. Everything else demoted into collapsible sections */}

      {/* Watchdog: email reply sync */}
      <CollapsibleSection title="Email watchdog" icon={Bell}>
        <WatchdogCard
          disputeId={dispute.id}
          providerName={dispute.provider_name}
          onChanged={refreshAll}
        />
      </CollapsibleSection>

      {/* Provider info */}
      {providerInfo && (
        <CollapsibleSection title={`About ${providerInfo.display_name}`} icon={FileText}>
          <div className="grid sm:grid-cols-2 gap-3 text-xs">
            {providerInfo.cancellation_method && (
              <div className="bg-white rounded-lg px-3 py-2">
                <p className="text-slate-500 uppercase tracking-wide text-[10px] mb-1">How to cancel</p>
                <p className="text-slate-600 capitalize">{providerInfo.cancellation_method}</p>
                {providerInfo.cancellation_phone && <p className="text-emerald-600">{providerInfo.cancellation_phone}</p>}
                {providerInfo.cancellation_url && (
                  <a href={providerInfo.cancellation_url} target="_blank" rel="noopener noreferrer" className="text-emerald-600 hover:underline">Cancel online</a>
                )}
              </div>
            )}
            {providerInfo.complaints_url && (
              <div className="bg-white rounded-lg px-3 py-2">
                <p className="text-slate-500 uppercase tracking-wide text-[10px] mb-1">How to complain</p>
                {providerInfo.complaints_email && <p className="text-slate-600">{providerInfo.complaints_email}</p>}
                {providerInfo.complaints_phone && <p className="text-slate-600">{providerInfo.complaints_phone}</p>}
                <a href={providerInfo.complaints_url} target="_blank" rel="noopener noreferrer" className="text-emerald-600 hover:underline">Complaints page</a>
              </div>
            )}
            {providerInfo.complaints_response_days && (
              <div className="bg-white rounded-lg px-3 py-2">
                <p className="text-slate-500 uppercase tracking-wide text-[10px] mb-1">Response deadline</p>
                <p className="text-slate-600">{providerInfo.complaints_response_days} days to respond</p>
              </div>
            )}
            {providerInfo.ombudsman_name && (
              <div className="bg-white rounded-lg px-3 py-2">
                <p className="text-slate-500 uppercase tracking-wide text-[10px] mb-1">Escalate to</p>
                <a href={providerInfo.ombudsman_url} target="_blank" rel="noopener noreferrer" className="text-emerald-600 hover:underline">{providerInfo.ombudsman_name}</a>
              </div>
            )}
            {providerInfo.early_exit_fee_info && (
              <div className="bg-white rounded-lg px-3 py-2 sm:col-span-2">
                <p className="text-slate-500 uppercase tracking-wide text-[10px] mb-1">Exit fees</p>
                <p className="text-slate-600">{providerInfo.early_exit_fee_info}</p>
              </div>
            )}
          </div>
          {providerInfo.terms_url && (
            <a href={providerInfo.terms_url} target="_blank" rel="noopener noreferrer" className="text-xs text-slate-500 hover:text-emerald-600 mt-3 inline-block">
              View {providerInfo.display_name} T&Cs
            </a>
          )}
        </CollapsibleSection>
      )}

      {/* Evidence & contract: the dispute details plus contract upload
          and extracted terms. */}
      <CollapsibleSection title="Evidence & contract" icon={Shield}>
        <div className="mb-4">
          <p className="text-[10px] text-slate-500 uppercase tracking-wide mb-1">What happened</p>
          <p className="text-sm text-slate-600">{dispute.issue_summary}</p>
          {dispute.desired_outcome && (
            <>
              <p className="text-[10px] text-slate-500 uppercase tracking-wide mt-3 mb-1">What you want</p>
              <p className="text-sm text-slate-600">{dispute.desired_outcome}</p>
            </>
          )}
          <p className="text-slate-500 text-xs mt-3">Started {formatDate(dispute.created_at)}</p>
        </div>

        {dispute.contract_extractions && dispute.contract_extractions.length > 0 ? (
          <div>
            {justExtracted && (
              <div className="flex items-center gap-2 mb-3 bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-3 py-2">
                <CheckCircle className="h-4 w-4 text-emerald-600 flex-shrink-0" />
                <p className="text-xs text-emerald-600 font-medium">Contract analysed successfully: terms loaded below</p>
              </div>
            )}

            <div className="bg-purple-500/5 border border-purple-500/20 rounded-xl p-4 mb-3">
              {/* Provider + type header */}
              {(dispute.contract_extractions[0].provider_name || dispute.contract_extractions[0].contract_type) && (
                <div className="flex items-center gap-3 mb-3">
                  {dispute.contract_extractions[0].provider_name && (
                    <span className="text-sm font-semibold text-slate-900">{dispute.contract_extractions[0].provider_name}</span>
                  )}
                  {dispute.contract_extractions[0].contract_type && (
                    <span className="text-[10px] uppercase tracking-wide bg-purple-500/20 text-purple-300 px-2 py-0.5 rounded-full capitalize">
                      {dispute.contract_extractions[0].contract_type}
                    </span>
                  )}
                </div>
              )}

              <p className="text-xs text-slate-600 mb-3 leading-relaxed">{dispute.contract_extractions[0].raw_summary}</p>

              <div className="grid sm:grid-cols-2 gap-2">
                {/* Dates */}
                {dispute.contract_extractions[0].contract_start_date && (
                  <div className="bg-white rounded-lg px-3 py-2">
                    <p className="text-[10px] text-slate-500 uppercase tracking-wide">Contract start</p>
                    <p className="text-xs text-slate-600">{new Date(dispute.contract_extractions[0].contract_start_date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</p>
                  </div>
                )}
                {dispute.contract_extractions[0].contract_end_date && (
                  <div className="bg-white rounded-lg px-3 py-2">
                    <p className="text-[10px] text-slate-500 uppercase tracking-wide">Contract end</p>
                    <p className="text-xs text-slate-600">{new Date(dispute.contract_extractions[0].contract_end_date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</p>
                  </div>
                )}
                {/* Costs */}
                {dispute.contract_extractions[0].monthly_cost != null && (
                  <div className="bg-white rounded-lg px-3 py-2">
                    <p className="text-[10px] text-slate-500 uppercase tracking-wide">Monthly cost</p>
                    <p className="text-xs text-slate-600">£{dispute.contract_extractions[0].monthly_cost.toFixed(2)}</p>
                  </div>
                )}
                {dispute.contract_extractions[0].annual_cost != null && (
                  <div className="bg-white rounded-lg px-3 py-2">
                    <p className="text-[10px] text-slate-500 uppercase tracking-wide">Annual cost</p>
                    <p className="text-xs text-slate-600">£{dispute.contract_extractions[0].annual_cost.toFixed(2)}</p>
                  </div>
                )}
                {/* Key terms */}
                {[
                  { label: 'Minimum term', value: dispute.contract_extractions[0].minimum_term },
                  { label: 'Notice period', value: dispute.contract_extractions[0].notice_period },
                  { label: 'Cancellation fee', value: dispute.contract_extractions[0].cancellation_fee },
                  { label: 'Early exit fee', value: dispute.contract_extractions[0].early_exit_fee },
                  { label: 'Auto-renewal', value: dispute.contract_extractions[0].auto_renewal },
                  { label: 'Cooling-off period', value: dispute.contract_extractions[0].cooling_off_period },
                ].filter(t => t.value).map((term) => (
                  <div key={term.label} className="bg-white rounded-lg px-3 py-2">
                    <p className="text-[10px] text-slate-500 uppercase tracking-wide">{term.label}</p>
                    <p className="text-xs text-slate-600">{term.value}</p>
                  </div>
                ))}
              </div>

              {/* Price increase clause gets its own row */}
              {dispute.contract_extractions[0].price_increase_clause && (
                <div className="mt-2 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  <p className="text-[10px] text-amber-600 uppercase tracking-wide mb-1">Price increase clause</p>
                  <p className="text-xs text-slate-600">{dispute.contract_extractions[0].price_increase_clause}</p>
                </div>
              )}
            </div>

            {dispute.contract_extractions[0].unfair_clauses && dispute.contract_extractions[0].unfair_clauses.length > 0 && (
              <div className="bg-red-500/5 border border-red-500/20 rounded-xl p-4 mb-3">
                <p className="text-sm text-red-400 font-medium mb-2">
                  <AlertCircle className="h-4 w-4 inline mr-1" />
                  {dispute.contract_extractions[0].unfair_clauses.length} potentially unfair clause{dispute.contract_extractions[0].unfair_clauses.length !== 1 ? 's' : ''} found
                </p>
                <ul className="text-xs text-slate-600 space-y-1.5">
                  {dispute.contract_extractions[0].unfair_clauses.map((clause: string, i: number) => (
                    <li key={i} className="flex items-start gap-2">
                      <AlertCircle className="h-3 w-3 text-red-400 mt-0.5 flex-shrink-0" />
                      {clause}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <p className="text-xs text-slate-500">
              <CheckCircle className="h-3 w-3 text-emerald-600 inline mr-1" />
              These terms will be used to strengthen your next letter
            </p>
          </div>
        ) : (
          <div>
            <p className="text-sm text-slate-600 mb-3">
              Got a copy of your contract? Upload it and we&apos;ll find the clauses that help your case.
            </p>
            <label className={`flex items-center gap-3 w-full px-4 py-3 bg-white border border-dashed border-purple-500/30 rounded-lg text-slate-600 hover:border-purple-400/50 hover:text-slate-700 cursor-pointer transition-all text-sm ${contractUploading ? 'opacity-50 pointer-events-none' : ''}`}>
              {contractUploading ? (
                <Loader2 className="h-5 w-5 text-purple-400 animate-spin flex-shrink-0" />
              ) : (
                <Upload className="h-5 w-5 text-purple-400 flex-shrink-0" />
              )}
              <span>{contractUploading ? 'Analysing your contract...' : 'Upload contract (PDF or photo)'}</span>
              <input
                type="file"
                accept="image/*,.pdf,.heic,.heif"
                className="sr-only"
                disabled={contractUploading}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  if (file.size > 10 * 1024 * 1024) { alert('File too large. Maximum 10MB.'); return; }
                  setContractUploading(true);
                  try {
                    const fd = new FormData();
                    fd.append('file', file);
                    fd.append('disputeId', disputeId);
                    const res = await fetch('/api/contracts/analyse', { method: 'POST', body: fd });
                    if (!res.ok) {
                      const err = await res.json().catch(() => ({}));
                      throw new Error(err.error || 'Analysis failed');
                    }
                    setJustExtracted(true);
                    fetchDispute();
                  } catch (err: any) {
                    alert(err.message || 'Failed to analyse contract. Please try again.');
                  } finally {
                    setContractUploading(false);
                    e.target.value = '';
                  }
                }}
              />
            </label>
            <p className="text-[11px] text-slate-600 mt-2">We scan the contract, extract key terms, and flag anything unfair. The file is stored securely.</p>
          </div>
        )}
      </CollapsibleSection>

      {/* Escalation pack. Shows the routing (which body covers this
          dispute, and whether the user is eligible yet) for free, and
          gates only the drafted letter plus the evidence bundle behind
          the £14.99 one-off, available on every plan. Mounts lazily when the
          section is opened. */}
      <CollapsibleSection title="Escalation pack" icon={Scale}>
        <EscalationPackCard disputeId={disputeId} />
      </CollapsibleSection>

      {/* Evidence bundle: links to the documents vault's dispute evidence
          pack for this dispute. Read only towards the dispute. */}
      <EvidenceBundleCard disputeId={disputeId} providerName={dispute.provider_name} />

      {/* Tip */}
      <div className="bg-emerald-500/5 border border-emerald-500/20 rounded-xl px-4 py-3">
        <div className="flex items-start gap-2">
          <Sparkles className="h-4 w-4 text-emerald-600 mt-0.5 flex-shrink-0" />
          <p className="text-xs text-slate-600">
            <strong className="text-emerald-600">Tip:</strong> Add the company&apos;s replies to your thread. The more context our AI has, the stronger your next letter will be. Every response they send gives us more ammunition.
          </p>
        </div>
      </div>
    </div>
  );
}

// ============================================================
// New Dispute Form
// ============================================================
function NewDisputeForm({ onCreated, onCancel }: { onCreated: (id: string) => void; onCancel: () => void }) {
  const searchParams = useSearchParams();
  // React may run initialisers twice. Only clear the draft after the form mounts.
  const [draft] = useState(() => searchParams.get('draft') === '1' ? readDraft(searchParams.get('type')) : null);
  useEffect(() => {
    if (searchParams.get('draft') === '1') forgetDraft();
  }, [searchParams]);
  const autoLaunch = !!(searchParams.get('alertId') && searchParams.get('company') && searchParams.get('issue'));
  const [formData, setFormData] = useState(() => {
    // Resolve issue_type: ?type= > ?category= (aliased) > sessionStorage pb_preview_letter > default
    const typeParam = searchParams.get('type');
    const catParam = searchParams.get('category');
    let resolvedType = typeParam || (catParam ? (CATEGORY_ALIAS[catParam] || catParam) : null);
    // Always clear pb_preview_letter from sessionStorage — even when type is already set by URL —
    // so a stale key doesn't re-open the form on a later visit without ?new=1.
    if (typeof window !== 'undefined') {
      try {
        const stored = sessionStorage.getItem('pb_preview_letter');
        if (stored) {
          if (!resolvedType) {
            const parsed = JSON.parse(stored);
            // pb_preview_letter stores {type} or legacy {category, preview}
            const cat = parsed.type || parsed.category || null;
            resolvedType = cat ? (CATEGORY_ALIAS[cat] || cat) : null;
          }
          sessionStorage.removeItem('pb_preview_letter');
        }
      } catch {}
    }
    return {
      issue_type: resolvedType || 'complaint',
      provider_name: searchParams.get('company') || draft?.provider || '',
      issue_summary: searchParams.get('issue') || draft?.issue || '',
      desired_outcome: searchParams.get('outcome') || draft?.outcome || (autoLaunch ? 'Reverse the price increase or allow me to exit my contract without penalty' : ''),
      disputed_amount: searchParams.get('amount') || draft?.amount || '',
      account_number: '',
      alert_id: searchParams.get('alertId') || '',
    };
  });
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [showPreviewModal, setShowPreviewModal] = useState(false);
  const [contractFile, setContractFile] = useState<File | null>(null);
  const [incidentDate, setIncidentDate] = useState(draft?.incidentDate || '');
  const [previousContact, setPreviousContact] = useState('');
  const [uploadedBillContext, setUploadedBillContext] = useState<string | null>(null);
  const [uploadedBillName, setUploadedBillName] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [loadingCaption, setLoadingCaption] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);

  const LOADING_CAPTIONS = [
    { icon: '📚', text: 'Reading up on UK consumer law...' },
    { icon: '⚖️', text: 'Finding the exact legislation that protects you...' },
    { icon: '🔍', text: 'Analysing your situation for maximum impact...' },
    { icon: '✍️', text: 'Writing a letter that will make them take you seriously...' },
    { icon: '💪', text: 'Making your complaint impossible to ignore...' },
    { icon: '🎯', text: 'Citing the sections they hope you never read...' },
    { icon: '📝', text: 'Politely but firmly demanding what you are owed...' },
    { icon: '🧠', text: 'Reading the relevant UK consumer law for your case...' },
    { icon: '⏱️', text: 'Drafting your letter, citing the exact legislation...' },
    { icon: '🏆', text: 'Putting the "back" in Paybacker...' },
  ];

  const [usageInfo, setUsageInfo] = useState<{ used: number; limit: number | null; tier: string } | null>(null);
  const [upgradeModal, setUpgradeModal] = useState<{ open: boolean; used: number; limit: number; tier: string }>({
    open: false, used: 0, limit: 3, tier: 'free',
  });

  useEffect(() => {
    fetch('/api/complaints/usage')
      .then((r) => r.json())
      .then((data) => { if (!data.error) setUsageInfo(data); })
      .catch(() => {});
  }, []);

  // Auto-submit functionality removed: users must explicitly review and submit the form

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.provider_name || !formData.issue_summary || !formData.desired_outcome) return;

    setSaving(true);
    try {
      // 1. Create the dispute
      const disputeRes = await fetch('/api/disputes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData),
      });
      if (!disputeRes.ok) throw new Error('Failed to create dispute');
      const dispute = await disputeRes.json();

      // 2. Upload contract if provided (non-blocking)
      if (contractFile) {
        try {
          const cfd = new FormData();
          cfd.append('file', contractFile);
          cfd.append('disputeId', dispute.id);
          await fetch('/api/contracts/analyse', { method: 'POST', body: cfd });
        } catch {
          // Non-blocking
        }
      }

      // 3. Generate first letter
      setGenerating(true);
      setLoadingCaption(0);
      const captionTimer = setInterval(() => setLoadingCaption(prev => (prev + 1) % LOADING_CAPTIONS.length), 3000);

      try {
        const genRes = await fetch('/api/complaints/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            companyName: formData.provider_name,
            issueDescription: formData.issue_summary,
            desiredOutcome: formData.desired_outcome,
            amount: formData.disputed_amount,
            accountNumber: formData.account_number,
            incidentDate,
            previousContact,
            letterType: formData.issue_type,
            disputeId: dispute.id,
            ...(uploadedBillContext ? { billContext: uploadedBillContext } : {}),
          }),
        });
        const genData = await genRes.json();
        if (genRes.status === 403 && genData.upgradeRequired) {
          setUpgradeModal({ open: true, used: genData.used, limit: genData.limit, tier: genData.tier });
        }
      } catch {
        // Non-blocking: dispute still created
      } finally {
        clearInterval(captionTimer);
        setGenerating(false);
      }

      capture('dispute_created', { company: formData.provider_name, type: formData.issue_type });
      onCreated(dispute.id);
    } catch (error) {
      alert('Failed to start dispute. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const handleBillUpload = async (file: File) => {
    if (file.size > 10 * 1024 * 1024) { alert('File too large. Maximum 10MB.'); return; }
    const fd = new FormData();
    fd.append('file', file);
    setScanning(true);
    try {
      const res = await fetch('/api/receipts/scan', { method: 'POST', body: fd });
      const data = await res.json();
      if (data.provider_name) {
        const prov = (data.provider_name || '').toLowerCase();
        let detectedType = 'complaint';
        if (/british gas|eon|octopus|ovo|edf|scottish power|energy|gas|electric/i.test(prov)) detectedType = 'energy_dispute';
        else if (/sky|virgin media|bt|broadband|vodafone|ee|three|o2|mobile/i.test(prov)) detectedType = 'broadband_complaint';
        else if (/hmrc|tax|revenue/i.test(prov)) detectedType = 'hmrc_tax_rebate';
        else if (/council/i.test(prov)) detectedType = 'council_tax_band';
        else if (/nhs|hospital|gp/i.test(prov)) detectedType = 'nhs_complaint';
        else if (/dvla/i.test(prov)) detectedType = 'dvla_vehicle';
        else if (/parking|pcn/i.test(prov)) detectedType = 'parking_appeal';

        const lineItems = data.extracted_data?.line_items?.map((li: any) => `${li.description}: £${li.amount}`).join(', ') || '';
        const fullContext = `Scanned bill from ${data.provider_name || 'provider'} for £${data.amount || '?'} dated ${data.receipt_date || 'unknown'}. ${lineItems ? `Line items: ${lineItems}.` : ''} ${data.extracted_data?.reference_number ? `Reference: ${data.extracted_data.reference_number}.` : ''}`;

        setUploadedBillContext(fullContext);
        setUploadedBillName(file.name);
        setFormData(prev => ({
          ...prev,
          issue_type: detectedType,
          provider_name: data.provider_name || prev.provider_name || '',
          disputed_amount: String(data.amount || prev.disputed_amount || ''),
          account_number: data.reference_number || data.extracted_data?.account_number || prev.account_number || '',
        }));
        if (data.receipt_date) setIncidentDate(data.receipt_date);
      }
    } catch {
      alert('Upload failed. Please type the details manually.');
    } finally {
      setScanning(false);
    }
  };

  if (generating) {
    return (
      <div className="max-w-2xl mx-auto">
        <div className="card p-12 text-center">
          <div className="relative mx-auto w-20 h-20 mb-6">
            <div className="absolute inset-0 rounded-full border-4 border-slate-200" />
            <div className="absolute inset-0 rounded-full border-4 border-transparent border-t-emerald-500 animate-spin" />
            <span className="absolute inset-0 flex items-center justify-center text-3xl">
              {LOADING_CAPTIONS[loadingCaption].icon}
            </span>
          </div>
          <p className="text-slate-900 font-semibold text-lg mb-2">{LOADING_CAPTIONS[loadingCaption].text}</p>
          <p className="text-slate-500 text-sm">This usually takes 15-30 seconds</p>
        </div>
      </div>
    );
  }

  const providerInitials = (formData.provider_name || '?')
    .split(/\s+/)
    .map((w) => w[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase() || '?';
  const issueLabel = ISSUE_TYPE_LABELS[formData.issue_type] || formData.issue_type;
  const disputedAmountNum = parseFloat(formData.disputed_amount || '0') || 0;

  return (
    <div>
      <UpgradeModal
        open={upgradeModal.open}
        onClose={() => setUpgradeModal((m) => ({ ...m, open: false }))}
        used={upgradeModal.used}
        limit={upgradeModal.limit}
        tier={upgradeModal.tier}
      />

      {showPreviewModal && (
        <PreviewConfirmModal
          formData={formData}
          issueLabel={ISSUE_TYPE_LABELS[formData.issue_type] || formData.issue_type}
          onClose={() => setShowPreviewModal(false)}
          onConfirm={() => {
            setShowPreviewModal(false);
            formRef.current?.requestSubmit();
          }}
        />
      )}

      <button onClick={onCancel} className="flex items-center gap-1 text-slate-600 hover:text-slate-900 mb-3 text-sm transition-all">
        <ChevronLeft className="h-4 w-4" /> Back to Disputes
      </button>

      <div style={{marginBottom:14}}>
        <span className="compose-eyebrow">● Step 2 of 4 · Draft details</span>
        <h1 className="page-title">Start your dispute.</h1>
        <p className="page-sub">Give us the facts and we&apos;ll draft a letter in under 30 seconds — citing the exact UK law that protects you.</p>
      </div>

      <div className="compose-grid">
      <div>
      <div className="card">
        <h2 style={{fontSize:18,fontWeight:700,letterSpacing:"-.01em",margin:"0 0 10px"}}>Tell us what happened</h2>
        <p className="text-slate-600 text-sm mb-6">Every field helps us draft a sharper letter. Required fields are marked *.</p>

        <form ref={formRef} onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-600 mb-2">What type of issue?</label>
            <select
              value={formData.issue_type}
              onChange={(e) => setFormData({ ...formData, issue_type: e.target.value })}
              className="w-full px-4 py-3 bg-white border border-slate-200/50 rounded-lg text-slate-900 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
            >
              {Object.entries(ISSUE_TYPE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-600 mb-2">Who is it with? *</label>
            <input
              type="text"
              required
              value={formData.provider_name}
              onChange={(e) => setFormData({ ...formData, provider_name: e.target.value })}
              className="w-full px-4 py-3 bg-white border border-slate-200/50 rounded-lg text-slate-900 placeholder-slate-500 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
              placeholder="e.g. British Gas, Sky, Virgin Media"
            />
          </div>

          {/* Bill upload */}
          <div>
            <label className="block text-sm font-medium text-slate-600 mb-1">
              Got a bill to dispute? <span className="text-slate-500 font-normal">(optional)</span>
            </label>
            <p className="text-[11px] text-slate-600 mb-2">Files are scanned by AI then immediately deleted. We never store your uploads.</p>
            <label className="flex items-center gap-3 w-full px-4 py-3 bg-white border border-dashed border-slate-200/50 rounded-lg text-slate-500 hover:border-emerald-500/50 hover:text-slate-700 cursor-pointer transition-all text-sm">
              <Upload className="h-5 w-5 text-emerald-600 flex-shrink-0" />
              <span>{scanning ? 'Scanning bill...' : 'Upload a photo or PDF of the bill'}</span>
              <input
                type="file"
                accept="image/*,.pdf,.heic,.heif"
                className="sr-only"
                disabled={scanning}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleBillUpload(file);
                  e.target.value = '';
                }}
              />
            </label>
            {uploadedBillContext && (
              <div className="mt-2 flex items-center justify-between bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-3 py-2">
                <div className="flex items-center gap-2">
                  <CheckCircle className="h-4 w-4 text-emerald-600 flex-shrink-0" />
                  <div>
                    <p className="text-emerald-600 text-xs font-medium">Bill scanned</p>
                    <p className="text-slate-500 text-[10px]">{uploadedBillName}</p>
                  </div>
                </div>
                <button type="button" onClick={() => { setUploadedBillContext(null); setUploadedBillName(null); }} className="text-slate-500 hover:text-slate-900 text-xs ml-2">Remove</button>
              </div>
            )}
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-600 mb-2">What happened? *</label>
            <textarea
              required
              minLength={40}
              rows={4}
              value={formData.issue_summary}
              onChange={(e) => setFormData({ ...formData, issue_summary: e.target.value })}
              className="w-full px-4 py-3 bg-white border border-slate-200/50 rounded-lg text-slate-900 placeholder-slate-500 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
              placeholder="Explain what went wrong, when it happened, and any impact on you. Paste email content here too."
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-600 mb-2">What outcome do you want? *</label>
            <input
              type="text"
              required
              value={formData.desired_outcome}
              onChange={(e) => setFormData({ ...formData, desired_outcome: e.target.value })}
              className="w-full px-4 py-3 bg-white border border-slate-200/50 rounded-lg text-slate-900 placeholder-slate-500 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
              placeholder="e.g. Full refund, £200 compensation, contract cancellation"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-600 mb-2">Amount (£)</label>
              <input
                type="text"
                value={formData.disputed_amount}
                onChange={(e) => setFormData({ ...formData, disputed_amount: e.target.value })}
                className="w-full px-4 py-3 bg-white border border-slate-200/50 rounded-lg text-slate-900 placeholder-slate-500 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
                placeholder="150.00"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-600 mb-2">Account number</label>
              <input
                type="text"
                value={formData.account_number}
                onChange={(e) => setFormData({ ...formData, account_number: e.target.value })}
                className="w-full px-4 py-3 bg-white border border-slate-200/50 rounded-lg text-slate-900 placeholder-slate-500 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
                placeholder="12345678"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-600 mb-2">Incident date</label>
            <input
              type="date"
              value={incidentDate}
              onChange={(e) => setIncidentDate(e.target.value)}
              className="w-full px-4 py-3 bg-white border border-slate-200/50 rounded-lg text-slate-900 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
            />
          </div>

          {/* Contract upload */}
          <div>
            <label className="block text-sm font-medium text-slate-600 mb-1">
              Got a copy of your contract? <span className="text-slate-500 font-normal">(optional)</span>
            </label>
            <p className="text-[11px] text-slate-600 mb-2">We&apos;ll find the clauses that strengthen your case</p>
            {contractFile ? (
              <div className="flex items-center justify-between bg-purple-500/10 border border-purple-500/20 rounded-lg px-3 py-2">
                <div className="flex items-center gap-2">
                  <Shield className="h-4 w-4 text-purple-400" />
                  <div>
                    <p className="text-purple-400 text-xs font-medium">Contract attached</p>
                    <p className="text-slate-500 text-[10px]">{contractFile.name}</p>
                  </div>
                </div>
                <button type="button" onClick={() => setContractFile(null)} className="text-slate-500 hover:text-slate-900 text-xs ml-2">Remove</button>
              </div>
            ) : (
              <label className="flex items-center gap-3 w-full px-4 py-3 bg-white border border-dashed border-purple-500/30 rounded-lg text-slate-500 hover:border-purple-400/50 hover:text-slate-700 cursor-pointer transition-all text-sm">
                <Shield className="h-5 w-5 text-purple-400 flex-shrink-0" />
                <span>Upload contract (PDF or photo)</span>
                <input
                  type="file"
                  accept="image/*,.pdf,.heic,.heif"
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      if (file.size > 10 * 1024 * 1024) { alert('File too large. Maximum 10MB.'); return; }
                      setContractFile(file);
                    }
                    e.target.value = '';
                  }}
                />
              </label>
            )}
          </div>

          {usageInfo && usageInfo.limit !== null && (
            <p className="text-xs text-slate-500 text-right">
              {usageInfo.used} of {usageInfo.limit} letters used this month
              {usageInfo.used >= usageInfo.limit && <span className="text-emerald-600 ml-1">— upgrade for unlimited</span>}
            </p>
          )}

          <div className="flex gap-3">
            <button type="button" onClick={onCancel} className="px-6 py-4 bg-white hover:bg-slate-50 text-slate-600 rounded-lg transition-all">
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                if (formRef.current && !formRef.current.reportValidity()) return;
                setShowPreviewModal(true);
              }}
              className="flex-1 bg-gradient-to-r from-emerald-500 to-emerald-500 hover:from-emerald-500 hover:to-emerald-600 text-slate-900 font-semibold py-4 rounded-lg transition-all disabled:opacity-50 flex items-center justify-center gap-2"
            >
              <Eye className="h-5 w-5" />
              {saving ? 'Starting dispute...' : 'Preview & Confirm'}
            </button>
          </div>
        </form>
      </div>
      </div>

      {/* Right rail — live preview of send-to + expected outcome */}
      <aside className="compose-rail">
        <div className="card" style={{marginBottom:14}}>
          <div className="rail-label">Send to</div>
          {formData.provider_name ? (
            <>
              <div className="provider-chip">
                <div className="avatar">{providerInitials}</div>
                <div style={{flex:1,minWidth:0}}>
                  <div style={{fontSize:14,fontWeight:600,color:'var(--text)',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{formData.provider_name}</div>
                  <div style={{fontSize:12,color:'var(--text-3)'}}>{issueLabel}</div>
                </div>
              </div>
              <div style={{fontSize:11.5,color:'var(--text-3)',lineHeight:1.55,marginTop:12}}>
                We&apos;ll look up the provider&apos;s complaints inbox when you send. If we can&apos;t find one, you can paste an address.
              </div>
            </>
          ) : (
            <div style={{fontSize:13,color:'var(--text-3)',padding:'14px 4px'}}>Enter the company name on the left to preview where we&apos;ll send this.</div>
          )}
        </div>

        <div className="card" style={{marginBottom:14}}>
          <div className="rail-label">Expected outcome</div>
          {disputedAmountNum > 0 ? (
            <>
              <div className="outcome-amount">£{disputedAmountNum.toLocaleString('en-GB',{maximumFractionDigits:2})}</div>
              <div style={{fontSize:12,color:'var(--text-3)',marginBottom:8}}>{formData.desired_outcome || 'refund / compensation target'}</div>
            </>
          ) : (
            <div style={{fontSize:13,color:'var(--text-3)',marginBottom:10}}>Add an amount on the left to show your refund target.</div>
          )}
          <div className="rail-row" style={{borderTop:'1px solid var(--divider)',paddingTop:10}}>
            <span>AI draft time</span><strong>~28s</strong>
          </div>
          <div className="rail-row">
            <span>Cites UK law</span><strong>Yes</strong>
          </div>
          <div className="rail-row">
            <span>Letter limit</span>
            <strong>{usageInfo?.limit === null ? 'Unlimited' : usageInfo ? `${usageInfo.used}/${usageInfo.limit}` : '—'}</strong>
          </div>
        </div>

        <div className="compose-disclaimer">
          <strong>Please review before sending.</strong> AI-generated letters are for guidance only and do not constitute legal advice. You remain responsible for the accuracy of claims and details.
        </div>
      </aside>
      </div>
    </div>
  );
}

// ============================================================
// Guided Tour
// ============================================================
const TOUR_STEPS = [
  { target: 'tour-new-btn', title: 'Start here', text: "Tell us about any company that's treating you unfairly" },
  { target: 'tour-list', title: 'Track every dispute', text: 'Each dispute tracks your whole conversation with a company' },
  { target: 'tour-how', title: 'AI-powered responses', text: 'Our AI writes responses that cite the exact law that protects you' },
  { target: 'tour-card', title: 'Build your argument', text: "Add their replies and we'll write even stronger follow-ups" },
];

function GuidedTour({ onComplete }: { onComplete: () => void }) {
  const [step, setStep] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [skippedSteps, setSkippedSteps] = useState(new Set<number>());

  useEffect(() => {
    // Small delay to let DOM settle after render
    const timer = setTimeout(() => {
      const el = document.getElementById(TOUR_STEPS[step].target);
      if (el) {
        setRect(el.getBoundingClientRect());
        el.scrollIntoView({ behavior: 'instant', block: 'center' });
      } else {
        // Target doesn't exist — skip to next available step
        setSkippedSteps(prev => new Set(prev).add(step));
        const nextStep = findNextValidStep(step);
        if (nextStep !== null) {
          setStep(nextStep);
        } else {
          onComplete();
        }
      }
    }, 100);
    return () => clearTimeout(timer);
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  function findNextValidStep(from: number): number | null {
    for (let i = from + 1; i < TOUR_STEPS.length; i++) {
      if (document.getElementById(TOUR_STEPS[i].target)) return i;
    }
    return null;
  }

  const handleNext = () => {
    const next = findNextValidStep(step);
    if (next !== null) setStep(next);
    else onComplete();
  };

  if (!rect) return null;

  const padding = 8;

  return (
    <div className="fixed inset-0 z-[100]">
      {/* Dark backdrop with spotlight cutout */}
      <svg className="absolute inset-0 w-full h-full">
        <defs>
          <mask id="tour-mask">
            <rect width="100%" height="100%" fill="white" />
            <rect
              x={rect.left - padding}
              y={rect.top - padding}
              width={rect.width + padding * 2}
              height={rect.height + padding * 2}
              rx="12"
              fill="black"
            />
          </mask>
        </defs>
        <rect width="100%" height="100%" fill="rgba(0,0,0,0.75)" mask="url(#tour-mask)" />
      </svg>

      {/* Tooltip */}
      <AnimatePresence mode="wait">
        <motion.div
          key={step}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -10 }}
          transition={{ duration: 0.2 }}
          className="absolute z-[101] bg-white border border-emerald-500/30 rounded-xl p-4 shadow-2xl max-w-[280px]"
          style={{
            top: rect.bottom + 12 + 200 > window.innerHeight ? rect.top - 120 : rect.bottom + 12,
            left: Math.min(Math.max(rect.left, 16), window.innerWidth - 296),
          }}
        >
          <p className="text-emerald-600 text-sm font-semibold mb-1">{TOUR_STEPS[step].title}</p>
          <p className="text-slate-600 text-sm mb-3">{TOUR_STEPS[step].text}</p>
          <div className="flex items-center justify-between">
            <div className="flex gap-1">
              {TOUR_STEPS.map((_, i) => (
                <div key={i} className={`w-2 h-2 rounded-full ${i <= step ? 'bg-emerald-500' : 'bg-slate-50'}`} />
              ))}
            </div>
            <div className="flex gap-2">
              <button onClick={onComplete} className="text-slate-500 hover:text-slate-700 text-xs transition-all">Skip</button>
              <button onClick={handleNext} className="cta text-xs font-semibold px-3 py-1.5 rounded-lg transition-all">
                {step === TOUR_STEPS.length - 1 ? 'Got it' : 'Next'}
              </button>
            </div>
          </div>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

// ============================================================
// Disputes List — main view
// ============================================================
function DisputesList({ onSelect, onNew }: { onSelect: (id: string) => void; onNew: () => void }) {
  const [disputes, setDisputes] = useState<Dispute[]>([]);
  const [loading, setLoading] = useState(true);
  const [showTour, setShowTour] = useState(false);
  const [summary, setSummary] = useState<DisputeSummary | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Hard-delete a dispute and remove it from the list. Used to clean
  // up duplicate rows the pre-idempotency from-email flow created on
  // every retry. Confirms first because cascade also drops the
  // correspondence thread and agent decision log.
  const handleDeleteDispute = async (id: string, providerName: string) => {
    if (!confirm(`Delete the dispute for ${providerName}? This removes the entire correspondence thread and cannot be undone.`)) {
      return;
    }
    setDeletingId(id);
    try {
      const res = await fetch(`/api/disputes/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        const raw = await res.text();
        let msg = `Failed to delete (${res.status})`;
        try { msg = (JSON.parse(raw) as { error?: string }).error || msg; } catch {}
        alert(msg);
        return;
      }
      setDisputes((prev) => prev.filter((d) => d.id !== id));
      // The KPI strip header (Active disputes, Being disputed £, Total
      // recovered) is rendered off `summary`, fetched once on mount.
      // Re-fetch after a delete so the "Being disputed" amount drops by
      // the deleted dispute's disputed_amount immediately — without this
      // the user sees the stale lifetime total even though the row is
      // gone from the list below.
      fetch('/api/disputes/summary')
        .then((r) => r.json())
        .then((data) => { if (!data.error) setSummary(data); })
        .catch(() => {});
    } catch (err) {
      alert(`Failed to delete: ${err instanceof Error ? err.message : 'unknown error'}`);
    } finally {
      setDeletingId(null);
    }
  };
  // Filter: 'active' (everything not archived) or 'archived' (the
  // bot-archived rows). Archived rows still exist in the table —
  // the bot's archive_dispute tool sets archived_at — they're
  // just hidden from the default view to keep the list focused
  // on what the user is actively working on.
  const [archivedFilter, setArchivedFilter] = useState<'active' | 'archived'>('active');

  useEffect(() => {
    fetch('/api/disputes')
      .then((r) => r.json())
      .then(setDisputes)
      .catch(console.error)
      .finally(() => setLoading(false));
    // Fetch summary stats
    fetch('/api/disputes/summary')
      .then((r) => r.json())
      .then((data) => { if (!data.error) setSummary(data); })
      .catch(() => {});
  }, []);

  // Check if user has seen the tour
  useEffect(() => {
    if (loading) return;
    if (localStorage.getItem('hasSeenComplaintsTooltip') === 'true') return;

    const checkTour = async () => {
      try {
        const res = await fetch('/api/profile');
        if (res.ok) {
          const profile = await res.json();
          if (!profile.has_seen_disputes_tour) {
            setShowTour(true);
          } else {
            localStorage.setItem('hasSeenComplaintsTooltip', 'true');
          }
        }
      } catch {}
    };
    checkTour();
  }, [loading]);

  const completeTour = async () => {
    setShowTour(false);
    localStorage.setItem('hasSeenComplaintsTooltip', 'true');
    try {
      await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ has_seen_disputes_tour: true }),
      });
    } catch {}
  };

  return (
    <div>
      {showTour && <GuidedTour onComplete={completeTour} />}

      {/* Variant A header + KPI strip — maps Disputes Centre design to real summary data. */}
      <div className="page-title-row">
        <div>
          <h1 className="page-title">Disputes Centre</h1>
          <p className="page-sub">
            {summary && (summary.total_open > 0 || summary.total_resolved > 0)
              ? <>
                  {summary.total_open} open · {summary.total_resolved} resolved ·{' '}
                  <strong style={{color:'var(--mint-deep)'}}>£{summary.total_recovered.toLocaleString('en-GB', { minimumFractionDigits: 0, maximumFractionDigits: 0 })} recovered</strong> so far.
                </>
              : <>Manage complaints, generate legal letters, and track your cases.</>}
          </p>
        </div>
        <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
          <button
            id="tour-new-btn"
            onClick={onNew}
            className="cta"
            style={{fontSize:12.5}}
          >
            <Plus className="h-3.5 w-3.5" /> New dispute
          </button>
        </div>
      </div>

      {summary && (summary.total_open > 0 || summary.total_resolved > 0) && (
        <div className="kpi-row c4" style={{marginBottom:16}}>
          <div className="kpi-card">
            <div className="k-label"><Scale className="h-3.5 w-3.5" /> Active disputes</div>
            <div className="k-val">{summary.total_open}</div>
            <div className="k-delta">Open cases · awaiting action or reply</div>
          </div>
          <div className="kpi-card">
            <div className="k-label"><CheckCircle className="h-3.5 w-3.5" /> Won &amp; settled</div>
            <div className="k-val">{summary.total_resolved}</div>
            <div className="k-delta">Full or partial wins</div>
          </div>
          <div className="kpi-card">
            <div className="k-label"><PoundSterling className="h-3.5 w-3.5" /> Being disputed</div>
            <div className="k-val amber">£{summary.total_disputed_amount.toLocaleString('en-GB', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}</div>
            <div className="k-delta">In-flight · sum across open cases</div>
          </div>
          <div className="kpi-card">
            <div className="k-label"><TrendingUp className="h-3.5 w-3.5" /> Total recovered</div>
            <div className="k-val green">£{summary.total_recovered.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
            <div className="k-delta">Lifetime · from resolved disputes</div>
          </div>
        </div>
      )}

      {/* How it works */}
      <div id="tour-how" className="bg-white border border-slate-200/50 rounded-xl p-5 mb-6">
        <p className="text-xs font-semibold text-emerald-600 uppercase tracking-wide mb-3">How it works</p>
        <div className="grid sm:grid-cols-3 gap-4">
          <div className="flex items-start gap-3">
            <span className="bg-emerald-500 text-slate-900 text-xs font-bold w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5">1</span>
            <p className="text-slate-600 text-sm">Tell us what happened — in plain English, no legal knowledge needed</p>
          </div>
          <div className="flex items-start gap-3">
            <span className="bg-emerald-500 text-slate-900 text-xs font-bold w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5">2</span>
            <p className="text-slate-600 text-sm">Our AI writes the perfect response citing the exact law that protects you</p>
          </div>
          <div className="flex items-start gap-3">
            <span className="bg-emerald-500 text-slate-900 text-xs font-bold w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5">3</span>
            <p className="text-slate-600 text-sm">Add their replies and we write even stronger follow-ups — every response builds your argument</p>
          </div>
        </div>
      </div>

      {/* Cancellation cross-sell — surfaced in the Disputes tool itself
          because this is where the ensuing reply thread lands. */}
      <div className="bg-emerald-500/5 border border-emerald-500/30 rounded-xl p-5 mb-6">
        <div className="flex items-start gap-4">
          <div className="bg-emerald-500/10 rounded-full p-2.5 shrink-0">
            <CheckCircle2 className="h-5 w-5 text-emerald-600" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-slate-900 font-semibold mb-1">Cancelling a subscription? Start it from your Subscriptions list</p>
            <p className="text-slate-600 text-sm mb-3">
              One tap drafts a cancellation letter with the right UK legal cites,
              pre-addresses it to the provider&apos;s cancellation team, and
              auto-tracks their reply here in Disputes — no chasing, no follow-ups.
            </p>
            <Link href="/dashboard/subscriptions" className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700 hover:text-emerald-800">
              Go to Subscriptions →
            </Link>
          </div>
        </div>
      </div>

      {/* Active / Archived filter — only render when we have any
          archived disputes to show, else the toggle is noise. */}
      {(() => {
        const archivedCount = disputes.filter((d) => !!d.archived_at).length;
        if (archivedCount === 0) return null;
        return (
          <div className="flex items-center gap-2 mb-4">
            <button
              onClick={() => setArchivedFilter('active')}
              className={`text-xs px-3 py-1.5 rounded-full font-medium transition-colors ${
                archivedFilter === 'active'
                  ? 'bg-emerald-500 text-slate-900'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              Active ({disputes.length - archivedCount})
            </button>
            <button
              onClick={() => setArchivedFilter('archived')}
              className={`text-xs px-3 py-1.5 rounded-full font-medium transition-colors ${
                archivedFilter === 'archived'
                  ? 'bg-emerald-500 text-slate-900'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              Archived ({archivedCount})
            </button>
          </div>
        );
      })()}

      {loading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="h-8 w-8 animate-spin text-emerald-600" />
        </div>
      ) : disputes.length === 0 ? (
        <div id="tour-list" className="card p-12 text-center">
          <FileText className="h-16 w-16 text-slate-600 mx-auto mb-4" />
          <p className="text-slate-600 mb-2">No disputes yet</p>
          <p className="text-slate-500 text-sm mb-2">Start your first dispute and we will write the perfect complaint letter</p>
          <p className="text-slate-500 text-xs mb-6 max-w-md mx-auto">
            Or cancel a subscription from your
            {' '}<Link href="/dashboard/subscriptions" className="text-emerald-700 hover:text-emerald-800 underline">Subscriptions list</Link>{' '}
            — the cancellation thread shows up here automatically when the provider replies.
          </p>
          <button
            onClick={onNew}
            className="inline-flex items-center gap-2 px-6 py-3 cta font-semibold rounded-lg transition-all"
          >
            <Plus className="h-4 w-4" /> Start a dispute
          </button>
        </div>
      ) : (
        <div id="tour-list" className="space-y-3">
          {disputes
            .filter((d) =>
              archivedFilter === 'archived' ? !!d.archived_at : !d.archived_at,
            )
            .map((d, idx) => {
            const statusConf = STATUS_CONFIG[d.status] || { label: d.status, className: 'bg-slate-100 text-slate-600' };
            const isDeleting = deletingId === d.id;
            return (
              // Switched from <button> to a div+role so the Delete
              // control inside can be its own <button> without nesting
              // (which would be invalid HTML and swallow click events
              // on a11y stacks).
              <div
                key={d.id}
                id={idx === 0 ? 'tour-card' : undefined}
                role="button"
                tabIndex={0}
                onClick={() => onSelect(d.id)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(d.id); } }}
                className={`w-full text-left card hover:border-emerald-500/30 transition-all cursor-pointer ${isDeleting ? 'opacity-50 pointer-events-none' : ''}`}
              >
                <div className="flex items-start justify-between">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      <h3 className="text-slate-900 font-semibold truncate">{d.provider_name}</h3>
                      {(d.unread_reply_count ?? 0) > 0 && (
                        <span className="inline-flex items-center gap-1 text-[10px] bg-brand-400/15 text-brand-400 border border-brand-400/25 px-2 py-0.5 rounded-full font-bold uppercase tracking-wide">
                          <span className="relative flex h-1.5 w-1.5">
                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-brand-400 opacity-75"></span>
                            <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-brand-400"></span>
                          </span>
                          New reply
                          {(d.unread_reply_count ?? 0) > 1 && ` · ${d.unread_reply_count}`}
                        </span>
                      )}
                    </div>
                    <p className="text-slate-600 text-sm truncate">{d.latest_snippet || d.issue_summary}</p>
                    <div className="flex items-center gap-3 mt-2 flex-wrap">
                      <span className="text-slate-500 text-xs">{ISSUE_TYPE_LABELS[d.issue_type] || d.issue_type}</span>
                      <span className="text-slate-600 text-xs flex items-center gap-1">
                        <Clock className="h-3 w-3" /> {timeAgo(d.last_activity)}
                      </span>
                      {d.message_count > 0 && (
                        <span className="text-slate-500 text-xs flex items-center gap-1">
                          <MessageSquare className="h-3 w-3" /> {d.message_count} {d.message_count === 1 ? 'message' : 'messages'}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 ml-4 flex-shrink-0">
                    {isResolved(d.status) && d.money_recovered > 0 ? (
                      <span className="text-green-400 font-semibold text-sm flex items-center gap-1">
                        <TrendingUp className="h-3.5 w-3.5" />
                        £{d.money_recovered.toFixed(2)}
                      </span>
                    ) : d.disputed_amount && d.disputed_amount > 0 ? (
                      <span className="text-amber-600 font-semibold">£{d.disputed_amount.toFixed(2)}</span>
                    ) : null}
                    <span className={`text-xs px-2.5 py-1 rounded-full font-medium ${statusConf.className}`}>
                      {statusConf.label}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); handleDeleteDispute(d.id, d.provider_name); }}
                      disabled={isDeleting}
                      title="Delete this dispute"
                      aria-label={`Delete dispute for ${d.provider_name}`}
                      className="p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ============================================================
// Main Page — routes between views
// ============================================================
function ComplaintsPageInner() {
  const searchParams = useSearchParams();
  const [view, setView] = useState<'list' | 'new' | 'detail'>('list');
  const [selectedDisputeId, setSelectedDisputeId] = useState<string | null>(null);
  // 'closed' = no chooser, 'open' = "from scratch / from email" picker shown,
  // 'email' = the EmailDisputeFinder modal active.
  const [newFlow, setNewFlow] = useState<'closed' | 'open' | 'email'>('closed');

  // If URL has ?new=1 or sessionStorage has pb_preview_letter, open the
  // chooser. URL parameters that include a company / type / alertId
  // (legacy direct entry from price-alert links) skip straight to the
  // existing scratch form so deep links keep working unchanged.
  // ?dispute=<uuid> deep-links straight to the detail view (used by
  // WhatsApp/Telegram Pocket Agent alerts). Validate UUID shape so we
  // don't crash on a bad query string.
  // ?resolve=<uuid> (outcome check-in nudges, cron/outcome-checkin)
  // does the same but also auto-opens the Resolve Dispute modal once
  // the dispute loads — see the effect in DisputeDetail.
  useEffect(() => {
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const disputeParam = searchParams.get('dispute');
    const resolveParam = searchParams.get('resolve');
    if (disputeParam && uuidRe.test(disputeParam)) {
      setSelectedDisputeId(disputeParam);
      setView('detail');
      return;
    }
    if (resolveParam && uuidRe.test(resolveParam)) {
      setSelectedDisputeId(resolveParam);
      setView('detail');
      return;
    }
    const hasDirectLink = searchParams.get('company') || searchParams.get('type') || searchParams.get('alertId') || searchParams.get('category');
    if (searchParams.get('new') === '1') {
      if (hasDirectLink) setView('new');
      else setNewFlow('open');
    } else if (typeof window !== 'undefined' && sessionStorage.getItem('pb_preview_letter')) {
      setView('new');
    }
  }, [searchParams]);

  if (view === 'new') {
    return (
      <NewDisputeForm
        onCreated={(id) => { setSelectedDisputeId(id); setView('detail'); }}
        onCancel={() => setView('list')}
      />
    );
  }

  if (view === 'detail' && selectedDisputeId) {
    return (
      <DisputeDetail
        disputeId={selectedDisputeId}
        onBack={() => { setView('list'); setSelectedDisputeId(null); }}
      />
    );
  }

  return (
    <>
      <DisputesList
        onSelect={(id) => { setSelectedDisputeId(id); setView('detail'); }}
        onNew={() => setNewFlow('open')}
      />
      {newFlow === 'open' && (
        <NewDisputeChooser
          onScratch={() => { setNewFlow('closed'); setView('new'); }}
          onFromEmail={() => setNewFlow('email')}
          onClose={() => setNewFlow('closed')}
        />
      )}
      {newFlow === 'email' && (
        <EmailDisputeFinder
          onClose={() => setNewFlow('closed')}
          onCreated={(id) => { setNewFlow('closed'); setSelectedDisputeId(id); setView('detail'); }}
        />
      )}
    </>
  );
}

function NewDisputeChooser({
  onScratch, onFromEmail, onClose,
}: { onScratch: () => void; onFromEmail: () => void; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl max-w-lg w-full p-6 max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-slate-900">Start a new dispute</h2>
          <button onClick={onClose} aria-label="Close" className="text-slate-500 hover:text-slate-900 inline-flex items-center justify-center h-11 w-11 shrink-0 rounded-lg hover:bg-slate-100 active:bg-slate-200 transition-colors">
            <X className="h-5 w-5" />
          </button>
        </div>
        <p className="text-sm text-slate-600 mb-5">How do you want to begin?</p>
        <div className="grid grid-cols-1 gap-3">
          <button
            onClick={onFromEmail}
            className="text-left p-4 rounded-xl border-2 border-emerald-200 bg-emerald-50 hover:border-emerald-400 transition-all"
          >
            <div className="flex items-center gap-2 mb-1">
              <span className="text-2xl">📨</span>
              <span className="font-semibold text-slate-900">From an email in my inbox</span>
              <span className="ml-auto text-[10px] uppercase tracking-wider text-emerald-700 bg-white px-1.5 py-0.5 rounded">New</span>
            </div>
            <p className="text-sm text-slate-700">
              Pick the email — bill, parking ticket, debt letter, anything — and we\'ll read it, ask what you want, and write a legally-grounded reply. We\'ll also watch the thread for the company\'s response.
            </p>
          </button>
          <button
            onClick={onScratch}
            className="text-left p-4 rounded-xl border-2 border-slate-200 hover:border-slate-400 transition-all"
          >
            <div className="flex items-center gap-2 mb-1">
              <span className="text-2xl">✍️</span>
              <span className="font-semibold text-slate-900">From scratch</span>
            </div>
            <p className="text-sm text-slate-600">
              Start with a blank form — type the company name, what happened, and what outcome you want.
            </p>
          </button>
        </div>
      </div>
    </div>
  );
}

export default function ComplaintsPage() {
  return (
    <Suspense>
      <ComplaintsPageInner />
    </Suspense>
  );
}
