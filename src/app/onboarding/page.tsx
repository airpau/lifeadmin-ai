'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowRight, CalendarDays, Check, CircleCheck, FileText, Inbox, Loader2, Mail, Plus, ShieldCheck } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import styles from './setup.module.css';

const steps = ['Account', 'Your bills', 'Next steps'];
type Progress = { hasEmail: boolean; hasScan: boolean };

function Spinner() {
  return <Loader2 role="status" aria-label="Checking your account" className="animate-spin mx-auto" />;
}

function Setup() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [progress, setProgress] = useState<Progress | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const supabase = createClient();
      const { data: { user }, error } = await supabase.auth.getUser();
      if (cancelled) return;
      if (error && error.name !== 'AuthSessionMissingError') throw error;
      if (!user) {
        router.replace('/auth/login?redirect=/onboarding');
        return;
      }
      const emails = await supabase.from('email_connections').select('last_scanned_at')
        .eq('user_id', user.id).eq('status', 'active').is('archived_at', null);
      if (emails.error) throw emails.error;
      if (!cancelled) setProgress({
        hasEmail: !!emails.data?.length,
        hasScan: !!emails.data?.some(email => email.last_scanned_at),
      });
    };
    load().catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [router]);

  // Both old completion URLs and the new finish action land on Next steps.
  const requested = searchParams.get('step');
  const step = requested === '0' ? 0 : requested === '1' ? 1
    : progress?.hasEmail || requested === '2' || requested === '3' ? 2 : 1;

  useEffect(() => {
    if (!progress) return;
    createClient().rpc('fn_emit_onboarding_step', {
      p_step: steps[step],
      p_metadata: { has_email: progress.hasEmail, has_scan: progress.hasScan },
    }).then(() => {});
  }, [progress, step]);

  function goTo(n: number) {
    router.replace(`/onboarding?step=${n}`);
  }

  if (failed) return (
    <div className={styles.panel}>
      <h1>We couldn’t check your inbox settings</h1>
      <p role="alert">Try again or continue to your dashboard. You can finish setting up from your profile.</p>
      <button className={styles.primary} onClick={() => window.location.reload()}>Try again</button>
    </div>
  );
  if (!progress) return <Spinner />;

  const error = searchParams.get('error');
  return (
    <>
      <ol className={styles.steps} aria-label="Setup progress">
        {steps.map((title, index) => (
          <li key={title} aria-current={index === step ? 'step' : undefined}>
            <span aria-hidden="true">{index < step ? <Check size={16} /> : index + 1}</span>
            {title}
          </li>
        ))}
      </ol>
      <div className={styles.panel}>
        {error && <p className={styles.alert} role="alert">
          {error === 'access_denied' ? 'Inbox setup cancelled.' : 'We couldn’t connect your inbox.'} Try again or add a subscription manually.
        </p>}
        {step === 0 && (
          <>
            <CircleCheck className={styles.icon} aria-hidden="true" />
            <h1>Your account is ready</h1>
            <p>Add a subscription, check your inbox for bills or start a complaint. You can change your choices later in your profile.</p>
            <button className={styles.primary} onClick={() => goTo(1)}>Let’s get started <ArrowRight size={18} /></button>
          </>
        )}
        {step === 1 && (
          <>
            <h1>How would you like to start?</h1>
            <p>Look for recurring charges in receipts and renewal emails, or enter a bill yourself.</p>
            {progress.hasEmail ? (
              <button className={styles.choice} onClick={() => goTo(2)}>
                <CircleCheck aria-hidden="true" /><div><strong>Inbox connected</strong><span>Continue to your next steps.</span></div><ArrowRight aria-hidden="true" />
              </button>
            ) : (
              <section className={styles.inbox}>
                <h2><Mail size={20} /> Connect an inbox</h2>
                <p>You choose when to scan. Paybacker can read up to 90 days of email to find bills. Disconnect in your profile at any time.</p>
                <div>
                  <a href="/api/auth/google?from=onboarding">Gmail <ArrowRight size={16} /></a>
                  <a href="/api/auth/microsoft?from=onboarding">Outlook <ArrowRight size={16} /></a>
                  <Link href="/dashboard/profile?tab=accounts&connect_email=true">Other email <ArrowRight size={16} /></Link>
                </div>
              </section>
            )}
            <Link className={styles.choice} href="/dashboard/subscriptions?new=1">
              <Plus aria-hidden="true" /><div><strong>Add a subscription</strong><span>Enter a provider, price and billing cycle.</span></div><ArrowRight aria-hidden="true" />
            </Link>
            <div className={styles.footer}>
              <button onClick={() => goTo(0)}>← Back</button>
              <button onClick={() => goTo(2)}>{progress.hasEmail ? 'Continue' : 'Skip for now'}</button>
            </div>
          </>
        )}
        {step === 2 && (
          <>
            {progress.hasEmail ? <Inbox className={styles.icon} /> : <ShieldCheck className={styles.icon} />}
            <h1>{progress.hasEmail ? 'Your inbox is connected' : 'You’re all set'}</h1>
            {progress.hasEmail ? (
              <>
                <p>Open the scanner and choose Scan now. Clear recurring charges go into your tracker. You decide which other suggestions to keep.</p>
                <Link href="/dashboard#email-scanner" className={styles.choice}>
                  <Mail aria-hidden="true" /><strong>{progress.hasScan ? 'Review inbox findings' : 'Open the email scanner'}</strong><ArrowRight aria-hidden="true" />
                </Link>
              </>
            ) : <p>You can use Paybacker without connecting an inbox. Start with one of these tasks.</p>}
            <Link href="/dashboard/subscriptions?new=1" className={styles.choice}>
              <CalendarDays /><strong>Track a subscription</strong><ArrowRight />
            </Link>
            <Link href="/dashboard/disputes?new=1" className={styles.choice}>
              <FileText /><strong>Draft a complaint</strong><ArrowRight />
            </Link>
            <div className={styles.footer}>
              <button onClick={() => goTo(1)}>← Back</button>
              <Link className={styles.primary} href="/dashboard">Open dashboard <ArrowRight size={16} /></Link>
            </div>
          </>
        )}
      </div>
    </>
  );
}

export default function OnboardingPage() {
  return (
    <div className={styles.shell}>
      <header>
        <Link href="/">Pay<span>backer</span></Link>
        <Link href="/dashboard">Go to dashboard <ArrowRight size={16} /></Link>
      </header>
      <main><Suspense fallback={<Spinner />}><Setup /></Suspense></main>
    </div>
  );
}
