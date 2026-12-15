'use client';

export const runtime = 'edge';

import { useState, useEffect } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Mail, User, Phone, CheckCircle2 } from 'lucide-react';
import PasswordField from '../PasswordField';
import { returnPath, signupPath, validMobile, validPassword } from '../flow';
import { WAITLIST_MODE } from '@/lib/config';
import { capture } from '@/lib/posthog';
import { MarkNav } from '@/app/blog/_shared';
import '../../(marketing)/styles.css';
import '../auth.css';

// Inline Capacitor shell detection — see auth/login/page.tsx for the same.
function detectNativeShell(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return Boolean(cap?.isNativePlatform?.());
}

export default function SignupPage() {
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [mobile, setMobile] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [marketingOptIn, setMarketingOptIn] = useState(true);
  const [notificationsOptIn, setNotificationsOptIn] = useState(true);
  const [termsAccepted, setTermsAccepted] = useState(false);
  // Set when a sign-up route is attempted without the required consent, so
  // the message appears next to the checkbox rather than nowhere.
  const [consentError, setConsentError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [hideGoogleAuth, setHideGoogleAuth] = useState(false);
  useEffect(() => { setHideGoogleAuth(detectNativeShell()); }, []);
  const router = useRouter();
  const searchParams = useSearchParams();
  const verifyMode = searchParams.get('verify') === 'true';
  const supabase = createClient();
  let redirectTo = returnPath(searchParams.get('redirect'));

  // Old demo links only need the issue type. Keep free text out of callbacks.
  if (!redirectTo && searchParams.get('from') === 'homepage_demo') {
    const t = searchParams.get('type');
    const params = new URLSearchParams({ new: '1' });
    if (t) params.set('type', t);
    redirectTo = `/dashboard/disputes?${params.toString()}`;
  }

  useEffect(() => {
    if (WAITLIST_MODE) {
      router.replace('/');
      return;
    }
    // Redirect to dashboard if already logged in. Pending OAuth consent
    // (stashed before the Google redirect) is drained in the dashboard
    // layout — we deliberately don't drain here because this branch also
    // fires for users who are just revisiting /auth/signup in a new tab,
    // and at that point we can't tell whether the pending blob belongs
    // to them or to an abandoned signup on the same origin.
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (user) router.replace(redirectTo || '/dashboard');
    });
  }, [redirectTo, router, supabase]);

  const handleOAuth = async (provider: 'apple' | 'google') => {
    // Same consent gate as the email/password path — don't start the
    // OAuth redirect without explicit T&Cs acceptance, otherwise we'd
    // end up with Google accounts that skipped the checkbox entirely.
    if (!termsAccepted) {
      setError('Please agree to the Terms of Service and Privacy Policy to continue.');
      setConsentError(true);
      document.getElementById('terms-accepted')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      document.getElementById('terms-accepted')?.focus();
      return;
    }
    setLoading(true);
    setError('');
    try {
      // Stash consent choices in sessionStorage so they're tab-scoped
      // (avoids leaking onto a different user who later signs in on a
      // shared browser — localStorage would persist across tab lifetimes).
      // The dashboard layout drains this onto user_metadata once the
      // OAuth callback establishes a session, but only for users who
      // themselves were just created (server-side created_at check),
      // and only deletes the blob after a confirmed successful write.
      sessionStorage.setItem(
        'pb_pending_consent',
        JSON.stringify({
          terms_accepted_at: new Date().toISOString(),
          marketing_opt_in: marketingOptIn,
          created_at: Date.now(),
        })
      );
    } catch {
      // If storage is disabled the server terms gate will offer the form.
    }
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider,
        options: {
          redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(redirectTo || '/dashboard')}`,
        },
      });
      if (error) throw error;
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not start sign-up. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    // AU-002: Email validation
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email.trim())) {
      setError('Please enter a valid email address.');
      setLoading(false);
      return;
    }

    if (!firstName.trim() || !lastName.trim()) {
      setError('Please enter your first and last names.');
      setLoading(false);
      return;
    }

    if (!validMobile(mobile)) {
      setError('Please enter a valid mobile number, for example +44 7700 900000.');
      setLoading(false);
      return;
    }

    if (!validPassword(password)) {
      setError('Password must be at least 8 characters and include a letter and a number.');
      setLoading(false);
      return;
    }

    if (!termsAccepted) {
      setError('Please agree to the Terms of Service and Privacy Policy to continue.');
      setConsentError(true);
      document.getElementById('terms-accepted')?.focus();
      setLoading(false);
      return;
    }

    const fullName = `${firstName.trim()} ${lastName.trim()}`.trim();

    try {
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: {
            full_name: fullName,
            first_name: firstName.trim(),
            last_name: lastName.trim(),
            mobile_number: mobile.trim() || null,
            terms_accepted_at: new Date().toISOString(),
            marketing_opt_in: marketingOptIn,
            notifications_opt_in: notificationsOptIn,
          },
          emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(signupPath(redirectTo))}`,
        },
      });

      if (error) throw error;

      // If session is present, email confirmation is disabled — update profile then go to dashboard
      if (data.session) {
        // Read UTM from URL params first, then fall back to cookies set by middleware
        const getCookie = (name: string) => {
          const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
          return match ? decodeURIComponent(match[1]) : null;
        };
        const utmData: Record<string, string | null> = {
          utm_source: searchParams.get('utm_source') || getCookie('pb_utm_source'),
          utm_medium: searchParams.get('utm_medium') || getCookie('pb_utm_medium'),
          utm_campaign: searchParams.get('utm_campaign') || getCookie('pb_utm_campaign'),
          utm_content: searchParams.get('utm_content') || getCookie('pb_utm_content'),
          utm_term: searchParams.get('utm_term') || getCookie('pb_utm_term'),
          gclid: searchParams.get('gclid') || getCookie('pb_gclid'),
          fbclid: searchParams.get('fbclid') || getCookie('pb_fbclid'),
        };
        // Determine signup source
        const signupSource = utmData.gclid ? 'google_ads'
          : utmData.fbclid ? 'meta_ads'
          : utmData.utm_source || 'organic';
        // Filter out nulls
        const utmUpdate: Record<string, string> = { signup_source: signupSource };
        for (const [key, val] of Object.entries(utmData)) {
          if (val) utmUpdate[key] = val;
        }

        await supabase.from('profiles').update({
          full_name: fullName,
          first_name: firstName.trim(),
          last_name: lastName.trim(),
          mobile_number: mobile.trim() || null,
          onboarded_at: new Date().toISOString(),
          ...utmUpdate,
        }).eq('id', data.user!.id);

        // Log signup attribution snapshot
        let refCode = searchParams.get('ref');
        try { refCode ||= localStorage.getItem('pb_ref'); } catch { /* optional attribution only */ }
        await supabase.from('signup_attribution').insert({
          user_id: data.user!.id,
          utm_source: utmData.utm_source || null,
          utm_medium: utmData.utm_medium || null,
          utm_campaign: utmData.utm_campaign || null,
          utm_content: utmData.utm_content || null,
          utm_term: utmData.utm_term || null,
          gclid: utmData.gclid || null,
          fbclid: utmData.fbclid || null,
          ref_code: refCode || null,
          landing_page: window.location.pathname,
        }).then(() => {});

        // If they opted out of notifications, sync it to preferences
        if (!notificationsOptIn) {
          try {
            await fetch('/api/notification-preferences', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                events: [
                  { event: 'dispute_reply', email: false, telegram: false, whatsapp: false, push: false },
                  { event: 'dispute_reminder', email: false, telegram: false, whatsapp: false, push: false },
                  { event: 'money_recovered', email: false, telegram: false, whatsapp: false, push: false },
                  { event: 'price_increase', email: false, telegram: false, whatsapp: false, push: false },
                  { event: 'deal_alert', email: false, telegram: false, whatsapp: false, push: false },
                  { event: 'targeted_deal', email: false, telegram: false, whatsapp: false, push: false },
                  { event: 'weekly_digest', email: false, telegram: false, whatsapp: false, push: false },
                ]
              })
            });
          } catch (e) {
            console.warn('Failed to sync notification opt out', e);
          }
        }

        // Process referral if ref code present
        if (refCode && data.user) {
          fetch('/api/referrals/process', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ referralCode: refCode, userId: data.user.id, email }),
          }).catch(() => {});
          try { localStorage.removeItem('pb_ref'); } catch { /* storage unavailable */ }
        }

        // Auto-trial removed (CLAUDE.md: "we don't grant trials
        // automatically on signup" — auto-trial caused silent downgrades
        // at expiry and meant tier gating was untestable). Users now
        // start on Free and explicitly upgrade via the pricing page.
        // The /api/founding-member endpoint still exists for admin-
        // initiated trial grants but is no longer called from signup.

        // Fire Awin S2S lead tracking — must be awaited before navigation
        const awinRes = await fetch('/api/awin/signup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: data.user!.id, email }),
        }).then(r => r.json()).catch(() => ({ awc: '' }));
        const awinAwc = awinRes.awc || '';

        // Send welcome email (fire and forget)
        fetch('/api/auth/welcome', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, name: firstName.trim(), userId: data.user!.id }),
        }).catch(() => {});

        // Renamed from 'user_signed_up' — the server fires that once per
        // new user from /api/auth/welcome (captureServer), so the client
        // copy double-counted email/password signups. This is now a
        // distinct funnel step: form submitted client-side.
        capture('user_signup_submitted', { email, referral: refCode || undefined, ...utmUpdate });

        // Store awc for fallback pixel — fired on dashboard (confirmation page)
        try {
          if (awinAwc) sessionStorage.setItem('awin_awc', awinAwc);
          sessionStorage.setItem('awin_ref', `signup-${data.user!.id}`);
        } catch { /* optional attribution must not block onboarding */ }

        // Preserve the original destination for deep links.
        router.replace(signupPath(redirectTo));
        router.refresh();
      } else {
        capture('user_signup_verify', { email });
        router.push('/auth/signup?verify=true');
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to create account');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="m-land-root">
      <MarkNav />
      <main className="auth-shell">
        <div className="auth-wrap">
          <div className="auth-head">
            <h1>Create your account</h1>
            <p>Start getting your money back today.</p>
          </div>

          <div className="auth-card">
            {verifyMode ? (
              <div className="auth-sent" role="status">
                <div className="icon">
                  <CheckCircle2 className="h-7 w-7" />
                </div>
                <h3>Check your email</h3>
                <p>
                  Open the confirmation link{email && <> sent to <strong>{email}</strong></>} in this browser to activate your account.
                </p>
                <Link className="back" href="/auth/login">Back to sign in</Link>
              </div>
            ) : (
              <>
                {/* Consent gate — sits above both signup paths so Google
                    OAuth and email/password both respect the same T&Cs
                    checkbox. Without this, Google skipped consent entirely
                    and `terms_accepted_at` only landed on email users. */}
                <div className={`consent${consentError ? ' consent--error' : ''}`}>
                  <label className="consent__row" htmlFor="terms-accepted">
                    <input
                      id="terms-accepted"
                      type="checkbox"
                      checked={termsAccepted}
                      aria-invalid={consentError || undefined}
                      aria-describedby={consentError ? 'terms-error' : undefined}
                      onChange={(e) => {
                        setTermsAccepted(e.target.checked);
                        if (e.target.checked && consentError) {
                          setConsentError(false);
                          setError('');
                        }
                      }}
                    />
                    <span>
                      I agree to the{' '}
                      <Link href="/terms-of-service">Terms of Service</Link>
                      {' '}and{' '}
                      <Link href="/privacy-policy">Privacy Policy</Link>.
                    </span>
                  </label>
                  {consentError && (
                    <p id="terms-error" className="consent__error" role="alert">
                      Tick this to create your account.
                    </p>
                  )}
                  <label className="consent__row consent__row--optional">
                    <input
                      type="checkbox"
                      checked={marketingOptIn}
                      onChange={(e) => setMarketingOptIn(e.target.checked)}
                    />
                    <span>
                      Send me the Paybacker newsletter — savings tips and
                      product updates (optional, unsubscribe anytime).
                    </span>
                  </label>
                  <label className="consent__row consent__row--optional">
                    <input
                      type="checkbox"
                      checked={notificationsOptIn}
                      onChange={(e) => setNotificationsOptIn(e.target.checked)}
                    />
                    <span>
                      I opt in to receive important alerts about my account and disputes via Email, SMS, Telegram or WhatsApp.
                    </span>
                  </label>
                </div>

                {!hideGoogleAuth && (
                  <button
                    type="button"
                    onClick={() => handleOAuth('google')}
                    disabled={loading}
                    className="oauth-btn"
                  >
                    <svg className="w-5 h-5" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
                      <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
                      <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
                      <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
                    </svg>
                    Continue with Google
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => handleOAuth('apple')}
                  disabled={loading}
                  className="oauth-btn"
                >
                  <svg className="w-5 h-5" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
                    <path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z"/>
                  </svg>
                  Continue with Apple
                </button>

                <div className="oauth-divider">
                  <span>Or continue with email</span>
                </div>

                <form onSubmit={handleSignup}>
                  <div className="field-row">
                    <div className="field">
                      <label htmlFor="first-name">First name</label>
                      <div className="field-control">
                        <User className="lead h-4 w-4" aria-hidden="true" />
                        <input
                          id="first-name"
                          type="text"
                          required
                          value={firstName}
                          onChange={(e) => setFirstName(e.target.value)}
                          placeholder="Jane"
                          autoComplete="given-name"
                        />
                      </div>
                    </div>
                    <div className="field">
                      <label htmlFor="last-name">Last name</label>
                      <div className="field-control">
                        <input
                          id="last-name"
                          type="text"
                          required
                          value={lastName}
                          onChange={(e) => setLastName(e.target.value)}
                          placeholder="Doe"
                          autoComplete="family-name"
                          className="no-icon"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="field">
                    <label htmlFor="signup-email">Email address</label>
                    <div className="field-control">
                      <Mail className="lead h-4 w-4" aria-hidden="true" />
                      <input
                        id="signup-email"
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@example.com"
                        autoComplete="email"
                      />
                    </div>
                  </div>

                  <div className="field">
                    <label htmlFor="signup-mobile">
                      Mobile number <span className="optional">(optional)</span>
                    </label>
                    <div className="field-control">
                      <Phone className="lead h-4 w-4" aria-hidden="true" />
                      <input
                        id="signup-mobile"
                        type="tel"
                        inputMode="tel"
                        value={mobile}
                        onChange={(e) => setMobile(e.target.value)}
                        placeholder="+44 7700 900000"
                        autoComplete="tel"
                      />
                    </div>
                  </div>

                  <PasswordField id="signup-password" kind="new" value={password} onChange={setPassword} />

                  {error && <div className="form-error" role="alert">{error}</div>}

                  <button
                    type="submit"
                    disabled={loading}
                    className="auth-submit"
                  >
                    {loading ? 'Creating account…' : 'Create account'}
                  </button>
                </form>

                <div className="auth-foot">
                  Already have an account?{' '}
                  <Link
                    href={redirectTo ? `/auth/login?redirect=${encodeURIComponent(redirectTo)}` : '/auth/login'}
                  >
                    Sign in
                  </Link>
                </div>
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
