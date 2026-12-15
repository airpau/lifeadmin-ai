import Link from 'next/link';
import { Mail, PencilLine } from 'lucide-react';

export default function ConnectionHub() {
  return (
    <section className="dash-setup" aria-labelledby="dash-setup-title">
      <h2 id="dash-setup-title">Start with your first bill</h2>
      <p>Add the details yourself or use your inbox to find subscriptions. Email access is optional.</p>
      <div>
        <Link href="/dashboard/subscriptions?new=1">
          <PencilLine aria-hidden="true" size={20} />
          <span><strong>Add a bill manually</strong>Enter a price, billing cycle and renewal date.</span>
        </Link>
        <Link href="/dashboard/profile?tab=accounts">
          <Mail aria-hidden="true" size={20} />
          <span><strong>Connect your email</strong>Review bills and renewal notices from your inbox.</span>
        </Link>
      </div>
    </section>
  );
}
