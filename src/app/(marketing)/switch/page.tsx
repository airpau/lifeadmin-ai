import Link from 'next/link';

export const metadata = {
  title: 'Moving your subscriptions to Paybacker',
  description: 'Rebuild a renewal calendar with receipts, email scans and manual entries.',
  alternates: { canonical: 'https://paybacker.co.uk/switch' },
};

export default function SwitchHubPage() {
  return (
    <main className="wrap">
      <header className="sw-hero">
        <span className="eyebrow">Moving to Paybacker</span>
        <h1>Bring your renewal dates with you</h1>
        <p className="sw-intro">If your old app has closed, start with the receipts in your inbox.
          You can also enter prices and dates yourself.</p>
      </header>
      <section className="sw-section sw-narrow">
        <h2>1. Make a list</h2>
        <p>Search your email for receipts, trial confirmations and annual renewals.
          Try the <Link href="/tools/subscription-audit-calculator">subscription calculator</Link> to compare monthly and annual costs.</p>
        <h2>2. Check what renews next</h2>
        <p>In Subscriptions, add the provider, amount and next renewal date. If you prefer,
          connect your inbox and review what Paybacker finds. Add any services that do not send receipts.</p>
        <h2>3. Decide what to keep</h2>
        <p>Compare alternatives in <Link href="/deals">Deals</Link> or <Link href="/check">check a complaint</Link>
          {' '}if a price looks wrong. Keep a copy of your agreement and the latest bill.</p>
        <Link className="btn btn-mint" href="/auth/signup?redirect=%2Fdashboard%2Fsubscriptions">Start tracking subscriptions →</Link>
      </section>
    </main>
  );
}
