'use client';


import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import UpgradePrompt from '@/components/UpgradePrompt';
import UpgradeTrigger from '@/components/UpgradeTrigger';
import PlanLimitsBanner from '@/components/PlanLimitsBanner';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import {
  CreditCard, FileText, Plus, CheckCircle, CalendarClock,
  Loader2, AlertTriangle, Clock, BadgePoundSterling, TrendingUp, Tag,
  Mail, ScanSearch, ChevronDown, ChevronUp,
} from 'lucide-react';
import { formatGBP } from '@/lib/format';
import { mentionsRetiredFeature } from '@/lib/retired-features';
import PriceIncreaseCard from '@/components/alerts/PriceIncreaseCard';
import SavingsHero from '@/components/dashboard/SavingsHero';
import ConnectionHub from '@/components/dashboard/ConnectionHub';
import { cleanMerchantName } from '@/lib/merchant-utils';
import { contractWindow, reviewOpportunity, type ScanOpportunity } from '@/components/dashboard/overview';
import { subscriptionTotals } from '@/lib/subscriptions/billing';
import DashboardLoading from './loading';
import { calculateTotalSavings, parseComparisonDeals, isPriceAlertValid, priceAlertAnnualImpact } from '@/lib/savings-utils';
import { disputeWinnabilityHook } from '@/lib/category-taxonomy';
import PendingDisputeLettersCard from '@/components/dashboard/PendingDisputeLettersCard';
import ScanWindowNotice, { type ScanWindowNoticeData } from '@/components/scanner/ScanWindowNotice';
import { isAtLeastPro, TIER_PRICE_GBP } from '@/lib/tier-rank';
import { normalizeTier, tierDisplayName } from '@/lib/tier-utils';

type PriceAlert = React.ComponentProps<typeof PriceIncreaseCard>['alert'] & {
  dispute_classification?: 'disputable' | 'track_only' | 'unknown';
  category?: string | null;
};

interface PendingTask {
  id: string;
  created_at: string;
  provider_name: string | null;
  type: string;
  title: string;
  description: string | null;
  disputed_amount: number | null;
  _groupCount: number;
  _groupTotal: number;
  _groupIds: string[];
}

type InboxFinding = ScanOpportunity & {
  type: string; title: string; description: string; suggestedAction: string;
};

interface ConversionWindow extends Window {
  AWIN?: { Tracking?: {
    Sale?: {
      amount: string; orderRef: string; parts: string; voucher: string;
      currency: string; channel: string; customerAcquisition: string;
    };
    saleSubmit?: () => void;
  } };
}

