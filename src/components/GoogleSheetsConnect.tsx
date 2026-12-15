'use client';

import { useState } from 'react';

// Existing users can detach their old Sheet even after changing plans.
export default function GoogleSheetsConnect() {
  const [status, setStatus] = useState<'idle' | 'saving' | 'error' | 'done'>('idle');

  async function disconnect() {
    setStatus('saving');
    try {
      const res = await fetch('/api/google-sheets/disconnect', { method: 'POST' });
      if (!res.ok || !(await res.json()).ok) throw new Error('Disconnect failed');
      setStatus('done');
    } catch {
      setStatus('error');
    }
  }

  if (status === 'done') return <p role="status" className="text-sm text-emerald-800">Google Sheets disconnected.</p>;

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 text-sm">
      <h2 className="font-semibold text-slate-900">Google Sheets</h2>
      <p className="mt-1 text-slate-600">Automatic updates have ended. You can disconnect Google Sheets and keep your existing spreadsheet.</p>
      <button className="mt-3 font-semibold text-emerald-800 underline" onClick={disconnect} disabled={status === 'saving'}>
        {status === 'saving' ? 'Disconnecting…' : 'Disconnect Google Sheets'}
      </button>
      {status === 'error' && <p role="alert" className="mt-2 text-rose-700">Couldn’t disconnect Google Sheets. Try again.</p>}
    </div>
  );
}
