import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Pricing - Free, Essential and Pro Plans | Paybacker',
  description:
    'Compare Paybacker plans. Start with three dispute letters each month and one email inbox for free. Upgrade for more inboxes, renewal reminders or WhatsApp alerts.',
  openGraph: {
    title: 'Pricing - Free, Essential and Pro Plans | Paybacker',
    description:
      'Compare Paybacker plans. Start with three dispute letters each month and one email inbox for free. Upgrade for more inboxes, renewal reminders or WhatsApp alerts.',
    url: 'https://paybacker.co.uk/pricing',
    siteName: 'Paybacker',
    type: 'website',
  },
  twitter: {
    card: 'summary',
    title: 'Pricing - Free, Essential and Pro Plans | Paybacker',
    description:
      'Compare Paybacker plans. Start with three dispute letters each month and one email inbox for free. Upgrade for more inboxes, renewal reminders or WhatsApp alerts.',
    images: ['/logo.png'],
  },
  alternates: {
    canonical: 'https://paybacker.co.uk/pricing',
  },
};

export default function PricingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
