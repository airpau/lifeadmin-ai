import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { NotificationsManager } from '@/components/profile/NotificationsManager';

export default function NotificationPreferencesPage() {
  return (
    <div className="mx-auto max-w-3xl">
      <Link href="/dashboard/notifications" className="mb-4 inline-flex items-center gap-1 text-sm font-semibold text-emerald-800">
        <ArrowLeft aria-hidden="true" size={16} /> Notifications
      </Link>
      <NotificationsManager />
    </div>
  );
}
