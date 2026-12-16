'use client';

/**
 * /dashboard/admin/analytics
 *
 * Platform-wide aggregate analytics across every Paybacker user.
 *
 * Privacy: the API suppresses any segment with fewer than 2 users
 * (MIN_SEGMENT_SIZE). We never render individual user data here —
 * just aggregates.
 */

import { useEffect, useState } from 'react';
import AdminPage from '@/components/admin/AdminPage';
import type { SiteTraffic } from '@/lib/analytics/site-traffic';
import {
  Globe, Loader2, RefreshCw, Users,
  Receipt, Calendar, Scale,
  Plug, Sparkles, Bot,
} from 'lucide-react';

type TierCounts = Record<string, number>;

interface Analytics {
  generated_at: string;
  privacy_note: string;
  this_month: string;
  last_month: string;
  days_into_month?: number;
  user_counts: {
    total: number;
    by_tier: TierCounts;
    new_signups_this_month: number;
    active_last_7d: number;
    active_last_30d: number;
  };
  deals_pipeline: {
    contracts_ending_7d: number;
    contracts_ending_14d: number;
    contracts_ending_30d: number;
    potential_annual_saving_across_all_users: number;
  };
  disputes: {
    total_open: number;
    total_resolved: number;
    total_won: number;
    success_pct: number;
    avg_days_to_resolve: number;
    total_under_dispute: number;
    total_recovered: number;
    top_providers_disputed: Array<{ provider: string; count: number }>;
  };
  subscriptions: {
    total_tracked: number;
    users_with_subs: number;
    avg_subs_per_user: number;
    total_monthly_sub_spend: number;
    top_providers: Array<{ provider: string; user_count: number; avg_monthly: number }>;
  };
  retention: {
    users_with_active_email: number;
    users_with_telegram: number;
    email_needs_reauth: number;
  };
  feature_adoption: {
    connected_email: number;
    wrote_letter_ever: number;
    tracked_subscription: number;
    created_dispute: number;
    used_telegram: number;
  };
  ai_usage: {
    runs_this_month: number;
    cost_this_month_gbp: number;
    runs_by_agent: Record<string, number>;
  };
}

function gbp(n: number): string {
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 0 }).format(n);
}

