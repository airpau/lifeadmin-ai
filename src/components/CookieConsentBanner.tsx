'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { campaignParams } from '@/lib/analytics/attribution';
import { Cookie } from 'lucide-react';
import { getConsent, setConsent, hasConsentBeenGiven, subscribeToConsent } from '@/lib/consent';
import styles from './CookieConsentBanner.module.css';

const optional = [
  ['analytics', 'Analytics', 'Help us understand how people use Paybacker.'],
  ['marketing', 'Marketing', 'Allow advertising and referral tracking.'],
  ['functional', 'Functional', 'Enable personalisation and enhanced features.'],
] as const;
const defaults = { analytics: false, marketing: false, functional: false };

export default function CookieConsentBanner() {
  const decided = useSyncExternalStore(subscribeToConsent, hasConsentBeenGiven, () => true);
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
    const wasMarketing = getConsent()?.marketing;
    setConsent(choice);
    const campaign = campaignParams(new URLSearchParams(location.search));
    if ((choice.marketing && campaign.size) || (wasMarketing && !choice.marketing)) {
      void fetch('/api/analytics/attribution', {
        method: 'POST', body: choice.marketing ? campaign : '', keepalive: true, referrerPolicy: 'origin',
      }).catch(() => { /* The preference is saved independently. */ });
    }
    dialog.current?.close();
    window.dispatchEvent(new Event('consent-updated'));
  }

  return (
    <>
      {!decided && (
        <aside id="cookie-notice" aria-label="Cookie choices" className={styles.notice}>
          <Cookie aria-hidden="true" size={22} className="hidden shrink-0 text-emerald-700 md:block" />
          <p>
            We use essential cookies. Allow optional cookies for analytics, ads and personalisation?{' '}
            <Link href="/cookie-policy" className={styles.link}>Cookie Policy</Link>
          </p>
          <div className={styles.actions}>
            <button type="button" onClick={() => save(defaults)} className={styles.choice}>Reject All</button>
            <button type="button" onClick={() => save({ analytics: true, marketing: true, functional: true })} className={styles.choice}>Accept All</button>
            <button type="button" onClick={() => window.dispatchEvent(new Event('open-cookie-settings'))}
              aria-haspopup="dialog" aria-label="Manage Preferences" className={styles.link}>Manage</button>
          </div>
        </aside>
      )}
      <dialog ref={dialog} aria-labelledby="preferences-heading" aria-describedby="preferences-description"
        className="m-auto w-[min(440px,94vw)] rounded-2xl bg-white p-5 text-[#0a1927] shadow-xl backdrop:bg-[#0a1927]/45">
        <h2 id="preferences-heading" className="mb-2 text-xl font-bold tracking-tight">Cookie preferences</h2>
        <p id="preferences-description" className="mb-4 text-sm text-slate-600">Essential cookies are always on. They keep you signed in and remember your choices.</p>
        {optional.map(([key, label, description]) => (
          <label key={key} className="flex cursor-pointer items-center justify-between gap-4 border-t border-slate-200 py-3 text-sm">
            <span><strong>{label}</strong><span className="block text-slate-600">{description}</span></span>
            <input type="checkbox" checked={prefs[key]} className="accent-emerald-700 w-5 h-5 shrink-0"
              onChange={event => setPrefs({ ...prefs, [key]: event.target.checked })} />
          </label>
        ))}
        <div className="mt-3 flex flex-wrap gap-2 text-sm font-semibold">
          <button type="button" onClick={() => save(prefs)} className="cursor-pointer rounded-full bg-mint-400 px-4 py-3 hover:bg-mint-300">Save Preferences</button>
          <button type="button" onClick={() => dialog.current?.close()} className="cursor-pointer rounded-full p-3 hover:bg-slate-100">Cancel</button>
        </div>
      </dialog>
    </>
  );
}
