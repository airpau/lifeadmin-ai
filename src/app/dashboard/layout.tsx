'use client';

import { createClient } from '@/lib/supabase/client';
import { signupAnalyticsHeaders } from '@/lib/posthog';
import { useRouter } from 'next/navigation';
import { useEffect, useEffectEvent, useState } from 'react';
import DashboardLoading from './loading';
import TrialBanner from '@/components/TrialBanner';
import ConnectionHealthBanner from '@/components/ConnectionHealthBanner';
import DashboardShell, { type UserSummary } from '@/components/dashboard/DashboardShell';
import './shell-v2.css';
import './dashboard.css';
import { type PlanTier } from '@/lib/tier-rank';

type Tier = PlanTier;

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [supabase] = useState(createClient);
  const redirectToLogin = useEffectEvent(() => router.replace('/auth/login'));
  const [authFailed, setAuthFailed] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [firstName, setFirstName] = useState<string | null>(null);
  const [userTier, setUserTier] = useState<Tier>('free');
  const [isTrial, setIsTrial] = useState(false);
  const [trialDaysLeft, setTrialDaysLeft] = useState<number | null>(null);
  const [trialExpired, setTrialExpired] = useState(false);

  useEffect(() => {
    const loadUser = async () => {
      const { data: { user }, error } = await supabase.auth.getUser();
      if (!user) {
        if (error && (error.name === 'AuthRetryableFetchError' || (error.status ?? 0) >= 500)) {
          setAuthFailed(true);
          return;
        }
        redirectToLogin();
        return;
      }
      setUserEmail(user.email || null);
      setAuthChecked(true);

      // OAuth signup path leaves Terms/marketing consent in sessionStorage
      // (the signup page can't write to user_metadata before the OAuth
      // redirect). Drain it here for Google-signup users. Guardrails:
      //   1. sessionStorage is tab-scoped — can't leak to other users
      //      who later sign in from the same browser profile.
      //   2. The payload carries `created_at`; we reject > 15 min old
      //      blobs as stale (e.g. abandoned OAuth flows).
      //   3. The CURRENT user must themselves be newly created
      //      (auth.users.created_at within 15 min). This prevents the
      //      same-tab hand-off a legacy account would need to inherit
      //      someone else's abandoned consent blob.
      //   4. The key is only removed AFTER a confirmed write (or when
      //      it's stale / already applied) — transient network errors
      //      leave the blob in place so a retry can still recover it.
      const CONSENT_TTL_MS = 15 * 60 * 1000;
      try {
        const raw = sessionStorage.getItem('pb_pending_consent');
        if (raw && !user.user_metadata?.terms_accepted_at) {
          const pending = JSON.parse(raw) as {
            terms_accepted_at?: string;
            marketing_opt_in?: boolean;
            created_at?: number;
          };
          const now = Date.now();
          const isFreshPayload =
            typeof pending?.created_at === 'number' &&
            now - pending.created_at < CONSENT_TTL_MS;
          const userCreatedMs = user.created_at ? Date.parse(user.created_at) : NaN;
          const isFreshUser =
            Number.isFinite(userCreatedMs) && now - userCreatedMs < CONSENT_TTL_MS;

          if (!isFreshPayload) {
            sessionStorage.removeItem('pb_pending_consent');
          } else if (!isFreshUser) {
            // Don't apply a stashed consent blob to a pre-existing user
            // — the pending blob belongs to an abandoned OAuth signup.
            // Leave the blob in place; it'll expire on TTL above.
          } else if (pending.terms_accepted_at) {
            const { error: updateError } = await supabase.auth.updateUser({
              data: {
                terms_accepted_at: pending.terms_accepted_at,
                marketing_opt_in: !!pending.marketing_opt_in,
              },
            });
            if (!updateError) {
              sessionStorage.removeItem('pb_pending_consent');
            }
            // If updateError (transient 5xx, network), keep the blob so
            // the next dashboard hit can retry.
          }
        } else if (raw && user.user_metadata?.terms_accepted_at) {
          // User already has consent recorded — safe to clear.
          sessionStorage.removeItem('pb_pending_consent');
        }
      } catch (error) {
        // Storage can be unavailable, and a failed update should be retried.
        if (error instanceof SyntaxError) {
          try { sessionStorage.removeItem('pb_pending_consent'); } catch { /* private mode */ }
        }
      }

      // Founder signup notification for OAuth users.
      // The email/password signup page calls /api/auth/welcome inline, but
      // the OAuth path lands here without ever firing it — so OAuth signups
      // were never reaching the founder inbox. Fire here on the first
      // dashboard load for a brand-new user. /api/auth/welcome is idempotent
      // (it checks user_metadata.welcome_sent_at), so re-fires are no-ops.
      // Guarded by isFreshUser so we don't fire for legacy accounts.
      try {
        const userCreatedMs = user.created_at ? Date.parse(user.created_at) : NaN;
        const NEW_USER_WINDOW_MS = 15 * 60 * 1000;
        const isFreshUser =
          Number.isFinite(userCreatedMs) && Date.now() - userCreatedMs < NEW_USER_WINDOW_MS;
        if (isFreshUser && !user.user_metadata?.welcome_sent_at) {
          // Fire-and-forget — failure here must not block the dashboard.
          fetch('/api/auth/welcome', {
            method: 'POST', keepalive: true,
            headers: { 'Content-Type': 'application/json', ...signupAnalyticsHeaders() },
            body: JSON.stringify({ name: null }),
          }).catch(() => { /* silent — admin email is best-effort */ });
        }
      } catch { /* silent */ }

      const { data } = await supabase
        .from('profiles')
        .select('first_name, full_name, subscription_tier, subscription_status, stripe_subscription_id, trial_ends_at')
        .eq('id', user.id)
        .single();
      const name =
        data?.first_name ||
        user.user_metadata?.first_name ||
        user.user_metadata?.full_name?.split(' ')[0] ||
        null;
      setFirstName(name);
      const profileTier: Tier = (data?.subscription_tier as Tier) || 'free';
      setUserTier(profileTier);

      let isFoundingTrial = false;
      if (
        data?.subscription_status === 'trialing' &&
        !data?.stripe_subscription_id &&
        data?.subscription_tier !== 'free'
      ) {
        isFoundingTrial = true;
        const trialEnd = data?.trial_ends_at ? new Date(data.trial_ends_at) : null;
        if (trialEnd) {
          const days = Math.ceil((trialEnd.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
          if (days > 0) {
            setIsTrial(true);
            setTrialDaysLeft(days);
          } else {
            setTrialExpired(true);
            setUserTier('free');
            isFoundingTrial = false;
          }
        } else {
          setIsTrial(true);
        }
      }

      // Fire Stripe sync in the BACKGROUND — don't block render.
      // This route hits Stripe's REST API server-side which routinely
      // takes 2-10 seconds; on Vercel cold starts it can hit 15s.
      // Awaiting it here was forcing every dashboard navigation to wait
      // for Stripe before the sidebar even rendered the tier badge.
      //
      // The 5-minute sessionStorage cache keeps a successful sync sticky
      // across navigations within the same tab — only re-call Stripe
      // when the cached result expires or doesn't exist. profile tier
      // (set above at line 107) is the source of truth and renders
      // immediately; this background refresh just upgrades it if Stripe
      // has newer data.
      const SYNC_CACHE_KEY = `pb_stripe_sync_${user.id}`;
      const SYNC_TTL_MS = 5 * 60 * 1000; // 5 minutes
      try {
        const cached = sessionStorage.getItem(SYNC_CACHE_KEY);
        const parsed = cached ? JSON.parse(cached) as { at: number; tier: Tier } : null;
        const fresh = parsed && Date.now() - parsed.at < SYNC_TTL_MS;
        if (fresh && parsed) {
          if (parsed.tier !== 'free') setUserTier(parsed.tier);
          else if (!isFoundingTrial) setUserTier('free');
          // Skip the network call — cache is fresh.
        } else {
          // Background refresh; UI does not await.
          fetch('/api/stripe/sync', { method: 'POST' })
            .then((r) => r.ok ? r.json() : null)
            .then((syncData) => {
              if (!syncData?.tier) return;
              if (syncData.tier !== 'free') {
                setUserTier(syncData.tier);
              } else if (syncData.synced && !isFoundingTrial) {
                setUserTier('free');
              }
              try {
                sessionStorage.setItem(
                  SYNC_CACHE_KEY,
                  JSON.stringify({ at: Date.now(), tier: syncData.tier as Tier }),
                );
              } catch { /* private mode etc. */ }
            })
            .catch(() => { /* silent — keep profile tier */ });
        }
      } catch {
        /* sessionStorage unavailable — fall through, profile tier renders */
      }
    };
    void loadUser().catch(() => setAuthFailed(true));
  }, [supabase]);

  const handleSignOut = async () => {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    router.replace('/');
    router.refresh();
  };

  if (!authChecked) {
    return (
      <div className="shell-v2 grid place-items-center px-4">
        {authFailed ? (
          <section className="dash-state" role="alert">
            <h2>We couldn’t check your sign-in</h2>
            <p>Check your connection and try again.</p>
            <button type="button" className="cta" onClick={() => window.location.reload()}>Try again</button>
          </section>
        ) : <DashboardLoading />}
      </div>
    );
  }

  const adminEmails = (process.env.NEXT_PUBLIC_ADMIN_EMAILS || 'aireypaul@googlemail.com')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const isAdmin = !!userEmail && adminEmails.includes(userEmail.toLowerCase());

  const user: UserSummary = {
    firstName,
    email: userEmail,
    tier: userTier,
    isTrial,
    trialDaysLeft,
  };

  // Stacked banners — trial status (when active) then the connection
  // health banner (only renders if any email connection is broken).
  // Order matters: billing/trial is the more urgent signal so it sits
  // above any sync-health nagging.
  const topBanner = (
    <>
      {(isTrial || trialExpired) && (
        <TrialBanner daysLeft={trialDaysLeft} trialExpired={trialExpired} />
      )}
      <ConnectionHealthBanner />
    </>
  );

  return (
    <DashboardShell
      user={user}
      isAdmin={isAdmin}
      onSignOut={handleSignOut}
      topBanner={topBanner}
    >
      {children}
    </DashboardShell>
  );
}
