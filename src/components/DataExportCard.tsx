'use client';

import { useState } from 'react';
import { Download, Loader2, CalendarClock, Scale } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { createCsv, exportColumns } from '@/components/dashboard/csv';

const downloads = [
  { dataset: 'subscriptions', title: 'Subscriptions', icon: CalendarClock, description: 'Bills, prices, payment dates and contract end dates.' },
  { dataset: 'disputes', title: 'Disputes', icon: Scale, description: 'Providers, issues, case status and amounts recovered.' },
] as const;

type Dataset = keyof typeof exportColumns;

export default function DataExportCard() {
  const [busy, setBusy] = useState<Dataset | null>(null);
  const [message, setMessage] = useState('');

  async function download(dataset: Dataset) {
    if (busy) return;
    setBusy(dataset);
    setMessage('');
    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Sign in required');
      const columns = exportColumns[dataset];
      const rows: Record<string, unknown>[] = [];
      // Keep each request below the default database row limit. Keyset paging
      // avoids skipping rows if an earlier record is removed during the export.
      let cursor: string | undefined;
      for (;;) {
        const query = supabase.from(dataset).select('id,' + Object.keys(columns).join(','))
          .eq('user_id', user.id).order('id').limit(500);
        if (cursor) query.gt('id', cursor);
        const { data, error } = await query;
        if (error || !data) throw new Error('Could not load records');
        if (!data.length) break;
        const batch = data as unknown as Array<Record<string, unknown> & { id: string }>;
        rows.push(...batch);
        cursor = batch[batch.length - 1].id;
        if (batch.length < 500) break;
      }
      if (!rows.length) {
        setMessage('You have no ' + dataset + ' to download yet.');
        return;
      }
      const url = URL.createObjectURL(new Blob([createCsv(columns, rows)], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'paybacker-' + dataset + '-' + new Date().toISOString().slice(0, 10) + '.csv';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      setMessage('Prepared ' + rows.length + ' ' + (rows.length === 1 ? 'record' : 'records') + ' for download.');
    } catch {
      setMessage('Couldn’t download your ' + dataset + '. Please try again.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        {downloads.map(({ dataset, title, icon: Icon, description }) => (
          <section key={dataset} className="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <span className="mb-4 grid size-10 place-items-center rounded-xl bg-emerald-50 text-emerald-700">
              <Icon className="size-5" aria-hidden />
            </span>
            <h2 className="font-semibold text-slate-900">{title}</h2>
            <p className="mt-1 mb-5 flex-1 text-sm leading-relaxed text-slate-600">{description}</p>
            <button type="button" onClick={() => download(dataset)} disabled={!!busy}
              aria-label={'Download ' + dataset + ' CSV'}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-emerald-800 px-4 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-60">
              {busy === dataset ? <><Loader2 className="size-4 animate-spin" aria-hidden /> Preparing…</>
                : <><Download className="size-4" aria-hidden /> Download CSV</>}
            </button>
          </section>
        ))}
      </div>
      <p role="status" className="mt-3 text-sm text-slate-700">{message}</p>
    </>
  );
}
