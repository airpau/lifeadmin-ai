'use client';

import { useEffect, useId, useRef } from 'react';
import Link from 'next/link';
import { Menu, X } from 'lucide-react';
import styles from './PublicMenu.module.css';

type Props = {
  links: ReadonlyArray<readonly [string, string]>;
  loggedIn?: boolean;
};

export default function PublicMenu({ links, loggedIn }: Props) {
  const menu = useRef<HTMLDialogElement>(null);
  const id = useId();

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 981px)');
    const close = () => { if (desktop.matches) menu.current?.close(); };
    desktop.addEventListener('change', close);
    return () => desktop.removeEventListener('change', close);
  }, []);

  const close = () => menu.current?.close();
  return (
    <>
      <button type="button" className={styles.trigger} aria-label="Open menu" aria-controls={id}
        aria-haspopup="dialog" onClick={() => menu.current?.showModal()}>
        <Menu size={20} aria-hidden />
      </button>
      <dialog ref={menu} id={id} aria-label="Site navigation" className={styles.menu}
        onClick={event => { if (event.target === event.currentTarget) close(); }}>
        <div className={styles.sheet}>
          <div className={styles.heading}>
            <strong>Pay<span>backer</span></strong>
            <button type="button" onClick={close} aria-label="Close menu"><X size={20} aria-hidden /></button>
          </div>
          {links.map(([label, href]) => href.startsWith('#')
            ? <a key={href} href={href} onClick={close}>{label}</a>
            : <Link key={href} href={href} onClick={close}>{label}</Link>
          )}
          {!links.some(([, href]) => href === '/check') && <Link href="/check" onClick={close}>Free case check</Link>}
          <button type="button" className={styles.support} onClick={() => {
            close();
            window.dispatchEvent(new Event('paybacker:open_chat'));
          }}>Chat with support</button>
          {loggedIn ? <Link href="/dashboard" onClick={close}>Open dashboard</Link> : <>
            <Link href="/auth/login" onClick={close}>Sign in</Link>
            <Link href="/auth/signup" onClick={close}>Start free</Link>
          </>}
        </div>
      </dialog>
    </>
  );
}