export default function AdminAnalyticsPage() {
  const [data, setData] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async (opts: { manual?: boolean } = {}) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/analytics', { cache: 'no-store' });
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      const json = (await res.json()) as Analytics;
      setData(json);
      // Telemetry: track founder Refresh clicks so we can see whether the
      // page is being checked + whether the data ever populates. Best-effort,
      // never blocks the load. Server-side row written via /api/admin/log.
      if (opts.manual) {
        void fetch('/api/admin/log', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            source: 'admin-analytics',
            event: 'refresh_clicked',
            metadata: {
              days_into_month: json.days_into_month ?? null,
            },
          }),
        }).catch(() => {});
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  if (loading && !data) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
      </div>
    );
  }

  if (error) {
    return (
      <AdminPage title="Platform Analytics">
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-700">
          {error}
        </div>
      </AdminPage>
    );
  }

  if (!data) return null;

  const tiers = data.user_counts.by_tier;
  const daysIntoMonth = data.days_into_month;
  const dayOne = typeof daysIntoMonth === 'number' && daysIntoMonth <= 3;

  return (
    <AdminPage
      title="Platform Analytics"
      description={`Generated ${new Date(data.generated_at).toLocaleString('en-GB')} · ${data.privacy_note}${dayOne ? ` · Day ${daysIntoMonth} of month — figures partial.` : ''}`}
      actions={
        <button
          onClick={() => load({ manual: true })}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-sm text-slate-700 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      }
    >

      <TrafficSummary key={data.generated_at} />

      {/* ─ USERS ─────────────────────────────────────────────────────── */}
      <Section icon={Users} title="Users" subtitle="Who's on the platform">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <Stat label="Total users" value={data.user_counts.total} />
          <Stat label="New this month" value={data.user_counts.new_signups_this_month} tone="mint" />
          <Stat label="Active last 7d" value={data.user_counts.active_last_7d} />
          <Stat label="Active last 30d" value={data.user_counts.active_last_30d} />
          <Stat label="By tier" value={`F:${tiers.free ?? 0} · E:${tiers.essential ?? 0} · P:${tiers.pro ?? 0}`} />
        </div>
      </Section>

      {/* ─ DEALS PIPELINE ───────────────────────────────────────────── */}
      <Section icon={Calendar} title="Deals pipeline" subtitle="Contracts ending soon — the Paybacker switching opportunity">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Stat label="Ending in 7d" value={data.deals_pipeline.contracts_ending_7d} tone="amber" />
          <Stat label="Ending in 14d" value={data.deals_pipeline.contracts_ending_14d} />
          <Stat label="Ending in 30d" value={data.deals_pipeline.contracts_ending_30d} />
          <Stat
            label="Potential saving p.a. (20%)"
            value={gbp(data.deals_pipeline.potential_annual_saving_across_all_users)}
            tone="mint"
          />
        </div>
      </Section>

      {/* ─ DISPUTES ─────────────────────────────────────────────────── */}
      <Section icon={Scale} title="Disputes" subtitle="How the complaint engine is performing">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
          <Stat label="Open" value={data.disputes.total_open} tone="amber" />
          <Stat label="Resolved" value={data.disputes.total_resolved} />
          <Stat label="Won / partial" value={data.disputes.total_won} tone="mint" />
          <Stat label="Success %" value={`${data.disputes.success_pct}%`} tone="mint" />
          <Stat label="Avg days to resolve" value={data.disputes.avg_days_to_resolve} />
          <Stat label="Under dispute" value={gbp(data.disputes.total_under_dispute)} />
          <Stat label="Recovered" value={gbp(data.disputes.total_recovered)} tone="mint" />
        </div>
        {data.disputes.top_providers_disputed.length > 0 && (
          <DataTable
            columns={['Most-disputed provider', 'Disputes']}
            rows={data.disputes.top_providers_disputed.map((p) => [p.provider, String(p.count)])}
          />
        )}
      </Section>

      {/* ─ SUBSCRIPTIONS ────────────────────────────────────────────── */}
      <Section icon={Receipt} title="Subscriptions" subtitle="Recurring commitments users are tracking">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
          <Stat label="Total tracked" value={data.subscriptions.total_tracked} />
          <Stat label="Users with subs" value={data.subscriptions.users_with_subs} />
          <Stat label="Avg subs / user" value={data.subscriptions.avg_subs_per_user} />
          <Stat label="Monthly sub spend" value={gbp(data.subscriptions.total_monthly_sub_spend)} />
        </div>
        {data.subscriptions.top_providers.length > 0 && (
          <DataTable
            columns={['Top providers', 'Users', 'Avg £/month']}
            rows={data.subscriptions.top_providers.map((p) => [
              p.provider,
              String(p.user_count),
              gbp(p.avg_monthly),
            ])}
          />
        )}
      </Section>

      {/* ─ RETENTION & CONNECTIONS ─────────────────────────────────── */}
      <Section icon={Plug} title="Retention & connections" subtitle="Who's still plugged in">
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          <Stat label="Active email" value={data.retention.users_with_active_email} />
          <Stat label="Telegram users" value={data.retention.users_with_telegram} />
          <Stat label="Email needs reauth" value={data.retention.email_needs_reauth} tone="amber" />
        </div>
      </Section>

      {/* ─ FEATURE ADOPTION ─────────────────────────────────────────── */}
      <Section icon={Sparkles} title="Feature adoption" subtitle="Distinct users who've used each feature">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Stat label="Connected email" value={data.feature_adoption.connected_email} />
          <Stat label="Wrote a letter" value={data.feature_adoption.wrote_letter_ever} />
          <Stat label="Tracked sub" value={data.feature_adoption.tracked_subscription} />
          <Stat label="Created dispute" value={data.feature_adoption.created_dispute} />
          <Stat label="Used Telegram" value={data.feature_adoption.used_telegram} />
        </div>
      </Section>

      {/* ─ AI USAGE ─────────────────────────────────────────────────── */}
      <Section icon={Bot} title="AI usage" subtitle="Agent runs and cost this month">
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-4">
          <Stat label="Runs this month" value={data.ai_usage.runs_this_month} />
          <Stat label="Cost this month" value={gbp(data.ai_usage.cost_this_month_gbp)} />
          <Stat label="Unique agents" value={Object.keys(data.ai_usage.runs_by_agent).length} />
        </div>
        {Object.keys(data.ai_usage.runs_by_agent).length > 0 && (
          <DataTable
            columns={['Agent', 'Runs']}
            rows={Object.entries(data.ai_usage.runs_by_agent)
              .sort(([, a], [, b]) => b - a)
              .map(([agent, count]) => [agent, String(count)])}
          />
        )}
      </Section>
    </AdminPage>
  );
}

