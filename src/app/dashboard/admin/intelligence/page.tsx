/**
 * /dashboard/admin/intelligence
 *
 * Closed-loop architecture (see docs/CLOSED_LOOP_ARCHITECTURE.md).
 *
 * Ten cards:
 *   1. Alert engagement (Phase 0) — per WhatsApp template precision.
 *   2. Auto-suppressions (Phase 0) — alerts the layer chose not to fire.
 *   3. Legal ref performance (Phase 1) — per-ref win rate, top + bottom 10.
 *   4. Chat reply quality (Phase 2) — per prompt template thumb rate.
 *   5. Tool reliability (Phase 2) — per tool success rate, with auto-
 *      downrank flag for >30% fail at >20 invocations.
 *   6. Detection thresholds (Phase 3) — per-(kind, merchant) overrides
 *      raised by the auto-tune step in the last 30 days.
 *   7. Churn + affiliate funnel (Phase 3) — cancellation reason
 *      distribution + per-category click→switch conversion.
 *   8. Email scan conversion (Phase 4) — per-finding-kind action rate
 *      (Add / Letter / Claim vs Dismiss).
 *   9. Onboarding funnel (Phase 4) — per-step entries + drop-off rate.
 *  10. Letter recipient engagement (Phase 4) — per-letter-kind supplier
 *      response rate.
 *  11. Suppression false-negatives (P5) — flags from the 5% exploration
 *      tier when exploration engagement exceeds baseline by ≥15pp.
 *  12. Runtime tool overrides (P5) — currently active tool downranks
 *      (suppressed at agent-selection time, 14-day expiry).
 *  13. A/B test arms (P5) — per-variant precision side-by-side for
 *      experiments with ≥2 arms.
 *
 * All cards read from intelligence_stats (rolled up daily by
 * /api/cron/intelligence-rollup-daily at 02:15 UTC) plus
 * intelligence_events for ambient context (suppressions, downrank flags).
 * Empty-state messaging shows the warmup math so the founder knows when
 * the first numbers will appear.
 */

import { redirect } from 'next/navigation';
import { reportTime } from '../report-time';
import { createClient } from '@/lib/supabase/server';
import { ADMIN_EMAIL } from '@/lib/admin-auth';
import AdminPage from '@/components/admin/AdminPage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface StatsRow {
  scope_kind: string;
  scope_value: string;
  window_kind: 'day' | 'week' | 'month' | 'all_time';
  window_start: string;
  emitted: number;
  acted_on: number;
  dismissed: number;
  ignored: number;
  won: number;
  lost: number;
  auto_suppressed: number;
  recovered_gbp: number | string | null;
  precision_pct: number | string | null;
  computed_at: string;
}

interface SuppressionRow {
  id: string;
  emitted_at: string;
  user_id: string | null;
  subject_id: string | null;
  metadata: Record<string, unknown> | null;
}

const CRITICAL_TEMPLATES = new Set([
  'paybacker_alert_price_increase',
  'paybacker_dispute_reply',
  'paybacker_money_recovered',
  'paybacker_savings_goal_milestone',
]);

function precisionTone(
  p: number | null,
  emitted: number,
): 'green' | 'amber' | 'red' | 'slate' {
  if (emitted < 30) return 'slate';
  if (p == null) return 'slate';
  if (p >= 70) return 'green';
  if (p >= 30) return 'amber';
  return 'red';
}

function fmtPct(p: number | string | null): string {
  if (p == null) return '—';
  const n = typeof p === 'string' ? Number(p) : p;
  if (!Number.isFinite(n)) return '—';
  return `${n.toFixed(0)}%`;
}

