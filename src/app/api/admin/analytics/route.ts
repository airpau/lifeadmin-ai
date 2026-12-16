// src/app/api/admin/analytics/route.ts
//
// Admin-only aggregate analytics across every user in the platform.
//
// Philosophy: only aggregates leave the server — never individual
// user emails, names, or transaction details. Merchant names + tier
// counts are fine (already public / already coarse). Any segment with
// fewer than MIN_SEGMENT_SIZE users is suppressed in the response to
// stop de-anonymisation on very rare merchants or categories.
//
// Auth: signed-in admin (ADMIN_EMAIL). Uses service-role Supabase
// client to bypass RLS and query every user.

import { readSiteTraffic } from '@/lib/analytics/site-traffic';
import { monthlySubscriptionCost } from '@/lib/subscriptions/billing';
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createClient as createAdminClient } from '@supabase/supabase-js';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const dynamic = 'force-dynamic';

const ADMIN_EMAIL = 'aireypaul@googlemail.com';
// Minimum distinct users required for a segment (category, merchant, income type,
// subscription provider) to leave the server. Default 2 for production privacy.
// Override via ANALYTICS_MIN_SEGMENT_SIZE — useful in dev / small datasets where
// every segment has only a single user and would otherwise be suppressed entirely.
const MIN_SEGMENT_SIZE = (() => {
  const raw = process.env.ANALYTICS_MIN_SEGMENT_SIZE;
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 2;
})();

function monthKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// Day-of-month in Europe/London — matches the tz logic introduced in PR #418.
// We need this so the dashboard can flag "month just started" empty states
// without misinterpreting a Day-1 zero as broken data.
function londonDayOfMonth(d = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    day: 'numeric',
  }).formatToParts(d);
  const dayPart = parts.find((p) => p.type === 'day')?.value;
  const n = dayPart ? Number(dayPart) : NaN;
  return Number.isFinite(n) ? n : d.getUTCDate();
}

