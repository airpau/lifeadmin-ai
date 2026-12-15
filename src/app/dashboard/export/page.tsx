import Link from 'next/link';
import { redirect } from 'next/navigation';
import DataExportCard from '@/components/DataExportCard';
import GoogleSheetsConnect from '@/components/GoogleSheetsConnect';
import UpgradeLock from '@/components/UpgradeLock';
import { createClient } from '@/lib/supabase/server';
import { getEffectiveTier, PLAN_LIMITS } from '@/lib/plan-limits';

export default async function ExportPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/auth/login');

  const [tier, sheets] = await Promise.all([
    getEffectiveTier(user.id),
    supabase.from('google_sheets_connections').select('user_id').eq('user_id', user.id).limit(1),
  ]);
  const canDownload = PLAN_LIMITS[tier].features.includes('export');

  return (
    <div className="max-w-4xl">
      <div className="page-title-row">
        <div>
          <h1 className="page-title">Export</h1>
          <p className="page-sub">Download a CSV file to open in your spreadsheet app.</p>
        </div>
      </div>
      {canDownload ? <DataExportCard /> : (
        <UpgradeLock feature="CSV downloads" requiredTier="pro" size="panel" />
      )}
      <p className="my-6 text-sm text-slate-600">
        Need a copy of your account data? Visit{' '}
        <Link className="font-semibold text-emerald-800 underline underline-offset-2" href="/dashboard/profile?tab=privacy">
          Privacy &amp; data
        </Link> on any plan.
      </p>
      {!!sheets.data?.length && <GoogleSheetsConnect />}
    </div>
  );
}
