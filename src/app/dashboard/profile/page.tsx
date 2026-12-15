'use client';


import { capture } from '@/lib/posthog';
import { inboxAccounts, accountLabel, type InboxAccount } from '@/components/dashboard/inbox';
import { errorMessage } from '@/lib/error-message';
import { useEffect, useState, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { User, Mail, CreditCard, Clock, CheckCircle2, AlertCircle, Trash2, Pencil, Save, MapPin, Loader2, Sparkles, Download, Lock, X } from 'lucide-react';
import Link from 'next/link';
import { NotificationsManager } from '@/components/profile/NotificationsManager';
import { isAtLeastEssential, isAtLeastPro, TIER_PRICE_GBP } from '@/lib/tier-rank';
import { normalizeTier, tierDisplayName } from '@/lib/tier-utils';

interface Profile {
  email: string;
  full_name: string | null;
  first_name: string | null;
  last_name: string | null;
  phone: string | null;
  address: string | null;
  postcode: string | null;
  subscription_status: string | null;
  subscription_tier: string | null;
  stripe_subscription_id: string | null;
  total_money_recovered: number;
  total_tasks_completed: number;
  total_agents_run: number;
  created_at: string;
  trial_ends_at: string | null;
  founding_member: boolean;
}

function ProfileStatsSection({ supabase }: { supabase: ReturnType<typeof createClient> }) {
  const [lettersWritten, setLettersWritten] = useState(0);
  const [activeDisputes, setActiveDisputes] = useState(0);

  useEffect(() => {
    const load = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      // "Letters written" = number of complaint-letter tasks the user has
      // generated (each /api/complaints/generate insert is one letter).
      // The previous query counted rows in `disputes` instead, which is
      // a strict undercount — a single dispute often has multiple letters
      // (initial, follow-up, escalation, ombudsman draft).
      //
      // "Active disputes" = anything NOT in a terminal/closed status.
      // The previous query used `.eq('status','open')`, which is just one
      // of several active states. Disputes in `responded`, `escalated`,
      // `awaiting_user_input`, `still_open`, etc. were silently dropped
      // from the count — visible to the founder as "2 Active disputes"
      // when reality was substantially higher.
      const [letters, disputes] = await Promise.all([
        supabase
          .from('tasks')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', user.id)
          .eq('type', 'complaint_letter'),
        supabase
          .from('disputes')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', user.id)
          .not('status', 'in', '("resolved_won","resolved_partial","resolved_lost","closed")'),
      ]);
      setLettersWritten(letters.count || 0);
      setActiveDisputes(disputes.count || 0);
    };
    load();
  }, [supabase]);

  return (
    <div className="grid md:grid-cols-2 gap-6 mb-6">
      <div className="bg-white backdrop-blur-sm border border-slate-200/50 rounded-2xl shadow-[--shadow-card] p-6">
        <div className="bg-blue-500/10 w-12 h-12 rounded-full flex items-center justify-center mb-4">
          <CheckCircle2 className="h-6 w-6 text-blue-500" />
        </div>
        <h3 className="text-3xl font-bold text-slate-900 mb-1">
          {lettersWritten}
        </h3>
        <p className="text-slate-600 text-sm">Letters written</p>
      </div>

      <div className="bg-white backdrop-blur-sm border border-slate-200/50 rounded-2xl shadow-[--shadow-card] p-6">
        <div className="bg-purple-500/10 w-12 h-12 rounded-full flex items-center justify-center mb-4">
          <Clock className="h-6 w-6 text-purple-500" />
        </div>
        <h3 className="text-3xl font-bold text-slate-900 mb-1">
          {activeDisputes}
        </h3>
        <p className="text-slate-600 text-sm">Active disputes</p>
      </div>
    </div>
  );
}

