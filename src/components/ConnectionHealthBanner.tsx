'use client';

/**
 * Dashboard-wide banner surfaced when any of the user's email
 * connections is in a broken state — OAuth token expiry, IMAP auth
 * failure, or a recent error recorded by the Watchdog fetchers.
 *
 * Without this the user sees no sign that their alerts have stopped
 * flowing. Hitting "Reconnect" takes them to the appropriate OAuth
 * flow (or the IMAP profile tab for app-password connections).
 *
 * Dismissal is session-scoped (sessionStorage) — it reappears on the
 * next tab, because the underlying problem hasn't been fixed by
 * dismissing.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, X } from 'lucide-react';

interface UnhealthyEmail {
  id: string;
  email_address: string;
  provider_type: string;
  status: string;
  last_error: string;
}

const DISMISS_KEY = 'connection-health-banner-dismissed';

function reconnectPath(providerType: string): string {
  // Canonical + legacy aliases — matches the provider-gate sets in
  // /api/disputes/[id] so we're consistent across the codebase.
  const p = (providerType ?? '').toLowerCase();
  if (p === 'google' || p === 'gmail') return '/api/auth/google?reconnect=1';
  if (p === 'outlook' || p === 'microsoft') return '/api/auth/microsoft?reconnect=1';
  return '/dashboard/profile?tab=accounts';
}

function readableStatus(status: string, lastError: string): string {
  if (status === 'needs_reauth') return 'Sign-in expired';
  if (status === 'expired') return 'Access expired';
  if (status === 'disconnected') return 'Disconnected';
  if (lastError) return 'Sync error';
  return 'Needs attention';
}

export default function ConnectionHealthBanner() {
  const [email, setEmail] = useState<UnhealthyEmail[]>([]);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    // Respect a session-scoped dismiss.
    try {
      if (sessionStorage.getItem(DISMISS_KEY) === '1') return;
    } catch { /* private mode — fall through */ }

    let cancelled = false;
    fetch('/api/connections/health', { credentials: 'include' })
      .then((r) => r.ok ? r.json() : null)
      .then((d) => {
        if (cancelled || !d) return;
        setEmail(d.unhealthy_email ?? []);
      })
      .catch(() => { /* silent — banner just won't render */ });

    return () => { cancelled = true; };
  }, []);

  const total = email.length;
  if (dismissed || !total) return null;

  const handleDismiss = () => {
    setDismissed(true);
    try { sessionStorage.setItem(DISMISS_KEY, '1'); } catch { /* ignore */ }
  };

  const headline = total === 1
    ? `${email[0].email_address} — ${readableStatus(email[0].status, email[0].last_error)}`
    : `${total} inboxes need attention`;
  const explain = 'Reconnect your email to resume renewal reminders and dispute updates.';

  return (
    <div className="bg-amber-50 border-b border-amber-200 px-4 py-3">
      <div className="max-w-7xl mx-auto flex items-start gap-3">
        <AlertTriangle className="h-5 w-5 text-amber-600 flex-shrink-0 mt-0.5" />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-amber-900 break-words">{headline}</p>
          <p className="text-xs text-amber-700 mt-0.5">{explain}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {email.slice(0, 2).map((c) => (
              <a
                key={c.id}
                href={reconnectPath(c.provider_type)}
                className="inline-flex items-center break-all max-w-full gap-1.5 text-xs font-medium px-3 py-1.5 rounded-md bg-amber-600 hover:bg-amber-700 text-white transition-colors"
              >
                Reconnect {c.email_address}
              </a>
            ))}
            {total > 2 && (
              <Link
                href="/dashboard/profile?tab=accounts"
                className="inline-flex items-center break-all max-w-full gap-1.5 text-xs font-medium px-3 py-1.5 rounded-md bg-white border border-amber-300 text-amber-700 hover:bg-amber-100 transition-colors"
              >
                View all {total} in Profile
              </Link>
            )}
          </div>
        </div>
        <button
          onClick={handleDismiss}
          className="text-amber-700 hover:text-amber-900 p-1 flex-shrink-0"
          title="Dismiss for this session"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
