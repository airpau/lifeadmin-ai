'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { usePathname } from 'next/navigation';
import { hasConsent } from '@/lib/consent';
import { capture, reset } from '@/lib/posthog';

function subscribe(notify: () => void) {
  window.addEventListener('consent-updated', notify);
  return () => window.removeEventListener('consent-updated', notify);
}

const analyticsAllowed = () => hasConsent('analytics');

export default function PostHogProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const allowed = useSyncExternalStore(subscribe, analyticsAllowed, () => false);
  const lastPage = useRef<string | null>(null);

  useEffect(() => {
    // Read the cookie again on hydration, before the server snapshot updates.
    if (!analyticsAllowed()) {
      reset();
      lastPage.current = null;
      return;
    }
    if (!allowed || !pathname || pathname === lastPage.current) return;
    lastPage.current = pathname;
    capture('$pageview');
  }, [pathname, allowed]);

  useEffect(() => {
    if (!allowed || !pathname?.startsWith('/blog/')) return;
    function onClick(event: MouseEvent) {
      const link = event.target instanceof Element ? event.target.closest('a') : null;
      if (link?.origin === location.origin && link.pathname === '/check') {
        capture('guide_action_opened', { destination: '/check' });
      }
    }
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [pathname, allowed]);

  return children;
}