function Tone({
  tone,
  children,
}: {
  tone: 'green' | 'amber' | 'red' | 'slate';
  children: React.ReactNode;
}) {
  const cls = {
    green: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    amber: 'bg-amber-50 text-amber-700 border-amber-200',
    red: 'bg-rose-50 text-rose-700 border-rose-200',
    slate: 'bg-slate-50 text-slate-600 border-slate-200',
  }[tone];
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full border text-xs font-medium ${cls}`}
    >
      {children}
    </span>
  );
}

export default async function IntelligenceAdminPage() {
  const supabase = await createClient();
  const now = await reportTime();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || user.email !== ADMIN_EMAIL) {
    redirect('/dashboard');
  }

  // Pull all-time + week stats for alert_template scope. Phase 1 will
  // extend to more scope kinds (legal_ref, merchant, etc.).
  const { data: stats } = await supabase
    .from('intelligence_stats')
    .select('*')
    .eq('scope_kind', 'alert_template')
    .in('window_kind', ['all_time', 'week'])
    .order('emitted', { ascending: false });

  const rows = (stats ?? []) as StatsRow[];
  const allTime = new Map<string, StatsRow>();
  const week = new Map<string, StatsRow>();
  for (const r of rows) {
    if (r.window_kind === 'all_time') allTime.set(r.scope_value, r);
    else if (r.window_kind === 'week') week.set(r.scope_value, r);
  }

  const templates = Array.from(
    new Set([...allTime.keys(), ...week.keys()]),
  ).sort();

  // Recent auto-suppressions.
  const since = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
  const { data: suppressionRows } = await supabase
    .from('intelligence_events')
    .select('id, emitted_at, user_id, subject_id, metadata')
    .eq('action_kind', 'alert_sent_suppressed')
    .gte('emitted_at', since)
    .order('emitted_at', { ascending: false })
    .limit(50);
  const suppressions = (suppressionRows ?? []) as SuppressionRow[];

  // ── Phase 1: legal_ref performance ─────────────────────────────────
  const { data: refStatsRows } = await supabase
    .from('intelligence_stats')
    .select('*')
    .eq('scope_kind', 'legal_ref')
    .eq('window_kind', 'all_time')
    .gte('emitted', 5) // founder rec: don't show refs with <5 prior uses
    .order('precision_pct', { ascending: false });
  const refStats = (refStatsRows ?? []) as StatsRow[];

  // Join to legal_references for the human-readable law_name. Tiny table
  // (≤ 200 rows) so a single fetch is cheap; map by UUID for the render.
  const refIds = refStats.map((r) => r.scope_value);
  let refNamesById = new Map<string, { law_name: string; section: string | null }>();
  if (refIds.length > 0) {
    const { data: legalRows } = await supabase
      .from('legal_references')
      .select('id, law_name, section')
      .in('id', refIds);
    refNamesById = new Map(
      ((legalRows ?? []) as Array<{
        id: string;
        law_name: string;
        section: string | null;
      }>).map((r) => [r.id, { law_name: r.law_name, section: r.section }]),
    );
  }

  const topRefs = refStats.slice(0, 10);
  const bottomRefs = refStats.slice(-10).reverse();

  // ── Phase 2: chat reply quality (per prompt_template) ─────────────
  const { data: promptStatsRows } = await supabase
    .from('intelligence_stats')
    .select('*')
    .eq('scope_kind', 'prompt_template')
    .eq('window_kind', 'all_time')
    .gte('emitted', 5)
    .order('precision_pct', { ascending: false });
  const promptStats = (promptStatsRows ?? []) as StatsRow[];

  // ── Phase 2: tool reliability (per tool) ──────────────────────────
  const { data: toolStatsRows } = await supabase
    .from('intelligence_stats')
    .select('*')
    .eq('scope_kind', 'tool')
    .eq('window_kind', 'all_time')
    .order('emitted', { ascending: false });
  const toolStats = (toolStatsRows ?? []) as StatsRow[];

  // ── Phase 2: auto-downrank flags (last 30 days) ───────────────────
  const downrankSince = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { data: downrankRows } = await supabase
    .from('intelligence_events')
    .select('id, emitted_at, subject_id, predicted')
    .eq('action_kind', 'tool_downrank_flagged')
    .gte('emitted_at', downrankSince)
    .order('emitted_at', { ascending: false })
    .limit(20);
  const downrankFlags = (downrankRows ?? []) as Array<{
    id: string;
    emitted_at: string;
    subject_id: string | null;
    predicted: Record<string, unknown> | null;
  }>;
  const flaggedTools = new Set(downrankFlags.map((d) => d.subject_id ?? ''));

  // ── Phase 3: detection threshold overrides (last 30d raises) ──────
  const thresholdSince = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { data: thresholdRows } = await supabase
    .from('intelligence_events')
    .select('id, emitted_at, subject_id, predicted')
    .eq('subject_kind', 'detection_threshold')
    .in('action_kind', ['threshold_raised', 'threshold_reset'])
    .gte('emitted_at', thresholdSince)
    .order('emitted_at', { ascending: false })
    .limit(50);
  const thresholdEvents = (thresholdRows ?? []) as Array<{
    id: string;
    emitted_at: string;
    subject_id: string | null;
    predicted: Record<string, unknown> | null;
  }>;

  // ── Phase 3: churn reason distribution (last 30d) ─────────────────
  const { data: churnRows } = await supabase
    .from('intelligence_events')
    .select('id, emitted_at, outcome')
    .eq('action_kind', 'churn_recorded')
    .gte('emitted_at', thresholdSince)
    .order('emitted_at', { ascending: false })
    .limit(500);
  const churnDist = new Map<string, number>();
  for (const c of (churnRows ?? []) as Array<{ outcome: { reason?: string } | null }>) {
    const reason = c.outcome?.reason ?? 'unknown';
    churnDist.set(reason, (churnDist.get(reason) ?? 0) + 1);
  }
  const churnTotal = Array.from(churnDist.values()).reduce((s, n) => s + n, 0);
  const churnDistSorted = Array.from(churnDist.entries()).sort((a, b) => b[1] - a[1]);

  // ── Phase 3: affiliate funnel (clicks vs conversions, last 30d) ───
  const { data: affRows } = await supabase
    .from('intelligence_events')
    .select('predicted, outcome_kind, outcome')
    .eq('action_kind', 'affiliate_click')
    .gte('emitted_at', thresholdSince);
  type AffAgg = { clicks: number; conversions: number; commission_gbp: number };
  const affByCategory = new Map<string, AffAgg>();
  for (const a of (affRows ?? []) as Array<{
    predicted: Record<string, unknown> | null;
    outcome_kind: string | null;
    outcome: Record<string, unknown> | null;
  }>) {
    const cat = ((a.predicted?.category as string) ?? 'unknown').toLowerCase();
    const agg = affByCategory.get(cat) ?? { clicks: 0, conversions: 0, commission_gbp: 0 };
    agg.clicks += 1;
    if (a.outcome_kind === 'switched') {
      agg.conversions += 1;
      const commission = a.outcome?.commission_gbp;
      if (typeof commission === 'number') agg.commission_gbp += commission;
    }
    affByCategory.set(cat, agg);
  }
  const affRowsSorted = Array.from(affByCategory.entries())
    .sort((a, b) => b[1].clicks - a[1].clicks);

  // ── Phase 4: email scan finding conversion ───────────────────────
  const { data: scanStatsRows } = await supabase
    .from('intelligence_stats')
    .select('*')
    .eq('scope_kind', 'scan_finding_kind')
    .eq('window_kind', 'all_time')
    .order('emitted', { ascending: false });
  const scanStats = (scanStatsRows ?? []) as StatsRow[];

  // ── Phase 4: onboarding funnel ────────────────────────────────────
  // Order matches the wizard's STEPS array. emitted count = entries.
  const ONBOARDING_ORDER = ['Account', 'Connect', 'Complete set-up', 'First win'];
  const { data: onbStatsRows } = await supabase
    .from('intelligence_stats')
    .select('*')
    .eq('scope_kind', 'onboarding_step_name')
    .eq('window_kind', 'all_time');
  const onbByStep = new Map<string, StatsRow>();
  for (const r of (onbStatsRows ?? []) as StatsRow[]) {
    onbByStep.set(r.scope_value, r);
  }
  const onbFunnel = ONBOARDING_ORDER.map((step, i) => {
    const cur = onbByStep.get(step);
    const next = onbByStep.get(ONBOARDING_ORDER[i + 1] ?? '');
    const entries = cur?.emitted ?? 0;
    const nextEntries = next?.emitted ?? 0;
    const dropOff =
      entries > 0 && next ? Math.max(0, Math.round(((entries - nextEntries) / entries) * 100)) : null;
    return { step, entries, dropOff, isLast: i === ONBOARDING_ORDER.length - 1 };
  });

  // ── Phase 4: letter recipient engagement (per letter_kind) ───────
  // emitted = letters sent; we compute reply rate by joining to
  // supplier_response_received events that share dispute_id. Done in
  // memory because the aggregator scope is per-kind, not per-dispute.
  const { data: letterEvents } = await supabase
    .from('intelligence_events')
    .select('id, subject_id, predicted, emitted_at')
    .eq('action_kind', 'letter_sent')
    .eq('subject_kind', 'letter_kind')
    .gte('emitted_at', thresholdSince) // last 30d
    .limit(500);
  const letterDisputeIds = ((letterEvents ?? []) as Array<{
    predicted: Record<string, unknown> | null;
  }>)
    .map((e) => (e.predicted?.dispute_id as string | undefined) ?? null)
    .filter((x): x is string => !!x);
  let responsesByDispute = new Set<string>();
  if (letterDisputeIds.length > 0) {
    const { data: responses } = await supabase
      .from('intelligence_events')
      .select('predicted')
      .eq('action_kind', 'supplier_response_received')
      .gte('emitted_at', thresholdSince)
      .limit(500);
    responsesByDispute = new Set(
      ((responses ?? []) as Array<{ predicted: Record<string, unknown> | null }>)
        .map((r) => (r.predicted?.dispute_id as string | undefined) ?? null)
        .filter((x): x is string => !!x),
    );
  }
  type LetterAgg = { sent: number; replied: number };
  const letterByKind = new Map<string, LetterAgg>();
  for (const ev of (letterEvents ?? []) as Array<{
    subject_id: string | null;
    predicted: Record<string, unknown> | null;
  }>) {
    if (!ev.subject_id) continue;
    const agg = letterByKind.get(ev.subject_id) ?? { sent: 0, replied: 0 };
    agg.sent += 1;
    const did = ev.predicted?.dispute_id as string | undefined;
    if (did && responsesByDispute.has(did)) agg.replied += 1;
    letterByKind.set(ev.subject_id, agg);
  }
  const letterRows = Array.from(letterByKind.entries()).sort((a, b) => b[1].sent - a[1].sent);

  // ── P5-3: false-negative flags from exploration tier (last 30d) ────
  const fnSince = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { data: fnRows } = await supabase
    .from('intelligence_events')
    .select('id, emitted_at, subject_kind, subject_id, predicted')
    .eq('action_kind', 'suppression_false_negative_flagged')
    .gte('emitted_at', fnSince)
    .order('emitted_at', { ascending: false })
    .limit(50);
  const fnFlags = (fnRows ?? []) as Array<{
    id: string;
    emitted_at: string;
    subject_kind: string | null;
    subject_id: string | null;
    predicted: Record<string, unknown> | null;
  }>;

  // ── P5-2: active runtime tool overrides ────────────────────────────
  const { data: activeOverrides } = await supabase
    .from('tool_registry_overrides')
    .select('id, tool_name, suppressed_at, expires_at, reason, metadata, reactivated_at')
    .is('reactivated_at', null)
    .gt('expires_at', new Date().toISOString())
    .order('suppressed_at', { ascending: false })
    .limit(50);
  const runtimeOverrides = (activeOverrides ?? []) as Array<{
    id: string;
    tool_name: string;
    suppressed_at: string;
    expires_at: string;
    reason: string;
    metadata: Record<string, unknown> | null;
    reactivated_at: string | null;
  }>;

  // ── P5-6: per-variant A/B test arms (all_time) ─────────────────────
  const { data: variantStatsRows } = await supabase
    .from('intelligence_stats')
    .select('*')
    .like('scope_kind', '%__variant')
    .eq('window_kind', 'all_time')
    .gte('emitted', 5)
    .order('emitted', { ascending: false })
    .limit(100);
  const variantStats = (variantStatsRows ?? []) as StatsRow[];
  // Group by (base scope, base value) so the dashboard shows variants
  // for the same experiment side-by-side.
  type VariantRow = { variant: string; row: StatsRow };
  const variantsByScope = new Map<string, VariantRow[]>();
  for (const r of variantStats) {
    const baseKind = r.scope_kind.replace(/__variant$/, '');
    const sep = r.scope_value.lastIndexOf('::');
    if (sep < 0) continue;
    const baseValue = r.scope_value.slice(0, sep);
    const variant = r.scope_value.slice(sep + 2);
    const key = `${baseKind}::${baseValue}`;
    const list = variantsByScope.get(key) ?? [];
    list.push({ variant, row: r });
    variantsByScope.set(key, list);
  }
  // Only experiments with ≥2 arms are worth surfacing.
  const variantExperiments = Array.from(variantsByScope.entries())
    .filter(([, arms]) => arms.length >= 2)
    .map(([scope, arms]) => ({
      scope,
      arms: arms.sort((a, b) => Number(b.row.precision_pct ?? 0) - Number(a.row.precision_pct ?? 0)),
    }));

  return (
    <AdminPage
      title="Intelligence layer"
      description="Per-loop precision + auto-suppression decisions. Phase 0: WhatsApp alert engagement. See docs/CLOSED_LOOP_ARCHITECTURE.md for the wider roadmap."
    >
      {/* ───────── Card 1: Alert engagement ───────── */}
      <section className="bg-white border border-slate-200 rounded-xl">
        <header className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <h2 className="font-semibold text-slate-900 text-sm">
            Alert engagement (per template)
          </h2>
          <span className="text-xs text-slate-500">
            Precision = action_taken / emitted. Suppression floor: ≥ 30 sends AND ≤ 15%.
          </span>
        </header>
        {templates.length === 0 && (
          <div className="px-4 py-6 text-sm text-slate-500">
            No alert engagement data yet. The daily rollup at 02:15 UTC populates this table — first useful numbers appear once intelligence_events has rows. The dispatcher started emitting events on 2026-05-29.
          </div>
        )}
        {templates.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="text-left px-4 py-3 font-medium uppercase tracking-wide text-xs">
                    Template
                  </th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">
                    Sent (week)
                  </th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">
                    Precision (week)
                  </th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">
                    Sent (all time)
                  </th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">
                    Precision (all time)
                  </th>
                  <th className="text-left px-4 py-3 font-medium uppercase tracking-wide text-xs">
                    Status
                  </th>
                </tr>
              </thead>
              <tbody>
                {templates.map((name) => {
                  const at = allTime.get(name);
                  const wk = week.get(name);
                  const atPrec =
                    at?.precision_pct != null ? Number(at.precision_pct) : null;
                  const wkPrec =
                    wk?.precision_pct != null ? Number(wk.precision_pct) : null;
                  const isCritical = CRITICAL_TEMPLATES.has(name);
                  const atTone = precisionTone(atPrec, at?.emitted ?? 0);
                  const wkTone = precisionTone(wkPrec, wk?.emitted ?? 0);
                  return (
                    <tr key={name} className="border-t border-slate-100">
                      <td className="px-4 py-3 font-mono text-xs text-slate-800">
                        {name}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-700">
                        {wk?.emitted ?? 0}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Tone tone={wkTone}>{fmtPct(wkPrec)}</Tone>
                      </td>
                      <td className="px-4 py-3 text-right text-slate-700">
                        {at?.emitted ?? 0}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Tone tone={atTone}>{fmtPct(atPrec)}</Tone>
                      </td>
                      <td className="px-4 py-3">
                        {isCritical ? (
                          <Tone tone="green">critical · cannot be auto-suppressed</Tone>
                        ) : (at?.emitted ?? 0) < 30 ? (
                          <Tone tone="slate">warming up</Tone>
                        ) : atPrec != null && atPrec <= 15 ? (
                          <Tone tone="red">below floor · will auto-suppress</Tone>
                        ) : (
                          <Tone tone="green">healthy</Tone>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ───────── Card 2: Auto-suppressions ───────── */}
      <section className="bg-white border border-slate-200 rounded-xl">
        <header className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <h2 className="font-semibold text-slate-900 text-sm">
            Auto-suppressed alerts (last 7 days)
          </h2>
          <span className="text-xs text-slate-500">
            Every alert the intelligence layer chose not to fire, with the reason it gave.
          </span>
        </header>
        {suppressions.length === 0 && (
          <div className="px-4 py-6 text-sm text-slate-500">
            No suppressions yet. The intelligence layer hasn&apos;t refused to fire any alerts in the last 7 days — either every template is above floor, or none have reached the 30-send sample minimum.
          </div>
        )}
        {suppressions.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="text-left px-4 py-3 font-medium uppercase tracking-wide text-xs">
                    Time (UTC)
                  </th>
                  <th className="text-left px-4 py-3 font-medium uppercase tracking-wide text-xs">
                    Template
                  </th>
                  <th className="text-left px-4 py-3 font-medium uppercase tracking-wide text-xs">
                    User
                  </th>
                  <th className="text-left px-4 py-3 font-medium uppercase tracking-wide text-xs">
                    Reason
                  </th>
                </tr>
              </thead>
              <tbody>
                {suppressions.map((s) => {
                  const meta = (s.metadata ?? {}) as Record<string, unknown>;
                  const reason = (meta.decision_reason as string) ?? '—';
                  const sample = (meta.sample as number | undefined) ?? null;
                  const prec = (meta.precision_pct as number | null | undefined) ?? null;
                  return (
                    <tr key={s.id} className="border-t border-slate-100">
                      <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                        {new Date(s.emitted_at).toISOString().replace('T', ' ').slice(0, 19)}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-800">
                        {s.subject_id ?? '—'}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-600">
                        {s.user_id?.slice(0, 8) ?? '—'}…
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">
                        {reason}{' '}
                        {sample != null && (
                          <span className="text-slate-400">
                            (sample={sample}, precision={fmtPct(prec)})
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ───────── Card 3: Legal ref performance (Phase 1) ───────── */}
      <section className="bg-white border border-slate-200 rounded-xl">
        <header className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <h2 className="font-semibold text-slate-900 text-sm">
            Legal ref performance (all time)
          </h2>
          <span className="text-xs text-slate-500">
            Win rate per legal_ref across every cited letter. Equal attribution across refs in multi-citation letters. Min sample 5.
          </span>
        </header>
        {refStats.length === 0 && (
          <div className="px-4 py-6 text-sm text-slate-500">
            No legal_ref data yet. Phase 1 started emitting on 2026-06-07.
            Rows appear once any cited legal_ref has been used 5+ times AND
            at least one of those disputes has been resolved. Under-sample
            refs are hidden — they&apos;re still being learned.
          </div>
        )}
        {refStats.length > 0 && (
          <div className="overflow-x-auto">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 p-4">
              <div>
                <h3 className="font-semibold text-sm text-emerald-700 mb-2">
                  Top 10 by win rate
                </h3>
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="text-left px-2 py-1 font-medium">Law</th>
                      <th className="text-right px-2 py-1 font-medium">Cited</th>
                      <th className="text-right px-2 py-1 font-medium">Won</th>
                      <th className="text-right px-2 py-1 font-medium">Rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topRefs.map((r) => {
                      const name = refNamesById.get(r.scope_value);
                      const label = name
                        ? `${name.law_name}${name.section ? ` ${name.section}` : ''}`
                        : r.scope_value.slice(0, 8) + '…';
                      const prec =
                        r.precision_pct != null ? Number(r.precision_pct) : null;
                      return (
                        <tr key={r.scope_value} className="border-t border-slate-100">
                          <td className="px-2 py-1 text-slate-800">{label}</td>
                          <td className="px-2 py-1 text-right text-slate-700">{r.emitted}</td>
                          <td className="px-2 py-1 text-right text-slate-700">{r.won}</td>
                          <td className="px-2 py-1 text-right">
                            <Tone tone={precisionTone(prec, r.emitted)}>{fmtPct(prec)}</Tone>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div>
                <h3 className="font-semibold text-sm text-rose-700 mb-2">
                  Bottom 10 by win rate
                </h3>
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="text-left px-2 py-1 font-medium">Law</th>
                      <th className="text-right px-2 py-1 font-medium">Cited</th>
                      <th className="text-right px-2 py-1 font-medium">Won</th>
                      <th className="text-right px-2 py-1 font-medium">Rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bottomRefs.map((r) => {
                      const name = refNamesById.get(r.scope_value);
                      const label = name
                        ? `${name.law_name}${name.section ? ` ${name.section}` : ''}`
                        : r.scope_value.slice(0, 8) + '…';
                      const prec =
                        r.precision_pct != null ? Number(r.precision_pct) : null;
                      return (
                        <tr key={r.scope_value} className="border-t border-slate-100">
                          <td className="px-2 py-1 text-slate-800">{label}</td>
                          <td className="px-2 py-1 text-right text-slate-700">{r.emitted}</td>
                          <td className="px-2 py-1 text-right text-slate-700">{r.won}</td>
                          <td className="px-2 py-1 text-right">
                            <Tone tone={precisionTone(prec, r.emitted)}>{fmtPct(prec)}</Tone>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* ───────── Card 4: Chat reply quality (Phase 2) ───────── */}
      <section className="bg-white border border-slate-200 rounded-xl">
        <header className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <h2 className="font-semibold text-slate-900 text-sm">
            Chat reply quality (per prompt template)
          </h2>
          <span className="text-xs text-slate-500">
            Thumb rate = 👍 / (👍 + 👎). Significant replies only. Min sample 5.
          </span>
        </header>
        {promptStats.length === 0 && (
          <div className="px-4 py-6 text-sm text-slate-500">
            No chat reply feedback yet. The Pocket Agent started asking for
            thumbs on 2026-06-08. Rows appear once any prompt template has
            received 5+ rated replies.
          </div>
        )}
        {promptStats.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="text-left px-4 py-3 font-medium uppercase tracking-wide text-xs">Prompt template</th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">Rated</th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">👍</th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">👎</th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">Thumb rate</th>
                </tr>
              </thead>
              <tbody>
                {promptStats.map((r) => {
                  const prec = r.precision_pct != null ? Number(r.precision_pct) : null;
                  return (
                    <tr key={r.scope_value} className="border-t border-slate-100">
                      <td className="px-4 py-3 font-mono text-xs text-slate-800">{r.scope_value}</td>
                      <td className="px-4 py-3 text-right text-slate-700">{r.emitted}</td>
                      <td className="px-4 py-3 text-right text-slate-700">{r.acted_on}</td>
                      <td className="px-4 py-3 text-right text-slate-700">{r.dismissed}</td>
                      <td className="px-4 py-3 text-right">
                        <Tone tone={precisionTone(prec, r.emitted)}>{fmtPct(prec)}</Tone>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ───────── Card 5: Tool reliability (Phase 2) ───────── */}
      <section className="bg-white border border-slate-200 rounded-xl">
        <header className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <h2 className="font-semibold text-slate-900 text-sm">
            Tool reliability (Pocket Agent dispatch)
          </h2>
          <span className="text-xs text-slate-500">
            Success rate per tool. Auto-flagged for downrank when invocations &gt; 20 AND fail rate &gt; 30%.
          </span>
        </header>
        {toolStats.length === 0 && (
          <div className="px-4 py-6 text-sm text-slate-500">
            No tool telemetry yet. The Pocket Agent started emitting tool-call
            events on 2026-06-08. Rows appear once the daily rollup runs.
          </div>
        )}
        {toolStats.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="text-left px-4 py-3 font-medium uppercase tracking-wide text-xs">Tool</th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">Calls</th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">Succeeded</th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">Failed</th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">Success rate</th>
                  <th className="text-left px-4 py-3 font-medium uppercase tracking-wide text-xs">Status</th>
                </tr>
              </thead>
              <tbody>
                {toolStats.map((r) => {
                  const prec = r.precision_pct != null ? Number(r.precision_pct) : null;
                  const flagged = flaggedTools.has(r.scope_value);
                  return (
                    <tr key={r.scope_value} className={`border-t border-slate-100 ${flagged ? 'bg-rose-50/40' : ''}`}>
                      <td className="px-4 py-3 font-mono text-xs text-slate-800">{r.scope_value}</td>
                      <td className="px-4 py-3 text-right text-slate-700">{r.emitted}</td>
                      <td className="px-4 py-3 text-right text-slate-700">{r.acted_on}</td>
                      <td className="px-4 py-3 text-right text-slate-700">{r.dismissed}</td>
                      <td className="px-4 py-3 text-right">
                        <Tone tone={precisionTone(prec, r.emitted)}>{fmtPct(prec)}</Tone>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {flagged ? (
                          <Tone tone="red">⚠ Auto-downrank flagged</Tone>
                        ) : r.emitted >= 30 && prec != null && prec >= 70 ? (
                          <Tone tone="green">Healthy</Tone>
                        ) : (
                          <Tone tone="slate">Watching</Tone>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ───────── Card 6: Detection thresholds (Phase 3) ───────── */}
      <section className="bg-white border border-slate-200 rounded-xl">
        <header className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <h2 className="font-semibold text-slate-900 text-sm">
            Detection thresholds — auto-tune (last 30 days)
          </h2>
          <span className="text-xs text-slate-500">
            Raised when 5 of last 6 alerts for the same (kind, merchant) were dismissed. Multiplier × 1.25.
          </span>
        </header>
        {thresholdEvents.length === 0 && (
          <div className="px-4 py-6 text-sm text-slate-500">
            No thresholds auto-tuned yet. The daily rollup raises a threshold once a (kind, merchant) pair has 6 measured outcomes with ≥5 dismissals; defaults are 20% (unusual_charge) and 5% (price_increase).
          </div>
        )}
        {thresholdEvents.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="text-left px-4 py-3 font-medium uppercase tracking-wide text-xs">When</th>
                  <th className="text-left px-4 py-3 font-medium uppercase tracking-wide text-xs">Kind:Merchant</th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">Old</th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">New</th>
                  <th className="text-left px-4 py-3 font-medium uppercase tracking-wide text-xs">Reason</th>
                </tr>
              </thead>
              <tbody>
                {thresholdEvents.map((t) => {
                  const p = (t.predicted ?? {}) as Record<string, unknown>;
                  return (
                    <tr key={t.id} className="border-t border-slate-100">
                      <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                        {new Date(t.emitted_at).toISOString().replace('T', ' ').slice(0, 16)}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-800">{t.subject_id}</td>
                      <td className="px-4 py-3 text-right text-slate-700">{String(p.old_value ?? '—')}</td>
                      <td className="px-4 py-3 text-right text-slate-700">{String(p.new_value ?? '—')}</td>
                      <td className="px-4 py-3 text-xs text-slate-700">{String(p.reason ?? '—')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ───────── Card 7: Churn + affiliate funnel (Phase 3) ───────── */}
      <section className="bg-white border border-slate-200 rounded-xl">
        <header className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <h2 className="font-semibold text-slate-900 text-sm">
            Churn reasons + affiliate funnel (last 30 days)
          </h2>
          <span className="text-xs text-slate-500">
            Cancellation distribution (Stripe + Pocket Agent reply) plus per-category Awin click→switch rate.
          </span>
        </header>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 p-4">
          <div>
            <h3 className="font-semibold text-sm text-slate-800 mb-2">Cancellation reasons</h3>
            {churnTotal === 0 && (
              <p className="text-xs text-slate-500">
                No churn captures yet. Every Stripe <code>customer.subscription.deleted</code> sends a 4-button email + Pocket Agent prompt; replies land as <code>churn_recorded</code> events.
              </p>
            )}
            {churnTotal > 0 && (
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="text-left px-3 py-2 text-xs font-medium uppercase tracking-wide">Reason</th>
                    <th className="text-right px-3 py-2 text-xs font-medium uppercase tracking-wide">Count</th>
                    <th className="text-right px-3 py-2 text-xs font-medium uppercase tracking-wide">Share</th>
                  </tr>
                </thead>
                <tbody>
                  {churnDistSorted.map(([reason, count]) => (
                    <tr key={reason} className="border-t border-slate-100">
                      <td className="px-3 py-2 font-mono text-xs text-slate-800">{reason}</td>
                      <td className="px-3 py-2 text-right text-slate-700">{count}</td>
                      <td className="px-3 py-2 text-right text-slate-700">{Math.round((count / churnTotal) * 100)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <div>
            <h3 className="font-semibold text-sm text-slate-800 mb-2">Affiliate funnel per category</h3>
            {affRowsSorted.length === 0 && (
              <p className="text-xs text-slate-500">
                No affiliate clicks recorded. /api/affiliate/awin/click is the click capture endpoint; /api/affiliate/awin/conversion handles the Awin postback.
              </p>
            )}
            {affRowsSorted.length > 0 && (
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="text-left px-3 py-2 text-xs font-medium uppercase tracking-wide">Category</th>
                    <th className="text-right px-3 py-2 text-xs font-medium uppercase tracking-wide">Clicks</th>
                    <th className="text-right px-3 py-2 text-xs font-medium uppercase tracking-wide">Switches</th>
                    <th className="text-right px-3 py-2 text-xs font-medium uppercase tracking-wide">Rate</th>
                    <th className="text-right px-3 py-2 text-xs font-medium uppercase tracking-wide">£ commission</th>
                  </tr>
                </thead>
                <tbody>
                  {affRowsSorted.map(([cat, agg]) => {
                    const rate = agg.clicks === 0 ? null : Math.round((agg.conversions / agg.clicks) * 100);
                    return (
                      <tr key={cat} className="border-t border-slate-100">
                        <td className="px-3 py-2 font-mono text-xs text-slate-800">{cat}</td>
                        <td className="px-3 py-2 text-right text-slate-700">{agg.clicks}</td>
                        <td className="px-3 py-2 text-right text-slate-700">{agg.conversions}</td>
                        <td className="px-3 py-2 text-right">
                          <Tone tone={rate == null ? 'slate' : rate >= 30 ? 'green' : rate >= 10 ? 'amber' : 'red'}>
                            {rate == null ? '—' : `${rate}%`}
                          </Tone>
                        </td>
                        <td className="px-3 py-2 text-right text-slate-700">£{agg.commission_gbp.toFixed(2)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </section>

      {/* ───────── Card 8: Email scan conversion (Phase 4) ───────── */}
      <section className="bg-white border border-slate-200 rounded-xl">
        <header className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <h2 className="font-semibold text-slate-900 text-sm">
            Email scan conversion (per finding kind)
          </h2>
          <span className="text-xs text-slate-500">
            Action rate = (actioned + claimed) / emitted. Per-kind via the email_scan_findings trigger.
          </span>
        </header>
        {scanStats.length === 0 && (
          <div className="px-4 py-6 text-sm text-slate-500">
            No scan findings telemetry yet. The DB trigger started emitting on 2026-06-08; rows appear once the next inbox scan completes.
          </div>
        )}
        {scanStats.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="text-left px-4 py-3 font-medium uppercase tracking-wide text-xs">Finding kind</th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">Emitted</th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">Actioned</th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">Dismissed</th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">Action rate</th>
                </tr>
              </thead>
              <tbody>
                {scanStats.map((r) => {
                  const prec = r.precision_pct != null ? Number(r.precision_pct) : null;
                  return (
                    <tr key={r.scope_value} className="border-t border-slate-100">
                      <td className="px-4 py-3 font-mono text-xs text-slate-800">{r.scope_value}</td>
                      <td className="px-4 py-3 text-right text-slate-700">{r.emitted}</td>
                      <td className="px-4 py-3 text-right text-slate-700">{r.acted_on}</td>
                      <td className="px-4 py-3 text-right text-slate-700">{r.dismissed}</td>
                      <td className="px-4 py-3 text-right">
                        <Tone tone={precisionTone(prec, r.emitted)}>{fmtPct(prec)}</Tone>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ───────── Card 9: Onboarding funnel (Phase 4) ───────── */}
      <section className="bg-white border border-slate-200 rounded-xl">
        <header className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <h2 className="font-semibold text-slate-900 text-sm">
            Onboarding funnel (per wizard step)
          </h2>
          <span className="text-xs text-slate-500">
            Drop-off ≥ 40% to next step gets an amber flag — that&apos;s where the copy review threshold lives.
          </span>
        </header>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="text-left px-4 py-3 font-medium uppercase tracking-wide text-xs">Step</th>
                <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">Entries (all time)</th>
                <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">Drop to next</th>
                <th className="text-left px-4 py-3 font-medium uppercase tracking-wide text-xs">Status</th>
              </tr>
            </thead>
            <tbody>
              {onbFunnel.map((s) => {
                const flag =
                  s.dropOff == null ? 'slate' : s.dropOff >= 40 ? 'red' : s.dropOff >= 20 ? 'amber' : 'green';
                return (
                  <tr key={s.step} className="border-t border-slate-100">
                    <td className="px-4 py-3 font-mono text-xs text-slate-800">{s.step}</td>
                    <td className="px-4 py-3 text-right text-slate-700">{s.entries}</td>
                    <td className="px-4 py-3 text-right text-slate-700">
                      {s.isLast ? '—' : s.dropOff == null ? '—' : `${s.dropOff}%`}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {s.isLast ? (
                        <Tone tone="slate">Final step</Tone>
                      ) : s.entries === 0 ? (
                        <Tone tone="slate">Watching</Tone>
                      ) : s.dropOff != null && s.dropOff >= 40 ? (
                        <Tone tone="red">⚠ Copy review</Tone>
                      ) : (
                        <Tone tone={flag === 'red' ? 'red' : flag === 'amber' ? 'amber' : 'green'}>OK</Tone>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* ───────── Card 10: Letter recipient engagement (Phase 4) ───────── */}
      <section className="bg-white border border-slate-200 rounded-xl">
        <header className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <h2 className="font-semibold text-slate-900 text-sm">
            Letter recipient engagement (per letter kind, last 30 days)
          </h2>
          <span className="text-xs text-slate-500">
            Reply rate = letters that received ≥ 1 supplier_response within 30d. Feeds dispute-agent escalation timing.
          </span>
        </header>
        {letterRows.length === 0 && (
          <div className="px-4 py-6 text-sm text-slate-500">
            No letter sends recorded yet. The dispute-agent emits letter_sent events when the user approves an &quot;approve&quot; decision on a letter-shaped recommendation (initial / followup / LBA / ombudsman / small_claims).
          </div>
        )}
        {letterRows.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="text-left px-4 py-3 font-medium uppercase tracking-wide text-xs">Letter kind</th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">Sent</th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">Got reply</th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">Reply rate</th>
                </tr>
              </thead>
              <tbody>
                {letterRows.map(([kind, agg]) => {
                  const rate = agg.sent === 0 ? null : Math.round((agg.replied / agg.sent) * 100);
                  return (
                    <tr key={kind} className="border-t border-slate-100">
                      <td className="px-4 py-3 font-mono text-xs text-slate-800">{kind}</td>
                      <td className="px-4 py-3 text-right text-slate-700">{agg.sent}</td>
                      <td className="px-4 py-3 text-right text-slate-700">{agg.replied}</td>
                      <td className="px-4 py-3 text-right">
                        <Tone tone={rate == null ? 'slate' : rate >= 50 ? 'green' : rate >= 20 ? 'amber' : 'red'}>
                          {rate == null ? '—' : `${rate}%`}
                        </Tone>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ───────── Card 11: Suppression false-negatives (P5-3) ───────── */}
      <section className="bg-white border border-slate-200 rounded-xl">
        <header className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <h2 className="font-semibold text-slate-900 text-sm">
            Suppression false-negatives (last 30 days)
          </h2>
          <span className="text-xs text-slate-500">
            Flagged when the 5% exploration tier&apos;s engagement exceeds baseline by ≥15pp — suppression was wrong.
          </span>
        </header>
        {fnFlags.length === 0 && (
          <div className="px-4 py-6 text-sm text-slate-500">
            No false-negative flags. Either suppression policy is correct or no scope has crossed the 10-exploration-sample floor yet.
          </div>
        )}
        {fnFlags.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="text-left px-4 py-3 font-medium uppercase tracking-wide text-xs">When</th>
                  <th className="text-left px-4 py-3 font-medium uppercase tracking-wide text-xs">Scope</th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">Exploration rate</th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">Baseline</th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">Gap</th>
                </tr>
              </thead>
              <tbody>
                {fnFlags.map((f) => {
                  const p = (f.predicted ?? {}) as Record<string, unknown>;
                  return (
                    <tr key={f.id} className="border-t border-slate-100 bg-rose-50/30">
                      <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                        {new Date(f.emitted_at).toISOString().replace('T', ' ').slice(0, 16)}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-800">
                        {f.subject_kind}:{f.subject_id}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-700">{String(p.exploration_rate_pct ?? '—')}%</td>
                      <td className="px-4 py-3 text-right text-slate-700">{String(p.baseline_precision_pct ?? '—')}%</td>
                      <td className="px-4 py-3 text-right">
                        <Tone tone="red">+{String(p.gap_pct ?? '—')}pp</Tone>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ───────── Card 12: Runtime tool overrides (P5-2) ───────── */}
      <section className="bg-white border border-slate-200 rounded-xl">
        <header className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <h2 className="font-semibold text-slate-900 text-sm">
            Runtime tool overrides (active now)
          </h2>
          <span className="text-xs text-slate-500">
            Tools currently stripped from the Pocket Agent toolbox. 14-day expiry; clear early via the reactivate endpoint.
          </span>
        </header>
        {runtimeOverrides.length === 0 && (
          <div className="px-4 py-6 text-sm text-slate-500">
            No active runtime tool overrides. The daily rollup inserts a row when a tool&apos;s fail rate stays above 30% at ≥20 invocations.
          </div>
        )}
        {runtimeOverrides.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="text-left px-4 py-3 font-medium uppercase tracking-wide text-xs">Tool</th>
                  <th className="text-left px-4 py-3 font-medium uppercase tracking-wide text-xs">Suppressed</th>
                  <th className="text-left px-4 py-3 font-medium uppercase tracking-wide text-xs">Expires</th>
                  <th className="text-left px-4 py-3 font-medium uppercase tracking-wide text-xs">Reason</th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">Fail rate</th>
                </tr>
              </thead>
              <tbody>
                {runtimeOverrides.map((o) => {
                  const m = (o.metadata ?? {}) as Record<string, unknown>;
                  return (
                    <tr key={o.id} className="border-t border-slate-100">
                      <td className="px-4 py-3 font-mono text-xs text-slate-800">{o.tool_name}</td>
                      <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                        {new Date(o.suppressed_at).toISOString().replace('T', ' ').slice(0, 16)}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                        {new Date(o.expires_at).toISOString().slice(0, 10)}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">{o.reason}</td>
                      <td className="px-4 py-3 text-right text-slate-700">
                        {m.fail_rate_pct == null ? '—' : `${Number(m.fail_rate_pct).toFixed(0)}%`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ───────── Card 13: A/B test arms (P5-6) ───────── */}
      <section className="bg-white border border-slate-200 rounded-xl">
        <header className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <h2 className="font-semibold text-slate-900 text-sm">
            A/B test arms (per experiment)
          </h2>
          <span className="text-xs text-slate-500">
            Variant precision side-by-side. Winner = ≥5pp gap and ≥100 emits per arm.
          </span>
        </header>
        {variantExperiments.length === 0 && (
          <div className="px-4 py-6 text-sm text-slate-500">
            No active experiments. Wrap any consequential emit in pickVariant() + withVariant() to start collecting per-arm precision.
          </div>
        )}
        {variantExperiments.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="text-left px-4 py-3 font-medium uppercase tracking-wide text-xs">Scope</th>
                  <th className="text-left px-4 py-3 font-medium uppercase tracking-wide text-xs">Variant</th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">Emitted</th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">Acted</th>
                  <th className="text-right px-4 py-3 font-medium uppercase tracking-wide text-xs">Precision</th>
                </tr>
              </thead>
              <tbody>
                {variantExperiments.flatMap((exp) =>
                  exp.arms.map((arm, i) => {
                    const prec = arm.row.precision_pct != null ? Number(arm.row.precision_pct) : null;
                    const winner = i === 0 && exp.arms.length >= 2;
                    return (
                      <tr key={`${exp.scope}::${arm.variant}`} className="border-t border-slate-100">
                        <td className="px-4 py-3 font-mono text-xs text-slate-800">{i === 0 ? exp.scope : ''}</td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-800">
                          {arm.variant}
                          {winner && <span className="ml-1 text-emerald-600">★</span>}
                        </td>
                        <td className="px-4 py-3 text-right text-slate-700">{arm.row.emitted}</td>
                        <td className="px-4 py-3 text-right text-slate-700">{arm.row.acted_on}</td>
                        <td className="px-4 py-3 text-right">
                          <Tone tone={precisionTone(prec, arm.row.emitted)}>{fmtPct(prec)}</Tone>
                        </td>
                      </tr>
                    );
                  }),
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </AdminPage>
  );
}





