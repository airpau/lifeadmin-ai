'use client';

/**
 * NotificationBell
 *
 * Dashboard header widget: bell icon + unread pulse, click opens a popover
 * listing the most recent notifications. Used by the Watchdog feature to
 * surface auto-imported dispute replies, but generic — any future notification
 * type with `type`, `title`, `body`, `link_url` will render here.
 *
 * Data flow:
 *   - Polls GET /api/notifications/unread-count every 60s.
 *   - Opens GET /api/notifications?limit=15 on click.
 *   - Clicking a notification routes to `link_url` and POSTs mark-read.
 *   - "Mark all as read" calls mark-read with { all: true }.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { readEvent, markNotificationsRead, markRows, notificationDestination } from '@/components/dashboard/notifications';
import { useRouter } from 'next/navigation';
import { Bell, Mail, FileText, Sparkles, X } from 'lucide-react';

interface Notification {
  id: string;
  type: string;
  title: string;
  body: string | null;
  link_url: string | null;
  dispute_id: string | null;
  metadata: Record<string, unknown> | null;
  read_at: string | null;
  created_at: string;
}

const ICON_FOR_TYPE: Record<string, typeof Bell> = {
  dispute_reply: Mail,
  dispute_resolved: Sparkles,
  letter_ready: FileText,
};

function timeAgoShort(iso: string): string {
  const d = Date.now() - new Date(iso).getTime();
  const m = Math.floor(d / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const days = Math.floor(h / 24);
  if (days < 7) return `${days}d`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export default function NotificationBell() {
  const router = useRouter();
  const [unreadCount, setUnreadCount] = useState(0);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const request = useRef<AbortController | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const fetchUnreadCount = useCallback(async () => {
    try {
      const res = await fetch('/api/notifications/unread-count', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      setUnreadCount(Number(data.count ?? 0));
    } catch {
      /* silent */
    }
  }, []);

  const fetchList = async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setLoadFailed(false);
    setSaveFailed(false);
    try {
      const res = await fetch('/api/notifications?limit=15', { cache: 'no-store', signal: controller.signal });
      if (!res.ok) throw new Error('List unavailable');
      const data = await res.json();
      if (!Array.isArray(data.notifications)) throw new Error('Invalid response');
      setItems(data.notifications);
    } catch {
      if (!controller.signal.aborted) setLoadFailed(true);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  // One shared bell for all screen sizes. Pause polling in background tabs.
  useEffect(() => {
    const refresh = () => { if (!document.hidden) void fetchUnreadCount(); };
    refresh();
    const timer = setInterval(refresh, 60_000);
    const onRead = (event: Event) => {
      const { id } = (event as CustomEvent<{ id?: string }>).detail;
      setItems(items => markRows(items, id));
      setUnreadCount(count => id ? Math.max(0, count - 1) : 0);
      refresh();
    };
    window.addEventListener(readEvent, onRead);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      request.current?.abort();
      window.removeEventListener(readEvent, onRead);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [fetchUnreadCount]);

  function close() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (!popoverRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  const markRead = async (id?: string) => {
    setSaving(true);
    setSaveFailed(false);
    try {
      await markNotificationsRead(id);
    } catch {
      setSaveFailed(true);
    } finally {
      setSaving(false);
    }
  };

  const handleNotificationClick = (n: Notification) => {
    if (!n.read_at) void markRead(n.id);
    const link = notificationDestination(n.link_url, window.location.origin);
    if (link) {
      setOpen(false);
      router.push(link);
    }
  };

  return (
    <div className="relative" ref={popoverRef}>
      <button
        type="button"
        ref={triggerRef}
        aria-expanded={open}
        aria-controls={open ? 'dashboard-notifications' : undefined}
        onClick={() => {
          if (!open) void fetchList();
          setOpen(!open);
        }}
        className="relative p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors min-h-[40px] min-w-[40px] flex items-center justify-center"
        aria-label={`Notifications${unreadCount > 0 ? `, ${unreadCount} unread` : ''}`}
      >
        <Bell className="h-5 w-5" />
        {unreadCount > 0 && (
          <>
            <span className="absolute top-1.5 right-1.5 h-2.5 w-2.5 rounded-full bg-brand-400 animate-ping" />
            <span className="absolute top-1.5 right-1.5 h-2.5 w-2.5 rounded-full bg-brand-400" />
          </>
        )}
      </button>

      {open && (
        <div id="dashboard-notifications" className="dash-bell-panel absolute right-0 mt-2 w-[340px] max-w-[calc(100vw-2rem)] rounded-xl border border-slate-200 bg-white shadow-xl z-50 overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">Notifications</h3>
            <div className="flex items-center gap-2">
              {!loading && !loadFailed && items.some((i) => !i.read_at) && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => markRead()}
                  className="text-xs text-slate-500 hover:text-mint-400 transition-colors"
                >
                  Mark all read
                </button>
              )}
              <button
                type="button"
                onClick={close}
                className="text-slate-500 hover:text-slate-900 p-0.5"
                aria-label="Close notifications"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {saveFailed && <p role="alert" className="px-4 py-2 text-sm text-red-700">Couldn’t mark as read. Try again.</p>}
          <div className="max-h-[55dvh] overflow-y-auto">
            {loadFailed ? (
              <div className="px-4 py-8 text-center text-sm">
                <p role="alert">We couldn’t load your notifications.</p>
                <button type="button" className="mt-3 text-emerald-800 underline" onClick={fetchList}>Try again</button>
              </div>
            ) : loading ? (
              <div className="px-4 py-10 text-center text-slate-500 text-sm">Loading…</div>
            ) : items.length === 0 ? (
              <div className="px-4 py-10 text-center">
                <Bell className="h-8 w-8 text-slate-700 mx-auto mb-2" />
                <p className="text-slate-500 text-sm">You’re all caught up</p>
              </div>
            ) : (
              <ul className="divide-y divide-navy-800/70">
                {items.map((n) => {
                  const Icon = ICON_FOR_TYPE[n.type] ?? Bell;
                  const unread = !n.read_at;
                  return (
                    <li key={n.id}>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleNotificationClick(n)}
                        className={`w-full text-left px-4 py-3 hover:bg-slate-100 transition-colors flex gap-3 ${
                          unread ? 'bg-mint-400/[0.03]' : ''
                        }`}
                      >
                        <div
                          className={`flex-shrink-0 h-8 w-8 rounded-lg flex items-center justify-center ${
                            unread
                              ? 'bg-mint-400/10 text-mint-400'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          <Icon className="h-4 w-4" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <p
                              className={`text-sm truncate ${
                                unread ? 'text-slate-900 font-semibold' : 'text-slate-500'
                              }`}
                            >
                              {n.title}
                            </p>
                            {unread && (
                              <span className="h-1.5 w-1.5 rounded-full bg-brand-400 flex-shrink-0" />
                            )}
                          </div>
                          {n.body && (
                            <p className="text-xs text-slate-500 mt-0.5 line-clamp-2">{n.body}</p>
                          )}
                          <p className="text-[10px] text-slate-600 mt-1">
                            {timeAgoShort(n.created_at)}
                          </p>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <Link
            href="/dashboard/notifications"
            onClick={() => setOpen(false)}
            className="block border-t border-slate-200 px-4 py-3 text-center text-sm font-medium text-emerald-800 hover:underline"
          >
            View all notifications
          </Link>
        </div>
      )}
    </div>
  );
}
