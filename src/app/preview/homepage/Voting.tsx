import { useState } from 'react';
import { capture } from '@/lib/posthog';
import { ChevronDown } from 'lucide-react';
import s from './page.module.css';

const VOTE_STORAGE_KEY = 'pb_feature_votes';
const VOTE_OPTIONS: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'native_app', label: 'Native iPhone and Android app' },
  { key: 'sms_agent', label: 'Pocket Agent by text message' },
  { key: 'landlord_disputes', label: 'Deposit and landlord disputes' },
  { key: 'autopilot', label: 'Automatic deal switching' },
  { key: 'insurance', label: 'Car and home insurance disputes' },
];

function readStoredVotes(): string[] {
  try {
    const raw = window.localStorage.getItem(VOTE_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

export default function Voting() {
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [voted, setVoted] = useState<string[]>([]);
  const [pending, setPending] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [opened, setOpened] = useState(false);

  async function loadVotes() {
    if (opened) return;
    setOpened(true);
    setVoted(readStoredVotes());
    try {
      const res = await fetch('/api/feature-votes');
      const data = res.ok ? await res.json() : null;
      if (data?.counts) setCounts(current => ({ ...data.counts, ...current }));
    } catch { /* Votes still work without a count. */ }
  }

  async function vote(key: string) {
    if (pending || voted.includes(key)) return;
    setPending(key);
    setFailed(false);
    try {
      const res = await fetch('/api/feature-votes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ feature: key }),
      });
      const data = res.ok ? await res.json() : null;
      if (!data?.ok) {
        setFailed(true);
        return;
      }
      if (data.counts) setCounts(data.counts);
      capture('product_interaction', { placement: 'faq', action: 'feature_voted' });
      const next = [...voted, key];
      setVoted(next);
      try { localStorage.setItem(VOTE_STORAGE_KEY, JSON.stringify(next)); } catch { /* Storage is optional. */ }
    } catch {
      setFailed(true);
    } finally {
      setPending(undefined);
    }
  }

  return (
    <details id="vote" onToggle={event => { if (event.currentTarget.open) void loadVotes(); }}>
      <summary data-action="faq_opened">What should we build next?<ChevronDown size={20} aria-hidden /></summary>
      <ul className={s.votes}>
        {VOTE_OPTIONS.map(({ key, label }) => (
          <li key={key}>
            <div>{label}
              {typeof counts[key] === 'number' && <small>{counts[key]} {counts[key] === 1 ? 'vote' : 'votes'}</small>}
            </div>
            <button type="button" onClick={() => vote(key)} disabled={!!pending || voted.includes(key)}
              aria-label={(voted.includes(key) ? 'Voted for ' : 'Vote for ') + label}>
              {voted.includes(key) ? 'Voted' : pending === key ? 'Voting…' : 'Vote'}
            </button>
          </li>
        ))}
      </ul>
      {failed && <p role="alert">We couldn’t save your vote. Please try again.</p>}
    </details>
  );
}
