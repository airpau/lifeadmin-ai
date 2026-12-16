import type { Metadata } from 'next';
import { BASE_URL, HOME_DESCRIPTION, HOME_TITLE, SHARE_IMAGE } from '@/lib/site-meta';
import { TIER_PRICE_GBP } from '@/lib/tier-rank';
import HomepageContent from './preview/homepage/page';

// Keep the public route server-rendered. The interactive content also runs
// at /preview/homepage. Only this route should be indexed as the homepage.
export const metadata: Metadata = {
  title: HOME_TITLE,
  description: HOME_DESCRIPTION,
  alternates: { canonical: BASE_URL },
  openGraph: {
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    url: BASE_URL,
    siteName: 'Paybacker',
    type: 'website',
    locale: 'en_GB',
    images: [SHARE_IMAGE],
  },
  twitter: {
    card: 'summary_large_image',
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    images: [SHARE_IMAGE],
  },
};

// Link the product to the WebSite and Organization in the root layout.
// The offer describes the free plan only. Do not imply a recovery outcome.
const homepage = {
  '@context': 'https://schema.org',
  '@type': 'WebPage',
  '@id': `${BASE_URL}/#homepage`,
  url: BASE_URL,
  name: HOME_TITLE,
  description: HOME_DESCRIPTION,
  inLanguage: 'en-GB',
  isPartOf: { '@id': `${BASE_URL}/#website` },
  mainEntity: {
    '@type': 'WebApplication',
    '@id': `${BASE_URL}/#app`,
    name: 'Paybacker',
    url: BASE_URL,
    description: HOME_DESCRIPTION,
    publisher: { '@id': `${BASE_URL}/#organization` },
    applicationCategory: 'FinanceApplication',
    operatingSystem: 'Any',
    featureList: [
      'Check UK bills and draft complaint letters with links to official sources',
      'Track subscriptions manually or from email receipts',
      'Review upcoming payments with Pocket Agent',
    ],
    offers: {
      '@type': 'Offer',
      name: 'Free plan',
      price: TIER_PRICE_GBP.free.monthly,
      priceCurrency: 'GBP',
      url: `${BASE_URL}/pricing`,
    },
  },
};

export default function HomePage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(homepage).replace(/</g, '\\u003c') }}
      />
      <HomepageContent />
    </>
  );
}