function TrafficSummary() {
  const [traffic, setTraffic] = useState<SiteTraffic | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/admin/analytics?section=traffic', { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error('Traffic unavailable');
        const result: SiteTraffic = await response.json();
        if (!controller.signal.aborted) setTraffic(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setTraffic({ status: 'unavailable' });
      });
    return () => controller.abort();
  }, []);

  const format = (count: number | null) => count === null ? '—' : count.toLocaleString('en-GB');
  return (
    <Section icon={Globe} title="Site traffic" subtitle="paybacker.co.uk · Last 30 days compared with the previous 30 days">
      <div aria-live="polite" className="text-sm text-slate-700">
        {!traffic && <p>Loading traffic…</p>}
        {traffic?.status === 'unconfigured' && <p>PostHog reporting is not configured.</p>}
        {traffic?.status === 'unavailable' && <p>Couldn’t load PostHog traffic. Refresh to try again.</p>}
        {traffic?.status === 'ready' && <>
          {traffic.stale && (
            <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-amber-900">
              No page views recorded in 48 hours. This could reflect low traffic, consent choices or a tracking issue.
            </p>
          )}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {([
              ['views', 'Page views'], ['browsers', 'Browser IDs'], ['google', 'From Google'], ['home', 'Homepage'],
              ['check', 'Case check'], ['signup', 'Sign-up page'], ['pocket', 'Pocket Agent'], ['pricing', 'Pricing'],
            ] as const).map(([key, label]) => (
              <Stat key={key} label={label} value={format(traffic.current[key])}
                subtext={'Previous ' + format(traffic.previous[key])} />
            ))}
          </div>
          <p className="mt-3 text-xs leading-relaxed text-slate-600">
            Apart from page views, counts are distinct browser IDs with analytics consent. One person can use several browsers.
            Google covers google.com and google.co.uk. A dash hides groups below {traffic.minimum} IDs.
            Changes in tracking or consent can affect comparisons.
          </p>
        </>}
      </div>
    </Section>
  );
}

/* ── Shared building blocks ─────────────────────────────────────── */

function Section({
  icon: Icon,
  title,
  subtitle,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mb-8 bg-white border border-slate-200 rounded-2xl p-5">
      <div className="flex items-start gap-3 mb-4">
        <div className="p-2 rounded-lg bg-slate-100">
          <Icon className="h-5 w-5 text-slate-700" />
        </div>
        <div>
          <h2 className="text-lg font-bold text-slate-900">{title}</h2>
          {subtitle && <p className="text-sm text-slate-500">{subtitle}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

function Stat({
  label,
  value,
  tone = 'default',
  icon: Icon,
  subtext,
}: {
  label: string;
  value: string | number;
  tone?: 'default' | 'mint' | 'amber' | 'red';
  icon?: React.ComponentType<{ className?: string }>;
  subtext?: string;
}) {
  const toneCls =
    tone === 'mint' ? 'border-emerald-200 bg-emerald-50' :
    tone === 'amber' ? 'border-amber-200 bg-amber-50' :
    tone === 'red' ? 'border-red-200 bg-red-50' :
    'border-slate-200 bg-white';
  return (
    <div className={`rounded-xl border ${toneCls} p-4`}>
      <p className="text-xs uppercase tracking-wider text-slate-500 mb-1 flex items-center gap-1">
        {Icon && <Icon className="h-3 w-3" />}
        {label}
      </p>
      <p className="text-xl font-bold text-slate-900 break-words">{value}</p>
      {subtext && <p className="text-xs text-slate-500 mt-1.5 leading-snug">{subtext}</p>}
    </div>
  );
}

function DataTable({
  columns,
  rows,
  bars,
}: {
  columns: string[];
  rows: string[][];
  bars?: number[];
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs uppercase tracking-wider text-slate-500 border-b border-slate-200">
            {columns.map((c) => (
              <th key={c} className="py-2 pr-4 font-medium">{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-slate-100 last:border-0">
              {r.map((cell, j) => (
                <td key={j} className="py-2 pr-4 text-slate-800 relative">
                  {j === 0 && bars?.[i] != null ? (
                    <div className="relative">
                      <div
                        className="absolute inset-y-0 left-0 bg-emerald-100 rounded"
                        style={{ width: `${Math.max(2, Math.round(bars[i] * 100))}%` }}
                      />
                      <span className="relative">{cell}</span>
                    </div>
                  ) : (
                    cell
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
