'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowUpRight, Search, X } from 'lucide-react';
import { findPages } from './navigation';

export default function PageFinder({ isAdmin }: { isAdmin: boolean }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const results = findPages(query, isAdmin);

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k'
        || event.altKey || event.shiftKey || event.defaultPrevented) return;
      if (document.querySelector('dialog[open]') && !dialog.current?.open) return;
      event.preventDefault();
      if (dialog.current?.open) dialog.current.close();
      else dialog.current?.showModal();
    }
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, []);

  function go(href: string) {
    dialog.current?.close();
    router.push(href);
  }

  return (
    <>
      <button
        type="button"
        className="searchbar"
        aria-label="Find a dashboard page"
        aria-keyshortcuts="Meta+k Control+k"
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
      >
        <Search aria-hidden="true" />
        <span className="searchbar-placeholder">Find a page</span>
        <kbd>⌘ / Ctrl K</kbd>
      </button>
      <dialog
        className="dash-finder"
        ref={dialog}
        onClose={() => { setQuery(''); setIndex(0); }}
        onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}
        aria-label="Find a dashboard page"
      >
        <div>
          <div className="dash-finder-input">
            <Search aria-hidden="true" size={20} />
            <input
              autoFocus
              role="combobox"
              aria-label="Search dashboard pages"
              aria-autocomplete="list"
              aria-controls="dashboard-pages"
              aria-expanded="true"
              aria-activedescendant={results[index] ? 'dash-result-' + index : undefined}
              placeholder="Find a page"
              autoComplete="off"
              value={query}
              onChange={event => {
                setQuery(event.target.value);
                setIndex(0);
                dialog.current?.querySelector('[role=listbox]')?.scrollTo(0, 0);
              }}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing || !results.length) return;
                if (event.key === 'Enter' && results[index]) {
                  go(results[index].href);
                } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  event.preventDefault();
                  const next = (index + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length;
                  setIndex(next);
                  document.getElementById('dash-result-' + next)?.scrollIntoView({ block: 'nearest' });
                }
              }}
            />
            <button type="button" className="icon-btn" aria-label="Close search" onClick={() => dialog.current?.close()}>
              <X />
            </button>
          </div>
          <div role="listbox" id="dashboard-pages" aria-label="Dashboard pages">
            {results.map(({ label, href }, i) => (
              <div
                key={href}
                id={'dash-result-' + i}
                role="option"
                aria-selected={i === index}
                onClick={() => go(href)}
              >
                {label} <ArrowUpRight size={16} aria-hidden="true" />
              </div>
            ))}
          </div>
          {!results.length && <p role="status">No pages found. Try “bills” or “profile”.</p>}
        </div>
      </dialog>
    </>
  );
}
