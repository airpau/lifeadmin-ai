'use client';

export const runtime = 'edge';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2 } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { MarkNav } from '@/app/blog/_shared';
import PasswordField from '../PasswordField';
import { validPassword } from '../flow';
import '../../(marketing)/styles.css';
import '../auth.css';

type Account = { id: string; email?: string };

export default function UpdatePasswordPage() {
  const [account, setAccount] = useState<Account | null>();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  // The server callback exchanges the code before redirecting here. Ask
  // Supabase for the verified account, even on reload or direct visits.
  useEffect(() => {
    let cancelled = false;
    createClient().auth.getUser().then(({ data: { user } }) => {
      if (!cancelled) setAccount(user);
    }).catch(() => { if (!cancelled) setAccount(null); });
    return () => { cancelled = true; };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!account || saving) return;
    if (!validPassword(password)) {
      setError('Use at least 8 characters, including a letter and a number.');
      return;
    }
    if (password !== confirmation) {
      setError('Your passwords don’t match. Enter the same password in both fields.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const { auth } = createClient();
      const { data: { user } } = await auth.getUser();
      if (user?.id !== account.id) {
        setAccount(null);
        return;
      }
      const { error } = await auth.updateUser({ password });
      if (error) setError(error.message || 'Unable to update your password. Please try again.');
      else setSaved(true);
    } catch {
      setError('Could not save your password. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="m-land-root">
      <MarkNav />
      <main className="auth-shell">
        <div className="auth-wrap">
          <div className="auth-head">
            <h1>{saved ? 'Password updated' : 'Choose a new password'}</h1>
            {!saved && account?.email && <p>For {account.email}</p>}
          </div>
          <div className="auth-card">
            {account === undefined ? (
              <p role="status">Checking your account…</p>
            ) : !account ? (
              <div className="auth-sent" role="alert">
                <p>We couldn’t verify your session. Request another link and open it in this browser.</p>
                <Link className="back" href="/auth/reset-password">Request a new reset link</Link>
              </div>
            ) : saved ? (
              <div className="auth-sent" role="status">
                <div className="icon"><CheckCircle2 aria-hidden="true" /></div>
                <p>You can now use your new password to sign in.</p>
                <Link className="back" href="/dashboard">Go to dashboard</Link>
              </div>
            ) : (
              <form onSubmit={handleSubmit}>
                <PasswordField id="new-password" kind="new" label="New password" value={password} onChange={setPassword} />
                <PasswordField id="confirm-password" kind="confirm" label="Confirm new password" value={confirmation} onChange={setConfirmation} />
                {error && <div className="form-error" role="alert">{error}</div>}
                <button type="submit" className="auth-submit" disabled={saving}>
                  {saving ? 'Saving…' : 'Save new password'}
                </button>
              </form>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
