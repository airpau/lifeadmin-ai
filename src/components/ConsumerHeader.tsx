'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import PublicMenu from './PublicMenu';
import s from './ConsumerHeader.module.css';

const homeLinks = [
  ['How it works', '#how'], ['Pocket Agent', '#pocket-agent'], ['Deals', '#deals'],
  ['Pricing', '#pricing'], ['Blog', '/blog'], ['For Business', '/for-business'],
] as const;

export function useIsLoggedIn(): boolean | null {
  const [isLoggedIn, setIsLoggedIn] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    const supabase = createClient();
    supabase.auth.getUser().then(({ data }) => {
      if (cancelled) return;
      setIsLoggedIn(!!data.user);
    }).catch(() => {
      if (cancelled) return;
      setIsLoggedIn(false);
    });
    // Pick up sign-in / sign-out that happened in another tab.
    const { data: sub } = supabase.auth.onAuthStateChange((_evt, session) => {
      if (cancelled) return;
      setIsLoggedIn(!!session?.user);
    });
    return () => {
      cancelled = true;
      sub.subscription.unsubscribe();
    };
  }, []);
  return isLoggedIn;
}

export function Wordmark() {
  return <Link href="/" className={s.wordmark} aria-label="Paybacker home">Pay<span>backer</span></Link>;
}

const agentLinks = [
  ['How it works', '/how-it-works'], ['Chat setup', '#setup'], ['Deals', '/deals'],
  ['Pricing', '/pricing'], ['Blog', '/blog'], ['For Business', '/for-business'],
] as const;

export function PocketHeader() {
  const loggedIn = useIsLoggedIn();
  return <ConsumerHeader loggedIn={loggedIn} navigation={agentLinks} />;
}

export function ConsumerHeader({ loggedIn, navigation = homeLinks }: {
  loggedIn: boolean | null;
  navigation?: ReadonlyArray<readonly [string, string]>;
}) {
  return (
    <header className={s.header} data-track="navigation">
      <nav className={s.wrap} aria-label="Primary">
        <Wordmark />
        <div className={s.links}>
          {navigation.map(([title, url]) => url.startsWith('#')
            ? <a key={url} href={url}>{title}</a>
            : <Link key={url} href={url}>{title}</Link>)}
        </div>
        <div className={s.account}>
          <div className={s.session} style={{ visibility: loggedIn === null ? 'hidden' : 'visible' }}>
            {loggedIn ? <Link href="/dashboard" className={s.button}>Open dashboard</Link> : <>
              <Link className={s.signin} href="/auth/login">Sign in</Link>
              <Link href="/auth/signup" className={s.button}>Start free</Link>
            </>}
          </div>
          <PublicMenu links={navigation} loggedIn={!!loggedIn} />
        </div>
      </nav>
    </header>
  );
}
