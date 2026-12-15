import Link from 'next/link';
import { Mail, PencilLine } from 'lucide-react';

export default function ConnectionHub() {
  return (
    <section id="email-scanner" className="dash-setup" aria-labelledby="dash-setup-title">
      <h2 id="dash-setup-title">Start with your first bill</h2>
      <p>Find renewals in your inbox or enter a bill yourself. Email access is optional.</p>
      <div>
        <Link href="/dashboard/profile?tab=accounts&connect_email=true">
          <Mail aria-hidden="true" size={20} />
          <span><strong>Connect your email</strong>Scan Gmail, Outlook or another inbox and review the suggested bills.</span>
        </Link>
        <Link href="/dashboard/subscriptions?new=1">
          <PencilLine aria-hidden="true" size={20} />
          <span><strong>Add a bill manually</strong>Enter a price, billing cycle and renewal date.</span>
        </Link>
      </div>
    </section>
  );
}
