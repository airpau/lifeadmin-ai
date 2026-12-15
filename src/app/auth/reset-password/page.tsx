'use client';

export const runtime = 'edge';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Mail, MailCheck } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { MarkNav } from '@/app/blog/_shared';
import '../../(marketing)/styles.css';
import '../auth.css';

export default function ResetPasswordPage() {
  const searchParams = useSearchParams();
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState(searchParams.get('error') === 'recovery'
    ? 'This link has expired or could not be verified. Request a new one and open it in this browser.'
    : '');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const { error } = await createClient().auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/auth/update-password`,
      });
      if (error) setError(error.message || 'Could not send the link. Try again shortly.');
      else setSent(true);
    } catch {
      setError('Could not send the link. Check your connection and try again.');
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
            <h1>{sent ? 'Check your inbox' : 'Forgot your password?'}</h1>
            {!sent && <p>Enter your account email to request a reset link.</p>}
          </div>
          <div className="auth-card">
            {sent ? (
              <div className="auth-sent" role="status">
                <div className="icon"><MailCheck aria-hidden="true" /></div>
                <p>If there’s an account for <strong>{email.trim()}</strong>, you’ll receive a reset link. Open it in this browser.</p>
                <p>Check your spam folder if it hasn’t arrived.</p>
                <button type="button" className="back" onClick={() => setSent(false)}>Try a different email</button>
              </div>
            ) : (
              <form onSubmit={handleSubmit}>
                <div className="field">
                  <label htmlFor="reset-email">Email address</label>
                  <div className="field-control">
                    <Mail className="lead h-4 w-4" aria-hidden="true" />
                    <input
                      id="reset-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      autoComplete="email"
                      placeholder="you@example.com"
                      required
                      disabled={loading}
                    />
                  </div>
                </div>
                {error && <div className="form-error" role="alert">{error}</div>}
                <button type="submit" disabled={loading} className="auth-submit">
                  {loading ? 'Sending…' : 'Send reset link'}
                </button>
              </form>
            )}
            <div className="auth-foot"><Link href="/auth/login">Back to sign in</Link></div>
          </div>
          <div className="auth-foot">
            Need help? <a href="mailto:support@paybacker.co.uk">Contact support</a>
          </div>
        </div>
      </main>
    </div>
  );
}
