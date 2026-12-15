import { Loader2 } from 'lucide-react';

export default function DashboardLoading() {
  return (
    <div role="status" className="flex items-center justify-center gap-3 h-64 text-sm font-medium text-slate-600">
      <Loader2 aria-hidden="true" className="h-6 w-6 text-emerald-700 motion-safe:animate-spin" />
      Loading your dashboard…
    </div>
  );
}
