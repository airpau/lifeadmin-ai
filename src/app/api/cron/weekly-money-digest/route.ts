import { errorMessage } from '@/lib/error-message';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { buildWeeklyDigestEmail } from '@/lib/email/weekly-money-digest';
import { canSendEmail } from '@/lib/email-rate-limit';
import { sendNotification } from '@/lib/notifications/dispatch';
import { REPLY_TO } from '@/lib/resend';
import { isRealSpend, sumRealSpend, groupRealSpend } from '@/lib/spending';

export const runtime = 'nodejs';
export const maxDuration = 60;

const CATEGORY_LABELS: Record<string, string> = {
  mortgage: 'Mortgage', loans: 'Loans & Finance', credit: 'Credit Cards',
  council_tax: 'Council Tax', energy: 'Energy', water: 'Water',
  broadband: 'Broadband', mobile: 'Mobile', streaming: 'Streaming',
  fitness: 'Fitness', groceries: 'Groceries', eating_out: 'Eating Out',
  fuel: 'Fuel', shopping: 'Shopping', insurance: 'Insurance',
  transport: 'Transport', software: 'Software', bills: 'Bills',
  other: 'Other',
};

function getAdmin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );
}

export async function GET(request: NextRequest) {
  const auth = request.headers.get('authorization');
  if (auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const admin = getAdmin();
  const now = new Date();

  // This week: last 7 days
  const weekStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  // Last week: 14 to 7 days ago
  const lastWeekStart = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);
  // Renewals: next 14 days
  const renewalCutoff = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);

  // Find all users with bank connections (they have transaction data)
  const { data: bankUsers } = await admin
    .from('bank_connections')
    .select('user_id')
    .eq('status', 'active')
    .is('archived_at', null);

  if (!bankUsers || bankUsers.length === 0) {
    return NextResponse.json({ success: true, sent: 0, reason: 'No users with bank connections' });
  }

  const userIds = [...new Set(bankUsers.map(b => b.user_id))];
  let sent = 0;
  let skipped = 0;

  for (const userId of userIds) {
    try {
      // Check if already sent this week
      const { count: recentDigest } = await admin
        .from('tasks')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .eq('type', 'weekly_money_digest')
        .gte('created_at', weekStart.toISOString());

      if ((recentDigest || 0) > 0) {
        skipped++;
        continue;
      }

      // Global daily email rate limit
      const rateCheck = await canSendEmail(admin, userId, 'weekly_money_digest');
      if (!rateCheck.allowed) {
        skipped++;
        continue;
      }

      // Get user profile
      const { data: profile } = await admin
        .from('profiles')
        .select('email, first_name, full_name, subscription_tier')
        .eq('id', userId)
        .single();

      if (!profile?.email) continue;

      // Only send to paid users (Essential/Pro)
      const tier = profile.subscription_tier || 'free';
      if (tier === 'free') {
        skipped++;
        continue;
      }

      const userName = profile.first_name || profile.full_name?.split(' ')[0] || 'there';

      // This week's transactions. Pull user_category alongside category
      // because Yapily writes the auto-category into
      // user_category — the `category` column is null on every row
      // ingest writes today, which is why every digest used to show
      // "Other 100%". See lib/spending.ts for the resolution rule.
      const { data: thisWeekTx } = await admin
        .from('bank_transactions')
        .select('amount, description, merchant_name, category, user_category, timestamp')
        .eq('user_id', userId)
        .gte('timestamp', weekStart.toISOString())
        .lt('amount', 0);

      // Last week's transactions (for comparison) — same shape so the
      // exclusion filter applies to both halves of the +/- vs last
      // week comparison.
      const { data: lastWeekTx } = await admin
        .from('bank_transactions')
        .select('amount, description, merchant_name, category, user_category')
        .eq('user_id', userId)
        .gte('timestamp', lastWeekStart.toISOString())
        .lt('timestamp', weekStart.toISOString())
        .lt('amount', 0);

      // Real spend only — strips self-transfers, credit-card bill
      // repayments, loan principal, and investments. The earlier
      // implementation summed every debit and reported £20,733 for
      // a week that had ~£10k of internal transfers in it.
      const weekSpend = sumRealSpend(thisWeekTx || []);
      const lastWeekSpend = sumRealSpend(lastWeekTx || []);
      const realThisWeek = (thisWeekTx || []).filter(isRealSpend);

      // Skip if no spending data this week (after exclusions — a user
      // whose only debits were internal transfers shouldn't get a
      // digest).
      if (weekSpend === 0 && realThisWeek.length === 0) {
        skipped++;
        continue;
      }

      const categoryTotals = groupRealSpend(thisWeekTx || []);

      const topCategories = Object.entries(categoryTotals)
        .sort(([, a], [, b]) => b - a)
        .slice(0, 5)
        .map(([cat, total]) => ({
          category: CATEGORY_LABELS[cat] || cat.charAt(0).toUpperCase() + cat.slice(1),
          total,
          percentage: weekSpend > 0 ? (total / weekSpend) * 100 : 0,
        }));

      // Upcoming renewals (next 14 days)
      const { data: renewals } = await admin
        .from('subscriptions')
        .select('provider_name, amount, next_billing_date')
        .eq('user_id', userId)
        .eq('status', 'active')
        .is('dismissed_at', null)
        .gte('next_billing_date', now.toISOString().split('T')[0])
        .lte('next_billing_date', renewalCutoff.toISOString().split('T')[0])
        .order('next_billing_date', { ascending: true });

      const upcomingRenewals = (renewals || []).map(r => ({
        provider: r.provider_name,
        amount: parseFloat(String(r.amount)) || 0,
        date: r.next_billing_date,
        daysUntil: Math.ceil((new Date(r.next_billing_date).getTime() - now.getTime()) / (24 * 60 * 60 * 1000)),
      }));

      // Budget alerts.
      //
      // The table is `money_hub_budgets`. There is no `budgets` table — this
      // read named one, so PostgREST returned an error, the discarded `data`
      // came back null, and `budgetAlerts` below was always []. The budget
      // section is rendered for every paid tier, so every Essential and Pro
      // user has been getting a weekly digest with that section silently
      // missing, however far over a limit they were.
      //
      // Nothing threw, because the error was never destructured. Every other
      // caller in the codebase already uses `money_hub_budgets` (the Money Hub
      // API, the chat tools, and the three Telegram budget crons), two of them
      // carrying an explicit "NOT budgets" comment. This was the last reader
      // left on the wrong name. Columns are identical, so only the table
      // changes; the error is now surfaced rather than dropped.
      const { data: budgets, error: budgetsErr } = await admin
        .from('money_hub_budgets')
        .select('category, monthly_limit')
        .eq('user_id', userId);

      if (budgetsErr) {
        console.error(
          `[weekly-money-digest] budget read failed for ${userId}: ${budgetsErr.message}`,
        );
      }

      // Get current month spending for budget comparison — same
      // exclusions apply (a user whose budget category is "loans"
      // shouldn't have their loan principal counted).
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
      const { data: monthTx } = await admin
        .from('bank_transactions')
        .select('amount, description, merchant_name, category, user_category')
        .eq('user_id', userId)
        .gte('timestamp', monthStart)
        .lt('amount', 0);

      const monthCategorySpend = groupRealSpend(monthTx || []);

      const budgetAlerts = (budgets || [])
        .map(b => {
          const limit = parseFloat(String(b.monthly_limit));
          const spent = monthCategorySpend[b.category] || 0;
          return {
            category: CATEGORY_LABELS[b.category] || b.category,
            limit,
            spent,
            percentage: limit > 0 ? (spent / limit) * 100 : 0,
          };
        })
        .filter(b => b.percentage >= 50); // Only show budgets at 50%+

      // Total saved (from cancelled subs)
      const { data: cancelledSubs } = await admin
        .from('subscriptions')
        .select('money_saved')
        .eq('user_id', userId)
        .eq('status', 'cancelled');

      const totalSaved = (cancelledSubs || []).reduce(
        (sum, s) => sum + (parseFloat(String(s.money_saved)) || 0), 0
      );

      // ── Disputes section ────────────────────────────────────────
      // The disputes overview in the email mirrors what the user
      // sees in /dashboard/disputes: open cases with status + amount
      // being claimed, plus any disputes that closed in the past 7
      // days with their outcome and money recovered. Skipped silently
      // for users with zero disputes — the email builder no-ops the
      // section when both arrays are empty.
      const { data: disputeRows } = await admin
        .from('disputes')
        .select('id, provider_name, status, disputed_amount, money_recovered, outcome, last_activity, resolved_at, created_at, archived_at, unread_reply_count')
        .eq('user_id', userId)
        .is('archived_at', null);

      const OPEN_STATUSES = ['open', 'in_progress', 'awaiting_response', 'escalated', 'ombudsman'];
      const STATUS_LABELS: Record<string, string> = {
        open: 'Open',
        in_progress: 'In progress',
        awaiting_response: 'Awaiting reply',
        escalated: 'Escalated',
        ombudsman: 'With ombudsman',
      };

      const activeDisputes = (disputeRows || [])
        .filter((d) => OPEN_STATUSES.includes(d.status))
        .map((d) => {
          const last = d.last_activity || d.created_at;
          const days = last
            ? Math.max(0, Math.floor((now.getTime() - new Date(last).getTime()) / (24 * 60 * 60 * 1000)))
            : 0;
          return {
            id: d.id as string,
            provider: d.provider_name as string,
            statusLabel: STATUS_LABELS[d.status] || d.status,
            disputedAmount: Number(d.disputed_amount) || 0,
            daysSinceActivity: days,
            unreadReplyCount: Number(d.unread_reply_count) || 0,
          };
        })
        // Surface the most-recently-active disputes first — they're
        // the ones most likely to want the user's attention this week.
        .sort((a, b) => a.daysSinceActivity - b.daysSinceActivity);

      const RESOLVED_OUTCOMES = ['won', 'partial', 'lost', 'withdrawn'] as const;
      type Outcome = (typeof RESOLVED_OUTCOMES)[number];
      const resolvedThisWeek = (disputeRows || [])
        .filter((d) =>
          !!d.outcome &&
          RESOLVED_OUTCOMES.includes(d.outcome as Outcome) &&
          d.resolved_at &&
          new Date(d.resolved_at).getTime() >= weekStart.getTime(),
        )
        .map((d) => ({
          id: d.id as string,
          provider: d.provider_name as string,
          outcome: d.outcome as Outcome,
          moneyRecovered: Number(d.money_recovered) || 0,
        }));

      const totalDisputedAmount = activeDisputes.reduce(
        (s, d) => s + (d.disputedAmount || 0), 0,
      );

      const { subject, html } = buildWeeklyDigestEmail(
        userName,
        {
          weekSpend,
          lastWeekSpend,
          topCategories,
          upcomingRenewals,
          budgetAlerts,
          totalSaved,
          // Use the post-exclusion count so the headline matches the
          // actual spend total (52 raw debits → 35 real outgoings,
          // 17 self-transfers / loan principal hidden). Without this
          // we'd say "£800 across 52 transactions" which is incoherent.
          transactionCount: realThisWeek.length,
          activeDisputes,
          resolvedThisWeek,
          totalDisputedAmount,
        },
        tier,
      );

      // Route via the unified dispatcher so the user's
      // notification_preferences row for `weekly_digest` is honoured.
      // Sending straight to Resend meant a user who switched the weekly
      // digest off in Settings → Notifications kept receiving it — the
      // toggle wrote a row nothing ever read.
      //
      // Email is the only payload on purpose: `weekly_digest` defaults to
      // WhatsApp-on in the catalogue, so adding a WhatsApp payload here
      // would start paid Meta template sends that this cron has never
      // made. WhatsApp weekly digests stay with the crons that already
      // own them.
      const dispatch = await sendNotification(admin, {
        userId,
        event: 'weekly_digest',
        email: { subject, html, replyTo: REPLY_TO },
      });
      const success = dispatch.delivered.includes('email');

      if (!success) {
        // Nothing went out — the user has the weekly digest switched off,
        // or the send failed. Either way, don't log a task row (the rate
        // limiter counts those as a send).
        skipped++;
        continue;
      }

      // Log to prevent duplicates
      await admin.from('tasks').insert({
        user_id: userId,
        type: 'weekly_money_digest',
        title: `Weekly digest: £${Math.round(weekSpend)} spent`,
        description: `Top categories: ${topCategories.map(c => c.category).join(', ')}. ${upcomingRenewals.length} upcoming renewals.`,
        status: 'completed',
      });
      sent++;
    } catch (err) {
      console.error(`[weekly-digest] Error for user ${userId}:`, errorMessage(err));
    }
  }

  return NextResponse.json({ success: true, sent, skipped, total_users: userIds.length });
}
