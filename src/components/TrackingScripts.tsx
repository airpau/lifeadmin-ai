'use client';

import { useSyncExternalStore } from 'react';
import { usePathname } from 'next/navigation';
import { hasConsent, subscribeToConsent } from '@/lib/consent';
import { pagePath, searchReferrer } from '@/lib/analytics/browser-events';

const noConsent = () => false;
const hasAnalyticsConsent = () => hasConsent('analytics');
const hasMarketingConsent = () => hasConsent('marketing');

// Keep vendor tags off forms, account pages, private links and callbacks.
// Their document is removed on navigation or revocation. Loading a third-party
// script in the app shell would leave its history and form listeners running.
export default function TrackingScripts() {
  const pathname = usePathname();
  const analytics = useSyncExternalStore(subscribeToConsent, hasAnalyticsConsent, noConsent);
  const marketing = useSyncExternalStore(subscribeToConsent, hasMarketingConsent, noConsent);
  const page = pagePath(pathname);
  if (!page || page !== pathname || /^\/(auth|dashboard|upgrade|onboarding|check|brief)(\/|$)/.test(page)) return null;

  // pagePath returns only static paths or restricted public article slugs.
  const url = 'https://paybacker.co.uk' + page;
  const advertiser = process.env.NEXT_PUBLIC_AWIN_ADVERTISER_ID;
  return (
    <>
      {analytics && (
        <iframe hidden title="Page analytics" referrerPolicy="no-referrer" key={'analytics' + page}
          srcDoc={`<!doctype html><meta name="referrer" content="no-referrer">
            <script async src="https://www.googletagmanager.com/gtag/js?id=G-GRL9XKYTN1"></script>
            <script>
              window.dataLayer = window.dataLayer || [];
              function gtag(){ dataLayer.push(arguments); }
              gtag('consent', 'default', { analytics_storage: 'granted', ad_storage: 'denied',
                ad_user_data: 'denied', ad_personalization: 'denied' });
              gtag('js', new Date());
              gtag('config', 'G-GRL9XKYTN1', {
                page_location: '${url}', page_title: '${page}', page_referrer: '${searchReferrer(document.referrer)}',
                allow_google_signals: false, allow_ad_personalization_signals: false
              });
            </script>`}
        />
      )}
      {marketing && (
        <iframe hidden title="Marketing measurement" referrerPolicy="no-referrer" key={'marketing' + page}
          srcDoc={`<!doctype html><meta name="referrer" content="no-referrer">
            <img width="1" height="1" alt="" src="https://www.facebook.com/tr?id=722806327584909&amp;ev=PageView&amp;dl=${encodeURIComponent(url)}">
            ${advertiser && /^\d+$/.test(advertiser) ? `<script src="https://www.dwin1.com/${advertiser}.js"></script>` : ''}`}
        />
      )}
    </>
  );
}
