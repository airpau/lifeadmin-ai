'use client';

/**
 * SavingsHero — the "£X recovered with Paybacker" hero card on the dashboard.
 *
 * Wired to the existing GET /api/disputes/summary endpoint which returns
 * { total_open, total_resolved, total_disputed_amount, total_recovered }.
 *
 * ConnectionHub already owns setup. Only show this card for a recovery
 * or a successful resolution, never a second setup prompt.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { TrendingUp, ArrowRight, Sparkles } from 'lucide-react';
import { formatGBP } from '@/lib/format';

interface SummaryResponse {
  total_open: number;
  total_resolved: number;
  total_disputed_amount: number;
  total_recovered: number;
}

interface SavingsHeroProps {
  /** Optional: pre-fetched summary (lets the parent SSR-render and skip the loader). */
  initialSummary?: SummaryResponse;
}

export default function SavingsHero({ initialSummary }: SavingsHeroProps) {
  const [summary, setSummary] = useState<SummaryResponse | null>(
    initialSummary ?? null,
  );
  const [loading, setLoading] = useState(!initialSummary);

  useEffect(() => {
    if (initialSummary) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/disputes/summary', { cache: 'no-store' });
        if (!res.ok) {
          if (!cancelled) setLoading(false);
          return;
        }
        const data: SummaryResponse = await res.json();
        if (!cancelled) {
          setSummary(data);
          setLoading(false);
        }
      } catch {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialSummary]);

  if (loading) {
    return (
      <div
        className="card"
        style={{
          marginBottom: 16,
          background: 'linear-gradient(135deg, var(--mint-wash) 0%, #fff 100%)',
          borderColor: '#BBF7D0',
          minHeight: 110,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--mint-deep)',
          fontWeight: 600,
          fontSize: 13,
        }}
      >
        Loading your recovery total…
      </div>
    );
  }

  const recovered = summary?.total_recovered ?? 0;
  const wins = summary?.total_resolved ?? 0;
  const inFlight = summary?.total_open ?? 0;

  if (recovered <= 0 && wins === 0) return null;

  const bigWinHit = recovered >= 1000;

  return (
    <div
      className="card"
      style={{
        marginBottom: 16,
        background: 'linear-gradient(135deg, var(--mint-wash) 0%, #fff 100%)',
        borderColor: '#BBF7D0',
      }}
    >
      <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div
          style={{
            width: 48,
            height: 48,
            background: '#BBF7D0',
            borderRadius: 12,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          {bigWinHit ? (
            <Sparkles size={24} color="var(--mint-deep)" />
          ) : (
            <TrendingUp size={24} color="var(--mint-deep)" />
          )}
        </div>
        <div style={{ flex: 1, minWidth: 160, overflowWrap: 'anywhere' }}>
          <div
            style={{
              fontSize: 13,
              fontWeight: 600,
              color: '#047857',
              textTransform: 'uppercase',
              letterSpacing: 0.4,
              marginBottom: 4,
            }}
          >
            Recovered with Paybacker
          </div>
          <div
            style={{
              fontSize: 36,
              fontWeight: 800,
              color: 'var(--ink-strong)',
              lineHeight: 1.1,
              marginBottom: 6,
            }}
          >
            {formatGBP(recovered)}
          </div>
          <div style={{ fontSize: 13, color: 'var(--ink-soft)', lineHeight: 1.5 }}>
            {wins} dispute{wins === 1 ? '' : 's'} won
            {inFlight > 0 && (
              <>
                {' · '}
                <Link
                  href="/dashboard/disputes"
                  style={{ color: 'var(--mint-deep)', fontWeight: 600 }}
                >
                  {inFlight} in flight
                </Link>
              </>
            )}
          </div>
        </div>
        <Link
          href="/dashboard/disputes"
          style={{
            padding: '10px 16px',
            background: '#047857',
            color: '#fff',
            borderRadius: 10,
            fontSize: 13,
            fontWeight: 600,
            textDecoration: 'none',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            alignSelf: 'center',
          }}
        >
          See breakdown <ArrowRight size={14} />
        </Link>
      </div>
    </div>
  );
}