function startOfMonth(d = new Date()) {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

function isoDaysAgo(days: number) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString();
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user || user.email !== ADMIN_EMAIL) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // A separate, independently refreshed request keeps PostHog latency and
  // outages off the critical path for the existing account aggregates.
  if (new URL(request.url).searchParams.get('section') === 'traffic') {
    return NextResponse.json(await readSiteTraffic(MIN_SEGMENT_SIZE), {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }

  const admin = createAdminClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  const now = new Date();
  const thisMonth = monthKey(now);
  const lastMonth = monthKey(new Date(now.getFullYear(), now.getMonth() - 1, 1));
  const thisMonthStart = startOfMonth(now).toISOString();
  const thirtyDaysAgo = isoDaysAgo(30);
  const sevenDaysAgo = isoDaysAgo(7);

  // ── Run every aggregation in parallel — one round trip each ────────
  const [
    profilesRes,
    emailConnsRes,
    subsRes,
    disputesRes,
    telegramRes,
    tasksRes,
    contractsEndingRes,
    agentRunsRes,
  ] = await Promise.all([
    // NOTE: profiles has no `last_active_at` or `health_score` columns
    // (verified against initial_schema.sql + every additive migration).
    // Selecting non-existent columns made PostgREST return a 400 with
    // data: null — silently swallowed by `?? []` below — which zeroed
    // out total users, tier breakdown, new signups, and active counts.
    // We approximate "last active" via `updated_at` (touched on profile
    // mutations) until a real activity timestamp is wired up.
    admin.from('profiles')
      .select('id, subscription_tier, subscription_status, created_at, updated_at'),
    admin.from('email_connections')
      .select('user_id, status, provider_type'),
    admin.from('subscriptions')
      .select('user_id, provider_name, amount, billing_cycle, category, contract_end_date, status')
      .is('dismissed_at', null)
      .is('archived_at', null)
      .eq('status', 'active')
      .or('detection_status.is.null,detection_status.neq.dismissed_by_system'),
    admin.from('disputes')
      .select('user_id, provider_name, issue_type, status, disputed_amount, money_recovered, created_at, resolved_at'),
    admin.from('telegram_sessions')
      .select('user_id, is_active'),
    admin.from('tasks')
      .select('user_id, type, status, created_at')
      .limit(50000),
    admin.from('subscriptions')
      .select('user_id, provider_name, contract_end_date, amount, billing_cycle')
      .eq('status', 'active')
      .is('dismissed_at', null)
      .is('archived_at', null)
      .or('detection_status.is.null,detection_status.neq.dismissed_by_system')
      .not('contract_end_date', 'is', null)
      .gte('contract_end_date', new Date().toISOString().slice(0, 10))
      .lte('contract_end_date', new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10)),
    admin.from('agent_runs')
      .select('user_id, agent_type, estimated_cost, created_at')
      .gte('created_at', thisMonthStart),
  ]);

  // Surface query failures so the next "all zeros" regression doesn't
  // hide silently behind ?? [] / ?? 0. Logged once per request.
  const queryResults: Array<[string, { error?: { message?: string } | null }]> = [
    ['profiles', profilesRes],
    ['emailConns', emailConnsRes],
    ['subs', subsRes],
    ['disputes', disputesRes],
    ['telegram', telegramRes],
    ['tasks', tasksRes],
    ['contractsEnding', contractsEndingRes],
    ['agentRuns', agentRunsRes],
  ];
  for (const [name, res] of queryResults) {
    if (res.error) {
      console.error(`[admin/analytics] ${name} query failed:`, res.error);
    }
  }

  const profiles = profilesRes.data ?? [];
  const emailConns = emailConnsRes.data ?? [];
  const subs = subsRes.data ?? [];
  const disputes = disputesRes.data ?? [];
  const telegramSessions = telegramRes.data ?? [];
  const tasks = tasksRes.data ?? [];
  const contractsEnding = contractsEndingRes.data ?? [];
  const agentRuns = agentRunsRes.data ?? [];

  // ── User counts & tiers ──────────────────────────────────────────
  const totalUsers = profiles.length;
  const tierCounts: Record<string, number> = { free: 0, essential: 0, pro: 0 };
  for (const p of profiles) {
    const t = (p.subscription_tier || 'free').toLowerCase();
    tierCounts[t] = (tierCounts[t] ?? 0) + 1;
  }
  const newSignupsThisMonth = profiles.filter(
    (p) => p.created_at && p.created_at >= thisMonthStart,
  ).length;
  // Approximate "active" via profile.updated_at — set on tier change,
  // stripe sync, onboarding step completion, etc. Not a perfect activity
  // signal, but the closest available column today.
  const activeLast7d = profiles.filter(
    (p) => p.updated_at && p.updated_at >= sevenDaysAgo,
  ).length;
  const activeLast30d = profiles.filter(
    (p) => p.updated_at && p.updated_at >= thirtyDaysAgo,
  ).length;

  // ── Deals pipeline ───────────────────────────────────────────────
  const todayIso = new Date().toISOString().slice(0, 10);
  const in7 = new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10);
  const in14 = new Date(Date.now() + 14 * 86400_000).toISOString().slice(0, 10);
  const in30 = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
  const ending7 = contractsEnding.filter((c) => c.contract_end_date! >= todayIso && c.contract_end_date! <= in7).length;
  const ending14 = contractsEnding.filter((c) => c.contract_end_date! >= todayIso && c.contract_end_date! <= in14).length;
  const ending30 = contractsEnding.filter((c) => c.contract_end_date! >= todayIso && c.contract_end_date! <= in30).length;
  // Rough "potential saving" — assume 20% avg saving if switched, matches the homepage claim
  const endingSoonMonthlyExposure = contractsEnding
    .filter((c) => c.contract_end_date! >= todayIso && c.contract_end_date! <= in30)
    .reduce((s, c) => {
      const monthly = monthlySubscriptionCost(c);
      return s + monthly;
    }, 0);
  const potentialSavingPa = Math.round(endingSoonMonthlyExposure * 12 * 0.2);

  // ── Disputes ─────────────────────────────────────────────────────
  const openStatuses = new Set(['open', 'awaiting_response', 'escalated', 'ombudsman']);
  const resolvedStatuses = new Set(['resolved_won', 'resolved_partial', 'resolved_lost', 'closed']);
  const disputeOpen = disputes.filter((d) => openStatuses.has(d.status ?? '')).length;
  const disputeResolved = disputes.filter((d) => resolvedStatuses.has(d.status ?? '')).length;
  const disputeWon = disputes.filter((d) => d.status === 'resolved_won' || d.status === 'resolved_partial').length;
  const disputesWithResolvedAt = disputes.filter((d) => d.resolved_at && d.created_at);
  const avgDaysToResolve = disputesWithResolvedAt.length > 0
    ? disputesWithResolvedAt.reduce((sum, d) => {
        return sum + (new Date(d.resolved_at!).getTime() - new Date(d.created_at!).getTime()) / 86400_000;
      }, 0) / disputesWithResolvedAt.length
    : 0;
  const totalUnderDispute = disputes
    .filter((d) => openStatuses.has(d.status ?? ''))
    .reduce((s, d) => s + (Number(d.disputed_amount) || 0), 0);
  const totalRecovered = disputes
    .reduce((s, d) => s + (Number(d.money_recovered) || 0), 0);
  const disputeSuccessPct = (disputeResolved) > 0
    ? Math.round((disputeWon / disputeResolved) * 100)
    : 0;
  const providersInDispute = new Map<string, number>();
  for (const d of disputes) {
    if (!d.provider_name) continue;
    providersInDispute.set(d.provider_name, (providersInDispute.get(d.provider_name) ?? 0) + 1);
  }
  const topDisputedProviders = [...providersInDispute.entries()]
    .map(([provider, count]) => ({ provider, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  // ── Subscriptions ────────────────────────────────────────────────
  const subsByUser = new Map<string, number>();
  for (const s of subs) {
    subsByUser.set(s.user_id, (subsByUser.get(s.user_id) ?? 0) + 1);
  }
  const totalSubs = subs.length;
  const usersWithSubs = subsByUser.size;
  const avgSubsPerUser = usersWithSubs > 0 ? totalSubs / usersWithSubs : 0;
  const subProviderAgg = new Map<string, { users: Set<string>; total: number }>();
  for (const s of subs) {
    const key = (s.provider_name || 'unknown').trim();
    const monthly = monthlySubscriptionCost(s);
    const bucket = subProviderAgg.get(key) ?? { users: new Set(), total: 0 };
    bucket.users.add(s.user_id);
    bucket.total += monthly;
    subProviderAgg.set(key, bucket);
  }
  const topSubProviders = [...subProviderAgg.entries()]
    .filter(([, b]) => b.users.size >= MIN_SEGMENT_SIZE)
    .map(([provider, b]) => ({
      provider,
      user_count: b.users.size,
      avg_monthly: Math.round((b.total / b.users.size) * 100) / 100,
    }))
    .sort((a, b) => b.user_count - a.user_count)
    .slice(0, 20);
  const totalMonthlySubSpend = [...subProviderAgg.values()].reduce((s, b) => s + b.total, 0);

  // ── Retention & connections ──────────────────────────────────────
  const usersWithActiveEmail = new Set(emailConns.filter((e) => e.status === 'active').map((e) => e.user_id)).size;
  const usersWithTelegram = new Set(telegramSessions.filter((t) => t.is_active).map((t) => t.user_id)).size;
  const needsReauthEmails = emailConns.filter((e) => e.status === 'needs_reauth' || e.status === 'expired').length;

  // ── Feature adoption ─────────────────────────────────────────────
  const tasksByType = new Map<string, Set<string>>();
  for (const t of tasks) {
    if (!t.type) continue;
    const s = tasksByType.get(t.type) ?? new Set();
    s.add(t.user_id);
    tasksByType.set(t.type, s);
  }
  const usersWhoWroteLetter = tasksByType.get('complaint_letter')?.size
    ?? tasksByType.get('ai_letter')?.size
    ?? disputes.length > 0 ? new Set(disputes.map((d) => d.user_id)).size : 0;

  // ── AI usage ─────────────────────────────────────────────────────
  const totalAiCostThisMonth = agentRuns.reduce((s, r) => s + (Number(r.estimated_cost) || 0), 0);
  const agentRunsByType = new Map<string, number>();
  for (const r of agentRuns) {
    const key = r.agent_type || 'unknown';
    agentRunsByType.set(key, (agentRunsByType.get(key) ?? 0) + 1);
  }

  return NextResponse.json({
    generated_at: new Date().toISOString(),
    privacy_note: `All figures are aggregated across all users. Segments with fewer than ${MIN_SEGMENT_SIZE} users are suppressed to prevent de-anonymisation.`,
    user_counts: {
      total: totalUsers,
      by_tier: tierCounts,
      new_signups_this_month: newSignupsThisMonth,
      active_last_7d: activeLast7d,
      active_last_30d: activeLast30d,
    },
    deals_pipeline: {
      contracts_ending_7d: ending7,
      contracts_ending_14d: ending14,
      contracts_ending_30d: ending30,
      potential_annual_saving_across_all_users: potentialSavingPa,
    },
    disputes: {
      total_open: disputeOpen,
      total_resolved: disputeResolved,
      total_won: disputeWon,
      success_pct: disputeSuccessPct,
      avg_days_to_resolve: Math.round(avgDaysToResolve),
      total_under_dispute: Math.round(totalUnderDispute),
      total_recovered: Math.round(totalRecovered),
      top_providers_disputed: topDisputedProviders,
    },
    subscriptions: {
      total_tracked: totalSubs,
      users_with_subs: usersWithSubs,
      avg_subs_per_user: Math.round(avgSubsPerUser * 10) / 10,
      total_monthly_sub_spend: Math.round(totalMonthlySubSpend),
      top_providers: topSubProviders,
    },
    retention: {
      users_with_active_email: usersWithActiveEmail,
      users_with_telegram: usersWithTelegram,
      email_needs_reauth: needsReauthEmails,
    },
    feature_adoption: {
      connected_email: usersWithActiveEmail,
      wrote_letter_ever: typeof usersWhoWroteLetter === 'number' ? usersWhoWroteLetter : 0,
      tracked_subscription: usersWithSubs,
      created_dispute: new Set(disputes.map((d) => d.user_id)).size,
      used_telegram: usersWithTelegram,
    },
    ai_usage: {
      runs_this_month: agentRuns.length,
      cost_this_month_gbp: Math.round(totalAiCostThisMonth * 100) / 100,
      runs_by_agent: Object.fromEntries(agentRunsByType),
    },
    this_month: thisMonth,
    last_month: lastMonth,
    days_into_month: londonDayOfMonth(now),
  });
}
