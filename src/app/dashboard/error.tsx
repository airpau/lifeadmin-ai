'use client';

import Link from 'next/link';
import { RefreshCw } from 'lucide-react';

export default function DashboardError({ unstable_retry }: { unstable_retry: () => void }) {
  return (
    <section className="dash-state" role="alert">
      <RefreshCw aria-hidden="true" size={28} />
      <h2>We couldn’t open this page</h2>
      <p>Check your connection and try again. You can still use the dashboard menu.</p>
      <button type="button" className="cta" onClick={() => unstable_retry()}>Try again</button>
      <Link className="cta-ghost" href="/dashboard">Overview</Link>
    </section>
  );
}
