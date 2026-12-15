'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { getConsent, setConsent, hasConsentBeenGiven } from '@/lib/consent';

const optional = [
  ['analytics', 'Analytics', 'Help us understand how people use Paybacker.'],
  ['marketing', 'Marketing', 'Allow advertising and referral tracking.'],
  ['functional', 'Functional', 'Enable personalisation and enhanced features.'],
] as const;
const defaults = { analytics: false, marketing: false, functional: false };

function listen(update: () => void) {
  window.addEventListener('consent-updated', update);
  return () => window.removeEventListener('consent-updated', update);
}

export default function CookieConsentBanner() {
  const decided = useSyncExternalStore(listen, hasConsentBeenGiven, () => true);
  const dialog = useRef<HTMLDialogElement>(null);
  const [prefs, setPrefs] = useState(defaults);

  useEffect(() => {
    function open() {
      const current = getConsent();
      setPrefs(current ?? defaults);
      dialog.current?.showModal();
    }
    window.addEventListener('open-cookie-settings', open);
    return () => window.removeEventListener('open-cookie-settings', open);
  }, []);

  function save(choice: typeof defaults) {
    setConsent(choice);
    dialog.current?.close();
    window.dispatchEvent(new Event('consent-updated'));
  }

  return (
    <>
      {!decided && (
        <aside id="cookie-notice" aria-label="Cookie choices" className="fixed bottom-3 inset-x-3 z-[9999] pointer-events-none">
          <div className="mx-auto max-w-3xl rounded-2xl border border-slate-200 bg-white p-4 shadow-xl pointer-events-auto flex flex-col items-center gap-3 sm:flex-row sm:px-6">
            <p className="text-sm text-slate-700">
              We use essential cookies to run Paybacker. Optional cookies help with analytics, ads and personalisation.{' '}
              <Link href="/cookie-policy" className="text-emerald-800 underline">Cookie Policy</Link>
            </p>
            <div className="flex items-center justify-center gap-2 flex-wrap shrink-0 text-sm font-semibold">
              <button type="button" onClick={() => save(defaults)} className="rounded-full px-4 py-3 border border-slate-300 text-slate-800 hover:bg-slate-100">Reject All</button>
              <button type="button" onClick={() => save({ analytics: true, marketing: true, functional: true })} className="rounded-full px-4 py-3 bg-mint-400 text-navy-950 hover:bg-mint-300">Accept All</button>
              <button type="button" onClick={() => window.dispatchEvent(new Event('open-cookie-settings'))}
                aria-haspopup="dialog" aria-label="Manage Preferences" className="px-1 py-3 text-emerald-800 underline">Manage</button>
            </div>
          </div>
        </aside>
      )}
      <dialog ref={dialog} aria-labelledby="preferences-heading" className="m-auto rounded-3xl w-[min(460px,94vw)] bg-white text-slate-900 shadow-xl p-5 backdrop:bg-slate-950/50">
        <h2 id="preferences-heading" className="font-bold text-xl mb-3">Cookie preferences</h2>
        <p className="text-sm mb-4">Essential cookies are always on. They keep you signed in and remember your choices.</p>
        {optional.map(([key, label, description]) => (
          <label key={key} className="flex items-center justify-between gap-4 bg-slate-50 mb-2 rounded-xl p-3">
            <span><strong className="text-sm">{label}</strong><span className="block text-sm text-slate-600">{description}</span></span>
            <input type="checkbox" checked={prefs[key]} className="accent-emerald-700 w-5 h-5 shrink-0"
              onChange={event => setPrefs({ ...prefs, [key]: event.target.checked })} />
          </label>
        ))}
        <div className="mt-4 flex gap-3 font-semibold text-sm">
          <button type="button" onClick={() => save(prefs)} className="bg-mint-400 hover:bg-mint-300 text-navy-950 py-3 px-4 rounded-full">Save Preferences</button>
          <button type="button" onClick={() => dialog.current?.close()} className="p-3">Cancel</button>
        </div>
      </dialog>
    </>
  );
}