function ConnectedAccountsSection({ supabase }: { supabase: ReturnType<typeof createClient> }) {
  const [emailError, setEmailError] = useState('');
  const [emailConns, setEmailConns] = useState<InboxAccount[]>([]);
  const [disconnecting, setDisconnecting] = useState<string | null>(null);
  const [justConnected, setJustConnected] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const active = emailConns.filter(e => e.status === 'active');
  const [loaded, setLoaded] = useState(false);
  const [showConnectModal, setShowConnectModal] = useState(false);
  const [connectEmail, setConnectEmail] = useState('');
  const [connectPassword, setConnectPassword] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [imapMode, setImapMode] = useState(false);

  useEffect(() => {
    const url = new URL(window.location.href);
    const success = ['gmail_connected', 'outlook_connected'].some(key => url.searchParams.get(key) === 'true');
    const failed = url.searchParams.get('error');
    const open = url.searchParams.get('connect_email') === 'true';
    if (open || success || failed) {
      for (const key of ['connect_email', 'gmail_connected', 'outlook_connected', 'error']) url.searchParams.delete(key);
      url.searchParams.set('tab', 'accounts');
      window.history.replaceState(window.history.state, '', url);
    }
    let cancelled = false;
    const load = async () => {
      if (open) setShowConnectModal(true);
      if (failed) setEmailError(failed === 'access_denied' ? 'Email connection cancelled. You can try again whenever you’re ready.' : 'We couldn’t connect this inbox. Try linking it again.');
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Sign in again');
      const emails = await inboxAccounts(supabase, user.id);
      if (cancelled) return;
      if (emails.error) throw emails.error;
      setEmailConns(emails.data);
      if (success && emails.data.some(e => e.status === 'active')) {
        setJustConnected(true);
        capture('inbox_connected', { surface: 'profile' });
      }
    };
    void load().catch(() => {
      if (!cancelled) setEmailError('Couldn’t load your email accounts. Reload to try again.');
    }).finally(() => { if (!cancelled) setLoaded(true); });
    return () => { cancelled = true; };
  }, [supabase]);

  useEffect(() => {
    if (showConnectModal) dialog.current?.showModal();
  }, [showConnectModal]);

  const closeConnect = () => {
    setShowConnectModal(false);
    setConnectError(null);
    setConnectEmail('');
    setConnectPassword('');
    setImapMode(false);
    setShowPassword(false);
  };

  const detectProvider = (email: string): { name: string; note?: string } => {
    const domain = email.split('@')[1]?.toLowerCase();
    const providers: Record<string, { name: string; note?: string }> = {
      'gmail.com': { name: 'Gmail', note: 'Requires an App Password if 2FA is enabled. Go to myaccount.google.com > Security > App Passwords.' },
      'googlemail.com': { name: 'Gmail', note: 'Requires an App Password if 2FA is enabled.' },
      'outlook.com': { name: 'Outlook' },
      'hotmail.com': { name: 'Outlook' },
      'hotmail.co.uk': { name: 'Outlook' },
      'live.com': { name: 'Outlook' },
      'live.co.uk': { name: 'Outlook' },
      'yahoo.com': { name: 'Yahoo', note: 'Yahoo requires an App Password (not your normal password). To generate one: go to login.yahoo.com → Account Security → Generate App Password → select "Other App" → copy the password and paste it here.' },
      'yahoo.co.uk': { name: 'Yahoo', note: 'Yahoo requires an App Password (not your normal password). To generate one: go to login.yahoo.com → Account Security → Generate App Password → select "Other App" → copy the password and paste it here.' },
      'icloud.com': { name: 'iCloud', note: 'iCloud requires an App-Specific Password. Go to appleid.apple.com → Sign-In and Security → App-Specific Passwords → Generate.' },
      'me.com': { name: 'iCloud', note: 'iCloud requires an App-Specific Password. Go to appleid.apple.com → Sign-In and Security → App-Specific Passwords → Generate.' },
      'btinternet.com': { name: 'BT' },
      'sky.com': { name: 'Sky' },
      'virginmedia.com': { name: 'Virgin Media' },
      'aol.com': { name: 'AOL' },
      'protonmail.com': { name: 'ProtonMail', note: 'Requires ProtonMail Bridge.' },
      'proton.me': { name: 'ProtonMail', note: 'Requires ProtonMail Bridge.' },
    };
    if (!domain) return { name: 'Email' };
    return providers[domain] || { name: domain };
  };

  const detectedProvider = connectEmail ? detectProvider(connectEmail) : null;

  const handleConnectEmail = async () => {
    if (!connectEmail || !connectPassword) return;
    setConnecting(true);
    setConnectError(null);
    try {
      const res = await fetch('/api/email/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: connectEmail, password: connectPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        setConnectError(data.error || 'Connection failed');
        return;
      }
      closeConnect();
      setEmailError('');
      // Reload emails
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        const emails = await inboxAccounts(supabase, user.id);
        if (emails.error) {
          setEmailError('Your inbox was linked. Reload to refresh your connections.');
          return;
        }
        setEmailConns(emails.data);
        setJustConnected(true);
        capture('inbox_connected', { surface: 'profile' });
      }
    } catch (err) {
      setConnectError(errorMessage(err, 'Connection failed'));
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnectEmail = async (id: string) => {
    try {
      if (disconnecting) return;
      setDisconnecting(id);
      setEmailError('');
      setJustConnected(false);
      const result = await fetch(`/api/email/connections?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!result.ok) throw new Error('Could not disconnect');
      setEmailConns((prev) => prev.filter((c) => c.id !== id));
    } catch {
      setEmailError('We couldn’t disconnect this email account. Try again.');
    } finally {
      setDisconnecting(null);
    }
  };

  return (
    <div className="bg-white backdrop-blur-sm border border-slate-200/50 rounded-2xl shadow-[--shadow-card] p-8 mb-6">
      <h2 style={{fontSize:18,fontWeight:700,letterSpacing:"-.01em",margin:"0 0 10px"}}>Connected inboxes</h2>
      {emailError && <p role="alert" className="mb-3 text-sm text-red-700">{emailError}</p>}
      <div className="space-y-4">
        {/* Email */}
        <div className="p-4 bg-slate-50/50 rounded-lg border border-slate-200/50">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 bg-red-500/10 rounded-lg flex items-center justify-center">
                <Mail className="h-6 w-6 text-red-400" />
              </div>
              <div>
                <h3 className="text-slate-900 font-semibold">Email Accounts</h3>
                <p className="text-sm text-slate-600">
                  {!loaded ? 'Loading…' : active.length
                    ? `${active.length} active · Scan when you need an update`
                    : 'Scan emails for bills and subscriptions'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <button onClick={() => setShowConnectModal(true)} className="text-sm text-emerald-600 bg-emerald-500/10 px-3 py-1 rounded-full border border-emerald-200 hover:bg-emerald-500/20 transition-all">
                {emailConns.length > 0 ? '+ Add Email' : 'Connect'}
              </button>
            </div>
          </div>
          {emailConns.map(e => (
            <div key={e.id} className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3 text-sm">
              <div className="min-w-0">
                <strong className="block break-all text-slate-800">{e.email_address}</strong>
                <p className={e.status === 'active' ? 'text-slate-600' : 'text-amber-800'}>{accountLabel(e)}</p>
              </div>
              <div className="flex items-center gap-4">
                {e.status !== 'active' && <button type="button" className="font-semibold text-emerald-800" onClick={() => {
                  setShowConnectModal(true);
                  setConnectEmail(e.email_address);
                  setImapMode(!['google', 'gmail', 'microsoft', 'outlook'].includes(e.provider_type));
                }}>Reconnect</button>}
                <button type="button" disabled={!!disconnecting} onClick={() => handleDisconnectEmail(e.id)}
                  aria-label={`Disconnect ${e.email_address}`} className="py-2 text-slate-600 hover:text-red-700">
                  {disconnecting === e.id ? 'Disconnecting…' : 'Disconnect'}
                </button>
              </div>
            </div>
          ))}
          {!!active.length && (
            <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
              <h3 className="font-semibold text-emerald-950">{justConnected ? 'Inbox connected. Ready for your first scan?' : 'Review bills from your email'}</h3>
              <p className="mt-1 text-sm text-slate-700">Open the scanner and choose Scan now. Review the provider, amount and renewal date before saving a bill.</p>
              <div className="mt-3 flex flex-wrap gap-4 text-sm font-semibold text-emerald-900">
                <Link href="/dashboard#email-scanner" className="underline">Open email scanner</Link>
                <Link href="/dashboard/subscriptions?view=review" className="underline">Review suggestions</Link>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Connect Email Modal */}
      {showConnectModal && (
        <dialog ref={dialog} aria-labelledby="connect-heading" className="m-auto w-[min(94vw,28rem)] overflow-visible rounded-2xl bg-white p-0 text-slate-900 backdrop:bg-black/60"
          onCancel={closeConnect} onClick={event => { if (event.target === event.currentTarget) closeConnect(); }}>
          <div className="card relative max-h-[90dvh] overflow-y-auto p-6 shadow-2xl">
            <button
              onClick={closeConnect}
              aria-label="Close"
              className="absolute top-2 right-2 text-slate-500 hover:text-slate-900 inline-flex items-center justify-center h-11 w-11 rounded-lg hover:bg-slate-100 active:bg-slate-200 transition-colors"
            >
              <X className="h-5 w-5" />
            </button>

            <div className="flex items-center gap-3 mb-6">
              <div className="bg-emerald-500/10 w-10 h-10 rounded-xl flex items-center justify-center">
                <Mail className="h-5 w-5 text-emerald-600" />
              </div>
              <div>
                <h3 id="connect-heading" className="text-lg font-bold text-slate-900">Connect Email</h3>
                <p className="text-slate-600 text-sm">Works with Gmail, Outlook, Yahoo, iCloud, and more</p>
              </div>
            </div>

            <div className="space-y-4">
              {/* Provider selector */}
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">Choose your email provider</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                     onClick={() => { window.location.href = '/api/auth/google?returnPath=/dashboard/profile'; }}
                    className="flex items-center gap-2 bg-slate-50 border border-slate-200 hover:border-emerald-500/50 rounded-lg px-4 py-3 transition-all text-left"
                  >
                    <span className="text-xl">📧</span>
                    <div>
                      <p className="text-slate-900 text-sm font-medium">Gmail</p>
                      <p className="text-slate-500 text-[10px]">One-click connect</p>
                    </div>
                  </button>
                  {/* /api/auth/microsoft, not the older /api/outlook/auth —
                      the microsoft route enforces the tier email cap and
                      guards against missing MICROSOFT_CLIENT_ID config,
                      matching the Gmail flow above. */}
                  <button
                     onClick={() => { window.location.href = '/api/auth/microsoft?returnPath=/dashboard/profile'; }}
                    className="flex items-center gap-2 bg-slate-50 border border-slate-200 hover:border-emerald-500/50 rounded-lg px-4 py-3 transition-all text-left"
                  >
                    <span className="text-xl">📬</span>
                    <div>
                      <p className="text-slate-900 text-sm font-medium">Outlook</p>
                      <p className="text-slate-500 text-[10px]">One-click connect</p>
                    </div>
                  </button>
                  <button onClick={() => { setImapMode(true); setConnectEmail(''); }} className="flex items-center gap-2 bg-slate-50 border border-slate-200 hover:border-emerald-500/50 rounded-lg px-4 py-3 transition-all text-left">
                    <span className="text-xl">📨</span>
                    <div>
                      <p className="text-slate-900 text-sm font-medium">Yahoo Mail</p>
                      <p className="text-slate-500 text-[10px]">App password required</p>
                    </div>
                  </button>
                  <button onClick={() => { setImapMode(true); setConnectEmail(''); }} className="flex items-center gap-2 bg-slate-50 border border-slate-200 hover:border-emerald-500/50 rounded-lg px-4 py-3 transition-all text-left">
                    <span className="text-xl">✉️</span>
                    <div>
                      <p className="text-slate-900 text-sm font-medium">Other</p>
                      <p className="text-slate-500 text-[10px]">iCloud, BT, Sky, etc.</p>
                    </div>
                  </button>
                </div>
              </div>

              {/* IMAP fields for Yahoo/Other */}
              {imapMode && (
                <>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">Email address</label>
                    <input
                      type="email"
                      value={connectEmail}
                      onChange={(e) => setConnectEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-4 py-2.5 text-slate-900 placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/50 text-sm"
                      autoFocus
                    />
                    {detectedProvider && connectEmail.length > 3 && connectEmail.includes('@') && (
                      <p className="text-xs text-emerald-600 mt-1.5 flex items-center gap-1">
                        <CheckCircle2 className="h-3 w-3" />
                        Detected: {detectedProvider.name}
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">Password or App Password</label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={connectPassword}
                        onChange={(e) => setConnectPassword(e.target.value)}
                        placeholder="Your email password"
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-4 py-2.5 pr-10 text-slate-900 placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/50 text-sm"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-900"
                      >
                         <Lock className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {detectedProvider?.note && (
                    <div className="bg-orange-500/10 border border-amber-200 rounded-lg px-3 py-2.5">
                      <p className="text-xs text-amber-600 leading-relaxed">{detectedProvider.note}</p>
                    </div>
                  )}

                  <button
                    onClick={handleConnectEmail}
                    disabled={connecting || !connectEmail || !connectEmail.includes('@') || !connectPassword}
                    className="w-full flex items-center justify-center gap-2 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 disabled:cursor-not-allowed text-slate-900 font-semibold px-5 py-2.5 rounded-lg transition-all text-sm"
                  >
                    {connecting ? (
                      <><Loader2 className="h-4 w-4 animate-spin" /> Connecting...</>
                    ) : (
                      <><Lock className="h-4 w-4" /> Connect Securely</>
                    )}
                  </button>
                </>
              )}

              {connectError && (
                <div className="bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2.5">
                  <p className="text-xs text-red-400">{connectError}</p>
                </div>
              )}

              <div className="flex items-start gap-2 bg-slate-50/50 rounded-lg px-3 py-2">
                <Sparkles className="h-3.5 w-3.5 text-green-400 shrink-0 mt-0.5" />
                <p className="text-xs text-slate-500">
                  Gmail and Outlook use their own sign-in pages. For other inboxes use an app password. Scans check messages for bills, renewals and possible complaints. Disconnect here at any time.
                </p>
              </div>
            </div>
          </div>
        </dialog>
      )}
    </div>
  );
}

export default function ProfilePage() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [portalLoading, setPortalLoading] = useState(false);
  const [portalError, setPortalError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({
    first_name: '',
    last_name: '',
    phone: '',
    address: '',
    postcode: '',
  });
  const [pendingChange, setPendingChange] = useState<{ type: string; tier?: string; date: string } | null>(null);
  const [renewalDate, setRenewalDate] = useState<string | null>(null);
  const [billingMessage, setBillingMessage] = useState<string | null>(null);
  
  const [newPassword, setNewPassword] = useState('');
  const [passwordLoading, setPasswordLoading] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState<{type: 'success' | 'error', text: string} | null>(null);

  const [section, setSection] = useState<'profile' | 'accounts' | 'subscription' | 'notifications' | 'privacy' | 'danger'>('profile');
  // /api/auth/google and /api/auth/microsoft bounce here with
  // ?email_limit_reached=1 when the user is over their plan's email cap.
  // Nothing read that param before, so the user landed on a normal
  // profile page with no explanation of why the connection failed.
  const [emailLimitReached, setEmailLimitReached] = useState(false);

  const [supabase] = useState(createClient);
  const router = useRouter();
  const searchParams = useSearchParams();

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPassword || newPassword.length < 8) {
      setPasswordMessage({ type: 'error', text: 'Password must be at least 8 characters long.' });
      return;
    }
    setPasswordLoading(true);
    setPasswordMessage(null);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      setPasswordMessage({ type: 'success', text: 'Password updated successfully!' });
      setNewPassword('');
      setTimeout(() => setPasswordMessage(null), 5000);
    } catch (err) {
      setPasswordMessage({ type: 'error', text: errorMessage(err, 'Failed to update password.') });
    } finally {
      setPasswordLoading(false);
    }
  };

  useEffect(() => {
    const fetchProfile = async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        
        if (user) {
          const { data } = await supabase
            .from('profiles')
            .select('*')
            .eq('id', user.id)
            .single();

          if (data) {
            const isTestUser = user.email?.toLowerCase() === 'sheva.tests.2026@outlook.com';
            
            setProfile({
              email: data.email,
              full_name: data.full_name,
              first_name: data.first_name,
              last_name: data.last_name,
              phone: data.phone,
              address: data.address,
              postcode: data.postcode,
              subscription_status: isTestUser ? 'active' : data.subscription_status,
              subscription_tier: isTestUser ? 'pro' : data.subscription_tier,
              stripe_subscription_id: data.stripe_subscription_id,
              total_money_recovered: data.total_money_recovered || 0,
              total_tasks_completed: data.total_tasks_completed || 0,
              total_agents_run: data.total_agents_run || 0,
              created_at: data.created_at,
              trial_ends_at: data.trial_ends_at || null,
              founding_member: data.founding_member || false,
            });
          }
        }
      } catch (error) {
        console.error('Error fetching profile:', error);
      } finally {
        setLoading(false);
      }
    };

    fetchProfile();

    // Sync subscription status from Stripe
    fetch('/api/stripe/sync', { method: 'POST' })
      .then(r => r.json())
      .then(data => {
        if (data.pendingChange) setPendingChange(data.pendingChange);
        if (data.currentPeriodEnd) {
          setRenewalDate(new Date(data.currentPeriodEnd).toLocaleDateString('en-GB', {
            day: 'numeric', month: 'long', year: 'numeric',
          }));
        }
        // If returning from billing portal, refetch profile to show updated tier
        if (searchParams.get('billing') === 'updated' && data.synced) {
          setBillingMessage('Your subscription has been updated.');
          setTimeout(() => setBillingMessage(null), 5000);
          // Refetch profile to pick up any tier changes
          fetchProfile();
        }
      })
      .catch(() => {});
  }, [supabase, searchParams]);

  // Surface the email-connection cap the OAuth routes redirected us for,
  // then strip the param so a refresh doesn't re-show the banner.
  useEffect(() => {
    const tab = searchParams.get('tab');
    if (tab === 'profile' || tab === 'accounts' || tab === 'notifications' || tab === 'subscription' || tab === 'privacy') {
      setSection(tab);
    }
    if (searchParams.get('connect_email') === 'true' || searchParams.get('gmail_connected') === 'true'
      || searchParams.get('outlook_connected') === 'true' || searchParams.has('error')) setSection('accounts');
    if (searchParams.get('email_limit_reached') === '1') {
      setEmailLimitReached(true);
      setSection('accounts');
      const url = new URL(window.location.href);
      url.searchParams.delete('email_limit_reached');
      window.history.replaceState({}, '', url.pathname + url.search);
    }
  }, [searchParams]);

  const startEditing = () => {
    setEditForm({
      first_name: profile?.first_name || '',
      last_name: profile?.last_name || '',
      phone: profile?.phone || '',
      address: profile?.address || '',
      postcode: profile?.postcode || '',
    });
    setEditing(true);
  };

  const handleSaveProfile = async () => {
    setSaving(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const fullName = [editForm.first_name, editForm.last_name].filter(Boolean).join(' ');

      await supabase.from('profiles').update({
        first_name: editForm.first_name || null,
        last_name: editForm.last_name || null,
        full_name: fullName || null,
        phone: editForm.phone || null,
        address: editForm.address || null,
        postcode: editForm.postcode?.toUpperCase().trim() || null,
      }).eq('id', user.id);

      setProfile(prev => prev ? {
        ...prev,
        first_name: editForm.first_name || null,
        last_name: editForm.last_name || null,
        full_name: fullName || null,
        phone: editForm.phone || null,
        address: editForm.address || null,
        postcode: editForm.postcode?.toUpperCase().trim() || null,
      } : null);

      setEditing(false);
      setSaveMessage('Profile updated');
      setTimeout(() => setSaveMessage(null), 3000);
    } catch (err) {
      console.error('Failed to save profile:', err);
    } finally {
      setSaving(false);
    }
  };

  const handleManageBilling = async () => {
    setPortalLoading(true);
    setPortalError(null);
    try {
      const res = await fetch('/api/stripe/portal', { method: 'POST' });
      const data = await res.json();
      if (data.url) {
        window.location.href = data.url;
      } else {
        setPortalError(data.error || 'Please try again or contact support at support@paybacker.co.uk');
        setPortalLoading(false);
      }
    } catch {
      setPortalError('Failed to open billing portal. Please try again or contact support at support@paybacker.co.uk');
      setPortalLoading(false);
    }
  };

  const handleExportData = async () => {
    setExporting(true);
    try {
      const res = await fetch('/api/account/export', { method: 'POST' });
      if (!res.ok) throw new Error('Export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `paybacker-data-export-${new Date().toISOString().split('T')[0]}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      alert('Failed to export data. Please contact support@paybacker.co.uk');
    } finally {
      setExporting(false);
    }
  };

  const handleDeleteAccount = async () => {
    setDeleting(true);
    try {
      const res = await fetch('/api/account/delete', { method: 'DELETE' });
      if (!res.ok) throw new Error('Delete failed');
      await supabase.auth.signOut();
      router.push('/?deleted=true');
    } catch {
      alert('Failed to delete account. Please contact support@paybacker.co.uk');
      setDeleting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="h-8 w-8 text-amber-500 animate-spin" />
      </div>
    );
  }

  const memberSince = profile?.created_at 
    ? new Date(profile.created_at).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
    : 'Unknown';

  // Trust the DB tier unless the webhook has explicitly marked the
  // subscription as terminated. past_due / unpaid / incomplete are
  // retry states — the user keeps their tier while Stripe reattempts
  // the payment, matching CLAUDE.md's "demotion is webhook-driven"
  // rule and getEffectiveTier in plan-limits.ts.
  const status = profile?.subscription_status ?? '';
  const terminated = ['canceled', 'cancelled', 'expired', 'incomplete_expired'].includes(status);
  const hasActiveStripe = !!profile?.stripe_subscription_id;
  const effectiveTier = (profile?.subscription_tier && !terminated)
    ? profile.subscription_tier
    : 'free';

  const subscriptionBadge = () => {
    const colors = {
      free: 'bg-slate-100 text-slate-600 border-slate-500/30',
      essential: 'bg-emerald-500/10 text-emerald-600 border-emerald-200',
      pro: 'bg-purple-500/10 text-purple-400 border-purple-500/30',
    };

    return (
      <span className={`px-3 py-1 rounded-full text-sm font-semibold border ${colors[effectiveTier as keyof typeof colors]}`}>
        {effectiveTier.charAt(0).toUpperCase() + effectiveTier.slice(1)}
      </span>
    );
  };

  const subscriptionStatusLabel = () => {
    const tier = profile?.subscription_tier;
    const status = profile?.subscription_status;
    const tierLabel = tier ? tier.charAt(0).toUpperCase() + tier.slice(1) : 'Free';

    if (!tier || tier === 'free' || !hasActiveStripe) {
      return <span className="text-slate-900 font-semibold">Free Plan</span>;
    }
    if (status === 'active') {
      return <span className="text-slate-900 font-semibold">{tierLabel} — Active</span>;
    }
    if (status === 'trialing') {
      return <span className="text-slate-900 font-semibold">{tierLabel} — Trial</span>;
    }
    if (status === 'past_due') {
      return <span className="text-red-400 font-semibold">{tierLabel} — Payment overdue</span>;
    }
    if (status === 'canceled') {
      return <span className="text-slate-600 font-semibold">{tierLabel} — Cancelled</span>;
    }
    if (status === 'paused') {
      return <span className="text-slate-600 font-semibold">{tierLabel} — Paused</span>;
    }
    return <span className="text-slate-900 font-semibold capitalize">{status || 'Free'}</span>;
  };

  const SECTIONS: { k: 'profile' | 'accounts' | 'subscription' | 'notifications' | 'privacy' | 'danger'; t: string }[] = [
    { k: 'profile', t: 'Profile' },
    { k: 'accounts', t: 'Email accounts' },
    { k: 'subscription', t: 'Subscription' },
    { k: 'notifications', t: 'Notifications' },
    { k: 'privacy', t: 'Privacy & data' },
    { k: 'danger', t: 'Delete account' },
  ];

  return (
    <div className="max-w-7xl mx-auto w-full">
      {/* Billing update message */}
      {billingMessage && (
        <div className="mb-6 bg-green-500/10 border border-green-500/30 rounded-xl p-4 text-green-400 text-sm font-medium flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4" />
          {billingMessage}
        </div>
      )}

      {/* Email connection cap — set by /api/auth/google and
          /api/auth/microsoft via ?email_limit_reached=1 */}
      {emailLimitReached && (
        <div className="mb-6 bg-amber-500/10 border border-amber-500/30 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-2">
            <AlertCircle className="h-4 w-4 text-amber-400 mt-0.5 flex-shrink-0" />
            <div>
              <p className="text-sm font-semibold text-amber-300">
                Email account not connected
              </p>
              <p className="text-sm text-amber-200/80 mt-1">
                {profile?.subscription_tier === 'essential'
                  ? "You've used all 3 email connections included with Essential. Pro gives you unlimited email accounts."
                  : "You've used your free email connection. Essential includes 3 email accounts, and Pro is unlimited."}
              </p>
            </div>
          </div>
          <Link
            href="/pricing"
            className="shrink-0 inline-flex items-center justify-center px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-900 text-sm font-semibold transition-colors"
          >
            {profile?.subscription_tier === 'essential' ? 'Upgrade to Pro' : 'See plans'}
          </Link>
        </div>
      )}

      {/* Header (batch5 ProfileSettings) */}
      <div className="page-title-row" style={{marginBottom:12}}>
        <div>
          <h1 className="page-title">{profile?.full_name || 'Your profile'}</h1>
          {/* tierDisplayName, not manual capitalisation — that rendered
              "Dispute_pro" for the tiers above Pro. */}
          <p className="page-sub">{profile?.email} · Paybacker {tierDisplayName(profile?.subscription_tier)} · Member since {memberSince}</p>
        </div>
      </div>

      {/* Section tabs */}
      <div style={{borderBottom:'1px solid #E5E7EB',marginBottom:16}}>
        <div style={{display:'flex',gap:4,overflowX:'auto'}}>
          {SECTIONS.map(s => (
            <button
              key={s.k}
              onClick={() => setSection(s.k)}
              style={{
                padding:'10px 14px',
                fontSize:12.5,
                fontWeight:600,
                background:'transparent',
                border:'none',
                borderBottom: section === s.k ? '2px solid #0B1220' : '2px solid transparent',
                color: section === s.k ? '#0B1220' : '#6B7280',
                cursor:'pointer',
                whiteSpace:'nowrap',
                fontFamily:'inherit',
              }}
            >
              {s.t}
            </button>
          ))}
        </div>
      </div>

      {section === 'profile' && (<>
      {/* Account Info */}
      <div className="bg-white backdrop-blur-sm border border-slate-200/50 rounded-2xl shadow-[--shadow-card] p-8 mb-6">
        <div className="flex items-start justify-between mb-6">
          <div className="flex items-center gap-4">
            <div className="w-16 h-16 bg-gradient-to-br from-emerald-500 to-emerald-500 rounded-full flex items-center justify-center">
              <User className="h-8 w-8 text-slate-900" />
            </div>
            <div>
              <h2 className="text-2xl font-bold text-slate-900">{profile?.full_name || 'User'}</h2>
              <p className="text-slate-600 flex items-center gap-2 mt-1">
                <Mail className="h-4 w-4" />
                {profile?.email}
              </p>
            </div>
          </div>
          {subscriptionBadge()}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6 pt-6 border-t border-slate-200/50">
          <div>
            <p className="text-sm text-slate-500 mb-1">Member since</p>
            <p className="text-slate-900 font-semibold">{memberSince}</p>
          </div>
          <div>
            <p className="text-sm text-slate-500 mb-1">Subscription status</p>
            {subscriptionStatusLabel()}
          </div>
        </div>
      </div>

      {/* Personal Details */}
      <div className="bg-white backdrop-blur-sm border border-slate-200/50 rounded-2xl shadow-[--shadow-card] p-8 mb-6">
        <div className="flex items-center justify-between mb-6">
          <h2 style={{fontSize:18,fontWeight:700,letterSpacing:"-.01em",margin:"0 0 10px"}}>
            <MapPin className="h-5 w-5 text-emerald-600" />
            Personal Details
          </h2>
          {!editing && (
            <button onClick={startEditing} className="flex items-center gap-2 text-sm text-slate-600 hover:text-slate-900 transition-all">
              <Pencil className="h-4 w-4" />
              Edit
            </button>
          )}
        </div>

        {saveMessage && (
          <div className="mb-4 bg-green-500/10 border border-green-500/30 rounded-lg p-3 text-green-400 text-sm flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4" />
            {saveMessage}
          </div>
        )}

        {editing ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">First name</label>
                <input
                  type="text"
                  value={editForm.first_name}
                  onChange={(e) => setEditForm({ ...editForm, first_name: e.target.value })}
                  className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200/50 rounded-lg text-slate-900 placeholder-slate-500 focus:outline-none focus:border-emerald-500 text-sm"
                  placeholder="First name"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Last name</label>
                <input
                  type="text"
                  value={editForm.last_name}
                  onChange={(e) => setEditForm({ ...editForm, last_name: e.target.value })}
                  className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200/50 rounded-lg text-slate-900 placeholder-slate-500 focus:outline-none focus:border-emerald-500 text-sm"
                  placeholder="Last name"
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Phone number</label>
              <input
                type="tel"
                value={editForm.phone}
                onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200/50 rounded-lg text-slate-900 placeholder-slate-500 focus:outline-none focus:border-emerald-500 text-sm"
                placeholder="07xxx xxxxxx"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Address</label>
              <input
                type="text"
                value={editForm.address}
                onChange={(e) => setEditForm({ ...editForm, address: e.target.value })}
                className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200/50 rounded-lg text-slate-900 placeholder-slate-500 focus:outline-none focus:border-emerald-500 text-sm"
                placeholder="House number, street, city"
              />
            </div>

            <div className="max-w-xs">
              <label className="block text-sm font-medium text-slate-700 mb-1.5">Postcode</label>
              <input
                type="text"
                value={editForm.postcode}
                onChange={(e) => setEditForm({ ...editForm, postcode: e.target.value })}
                className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200/50 rounded-lg text-slate-900 placeholder-slate-500 focus:outline-none focus:border-emerald-500 text-sm uppercase"
                placeholder="SW1A 1AA"
                maxLength={8}
              />
            </div>

            <p className="text-xs text-slate-500">Your address is used to auto-fill complaint letters. We never share your personal details.</p>

            <div className="flex gap-3 pt-2">
              <button
                onClick={() => setEditing(false)}
                className="px-5 py-2.5 cta-ghost rounded-xl transition-all text-sm"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveProfile}
                disabled={saving}
                className="flex items-center gap-2 px-5 py-2.5 cta font-semibold rounded-xl transition-all text-sm disabled:opacity-50"
              >
                <Save className="h-4 w-4" />
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <p className="text-xs text-slate-500 mb-0.5">Name</p>
              <p className="text-slate-900 text-sm">{profile?.full_name || 'Not set'}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500 mb-0.5">Phone</p>
              <p className="text-slate-900 text-sm">{profile?.phone || 'Not set'}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500 mb-0.5">Address</p>
              <p className="text-slate-900 text-sm">{profile?.address || 'Not set'}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500 mb-0.5">Postcode</p>
              <p className="text-slate-900 text-sm">{profile?.postcode || 'Not set'}</p>
            </div>
          </div>
        )}
      </div>

      {/* Security Details */}
      <div className="bg-white backdrop-blur-sm border border-slate-200/50 rounded-2xl shadow-[--shadow-card] p-8 mb-6">
        <h2 style={{fontSize:18,fontWeight:700,letterSpacing:"-.01em",margin:"0 0 10px"}}>
          <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="lucide lucide-shield h-5 w-5 text-emerald-600"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2-1 4-2 7-2 2.94 0 5 1 7 2a1 1 0 0 1 1 1v7z"/></svg>
          Security
        </h2>
        
        <form onSubmit={handleChangePassword} className="max-w-md space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-2">New Password <span className="text-slate-500 font-normal">(min 8 characters)</span></label>
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200/50 rounded-lg text-slate-900 placeholder-slate-500 focus:outline-none focus:border-emerald-500 text-sm"
              placeholder="••••••••"
             />
          </div>
          {passwordMessage && (
            <p className={`text-sm ${passwordMessage.type === 'success' ? 'text-green-400' : 'text-red-400'}`}>
              {passwordMessage.text}
            </p>
          )}
          <button
            type="submit"
            disabled={passwordLoading || newPassword.length < 8}
            className="px-5 py-2.5 cta-ghost rounded-xl transition-all text-sm font-semibold disabled:opacity-50"
          >
            {passwordLoading ? 'Updating...' : 'Update Password'}
          </button>
        </form>
      </div>

      {/* Profile Completeness */}
      {(() => {
        const fields = [
          { label: 'Name', filled: !!profile?.full_name },
          { label: 'Phone', filled: !!profile?.phone },
          { label: 'Address', filled: !!profile?.address },
          { label: 'Postcode', filled: !!profile?.postcode },
        ];
        const filledCount = fields.filter(f => f.filled).length;
        const percent = Math.round((filledCount / fields.length) * 100);
        if (percent === 100) return null;
        return (
          <div className="bg-white backdrop-blur-sm border border-slate-200/50 rounded-2xl shadow-[--shadow-card] p-5 mb-6">
            <div className="flex items-center justify-between mb-2">
              <p className="text-sm font-semibold text-slate-900">Profile {percent}% complete</p>
              <p className="text-xs text-slate-500">{filledCount}/{fields.length} fields</p>
            </div>
            <div className="w-full bg-slate-100 rounded-full h-2 mb-3">
              <div
                className="bg-gradient-to-r from-emerald-500 to-emerald-500 h-2 rounded-full transition-all duration-500"
                style={{ width: `${percent}%` }}
              />
            </div>
            <p className="text-xs text-slate-600">
              Complete your profile to auto-fill complaint letters.
              {!profile?.full_name && ' Add your name.'}
              {!profile?.phone && ' Add your phone number.'}
              {!profile?.address && ' Add your address.'}
              {!profile?.postcode && ' Add your postcode.'}
            </p>
            {!editing && (
              <button onClick={startEditing} className="mt-2 text-xs text-emerald-600 hover:text-emerald-500 font-medium transition-all">
                Complete profile
              </button>
            )}
          </div>
        );
      })()}

      {/* Stats */}
      <ProfileStatsSection supabase={supabase} />
      </>)}

      {section === 'subscription' && (<>
      {/* Your Plan */}
      {(() => {
        const isTrialUser = profile?.subscription_status === 'trialing' && !profile?.stripe_subscription_id && effectiveTier !== 'free';
        const trialEnd = profile?.trial_ends_at ? new Date(profile.trial_ends_at) : null;
        const trialDays = trialEnd ? Math.max(0, Math.ceil((trialEnd.getTime() - Date.now()) / (1000 * 60 * 60 * 24))) : null;

        return (
          <div className="bg-white backdrop-blur-sm border border-slate-200/50 rounded-2xl shadow-[--shadow-card] p-8 mb-6">
            <h2 style={{fontSize:18,fontWeight:700,letterSpacing:"-.01em",margin:"0 0 10px"}}>
              <Sparkles className="h-5 w-5 text-emerald-600" />
              Your Plan
            </h2>
            <div className="flex items-center justify-between">
              <div>
                {/* Badge colour is per-tier, then rank-based as a fallback —
                    an if-chain keyed on 'pro' / 'essential' dropped Household
                    into the grey "Free" styling. */}
                <span className={`inline-block text-sm font-semibold px-3 py-1 rounded-full ${
                  isTrialUser ? 'bg-amber-100 text-amber-600' :
                  effectiveTier === 'household' ? 'bg-sky-500/10 text-sky-600' :
                  isAtLeastPro(effectiveTier) ? 'bg-brand-400/10 text-brand-400' :
                  isAtLeastEssential(effectiveTier) ? 'bg-emerald-500/10 text-emerald-600' :
                  'bg-slate-400/10 text-slate-600'
                }`}>
                  {isTrialUser ? 'Pro Trial' : tierDisplayName(effectiveTier)}
                </span>
                <p className="text-slate-600 text-sm mt-2">
                  {isTrialUser
                    ? `Free for 14 days${trialDays !== null ? ` — ${trialDays} days left on your free trial` : ''}`
                    : effectiveTier === 'free'
                    ? '3 letters/month, one-time scans. Upgrade for unlimited access.'
                    : effectiveTier === 'essential'
                    ? 'Unlimited letters, inbox scans and renewal reminders.'
                    : effectiveTier === 'household'
                    ? 'Everything in Pro, for up to 4 people. Each person has their own private login.'
                    : 'Everything in Essential plus CSV downloads and priority support.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 justify-end">
                {/* Household owners and members both need a route to seat
                    management — the sidebar has one, but the plan card is
                    where someone looks when they are thinking about their
                    subscription. */}
                {effectiveTier === 'household' && (
                  <Link href="/dashboard/settings/household" className="cta-ghost px-4 py-2 rounded-lg transition-all text-sm whitespace-nowrap">
                    Manage seats
                  </Link>
                )}
                {isTrialUser ? (
                  <Link href="/pricing" className="cta font-semibold px-4 py-2 rounded-lg transition-all text-sm whitespace-nowrap">
                    Subscribe to keep Pro
                  </Link>
                ) : effectiveTier === 'free' ? (
                  <Link href="/pricing" className="cta font-semibold px-4 py-2 rounded-lg transition-all text-sm whitespace-nowrap">
                    Upgrade Plan
                  </Link>
                ) : (
                  <button onClick={handleManageBilling} disabled={portalLoading} className="cta-ghost px-4 py-2 rounded-lg transition-all text-sm whitespace-nowrap">
                    {portalLoading ? 'Loading...' : 'Manage Billing'}
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      </>)}

      {section === 'accounts' && (<>
      {/* Connected Accounts */}
      <ConnectedAccountsSection supabase={supabase} />
      </>)}

      {/* Legal links — always visible */}
      <div className="flex gap-4 text-xs text-slate-500 mb-6">
        <a href="/privacy-policy" className="hover:text-slate-900 transition-all">Privacy Policy</a>
        <a href="/terms-of-service" className="hover:text-slate-900 transition-all">Terms of Service</a>
      </div>

      {section === 'subscription' && (<>
      {/* Subscription Management */}
      <div className="bg-white backdrop-blur-sm border border-slate-200/50 rounded-2xl shadow-[--shadow-card] p-8">
        <h2 style={{fontSize:18,fontWeight:700,letterSpacing:"-.01em",margin:"0 0 10px"}}>Subscription</h2>
        
        {effectiveTier === 'free' ? (
          <div className="text-center py-8">
            <AlertCircle className="h-12 w-12 text-slate-500 mx-auto mb-4" />
            <h3 className="text-lg font-semibold text-slate-900 mb-2">Upgrade to unlock more</h3>
            <p className="text-slate-600 mb-6">
              Get unlimited complaints, scanning, and lower success fees
            </p>
            <a
              href="/pricing"
              className="inline-flex items-center gap-2 bg-gradient-to-r from-emerald-500 to-emerald-500 hover:from-emerald-500 hover:to-emerald-600 text-slate-900 font-semibold px-6 py-3 rounded-lg transition-all"
            >
              Upgrade Plan
            </a>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between p-4 bg-slate-50/50 rounded-lg">
              <div>
                <h3 className="text-slate-900 font-semibold">{tierDisplayName(effectiveTier)} Plan</h3>
                <p className="text-sm text-slate-600">
                  {/* Price from TIER_PRICE_GBP — the old essential/else ternary
                      billed Household users at Pro's £9.99. */}
                  £{TIER_PRICE_GBP[normalizeTier(effectiveTier)].monthly.toFixed(2)}/month
                </p>
                {renewalDate && !pendingChange && (
                  <p className="text-xs text-slate-500 mt-1">Renews {renewalDate}</p>
                )}
              </div>
              <button
                onClick={handleManageBilling}
                disabled={portalLoading}
                className="inline-flex items-center gap-2 cta-ghost font-semibold px-4 py-2 rounded-lg transition-all text-sm disabled:opacity-50"
              >
                <CreditCard className="h-4 w-4" />
                {portalLoading ? 'Loading...' : 'Manage Billing'}
              </button>
            </div>

            {/* Pending downgrade or cancellation notice */}
            {pendingChange && (
              <div className="flex items-start gap-3 p-4 rounded-lg border bg-emerald-500/5 border-emerald-200">
                <AlertCircle className="h-5 w-5 flex-shrink-0 mt-0.5 text-emerald-600" />
                <div>
                  {pendingChange.type === 'cancel' ? (
                    <>
                      <p className="text-sm text-emerald-600 font-medium">Subscription set to not renew</p>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Your {effectiveTier} plan will not renew after {pendingChange.date}. You keep full access until then. To continue your subscription, click Manage Billing and reactivate.
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="text-sm text-emerald-600 font-medium">
                        Changing to {pendingChange.tier?.charAt(0).toUpperCase()}{pendingChange.tier?.slice(1)}
                      </p>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Your plan will change to {pendingChange.tier?.charAt(0).toUpperCase()}{pendingChange.tier?.slice(1)} on {pendingChange.date}. You keep {effectiveTier?.charAt(0).toUpperCase()}{effectiveTier?.slice(1)} access until then.
                      </p>
                    </>
                  )}
                </div>
              </div>
            )}

            {portalError && (
              <p className="text-xs text-red-400 mt-2">{portalError}</p>
            )}
            <p className="text-xs text-slate-500">
              Manage, upgrade, downgrade or cancel anytime via the billing portal.
            </p>
          </div>
        )}
      </div>
      </>)}

      {section === 'notifications' && (<>
        <div className="bg-white backdrop-blur-sm border border-slate-200/50 rounded-2xl p-8 mt-6">
          <NotificationsManager />
        </div>
      </>)}

      {section === 'privacy' && (<>
      {/* Data Export — GDPR Right to Portability */}
      <div className="bg-white backdrop-blur-sm border border-slate-200 rounded-2xl p-8 mt-6">
        <h2 style={{fontSize:18,fontWeight:700,letterSpacing:"-.01em",margin:"0 0 10px"}}>
          <Download className="h-5 w-5 text-emerald-600" />
          Download My Data
        </h2>
        <p className="text-slate-600 text-sm mb-6">
          Download a copy of all your Paybacker data in JSON format — profile,
          subscriptions, disputes, and more. This is your right under GDPR Article 20.
        </p>
        <button
          onClick={handleExportData}
          disabled={exporting}
          className="bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-200 text-emerald-600 font-semibold px-5 py-2.5 rounded-lg transition-all text-sm disabled:opacity-50 inline-flex items-center gap-2"
        >
          {exporting ? <><Loader2 className="h-4 w-4 animate-spin" /> Preparing export...</> : <><Download className="h-4 w-4" /> Download my data</>}
        </button>
      </div>

      </>)}

      {section === 'danger' && (<>
      {/* Danger Zone — Delete Account */}
      <div className="bg-white backdrop-blur-sm border border-red-900/50 rounded-2xl p-8 mt-6">
        <h2 style={{fontSize:18,fontWeight:700,letterSpacing:"-.01em",margin:"0 0 10px"}}>
          <Trash2 className="h-5 w-5 text-red-400" />
          Delete Account
        </h2>
        <p className="text-slate-600 text-sm mb-6">
          Permanently delete your account and all associated data — complaint letters, subscription history,
          email connections, and usage logs. This action cannot be undone.
        </p>

        {!deleteConfirm ? (
          <button
            onClick={() => setDeleteConfirm(true)}
            className="bg-red-900/30 hover:bg-red-900/50 border border-red-800 text-red-400 font-semibold px-5 py-2.5 rounded-lg transition-all text-sm"
          >
            Delete my account and all data
          </button>
        ) : (
          <div className="bg-red-950/50 border border-red-800 rounded-xl p-5">
            <p className="text-red-300 font-semibold mb-4">
              Are you sure? This will permanently delete all your data and cannot be reversed.
            </p>
            <div className="flex gap-3">
              <button
                onClick={handleDeleteAccount}
                disabled={deleting}
                className="bg-red-600 hover:bg-red-700 text-slate-900 font-semibold px-5 py-2.5 rounded-lg transition-all text-sm disabled:opacity-50"
              >
                {deleting ? 'Deleting...' : 'Yes, delete everything'}
              </button>
              <button
                onClick={() => setDeleteConfirm(false)}
                className="cta-ghost px-5 py-2.5 rounded-lg transition-all text-sm"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
      </>)}
    </div>
  );
}