export default function DashboardPage() {
  const [loading, setLoading] = useState(true);
  const [partialData, setPartialData] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [dealsFailed, setDealsFailed] = useState(false);
  const [dismissing, setDismissing] = useState<string | null>(null);
  const [dealsLoading, setDealsLoading] = useState(true);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [subscriptionCount, setSubscriptionCount] = useState(0);
  const [monthlySpend, setMonthlySpend] = useState(0);
  const [complaintsGenerated, setComplaintsGenerated] = useState(0);
  const [expiringContracts, setExpiringContracts] = useState(0);
  const [userTier, setUserTier] = useState('free');
  // Effective tier mirrors `getEffectiveTier(userId)` server-side: stored
  // subscription_tier, with an active onboarding trial flipping the user
  // to 'pro' for the trial window. Used for the WhatsApp Pocket Agent
  // gate so trial Pros (who pass `canUseWhatsApp`) actually see the CTA.
  const [effectiveTier, setEffectiveTier] = useState('free');
  const [pendingTasks, setPendingTasks] = useState<PendingTask[]>([]);
  // Pocket Agent connection state — null until loaded so the card
  // doesn't flash. Card hides if either telegram or whatsapp is
  // already connected, otherwise shows two CTAs (WhatsApp Pro-only).
  const [pocketAgentConnected, setPocketAgentConnected] = useState<{ telegram: boolean; whatsapp: boolean } | null>(null);
  // Number of tasks the user has snoozed (snooze_until > now via the
  // bot's snooze_task tool). Surfaced as a small badge under the
  // Action items header so users know how many are hidden.
  const [snoozedTaskCount, setSnoozedTaskCount] = useState(0);
  const [taskFilter, setTaskFilter] = useState('all');
  const [trialDaysLeft, setTrialDaysLeft] = useState<number | null>(null);
  const [trialExpired, setTrialExpired] = useState(false);
  const [priceAlerts, setPriceAlerts] = useState<PriceAlert[]>([]);
  const [showAllTasks, setShowAllTasks] = useState(false);
  const [comparisonDeals, setComparisonDeals] = useState<Array<{ subscriptionName: string; currentPrice: number; dealProvider: string; dealPrice: number; annualSaving: number; dealUrl: string; category: string }>>([]);
  const [emailConnected, setEmailConnected] = useState(false);
  const [emailAddress, setEmailAddress] = useState<string | null>(null);
  const [emailLastScanned, setEmailLastScanned] = useState<string | null>(null);
  const [showAllFindings, setShowAllFindings] = useState(false);
  const [emailScanning, setEmailScanning] = useState(false);
  const [emailScanResults, setEmailScanResults] = useState<number | null>(null);
  const [emailOpportunities, setEmailOpportunities] = useState<InboxFinding[]>([]);
  // Inline completion banner for the Scan-now button. Founders reported
  // "spins and items don't update — is it working?" when the count was
  // unchanged (30 → 30). The spinner stopping is too quiet a signal.
  const [scanFeedback, setScanFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  // Depth transparency for capped (free-tier) scans. Null for paid tiers —
  // the API returns null and we render nothing. Deliberately NOT put on
  // the auto-dismiss timer that clears scanFeedback: the user should be
  // able to read it and act on it, not have it vanish under them.
  const [scanWindowNotice, setScanWindowNotice] = useState<ScanWindowNoticeData | null>(null);
  const scanFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [emailAccounts, setEmailAccounts] = useState<Array<{ id: string; email_address: string; provider_type: string }>>([]);
  const [connectionsCollapsed, setConnectionsCollapsed] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);

  // PRIMARY ACTION FILTER toggles — historically declared lower in the
  // component (after all the dealRows/primaryActions derived data) which
  // caused intermittent React error 310 "Rendered more hooks than during
  // the previous render". When any of the derived calculations between
  // line 200 and 700 threw on a particular data shape, the late
  // useStates didn't run, hook count diverged, React aborted hydration
  // and surfaced the global-error boundary.
  // Hooks must be declared at the TOP of the component, unconditionally.
  const [showAllActions, setShowAllActions] = useState(false);
  const [showTrackOnly, setShowTrackOnly] = useState(false);
  const supabase = createClient();
  const searchParams = useSearchParams();

  const potentialSavings = calculateTotalSavings(
    comparisonDeals,
    priceAlerts.filter(alert => alert.dispute_classification === 'disputable'),
  );

  useEffect(() => {
    if (!toast) return;
    const timeout = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(timeout);
  }, [toast]);

  const dismissOpportunity = async (finding: ScanOpportunity) => {
    if (dismissing) return;
    setDismissing(finding.id);
    try {
      const response = await fetch(
        finding.legacyTask ? '/api/tasks/dismiss' : `/api/email-scan-findings/${encodeURIComponent(finding.id)}/action`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(finding.legacyTask ? { taskId: finding.id } : { action: 'dismissed' }),
        },
      );
      if (!response.ok) throw new Error('Dismissal failed');
      setEmailOpportunities(prev => prev.filter(item => item.id !== finding.id));
      setEmailScanResults(prev => prev === null ? null : Math.max(0, prev - 1));
      if (finding.legacyTask) {
        setPendingTasks(prev => prev.flatMap(task => {
          if (!task._groupIds?.includes(finding.id)) return [task];
          const remaining = task._groupIds.filter((id: string) => id !== finding.id);
          return remaining.length ? [{ ...task, id: remaining[0], _groupIds: remaining, _groupCount: remaining.length }] : [];
        }));
      }
    } catch {
      setToast({ message: 'Couldn’t dismiss this finding. Try again.', type: 'error' });
    } finally {
      setDismissing(null);
    }
  };

  const updatePriceAlert = async (id: string, status: 'dismissed' | 'actioned') => {
    try {
      const response = await fetch('/api/price-alerts', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, status }),
      });
      if (!response.ok) throw new Error('Update failed');
      setPriceAlerts(prev => prev.filter(alert => alert.id !== id));
    } catch {
      setToast({ message: 'Couldn’t update this alert. Try again.', type: 'error' });
    }
  };

  // Meta Pixel + Awin tracking for free signups
  // Clear the email-scan auto-dismiss timer on unmount so we don't try
  // to setState after the component has gone.
  useEffect(() => {
    return () => {
      if (scanFeedbackTimerRef.current) {
        clearTimeout(scanFeedbackTimerRef.current);
        scanFeedbackTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (searchParams.get('signup') === '1') {
      // Meta Pixel Lead event
      if (typeof window.fbq === 'function') {
        window.fbq('track', 'Lead');
      }
      const ref = sessionStorage.getItem('awin_ref') || '';
      const awc = sessionStorage.getItem('awin_awc') || '';
      sessionStorage.removeItem('awin_ref');
      sessionStorage.removeItem('awin_awc');
      if (!ref) return;

      let fired = false;
      let attempts = 0;
      const fire = () => {
        if (fired) return;
        fired = true;
        const w: ConversionWindow = window;
        w.AWIN = w.AWIN || {};
        w.AWIN.Tracking = w.AWIN.Tracking || {};
        w.AWIN.Tracking.Sale = {
          amount: '1', orderRef: ref, parts: 'LEAD:1',
          voucher: '', currency: 'GBP', channel: 'aw', customerAcquisition: 'NEW',
        };
        if (typeof w.AWIN?.Tracking?.saleSubmit === 'function') {
          w.AWIN.Tracking.saleSubmit();
        } else {
          const pixel = new window.Image(0, 0);
          pixel.src = `https://www.awin1.com/sread.img?tt=ns&tv=2&merchant=125502&amount=1&cr=GBP&ref=${encodeURIComponent(ref)}&parts=LEAD:1&vc=&ch=aw&customeracquisition=NEW${awc ? `&cks=${encodeURIComponent(awc)}` : ''}`;
        }
      };
      const poll = () => {
        const w: ConversionWindow = window;
        if (typeof w.AWIN?.Tracking?.saleSubmit === 'function' || attempts >= 40) { fire(); }
        else { attempts++; setTimeout(poll, 250); }
      };
      poll();
    }
  }, [searchParams]);

  // Sync subscription after Stripe checkout + Awin/Meta conversion tracking
  useEffect(() => {
    if (searchParams.get('success') === 'true' || searchParams.get('upgraded')) {
      // Recall transaction data stored before Stripe redirect
      const savedCheckout = (() => {
        try {
          const raw = sessionStorage.getItem('awin_checkout');
          if (raw) {
            sessionStorage.removeItem('awin_checkout');
            return JSON.parse(raw);
          }
        } catch {}
        return null;
      })();

      fetch('/api/stripe/sync', { method: 'POST' })
        .then(r => r.json())
        .then(data => {
          if (data.synced && data.tier && data.tier !== 'free') {
            // tierDisplayName, not manual capitalisation — that produced
            // "Dispute_pro" for the tiers added above Pro.
            setSyncMessage(`Welcome to Paybacker ${tierDisplayName(data.tier)}!`);
            setTimeout(() => setSyncMessage(null), 5000);

            // Use subscription ID from sync to match S2S tracking ref exactly
            const tier = data.tier;
            // Price comes from TIER_PRICE_GBP so the Awin/Meta conversion value
            // can't drift from the real charge when a tier is added or repriced.
            const amount = (TIER_PRICE_GBP[normalizeTier(tier)]?.monthly ?? 4.99).toFixed(2);
            // Commission groups must match the ones the Stripe webhook reports.
            const commGroup =
              tier === 'household' ? 'HOUSEHOLD'
              : tier === 'pro' ? 'PRO'
              : 'ESSENTIAL';
            const orderRef = data.subscriptionId ? `sub-${data.subscriptionId}` : (savedCheckout?.orderRef || `conversion-${tier}-${Date.now()}`);

            // Meta Pixel Purchase event
            if (typeof window.fbq === 'function') {
              window.fbq('track', 'Purchase', {
                value: parseFloat(amount),
                currency: 'GBP',
              });
            }

            // Push to dataLayer for GTM/Awin
            const w: ConversionWindow = window;
            w.dataLayer = w.dataLayer || [];
            w.dataLayer.push({ event: 'OrderReference', value: orderRef });
            w.dataLayer.push({ event: 'TotalOrderValue', value: amount });
            w.dataLayer.push({ event: 'CommissionGroup', value: commGroup });

            // Awin conversion tracking (client-side via mastertag)
            w.AWIN = w.AWIN || {};
            w.AWIN.Tracking = w.AWIN.Tracking || {};
            w.AWIN.Tracking.Sale = {
              amount,
              orderRef,
              parts: `${commGroup}:${amount}`,
              voucher: '',
              currency: 'GBP',
              channel: 'aw',
              customerAcquisition: 'NEW',
            };
            if (typeof w.AWIN?.Tracking?.saleSubmit === 'function') {
              w.AWIN.Tracking.saleSubmit();
            } else {
              // Fallback image pixel if mastertag hasn't loaded
              const pixel = new window.Image(0, 0);
              pixel.src = `https://www.awin1.com/sread.img?tt=ns&tv=2&merchant=125502&amount=${amount}&cr=GBP&ref=${encodeURIComponent(orderRef)}&parts=${commGroup}:${amount}&vc=&ch=aw&customeracquisition=NEW`;
            }
          }
        })
        .catch(() => {});
    }
  }, [searchParams]);

  useEffect(() => {
    const fetchData = async () => {
      // Start deals loading in parallel immediately (non-blocking).
      // The IIFE result is intentionally not awaited — UI updates happen
      // via the setComparison*/setDealsLoading calls inside the closure.
      void (async () => {
        try {
          const compRes = await fetch('/api/subscriptions/compare?all=1', { method: 'GET' });
          if (!compRes.ok) setDealsFailed(true);
          else {
            const compData = await compRes.json();
            const { saving: filteredSaving, count: filteredCount, deals: dealsList } = parseComparisonDeals(compData);
            const compared = compData.subscriptionsCompared || 0;
            // Throttle the POST refresh — it re-runs comparison-engine
            // (external API calls) and is the slow step on dashboard load.
            // No eligible subscriptions means there is nothing to compare.
            const REFRESH_COOLDOWN_MS = 6 * 60 * 60 * 1000;
            // Scope the cooldown key to the current user — Codex P2 #313:
            // shared devices (family laptop, internet cafe) shouldn't
            // inherit a previous user's "we just refreshed" timer and
            // skip the new user's first-load fetch.
            const { data: { user: userForKey } } = await supabase.auth.getUser();
            const cooldownKey = `pb_compare_last_refresh_${userForKey?.id ?? 'anon'}`;
            let lastRefreshAt = 0;
            try { lastRefreshAt = Number(localStorage.getItem(cooldownKey) || '0'); } catch { /* private mode */ }
            const cooldownActive = Date.now() - lastRefreshAt < REFRESH_COOLDOWN_MS;
            const shouldRefresh = compared > 0 && !cooldownActive && (
              filteredCount < compared * 0.5 || (compared > 20 && filteredSaving < 500)
            );
            setComparisonDeals(dealsList);
            if (shouldRefresh) {
              const response = await fetch('/api/subscriptions/compare', { method: 'POST' });
              if (response.ok) {
                const { deals } = parseComparisonDeals(await response.json());
                try { localStorage.setItem(cooldownKey, String(Date.now())); } catch { /* private mode */ }
                setComparisonDeals(deals);
              } else {
                setDealsFailed(true);
              }
            }
          }
        } catch { setDealsFailed(true); }
        finally { setDealsLoading(false); }
      })();

      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) { setLoadFailed(true); return; }

        const { start, end } = contractWindow();
        const [
          profile, subs, disputes, userTasks, email, findings,
          contracts, alerts,
        ] = await Promise.all([
          supabase.from('profiles').select('subscription_tier, total_money_recovered, founding_member, founding_member_expires, subscription_status, stripe_subscription_id, trial_ends_at, trial_converted_at, trial_expired_at').eq('id', user.id).maybeSingle(),
          supabase.from('subscriptions').select('provider_name, amount, billing_cycle, contract_end_date, category, category_normalized, provider_type, status, detection_status, archived_at, dismissed_at')
            .eq('user_id', user.id).eq('status', 'active').is('dismissed_at', null),
          supabase.from('disputes').select('id', { count: 'exact', head: true })
            .eq('user_id', user.id).neq('status', 'dismissed'),
          supabase.from('tasks').select('id, title, description, type, provider_name, disputed_amount, status, created_at, priority, snooze_until')
            .eq('user_id', user.id).eq('status', 'pending_review')
            .order('created_at', { ascending: false }).limit(50),
          supabase.from('email_connections').select('id, email_address, provider_type, status, last_scanned_at')
            .eq('user_id', user.id).eq('status', 'active'),
          supabase.from('email_scan_findings').select('*').eq('user_id', user.id)
            .neq('finding_type', 'bank_gap').in('status', ['new', 'pending']).order('created_at', { ascending: false }).limit(30),
          supabase.from('contract_extractions').select('id', { count: 'exact', head: true })
            .eq('user_id', user.id).gte('contract_end_date', start).lte('contract_end_date', end),
          fetch('/api/price-alerts').then(async response => {
            if (!response.ok) throw new Error('Price alerts unavailable');
            const { alerts } = await response.json();
            return { data: alerts, error: false };
          }).catch(() => ({ data: [], error: true })),
        ]);
        // Supabase reports failed reads in the response, not as rejections.
        // Avoid presenting missing subscriptions or disputes as genuine zeroes.
        if (profile.error || subs.error || disputes.error) {
          setLoadFailed(true);
          return;
        }
        if (userTasks.error || email.error || findings.error || contracts.error || alerts.error) {
          setPartialData(true);
        }

        const storedTier = profile.data?.subscription_tier || 'free';
        setUserTier(storedTier);
        // Mirror `getEffectiveTier` (src/lib/plan-limits.ts): an active
        // onboarding trial promotes the user to 'pro' for the trial
        // window. The WhatsApp CTA gate below honours `canUseWhatsApp`,
        // which checks the effective tier — without this, trial Pros
        // pass the server-side `/api/whatsapp/opt-in` check but never
        // see the CTA on the dashboard.
        const onboardingTrialActive = !!profile.data?.trial_ends_at
          && new Date(profile.data.trial_ends_at) > new Date()
          && !profile.data?.trial_converted_at
          && !profile.data?.trial_expired_at;
        setEffectiveTier(onboardingTrialActive ? 'pro' : storedTier);

        // Check email connection (Gmail or IMAP)
        const emailConns = email.data;
        if (emailConns && emailConns.length > 0) {
          setEmailConnected(true);
          setEmailAddress(emailConns[0].email_address);
          setEmailLastScanned(emailConns[0].last_scanned_at);
          setEmailAccounts(emailConns.map(e => ({ id: e.id, email_address: e.email_address, provider_type: e.provider_type })));
        } else {
          // Also check gmail_tokens table as fallback
          const { data: gmailToken } = await supabase
            .from('gmail_tokens')
            .select('id, email')
            .eq('user_id', user.id)
            .limit(1)
            .maybeSingle();
          if (gmailToken) {
            setEmailConnected(true);
            setEmailAddress(gmailToken.email);
          }
        }

        // Pocket Agent connection state — fetched from a privileged
        // server route. The browser Supabase client can't read
        // telegram_sessions / whatsapp_sessions directly under RLS,
        // so we delegate the lookup to /api/pocket-agent/connection-status
        // which verifies the user server-side and uses the service-role
        // client. Mirrors the active-session predicates in
        // src/lib/pocket-agent/dispatch.ts.
        void fetch('/api/pocket-agent/connection-status', { cache: 'no-store' })
          .then(response => response.ok ? response.json() : null)
          .then(data => {
            if (data) setPocketAgentConnected({ telegram: Boolean(data.telegram), whatsapp: Boolean(data.whatsapp) });
          })
          .catch(() => { /* Connection unknown, keep the optional prompt hidden. */ });

        const scanFindings = findings.data;
        if (scanFindings && scanFindings.length > 0) {
          const mapped = scanFindings.map((f) => {
            const meta = f.metadata || {};
            return {
              id: f.id,
              type: f.finding_type || meta.type || 'opportunity',
              category: meta.category || 'other',
              title: f.title || meta.title || 'Opportunity',
              description: f.description || meta.description || '',
              amount: f.amount || meta.amount || 0,
              confidence: f.confidence || meta.confidence || 60,
              provider: f.provider || meta.provider || 'Unknown',
              suggestedAction: meta.suggestedAction || 'track',
              paymentFrequency: f.payment_frequency || meta.paymentFrequency || null,
              contractEndDate: f.contract_end_date || meta.contractEndDate || null,
              paymentAmount: f.amount || meta.paymentAmount || null,
              status: f.status,
            };
          });
          setEmailOpportunities(mapped);
          setEmailScanResults(mapped.length);
        } else {
          // Fallback: try legacy tasks table for older scan results
          const { data: savedOpps } = await supabase
            .from('tasks')
            .select('id, title, description, type, provider_name, status, priority, created_at')
            .eq('user_id', user.id)
            .eq('type', 'opportunity')
            .in('status', ['pending_review', 'suggested'])
            .order('created_at', { ascending: false })
            .limit(30);
          if (savedOpps && savedOpps.length > 0) {
            const mapped = savedOpps.filter(t => !mentionsRetiredFeature([t.title, t.description].join(' '))).map((t) => {
              const parsed = (() => { try { return JSON.parse(t.description || '{}'); } catch { return {}; } })();
              return {
                id: t.id,
                legacyTask: true,
                type: parsed.type || 'opportunity',
                category: parsed.category || 'other',
                title: t.title || parsed.title || 'Opportunity',
                description: parsed.description || t.description || '',
                amount: parsed.amount || 0,
                confidence: parsed.confidence || 60,
                provider: t.provider_name || parsed.provider || 'Unknown',
                suggestedAction: parsed.suggestedAction || 'track',
                paymentFrequency: parsed.paymentFrequency || null,
                status: t.status,
              };
            });
            setEmailOpportunities(mapped);
            setEmailScanResults(mapped.length);
            // These rows come from the `tasks` table — some will overlap
            // with `pendingTasks` (also from `tasks`). `combinedActions`
            // dedupes by id below so they're not double-counted.
          }
        }

        // Check trial status
        if (profile.data?.founding_member && profile.data?.founding_member_expires && !profile.data?.stripe_subscription_id) {
          const expiresAt = new Date(profile.data.founding_member_expires);
          const daysLeft = Math.ceil((expiresAt.getTime() - Date.now()) / (24 * 60 * 60 * 1000));
          if (daysLeft > 0) {
            setTrialDaysLeft(daysLeft);
          } else {
            setTrialExpired(true);
          }
        }
        setComplaintsGenerated(disputes.count ?? 0);
        // Also drop tasks that are snoozed (snooze_until > now) — bot
        // sets this via snooze_task; they reappear automatically once
        // the date passes. Surface the count separately so the user
        // knows how many are hidden.
        const nowMs = Date.now();
        const allRaw = (userTasks.data || []).filter((t) =>
          !((t.provider_name || '').toLowerCase().includes('paybacker')) && !mentionsRetiredFeature([t.title, t.description].join(' '))
        );
        const snoozedCount = allRaw.filter((t) =>
          t.snooze_until && new Date(t.snooze_until).getTime() > nowMs
        ).length;
        setSnoozedTaskCount(snoozedCount);
        const cleanTasks = allRaw.filter((t) =>
          !t.snooze_until || new Date(t.snooze_until).getTime() <= nowMs
        );
        const taskGroups = new Map<string, PendingTask>();
        for (const t of cleanTasks) {
          const key = `${(t.provider_name || '').toLowerCase()}::${(t.type || '').toLowerCase()}`;
          const cur = taskGroups.get(key);
          if (!cur) {
            taskGroups.set(key, { ...t, _groupIds: [t.id], _groupCount: 1, _groupTotal: Number(t.disputed_amount) || 0 });
          } else {
            cur._groupIds.push(t.id);
            cur._groupCount += 1;
            cur._groupTotal += Number(t.disputed_amount) || 0;
          }
        }
        setPendingTasks(Array.from(taskGroups.values()).sort((a, b) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
        ));

        const summary = subscriptionTotals(subs.data);
        setSubscriptionCount(summary.subscriptions_count);
        setMonthlySpend(summary.subscriptions_monthly);

        const expiringSubs = subs.data.filter(row => !row.archived_at && row.detection_status !== 'dismissed_by_system'
          && row.contract_end_date >= start && row.contract_end_date <= end);
        setExpiringContracts(expiringSubs.length + (contracts.count ?? 0));
        setPriceAlerts(alerts.data ?? []);
      } catch {
        setLoadFailed(true);
        return;
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [supabase]);

  // Provider-aware scan dispatch — Gmail, Outlook and IMAP each have
  // their own scan endpoint. Scan ALL the user's active connections
  // in parallel rather than only the first one, then refresh state
  // from the canonical sources (email_scan_findings + last_scanned_at)
  // so the UI reflects what actually changed regardless of which
  // endpoint succeeded or whether new findings were produced.
  const handleEmailScan = async () => {
    setEmailScanning(true);
    // Clear any in-flight banner from a previous scan so the new run
    // doesn't auto-dismiss prematurely.
    if (scanFeedbackTimerRef.current) {
      clearTimeout(scanFeedbackTimerRef.current);
      scanFeedbackTimerRef.current = null;
    }
    setScanFeedback(null);
    setScanWindowNotice(null);
    const priorCount = emailOpportunities.length;
    try {
      const { data: { user: authUser } } = await supabase.auth.getUser();
      if (!authUser) return;

      // Pick the right scan endpoint per connection. Gmail = google
      // OAuth, Outlook = microsoft OAuth, anything else (Yahoo / iCloud
      // / BT / Sky etc.) goes through the IMAP scanner.
      const endpointFor = (providerType: string | null) => {
        const p = (providerType || '').toLowerCase();
        if (p === 'google' || p === 'gmail') return '/api/gmail/scan';
        if (p === 'outlook' || p === 'microsoft') return '/api/outlook/scan';
        return '/api/email/scan';
      };

      const targets = emailAccounts.length > 0
        ? emailAccounts.map((a) => ({ id: a.id, endpoint: endpointFor(a.provider_type) }))
        : [{ id: null, endpoint: '/api/gmail/scan' }]; // legacy gmail_tokens fallback

      // Dedupe — multiple accounts on the same provider don't need to
      // hit the same endpoint twice (the endpoints loop over all the
      // user's connections of their type internally).
      const seen = new Set<string>();
      const dedupedTargets = targets.filter(({ endpoint }) =>
        seen.has(endpoint) ? false : (seen.add(endpoint), true)
      );
      const calls = dedupedTargets.map(({ endpoint }) =>
        fetch(endpoint, { method: 'POST' }).catch(() => null)
      );

      // Track per-call success so we can distinguish "scan ran clean,
      // 0 findings" from "every endpoint blew up (revoked OAuth → 401/
      // 500)". Without this, the success banner fires even when nothing
      // actually scanned — Codex P1.
      const results = await Promise.all(calls);
      const okCount = results.filter((r): r is Response => !!r && r.ok).length;

      // Read the scan bodies. Historically this handler discarded them
      // entirely and re-hydrated from Supabase, which is still how the
      // opportunity list is built — but the depth notice only exists in
      // the response, so we parse for that. `scanWindowNotice` is null on
      // paid tiers, so this is a no-op for anyone who is paying.
      const scanBodies: Array<{ scanWindowNotice?: ScanWindowNoticeData } | null> = await Promise.all(
        results.map((r) => (r && r.ok ? r.json().catch(() => null) : Promise.resolve(null)))
      );
      const cappedNotice = scanBodies
        .map((b) => b?.scanWindowNotice)
        .find((n) => n && typeof n.headline === 'string') as ScanWindowNoticeData | undefined;

      // Always refresh state from the canonical tables, regardless of
      // per-endpoint success. Fixes the "scan-now button doesn't seem
      // to update" report — previously a same-result scan left the UI
      // showing stale opportunity counts.
      //
      // We run a separate count-only query alongside the capped list so
      // the delta math reflects the TRUE total count, not the displayed
      // (limited to 30) list length. Without this, a user going from 30
      // → 31 actual findings would see "no new findings (30 total)"
      // because mapped.length saturates at the cap — Codex P2 round 2.
      // Refetch tasks alongside the findings so the "Action items"
      // count reflects new pending_review rows that the scan just
      // inserted. Without this the count stays frozen at the initial
      // load value even though the user can see "386 new findings".
      const [
        { data: scanFindings },
        { count: trueTotal },
        { data: refreshedConns },
        { data: refreshedTasks },
      ] = await Promise.all([
        supabase
          .from('email_scan_findings')
          .select('*')
          .eq('user_id', authUser.id)
          .neq('finding_type', 'bank_gap').in('status', ['new', 'pending'])
          .order('created_at', { ascending: false })
          .limit(30),
        supabase
          .from('email_scan_findings')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', authUser.id)
          .neq('finding_type', 'bank_gap').in('status', ['new', 'pending']),
        supabase
          .from('email_connections')
          .select('id, email_address, provider_type, last_scanned_at')
          .eq('user_id', authUser.id)
          .eq('status', 'active'),
        supabase
          .from('tasks')
          .select('id, title, description, type, provider_name, disputed_amount, status, created_at, priority, snooze_until')
          .eq('user_id', authUser.id)
          .eq('status', 'pending_review')
          .order('created_at', { ascending: false })
          .limit(50),
      ]);

      const mapped = (scanFindings ?? []).map((f) => {
        const meta = f.metadata || {};
        return {
          id: f.id,
          type: f.finding_type || meta.type || 'opportunity',
          category: meta.category || 'other',
          title: f.title || meta.title || 'Opportunity',
          description: f.description || meta.description || '',
          amount: f.amount || meta.amount || 0,
          confidence: f.confidence || meta.confidence || 60,
          provider: f.provider || meta.provider || 'Unknown',
          suggestedAction: meta.suggestedAction || 'track',
          paymentFrequency: f.payment_frequency || meta.paymentFrequency || null,
          contractEndDate: f.contract_end_date || meta.contractEndDate || null,
          paymentAmount: f.amount || meta.paymentAmount || null,
          status: f.status,
        };
      });
      setEmailOpportunities(mapped);
      setEmailScanResults(mapped.length);

      // Mirror the initial-load task grouping (lines 478-503) so the
      // "Action items" count picks up newly inserted pending_review
      // rows from the scan. Same paybacker-self-filter, same snooze
      // filter, same provider+type grouping.
      if (refreshedTasks) {
        const nowMs = Date.now();
        const allRaw = refreshedTasks.filter((t) =>
          !((t.provider_name || '').toLowerCase().includes('paybacker')) && !mentionsRetiredFeature([t.title, t.description].join(' '))
        );
        const snoozedCount = allRaw.filter((t) =>
          t.snooze_until && new Date(t.snooze_until).getTime() > nowMs
        ).length;
        setSnoozedTaskCount(snoozedCount);
        const cleanTasks = allRaw.filter((t) =>
          !t.snooze_until || new Date(t.snooze_until).getTime() <= nowMs
        );
        const taskGroups = new Map<string, PendingTask>();
        for (const t of cleanTasks) {
          const key = `${(t.provider_name || '').toLowerCase()}::${(t.type || '').toLowerCase()}`;
          const cur = taskGroups.get(key);
          if (!cur) {
            taskGroups.set(key, { ...t, _groupIds: [t.id], _groupCount: 1, _groupTotal: Number(t.disputed_amount) || 0 });
          } else {
            cur._groupIds.push(t.id);
            cur._groupCount += 1;
            cur._groupTotal += Number(t.disputed_amount) || 0;
          }
        }
        setPendingTasks(Array.from(taskGroups.values()).sort((a, b) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
        ));
      }

      // Visible completion signal — addresses "spins and items don't
      // update — is it working?". A same-count scan (30 → 30) used to
      // leave the user without any signal at all.
      //
      // BUT: if every scan call failed (e.g. revoked OAuth → 401/500
      // across all endpoints), we must NOT show "scan complete" — that
      // misleads the user into thinking their inbox is clean when in
      // reality nothing scanned. Codex P1.
      if (dedupedTargets.length > 0 && okCount === 0) {
        setScanFeedback({
          kind: 'error',
          message: 'Scan failed — please re-link your email or try again.',
        });
      } else {
        // Use the uncapped trueTotal (count: 'exact', head: true) for
        // delta math — mapped.length saturates at the .limit(30) cap so
        // a user going from 30 → 31 actual findings would otherwise see
        // "no new findings (30 total)". Codex P2 round 2.
        const total = trueTotal ?? mapped.length;
        const delta = total - priorCount;
        let message: string;
        if (total === 0) {
          message = 'Scan complete · 0 findings — your inbox looks clean';
        } else if (delta > 0) {
          message = `Scan complete · ${delta} new finding${delta === 1 ? '' : 's'} (${total} total)`;
        } else {
          message = `Scan complete · no new findings (${total} total)`;
        }
        setScanFeedback({ kind: 'success', message });

        // Depth notice for capped scans. The API builds the headline
        // against its own per-endpoint count; on this surface we restate
        // it using the same delta the success banner just quoted, so the
        // two never contradict each other in front of the user.
        if (cappedNotice) {
          const n = Math.max(0, delta);
          const foundPhrase = n === 1 ? 'found 1 opportunity' : `found ${n} opportunities`;
          setScanWindowNotice({
            ...cappedNotice,
            headline: `Scanned the last ${cappedNotice.scannedLabel} and ${foundPhrase}.`,
          });
        }
      }

      if (refreshedConns && refreshedConns.length > 0) {
        // Pick the most-recently-scanned timestamp so the UI shows the
        // freshest signal across all active accounts.
        const latest = refreshedConns
          .map((c) => c.last_scanned_at)
          .filter((s): s is string => !!s)
          .sort()
          .at(-1) ?? null;
        setEmailLastScanned(latest);
      }
    } catch {
      // Surface the failure instead of swallowing it silently — the
      // founder reported the spinner stopping with no feedback when a
      // scan threw, leaving "is it working?" unanswered.
      setScanFeedback({ kind: 'error', message: 'Scan failed — please try again.' });
    } finally {
      setEmailScanning(false);
      // Auto-clear after 6s so the banner doesn't linger; cleared
      // on unmount or new scan via the ref above.
      scanFeedbackTimerRef.current = setTimeout(() => {
        setScanFeedback(null);
        scanFeedbackTimerRef.current = null;
      }, 6000);
    }
  };



  if (loading) return <DashboardLoading />;
  if (loadFailed) {
    return (
      <section className="dash-state" role="alert">
        <AlertTriangle aria-hidden="true" size={28} />
        <h2>We couldn’t load your overview</h2>
        <p>Check your connection and try again to see your latest figures.</p>
        <button type="button" className="cta" onClick={() => window.location.reload()}>Try again</button>
      </section>
    );
  }

  // ─── Derived: build Action Centre rows from real data ──────────────────
  // Maps price-increase alerts + comparison deals into a single, sorted feed
  // that matches the visual grammar of Variant A's Action Centre card.
  type ActionRow = {
    key: string;
    title: string;
    meta: string;
    tileBg: string;
    tileFg: string;
    icon: React.ReactNode;
    pillClass: 'red' | 'grn' | 'amb' | 'blu';
    pillText: string;
    amountClass: 'pos' | 'neg';
    amountLabel: string;
    impact: number;
    ctaHref: string;
    ctaLabel: string;
  };

  // Price alerts split into THREE classes by the canonical taxonomy
  // (see classifyDispute() / dispute_classification column). The Action
  // Centre renders each in its own visual section so users don't see
  // "Start dispute" buttons on bills they can't actually dispute (council
  // tax, HMRC, loan rate changes, etc).
  const buildDisputeRow = (a: typeof priceAlerts[number]): ActionRow & { classification: 'disputable' | 'track_only' | 'unknown'; hook: string | null } => {
    const impact = priceAlertAnnualImpact(a);
    const merchant = cleanMerchantName(a.merchant_name || 'Provider');
    const pct = (Number(a.increase_pct) || 0).toFixed(1);
    const classification = a.dispute_classification || 'unknown';
    const hook = disputeWinnabilityHook(a.category);
    return {
      key: `price-${a.id}`,
      title: `${merchant} price rise +${pct}%`,
      meta: `£${Number(a.old_amount).toFixed(2)} → £${Number(a.new_amount).toFixed(2)}`,
      tileBg: classification === 'disputable' ? 'var(--rose-wash)' : 'var(--bg-2, #F5F5F4)',
      tileFg: classification === 'disputable' ? 'var(--rose-deep)' : 'var(--text-3)',
      icon: <TrendingUp className="h-5 w-5" />,
      pillClass: classification === 'disputable' ? ('red' as const) : ('amb' as const),
      pillText: classification === 'disputable' ? 'Dispute' : classification === 'track_only' ? 'Track only' : 'Worth a look',
      amountClass: 'neg' as const,
      amountLabel: `+${formatGBP(impact)}/yr cost`,
      impact,
      ctaHref: classification === 'disputable'
        ? `/dashboard/disputes?company=${encodeURIComponent(merchant)}&issue=${encodeURIComponent(`price increase from £${Number(a.old_amount).toFixed(2)} to £${Number(a.new_amount).toFixed(2)}`)}&amount=${impact}&alertId=${a.id}&new=1`
        : '/dashboard/documents',
      ctaLabel: classification === 'disputable' ? 'Start dispute' : 'View documents',
      classification,
      hook,
    };
  };

  const allDisputes = priceAlerts.filter(isPriceAlertValid).map(buildDisputeRow);
  const disputableRows = allDisputes.filter(d => d.classification === 'disputable');
  const trackOnlyRows = allDisputes.filter(d => d.classification === 'track_only');
  const unknownDisputeRows = allDisputes.filter(d => d.classification === 'unknown');

  // Backwards compat for downstream KPI rows that read disputeRows
  const disputeRows = disputableRows;

  // Deals — money saved by switching. Dedupe by merchant first so a
  // user with 3 OneStream subscriptions (one per property) doesn't
  // see 3 identical "OneStream — switch to Sky" rows. Sum the
  // savings across the merchant's matched subs so the headline £
  // is the actual money on the table from that merchant.
  //
  // Stable sort by annualSaving with subscriptionName tiebreaker so
  // the headline £-figure doesn't flicker between renders when
  // multiple deals tie in savings.
  const collapsedDealsByMerchant = (() => {
    const map = new Map<string, { sub: string; provider: string; current: number; alt: number; saving: number; count: number }>();
    for (const d of comparisonDeals) {
      const key = (cleanMerchantName(d.subscriptionName) || d.subscriptionName || '').toLowerCase();
      const cur = map.get(key) ?? {
        sub: cleanMerchantName(d.subscriptionName) || d.subscriptionName,
        provider: d.dealProvider,
        current: d.currentPrice || 0,
        alt: d.dealPrice || 0,
        saving: 0,
        count: 0,
      };
      cur.saving += d.annualSaving || 0;
      cur.count += 1;
      map.set(key, cur);
    }
    return Array.from(map.values()).sort(
      (a, b) => b.saving - a.saving || a.sub.localeCompare(b.sub),
    );
  })();
  const dealRows: ActionRow[] = collapsedDealsByMerchant.map((d, i) => ({
    key: `deal-${i}-${d.sub}`,
    title: d.count > 1
      ? `${d.sub} (×${d.count}) — ${d.provider} is cheaper`
      : `${d.sub} — ${d.provider} is cheaper`,
    meta: d.count > 1
      ? `${d.count} subs · combined saving across all`
      : `Current £${d.current.toFixed(2)} · Best alt £${d.alt.toFixed(2)}`,
    tileBg: 'var(--mint-wash)',
    tileFg: 'var(--mint-deep)',
    icon: <Tag className="h-5 w-5" />,
    pillClass: 'grn' as const,
    pillText: 'Save',
    amountClass: 'pos' as const,
    amountLabel: `–${formatGBP(d.saving)}/yr`,
    impact: d.saving,
    ctaHref: '/dashboard/deals',
    ctaLabel: 'Compare',
  }));

  // The PRIMARY action list: disputable price rises + cheaper-deal switches.
  // These are the things the user can act on right now with high confidence.
  const primaryActions: ActionRow[] = [...disputableRows, ...dealRows].sort(
    (a, b) => b.impact - a.impact,
  );
  const trackOnlyAnnualImpact = trackOnlyRows.reduce((s, d) => s + d.impact, 0);
  // showAllActions / showTrackOnly state moved to the top of the
  // component (Rule of Hooks). They were declared here historically but
  // intermittently caused React error 310 when upstream derived
  // computations threw on a transient data shape — fewer hooks ran on
  // that render, more on the next, and React aborted hydration.
  const actionRowsTop = showAllActions ? primaryActions : primaryActions.slice(0, 5);
  // Combined count also folds in email-scanner findings and pending tasks so
  // the Action Centre pill can't say "0 ITEMS" while 30 email opps + 26 tasks
  // sit immediately below. The £ headline still gates on price-detector data
  // (deals/disputes) because email opps + tasks don't carry an annual £ figure.
  //
  // Dedup by id: when emailOpportunities was hydrated from the legacy
  // `tasks`-table fallback, some of those rows ALSO appear in `pendingTasks`
  // (both query `tasks`). But pendingTasks is filtered (snoozed/paybacker
  // rows dropped) and grouped by provider+type, so a flat `if legacy then 0`
  // either double-counts or under-counts depending on which way the data
  // breaks. Build a Set of every task id represented in pendingTasks (each
  // row carries `_groupIds` listing the underlying tasks it collapsed) and
  // count only emailOpportunities whose id is NOT already in that set.
  const pendingTaskIdSet = new Set<string>();
  for (const t of pendingTasks) {
    if (Array.isArray(t._groupIds)) {
      for (const id of t._groupIds) {
        if (id) pendingTaskIdSet.add(String(id));
      }
    } else if (t.id) {
      pendingTaskIdSet.add(String(t.id));
    }
  }
  const dedupedEmailOpportunityCount = emailOpportunities.reduce(
    (n, o) => (o?.id && pendingTaskIdSet.has(String(o.id)) ? n : n + 1),
    0,
  );
  const combinedActions =
    primaryActions.length +
    trackOnlyRows.length +
    unknownDisputeRows.length +
    dedupedEmailOpportunityCount +
    pendingTasks.length;
  // Backwards-compat alias for downstream KPI cards that read actionRows.
  const actionRows = primaryActions;

  // Greeting based on local time — no user-name dependency (name shown in shell).
  const hour = new Date().getHours();
  const greeting =
    hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

  const showSetup = !emailConnected && subscriptionCount === 0;

  return (
    <div className="dash-overview">
      {(partialData || dealsFailed) && (
        <div role="status" className="mb-4 flex flex-wrap items-center gap-2 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-950">
          Some updates are unavailable. Your totals may be incomplete.
          <button type="button" className="underline" onClick={() => window.location.reload()}>Try again</button>
        </div>
      )}
      <div className="page-title-row">
        <div>
          <h1 className="page-title">{greeting} 👋</h1>
          <p className="page-sub">
            {/* Hold off the headline number until both data sources are
                in. Showing it the moment price-alerts arrive (and again
                a few seconds later when the deals fetch finishes) makes
                the value tick up visibly — looks broken. Match the
                action-centre card's gating below. */}
            {dealsLoading ? (
              <>Loading your action centre…</>
            ) : combinedActions > 0 ? (
              <>
                You have{' '}
                <strong style={{ color: '#047857' }}>
                  {combinedActions} action{combinedActions === 1 ? '' : 's'}
                  {potentialSavings > 0 ? ` worth ${formatGBP(potentialSavings)}/yr` : ''}
                </strong>{' '}
                waiting. Start with the biggest wins.
              </>
            ) : (
              <>Your bills, disputes and savings at a glance.</>
            )}
          </p>
        </div>
        <div className="dash-quick-links">
          <Link className="cta-ghost" href="/dashboard/export">Export data</Link>
          <Link className="cta-ghost" href="/dashboard/disputes?new=1">Write a letter</Link>
          <Link className="cta" href="/dashboard/subscriptions?new=1">
            <Plus aria-hidden="true" /> Add a bill
          </Link>
        </div>
      </div>

      {/* ─── KPI row ────────────────────────────────────────────────────
          Key numbers directly under the title so the page reads
          top-down: numbers → alerts → actions → detail. */}
      <div className="kpi-row c4" style={{ marginBottom: 16 }}>
        <Link href="/dashboard/subscriptions" className="kpi-card" style={{ display: 'block', textDecoration: 'none', color: 'inherit' }}>
          <div className="k-label"><CreditCard className="h-3.5 w-3.5" /> Subscriptions & bills</div>
          <div className="k-val">{subscriptionCount}</div>
          <div className="k-delta">{formatGBP(monthlySpend)}/mo</div>
        </Link>
        <Link href="/dashboard/disputes" className="kpi-card" style={{ display: 'block', textDecoration: 'none', color: 'inherit' }}>
          <div className="k-label"><FileText className="h-3.5 w-3.5" /> Disputes</div>
          <div className="k-val">{complaintsGenerated}</div>
          <div className="k-delta">Tracked</div>
        </Link>
        <a className="kpi-card" href="#action-centre">
          <div className="k-label"><BadgePoundSterling className="h-3.5 w-3.5" /> Potential savings</div>
          <div className="k-val green">
            {dealsLoading ? '…' : dealsFailed && !potentialSavings ? '—' : formatGBP(potentialSavings)}
          </div>
          <div className="k-delta">{dealsFailed ? 'Partial estimate' : 'Per year'}</div>
        </a>
        <Link href="/dashboard/contracts" className="kpi-card">
          <div className="k-label"><CalendarClock aria-hidden="true" /> Contracts ending</div>
          <div className="k-val">{expiringContracts}</div>
          <div className="k-delta">Next 30 days</div>
        </Link>
      </div>

      {showSetup && <ConnectionHub />}
      <PlanLimitsBanner />
      <SavingsHero />
      {effectiveTier === 'free' && !showSetup && <UpgradePrompt variant="banner" />}

      {syncMessage && (
        <div
          className="card"
          style={{
            marginBottom: 14,
            background: 'var(--mint-wash)',
            borderColor: '#BBF7D0',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            color: 'var(--mint-deep)',
            fontWeight: 600,
            fontSize: 13,
            padding: '12px 16px',
          }}
        >
          <CheckCircle className="h-4 w-4" />
          {syncMessage}
        </div>
      )}

      {trialExpired && (
        <div
          className="card"
          style={{
            marginBottom: 14,
            background: 'var(--amber-wash)',
            borderColor: '#FCD34D',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 16,
            flexWrap: 'wrap',
            padding: '14px 18px',
          }}
        >
          <div>
            <p style={{ margin: 0, fontWeight: 700, fontSize: 14, color: 'var(--text)' }}>
              Your free Pro trial has ended
            </p>
            <p style={{ margin: '4px 0 0', fontSize: 12.5, color: 'var(--text-2)' }}>
              Upgrade to keep unlimited letters, inbox scans and renewal reminders.
            </p>
          </div>
          <Link href="/pricing" className="cta">Upgrade now →</Link>
        </div>
      )}

      {trialDaysLeft !== null && trialDaysLeft <= 7 && !trialExpired && (
        <div
          className="card"
          style={{
            marginBottom: 14,
            background: 'var(--mint-wash)',
            borderColor: '#BBF7D0',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 16,
            flexWrap: 'wrap',
            padding: '14px 18px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Clock className="h-4 w-4" style={{ color: 'var(--mint-deep)' }} />
            <p style={{ margin: 0, fontSize: 13, color: 'var(--text)' }}>
              Pro trial ends in{' '}
              <strong style={{ color: '#047857' }}>
                {trialDaysLeft} day{trialDaysLeft !== 1 ? 's' : ''}
              </strong>
              . Upgrade to keep all features.
            </p>
          </div>
          <Link href="/pricing" className="cta-ghost">View plans →</Link>
        </div>
      )}

      {/* ─── Hero Action Centre ─────────────────────────────────────── */}
      <div
        className="card"
        id="action-centre"
        style={{
          padding: 0,
          overflow: 'hidden',
          marginBottom: 16,
          border: '1px solid #BBF7D0',
          background: 'linear-gradient(180deg, #F0FDF4 0%, #fff 100%)',
        }}
      >
        <div
          style={{
            padding: '20px 22px 10px',
            borderBottom: '1px solid #D1FAE5',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            justifyContent: 'space-between',
            flexWrap: 'wrap',
          }}
        >
          <div>
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: '.1em',
                textTransform: 'uppercase',
                color: 'var(--mint-deep)',
                background: '#fff',
                padding: '5px 10px',
                border: '1px solid #BBF7D0',
                borderRadius: 999,
                marginBottom: 10,
              }}
            >
              ⚡ Action Centre · {dealsLoading ? '…' : `${combinedActions} item${combinedActions === 1 ? '' : 's'}`}
            </div>
            <h2 style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: '-.015em' }}>
              {dealsLoading
                ? 'Checking deals and price alerts…'
                : combinedActions === 0
                  ? partialData || dealsFailed ? 'Some checks are still outstanding' : 'No actions waiting'
                  : primaryActions.length === 0 && (trackOnlyRows.length || unknownDisputeRows.length)
                    ? 'Review recent price changes'
                  : dealRows.length > 0 || disputeRows.length > 0
                    ? `${formatGBP(potentialSavings)} of potential savings`
                    // No deals/disputes to render in this card — emails/tasks
                    // live in their own cards below. Don't promise "to review"
                    // here; point downward instead so the headline matches
                    // what the card body actually shows.
                    : `${combinedActions} item${combinedActions === 1 ? '' : 's'} below — see ${
                        emailOpportunities.length > 0 && pendingTasks.length > 0
                          ? 'Email Scanner & Action Items'
                          : emailOpportunities.length > 0
                            ? 'Email Scanner'
                            : 'Action Items'
                      }`}
            </h2>
            <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--text-2)' }}>
              {dealRows.length > 0 && disputeRows.length > 0
                ? `${dealRows.length} cheaper deal${dealRows.length === 1 ? '' : 's'} found · ${disputeRows.length} price rise${disputeRows.length === 1 ? '' : 's'} to dispute`
                : dealRows.length > 0
                  ? `${dealRows.length} cheaper deal${dealRows.length === 1 ? '' : 's'} found across your subscriptions`
                  : disputeRows.length > 0
                    ? `${disputeRows.length} price rise${disputeRows.length === 1 ? '' : 's'} detected — disputable under UK consumer law`
                    : trackOnlyRows.length || unknownDisputeRows.length
                      ? 'Check what changed before deciding what to do.'
                    : emailOpportunities.length > 0 && pendingTasks.length > 0
                      ? `${emailOpportunities.length} email finding${emailOpportunities.length === 1 ? '' : 's'} · ${pendingTasks.length} task${pendingTasks.length === 1 ? '' : 's'} pending`
                      : emailOpportunities.length > 0
                        ? `${emailOpportunities.length} email finding${emailOpportunities.length === 1 ? '' : 's'} from your inbox scan`
                        : pendingTasks.length > 0
                          ? `${pendingTasks.length} task${pendingTasks.length === 1 ? '' : 's'} pending — pick up where you left off`
                          : dealsLoading || partialData || dealsFailed ? null
                          : subscriptionCount ? 'We’ll flag new savings here.' : 'Add a subscription to compare prices.'}
            </p>
          </div>
        </div>
        <div style={{ padding: '8px 22px 18px' }}>
          {actionRowsTop.length === 0 ? (
            <div
              style={{
                textAlign: 'center',
                padding: '24px 0',
                color: 'var(--text-3)',
                fontSize: 13,
              }}
            >
              {dealsLoading ? null : trackOnlyRows.length || unknownDisputeRows.length ? (
                <a className="cta-ghost" href="#price-alerts">View price alerts</a>
              ) : emailOpportunities.length > 0 || pendingTasks.length > 0 ? (
                // The Action Centre's own list (deals + disputes) is empty,
                // but emails/tasks exist further down. Headline already
                // points the user there; this microcopy reinforces it so
                // the empty card doesn't feel like a dead end.
                `Scroll to ${
                  emailOpportunities.length > 0 && pendingTasks.length > 0
                    ? 'Email Scanner & Action Items'
                    : emailOpportunities.length > 0
                      ? 'Email Scanner'
                      : 'Action Items'
                } to act on the ${combinedActions} item${combinedActions === 1 ? '' : 's'} above.`
              ) : (
                <Link className="cta-ghost" href="/dashboard/subscriptions">Review subscriptions</Link>
              )}
            </div>
          ) : (
            actionRowsTop.map(r => (
              <div
                key={r.key}
                className="dash-action"
              >
                <div
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 10,
                    background: r.tileBg,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: r.tileFg,
                    flexShrink: 0,
                  }}
                >
                  {r.icon}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      marginBottom: 2,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div style={{ fontSize: 14, fontWeight: 700 }}>{r.title}</div>
                    <span className={`pill ${r.pillClass}`}>{r.pillText}</span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-3)' }}>{r.meta}</div>
                  {/* "Why this is winnable" microcopy on disputable cards.
                      Pulled from the canonical disputeWinnabilityHook() so the
                      copy is the same wherever a dispute is shown. */}
                  {('hook' in r) && (r as { hook: string | null }).hook && (
                    <div style={{ fontSize: 11, color: 'var(--rose-deep)', marginTop: 4, fontWeight: 600 }}>
                      ⚖ {(r as { hook: string }).hook}
                    </div>
                  )}
                </div>
                <div style={{ textAlign: 'right', minWidth: 100 }}>
                  <div
                    style={{
                      fontSize: 15,
                      fontWeight: 800,
                      color: r.amountClass === 'neg' ? 'var(--rose-deep)' : 'var(--mint-deep)',
                    }}
                  >
                    {r.amountLabel}
                  </div>
                </div>
                <Link href={r.ctaHref} className="cta" style={{ fontSize: 12, padding: '8px 12px' }}>
                  {r.ctaLabel} →
                </Link>
              </div>
            ))
          )}
          {actionRows.length > 5 && (
            <div style={{ textAlign: 'center', paddingTop: 8 }}>
              <button
                type="button"
                onClick={() => setShowAllActions((prev) => !prev)}
                style={{
                  fontSize: 12,
                  color: 'var(--text-3)',
                  fontWeight: 600,
                  textDecoration: 'none',
                  background: 'transparent',
                  border: 'none',
                  cursor: 'pointer',
                  padding: 0,
                }}
              >
                {showAllActions
                  ? 'Show fewer actions ↑'
                  : `Show ${actionRows.length - 5} more action${actionRows.length - 5 === 1 ? '' : 's'} ↓`}
              </button>
            </div>
          )}

          {/* Track-only section: real price rises that aren't winnable as
              disputes (council tax, HMRC, mortgage rate changes, loan
              repayments). Collapsed by default so they don't clutter the
              headline but still surface in the count. */}
          {trackOnlyRows.length > 0 && (
            <div style={{ marginTop: 16, paddingTop: 12, borderTop: '1px dashed #D1FAE5' }}>
              <button
                type="button"
                onClick={() => setShowTrackOnly((prev) => !prev)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 6,
                  width: '100%', padding: 0,
                  background: 'transparent', border: 'none', cursor: 'pointer',
                  fontSize: 12, color: 'var(--text-3)', fontWeight: 600,
                }}
                aria-expanded={showTrackOnly}
              >
                <span>{showTrackOnly ? '▾' : '▸'}</span>
                <span>
                  {trackOnlyRows.length} price rise{trackOnlyRows.length === 1 ? '' : 's'} worth tracking
                  {' '}({formatGBP(trackOnlyAnnualImpact)}/yr extra) — not disputable
                </span>
              </button>
              {showTrackOnly && (
                <div style={{ marginTop: 8 }}>
                  {trackOnlyRows.map((r) => (
                    <div
                      key={r.key}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 10,
                        padding: '8px 0', borderTop: '1px solid #F1F5F9',
                        fontSize: 12,
                      }}
                    >
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 600, color: 'var(--text-2)' }}>{r.title}</div>
                        <div style={{ color: 'var(--text-3)', fontSize: 11 }}>{r.meta}</div>
                      </div>
                      <div style={{ color: 'var(--text-3)', fontSize: 12, fontWeight: 700, minWidth: 90, textAlign: 'right' }}>
                        +{formatGBP(r.impact)}/yr
                      </div>
                    </div>
                  ))}
                  <p style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 8, fontStyle: 'italic' }}>
                    Council tax, mortgage rate changes, HMRC, loan repayments, parking and statutory fees follow contractual or legal terms — they can&apos;t be challenged via a consumer-rights letter. You can still review changes to these bills.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ─── Two-column body ───────────────────────────────────────── */}
      <div className="overview-grid">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
          {/* Price-increase alert list */}
          {priceAlerts.length > 0 && (
            <div id="price-alerts" className="card">
              <h3>
                <AlertTriangle className="h-4 w-4" style={{ color: 'var(--rose-deep)' }} /> Price increase alerts{' '}
                <span className="count-tag">{priceAlerts.length}</span>
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {priceAlerts.map((alert) => (
                  <PriceIncreaseCard
                    key={alert.id}
                    alert={alert}
                    onDismiss={id => updatePriceAlert(id, 'dismissed')}
                    onAction={id => updatePriceAlert(id, 'actioned')}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Email scanner card */}
          {(emailConnected || emailOpportunities.length > 0) && (
            <div className="card" id="email-scanner">
              <h3 style={{ justifyContent: 'space-between' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <Mail className="h-4 w-4" /> Email scanner
                </span>
                <button
                  onClick={handleEmailScan}
                  disabled={emailScanning || !emailConnected}
                  className="cta"
                  style={{ fontSize: 12, padding: '7px 11px' }}
                >
                  {emailScanning ? (
                    <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Scanning…</>
                  ) : (
                    <><ScanSearch className="h-3.5 w-3.5" /> Scan now</>
                  )}
                </button>
              </h3>
              <p style={{ margin: '-6px 0 10px', fontSize: 12, color: 'var(--text-3)' }}>
                {emailScanResults !== null
                  ? emailScanResults === 0
                    ? 'No billing or subscription emails to flag yet.'
                    : `Found ${emailScanResults} item${emailScanResults === 1 ? '' : 's'} to review.`
                  : emailAddress
                  ? `Connected: ${emailAddress}${emailLastScanned ? ` · Last scanned ${new Date(emailLastScanned).toLocaleDateString()}` : ''}`
                  : 'Scan your inbox to find bills, overcharges and savings.'}
              </p>
              {scanFeedback && (
                <div
                  role="status"
                  aria-live="polite"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    margin: '0 0 10px',
                    padding: '5px 10px',
                    borderRadius: 999,
                    fontSize: 12,
                    fontWeight: 600,
                    background: scanFeedback.kind === 'success' ? 'var(--mint-wash)' : 'var(--amber-wash)',
                    color: scanFeedback.kind === 'success' ? 'var(--mint-deep)' : '#92400E',
                    border: `1px solid ${scanFeedback.kind === 'success' ? '#BBF7D0' : '#FCD34D'}`,
                  }}
                >
                  {scanFeedback.kind === 'success' ? (
                    <CheckCircle className="h-3.5 w-3.5" />
                  ) : (
                    <AlertTriangle className="h-3.5 w-3.5" />
                  )}
                  {scanFeedback.message}
                </div>
              )}
              <ScanWindowNotice notice={scanWindowNotice} compact />
              {emailOpportunities.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
                  {emailOpportunities.slice(0, showAllFindings ? undefined : 5).map((opp, i: number) => (
                    <div
                      key={opp.id || i}
                      style={{
                        display: 'flex',
                        gap: 10,
                        padding: '10px 0',
                        borderTop: i ? '1px solid var(--divider-2)' : '1px solid var(--divider-2)',
                        alignItems: 'flex-start',
                      }}
                    >
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>{opp.title}</div>
                        <div style={{ fontSize: 11.5, color: 'var(--text-3)', lineHeight: 1.35 }}>
                          {opp.provider} · {(opp.type || 'opportunity').replace(/_/g, ' ')}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <Link
                          className="cta-ghost"
                          href={reviewOpportunity(opp)}
                          style={{ fontSize: 12, padding: '6px 10px' }}
                          aria-label={`Review ${opp.title}`}
                        >
                          Review
                        </Link>
                        <button
                          disabled={dismissing !== null}
                          onClick={() => dismissOpportunity(opp)}
                          style={{ background: 'transparent', border: 0, color: 'var(--text-3)', cursor: 'pointer', fontSize: 12 }}
                          aria-label={`Dismiss ${opp.title}`}
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  ))}
                  {emailOpportunities.length > 5 && (
                    <button
                      type="button"
                      aria-expanded={showAllFindings}
                      onClick={() => setShowAllFindings(current => !current)}
                      className="mt-2 text-left text-sm font-semibold text-emerald-800"
                    >
                      {showAllFindings ? 'Show fewer findings' : `View all ${emailOpportunities.length} findings`}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Free-tier upgrade trigger (price increases detected) */}
          <UpgradeTrigger
            type="price_increase"
            priceIncreaseCount={priceAlerts.filter(isPriceAlertValid).length}
            priceIncreaseAnnual={priceAlerts
              .filter(isPriceAlertValid)
              .reduce((sum, a) => sum + priceAlertAnnualImpact(a), 0)}
            userTier={userTier}
          />

          {/* Prompt user to verify pending dispute letter drafts */}
          <PendingDisputeLettersCard />

          {/* Action Items — preserves existing task logic; visuals simplified */}
          {pendingTasks.length > 0 && (
            <div className="card">
              <h3 style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <Clock className="h-4 w-4" /> Action items <span className="count-tag">{pendingTasks.length}</span>
                  {snoozedTaskCount > 0 && (
                    <span
                      title={`${snoozedTaskCount} task${snoozedTaskCount === 1 ? '' : 's'} snoozed — they'll reappear once their snooze date passes. Ask the Pocket Agent to unsnooze.`}
                      style={{
                        fontSize: 11,
                        fontWeight: 500,
                        padding: '2px 8px',
                        borderRadius: 999,
                        background: '#f1f5f9',
                        color: '#64748b',
                        border: '1px solid var(--divider)',
                        cursor: 'help',
                      }}
                    >
                      💤 {snoozedTaskCount} snoozed
                    </span>
                  )}
                </span>
                <div style={{ display: 'flex', gap: 6 }}>
                  {(['all', 'disputes', 'deals', 'subscriptions'] as const).map((f) => (
                    <button
                      key={f}
                      onClick={() => setTaskFilter(f)}
                      className={`f-chip${taskFilter === f ? ' on' : ''}`}
                      style={{ textTransform: 'capitalize' }}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                {pendingTasks
                  .slice(0, showAllTasks ? 50 : 5)
                  .map((task, i) => {
                    const parsedDesc = (() => {
                      try {
                        return JSON.parse(task.description || '{}');
                      } catch {
                        return null;
                      }
                    })();
                    const descText = parsedDesc?.description || task.description || '';
                    const provider = cleanMerchantName(task.provider_name || parsedDesc?.provider || '');
                    const groupCount: number = task._groupCount || 1;
                    const groupTotal: number = task._groupTotal || 0;
                    const groupIds: string[] = task._groupIds || [task.id];
                    const amount = groupCount > 1 ? groupTotal : (task.disputed_amount || parsedDesc?.amount || 0);
                    const type = parsedDesc?.type || task.type || '';
                    const complaintParams = new URLSearchParams();
                    if (provider) complaintParams.set('company', provider);
                    if (descText && descText.length < 500) complaintParams.set('issue', descText);
                    if (amount) complaintParams.set('amount', String(amount));
                    complaintParams.set('new', '1');
                    const titleSuffix = groupCount > 1 ? ` (×${groupCount})` : '';
                    return (
                      <div
                        key={task.id}
                        style={{
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: 10,
                          padding: '12px 0',
                          borderTop: i ? '1px solid var(--divider-2)' : '0',
                        }}
                      >
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 13, fontWeight: 600 }}>{task.title}{titleSuffix}</div>
                          <div style={{ fontSize: 11.5, color: 'var(--text-3)', lineHeight: 1.35, marginTop: 2 }}>
                            {provider ? `${provider} · ` : ''}
                            {(type || 'review').replace(/_/g, ' ')}
                            {amount && Number(amount) > 0 ? ` · ${formatGBP(parseFloat(String(amount)))}${groupCount > 1 ? ' total' : ''}` : ''}
                          </div>
                        </div>
                        <Link
                          href={`/dashboard/disputes?${complaintParams.toString()}`}
                          className="cta"
                          style={{ fontSize: 11.5, padding: '6px 10px' }}
                        >
                          Start →
                        </Link>
                        <button
                          onClick={async () => {
                            const { error } = await supabase
                              .from('tasks')
                              .update({ status: 'dismissed', resolved_at: new Date().toISOString() })
                              .in('id', groupIds);
                            if (error) {
                              setToast({ message: 'Couldn’t dismiss this task. Try again.', type: 'error' });
                              return;
                            }
                            setPendingTasks((prev) => prev.filter((t) => t.id !== task.id));
                          }}
                          style={{
                            background: 'transparent',
                            border: 0,
                            color: 'var(--text-3)',
                            cursor: 'pointer',
                            fontSize: 11.5,
                          }}
                        >
                          Dismiss{groupCount > 1 ? ' all' : ''}
                        </button>
                      </div>
                    );
                  })}
              </div>
              {pendingTasks.length > 5 && (
                <button
                  onClick={() => setShowAllTasks((v) => !v)}
                  style={{
                    width: '100%',
                    marginTop: 8,
                    background: 'transparent',
                    border: 0,
                    color: 'var(--mint-deep)',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer',
                    padding: 8,
                  }}
                >
                  {showAllTasks ? 'Show less' : `Show all ${pendingTasks.length} items`}
                </button>
              )}
            </div>
          )}

          {/* Quick actions — simplified 3 tiles */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
            <Link href="/dashboard/disputes?new=1" className="card" style={{ textDecoration: 'none', color: 'inherit' }}>
              <h3><FileText className="h-4 w-4" style={{ color: 'var(--mint-deep)' }} /> Write a letter</h3>
              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-2)', lineHeight: 1.45 }}>
                Generate a formal letter citing UK consumer law. Bills, broadband, debt, refunds.
              </p>
            </Link>
            <Link href="/dashboard/subscriptions" className="card" style={{ textDecoration: 'none', color: 'inherit' }}>
              <h3><CreditCard className="h-4 w-4" style={{ color: 'var(--mint-deep)' }} /> Track subscriptions</h3>
              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-2)', lineHeight: 1.45 }}>
                Add a bill by hand or review subscriptions found in your inbox.
              </p>
            </Link>
            <div className="card">
              <h3><Tag className="h-4 w-4" style={{ color: 'var(--mint-deep)' }} /> Browse deals</h3>
              {collapsedDealsByMerchant.length === 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-2)', lineHeight: 1.45 }}>
                    {subscriptionCount > 0
                      ? "No cheaper alternatives found yet — we'll keep checking."
                      : 'Add a bill to see whether there’s a cheaper deal.'}
                  </p>
                  <Link
                    href="/dashboard/deals"
                    style={{ fontSize: 12, color: 'var(--mint-deep)', textDecoration: 'none' }}
                  >
                    Browse all deals →
                  </Link>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
                  {collapsedDealsByMerchant.slice(0, 3).map((d, i) => (
                    <Link
                      key={`${d.sub}-${i}`}
                      href="/dashboard/deals"
                      style={{
                        display: 'flex',
                        gap: 10,
                        padding: '10px 0',
                        borderTop: '1px solid var(--divider-2)',
                        alignItems: 'flex-start',
                        textDecoration: 'none',
                        color: 'inherit',
                      }}
                    >
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>{d.provider}</div>
                        <div style={{ fontSize: 11.5, color: 'var(--text-3)', lineHeight: 1.35 }}>
                          Switch from {d.sub}
                        </div>
                      </div>
                      <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--mint-deep)', whiteSpace: 'nowrap' }}>
                        {formatGBP(d.saving)}/yr
                      </div>
                    </Link>
                  ))}
                  <Link
                    href="/dashboard/deals"
                    style={{ fontSize: 12, color: 'var(--mint-deep)', textDecoration: 'none', paddingTop: 10 }}
                  >
                    View all {collapsedDealsByMerchant.length} deal{collapsedDealsByMerchant.length === 1 ? '' : 's'} →
                  </Link>
                </div>
              )}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
          {/* Connected inboxes */}
          <div className="card">
            <h3 style={{ justifyContent: 'space-between' }}>
              <span>Email accounts</span>
              <button
                onClick={() => setConnectionsCollapsed((v) => !v)}
                style={{
                  background: 'transparent',
                  border: 0,
                  color: 'var(--text-3)',
                  cursor: 'pointer',
                  padding: 0,
                }}
                aria-label={connectionsCollapsed ? 'Expand' : 'Collapse'}
              >
                {connectionsCollapsed ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
              </button>
            </h3>
            {!connectionsCollapsed && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 0, fontSize: 12.5 }}>
                {emailAccounts.length === 0 && !emailConnected ? (
                  <div style={{ fontSize: 12.5, color: 'var(--text-3)', padding: '6px 0 10px' }}>
                    No email connected.
                  </div>
                ) : (
                  (emailAccounts.length > 0
                    ? emailAccounts
                    : emailConnected && emailAddress
                    ? [{ id: 'gmail', email_address: emailAddress, provider_type: 'google' }]
                    : []
                  ).map((e) => (
                    <div
                      key={e.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '8px 0',
                        borderBottom: '1px solid var(--divider-2)',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                        <Mail
                          className="h-3.5 w-3.5"
                          style={{ color: 'var(--mint-deep)', flexShrink: 0 }}
                        />
                        <span
                          style={{
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            maxWidth: 180,
                          }}
                          title={e.email_address}
                        >
                          {e.email_address}
                        </span>
                      </div>
                      <span className="pill grn">Live</span>
                    </div>
                  ))
                )}
                <Link
                      href="/dashboard/profile?tab=accounts"
                      className="cta-ghost"
                      style={{ fontSize: 11.5, padding: '6px 10px', flex: 1, justifyContent: 'center' }}
                    >
                      <Mail className="h-3 w-3" /> {emailConnected ? 'Add email account' : 'Connect email'}
                    </Link>
              </div>
            )}
          </div>

          {/* Pocket Agent — hide once connected on either channel.
              Renders nothing until state loads to avoid a flash. */}
          {pocketAgentConnected !== null && !pocketAgentConnected.telegram && !pocketAgentConnected.whatsapp && (
            <div className="card">
              <h3>Pocket Agent</h3>
              <p style={{ fontSize: 12.5, color: 'var(--text-2)', margin: '0 0 10px', lineHeight: 1.45 }}>
                Chat to your Pocket Agent on Telegram or WhatsApp. Check your subscriptions, follow a dispute or start a new letter.
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <a
                  className="cta-ghost"
                  href="https://t.me/PaybackerCoUkBot"
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ width: '100%', justifyContent: 'center', fontSize: 12 }}
                >
                  Connect on Telegram →
                </a>
                {/* isAtLeastPro, not === 'pro' — WhatsApp is a Pro entitlement
                    and Household both include it. */}
                {isAtLeastPro(effectiveTier) && (
                  <Link
                    href="/dashboard/settings/whatsapp"
                    className="cta-ghost"
                    style={{ width: '100%', justifyContent: 'center', fontSize: 12 }}
                  >
                    Connect on WhatsApp →
                  </Link>
                )}
              </div>
            </div>
          )}

          {/* Expiring contracts */}
          {expiringContracts > 0 && (
            <div className="card" style={{ borderColor: '#FCD34D', background: 'var(--amber-wash)' }}>
              <h3 style={{ color: 'var(--orange-deep)' }}>
                <AlertTriangle className="h-4 w-4" /> Expiring soon
              </h3>
              <p style={{ margin: '0 0 10px', fontSize: 12.5, color: 'var(--text-2)' }}>
                {expiringContracts} contract{expiringContracts > 1 ? 's' : ''} ending within 30 days. Review before they auto-renew at a higher rate.
              </p>
              <Link
                href="/dashboard/contracts"
                className="cta-ghost"
                style={{ fontSize: 12, width: '100%', justifyContent: 'center' }}
              >
                View contracts →
              </Link>
            </div>
          )}
        </div>
      </div>

      {/* Toast */}
      {toast && (
        <div
          role={toast.type === 'error' ? 'alert' : 'status'}
          style={{
            maxWidth: 'calc(100vw - 48px)',
            position: 'fixed',
            bottom: 24,
            right: 24,
            background: toast.type === 'success' ? 'var(--mint-deep)' : toast.type === 'error' ? 'var(--rose-deep)' : 'var(--ink)',
            color: '#fff',
            padding: '10px 16px',
            borderRadius: 10,
            fontSize: 13,
            fontWeight: 600,
            zIndex: 60,
            boxShadow: '0 10px 30px -10px rgba(0,0,0,0.25)',
          }}
        >
          {toast.message}
        </div>
      )}

    </div>
  );
}

