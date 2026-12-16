'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { usePathname } from 'next/navigation';
import { hasConsent, subscribeToConsent } from '@/lib/consent';
import { actions, destinationPath, pagePath } from '@/lib/analytics/browser-events';
import { capture, reset } from '@/lib/posthog';

const analyticsAllowed = () => hasConsent('analytics');

function trackInteraction(event: Event) {
  if (!(event.target instanceof Element)) return;
  const control = event.target.closest<HTMLElement>('a[href], button[data-action], summary[data-action], input[type=radio][data-action]');
  if (!control) return;
  const placement = control.closest<HTMLElement>('[data-track]')?.dataset.track;
  if (control instanceof HTMLAnchorElement) {
    if (control.origin !== location.origin || control.hasAttribute('data-plan')) return;
    if (control.pathname === location.pathname) {
      const section = control.hash.slice(1);
      if (['pocket-agent', 'how', 'pricing', 'deals', 'setup'].includes(section)) {
        capture('product_interaction', { action: 'section_opened', section, placement });
      }
      return;
    }
    const destination = destinationPath(control.pathname);
    if (!destination) return;
    const guide = location.pathname.startsWith('/blog/') && control.pathname === '/check';
    capture(guide ? 'guide_action_opened' : 'cta_clicked', { destination, placement });
    return;
  }
  // A radio fires both click and change (including when its label is clicked).
  // Only a change is meaningful. Likewise, exclude closing an FAQ or reselecting a tab.
  if ((control instanceof HTMLInputElement) !== (event.type === 'change')) return;
  if (control.matches('[aria-pressed=true], [aria-checked=true], [aria-expanded=true], details[open] > summary')) return;
  const action = control.dataset.action;
  if (action && actions.includes(action)) capture('product_interaction', { action, placement });
}

export default function PostHogProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const allowed = useSyncExternalStore(subscribeToConsent, analyticsAllowed, () => false);
  const lastPage = useRef<string | null>(null);

  useEffect(() => {
    // Read the cookie again on hydration, before the server snapshot updates.
    if (!analyticsAllowed()) {
      reset();
      lastPage.current = null;
      return;
    }
    if (!allowed) return;
    const path = pagePath(pathname);
    if (path && path !== lastPage.current) capture('$pageview');
    lastPage.current = path;
  }, [pathname, allowed]);

  useEffect(() => {
    if (!allowed || !pagePath(pathname) || pathname.startsWith('/dashboard')) return;
    document.addEventListener('click', trackInteraction, true);
    document.addEventListener('change', trackInteraction, true);
    return () => {
      document.removeEventListener('click', trackInteraction, true);
      document.removeEventListener('change', trackInteraction, true);
    };
  }, [pathname, allowed]);

  return children;
}
