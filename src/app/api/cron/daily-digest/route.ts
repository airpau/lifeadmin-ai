import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { subscriptionTotals } from '@/lib/subscriptions/billing';
import { findDealOpportunities } from '@/lib/email/deal-alerts';
import { updateUserOpportunityScore } from '@/lib/opportunity-scoring';
import { buildDailyDigestEmail } from '@/lib/email/daily-digest';
import { canSendEmail, markEmailSent } from '@/lib/email-rate-limit';
import { sendNotification } from '@/lib/notifications/dispatch';
import { isPaidTier } from '@/lib/tier-rank';

export const maxDuration = 60;

function getAdmin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

// Daily summary of opportunities for tracked subscriptions.
export async function GET(request: NextRequest) {
  const authHeader = request.headers.get('authorization');
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = getAdmin();
  const now = new Date();

  // ── Fetch eligible users ──────────────────────────────────────────────
  const { data: userRows, error: userError } = await supabase
    .from('profiles')
    .select('id, email, full_name, first_name, subscription_tier, digest_frequency')
    .not('email', 'is', null);

  // A failed query is NOT an empty audience. The old code collapsed the two
  // into `{ ok: true, sent: 0, reason: 'No eligible users' }`, so a query that
  // errored reported the run as HEALTHY with nothing sent — which is exactly
  // how a total digest outage stayed invisible: profiles.digest_frequency does
  // not exist in production (its migration, 20260505090000_digest_frequency.sql,
  // was never applied), every run 42703'd on the select, and the cron logged a
  // clean 200 every morning while no user received a digest.
  //
  // Fail loudly instead. A 500 surfaces in the Vercel cron log so a dead daily
  // email is visible the first morning it breaks, not months later.
  if (userError) {
    console.error('[daily-digest] eligible-user query failed:', userError.message);
    return NextResponse.json(
      { ok: false, sent: 0, error: `Eligible-user query failed: ${userError.message}` },
      { status: 500 },
    );
  }

  if (!userRows || userRows.length === 0) {
    return NextResponse.json({ ok: true, sent: 0, reason: 'No eligible users' });
  }

  // Only include people with active subscriptions.
  // We do this in batches to keep the query simple.
  const userIds = userRows.map((u) => u.id);
  const batchSize = 200;
  const eligibleUserIds = new Set<string>();

  for (let i = 0; i < userIds.length; i += batchSize) {
    const batch = userIds.slice(i, i + batchSize);

    const subRes = await supabase.from('subscriptions').select('user_id')
      .eq('status', 'active').is('dismissed_at', null).is('archived_at', null).in('user_id', batch);
    for (const s of subRes.data || []) eligibleUserIds.add(s.user_id);
  }

  // ── Cooldown windows for deal + score sections ────────────────────────
  const threeDaysAgo = new Date(now);
  threeDaysAgo.setDate(threeDaysAgo.getDate() - 3);

  // ── Main loop ─────────────────────────────────────────────────────────
  let sent = 0;
  let skipped = 0;
  let noContent = 0;
  const errors: string[] = [];

  const isWednesday = now.getUTCDay() === 3;

  for (const user of userRows) {
    if (!eligibleUserIds.has(user.id)) {
      skipped++;
      continue;
    }

    // Respect digest_frequency preference
    const freq = user.digest_frequency ?? 'daily';
    if (freq === 'off') {
      skipped++;
      continue;
    }
    if (freq === 'weekly' && !isWednesday) {
      skipped++;
      continue;
    }

    try {
      // Apply the marketing cap to email only. Keep push and Telegram
      // subject to their own delivery preferences and cooldowns.
      const rateCheck = await canSendEmail(supabase, user.id, 'daily_digest');

      // Deal opportunities (weekly cadence baked into daily digest)
      // Only include if user hasn't had deal content in last 3 days.
      const { data: recentDealContent } = await supabase
        .from('tasks')
        .select('id')
        .eq('user_id', user.id)
        .in('type', ['deal_alert_email', 'daily_digest', 'daily_digest_dispatch'])
        .gte('created_at', threeDaysAgo.toISOString())
        .limit(1)
        .maybeSingle();

      // Fetch subscriptions once — used by both deal opportunities and total spend
      const { data: subs } = await supabase
        .from('subscriptions')
        .select('provider_name, amount, category, billing_cycle')
        .eq('user_id', user.id)
        .is('dismissed_at', null)
        .is('archived_at', null)
        .or('detection_status.is.null,detection_status.not.in.(needs_review,dismissed_by_system)')
        .or('needs_review.is.null,needs_review.eq.false')
        .eq('status', 'active');

      let dealAlerts: ReturnType<typeof findDealOpportunities> = [];
      if (!recentDealContent && subs && subs.length > 0) {
        dealAlerts = findDealOpportunities(
          subs.map((s) => ({
            provider_name: s.provider_name,
            amount: parseFloat(String(s.amount)),
            category: s.category,
            billing_cycle: s.billing_cycle,
          }))
        );
      }

      // Opportunity score (targeted section — cooldown by tier)
      const score = await updateUserOpportunityScore(user.id, supabase);

      // Tier-based cooldown for score section
      let cooldownDays = 7;
      if (score.tier === 'critical') cooldownDays = 2;
      else if (score.tier === 'high') cooldownDays = 3;
      else if (score.tier === 'medium') cooldownDays = 7;

      const cooldownDate = new Date(now);
      cooldownDate.setDate(cooldownDate.getDate() - cooldownDays);

      const { data: recentTargeted } = await supabase
        .from('tasks')
        .select('id')
        .eq('user_id', user.id)
        .in('type', ['targeted_deal_email', 'daily_digest', 'daily_digest_dispatch'])
        .gte('created_at', cooldownDate.toISOString())
        .limit(1)
        .maybeSingle();

      const includeScore = !recentTargeted && score.tier !== 'low';

      // Compute total monthly spend for the score section intro text
      const totalMonthly = subscriptionTotals(subs ?? []).monthly_total;

      // Build email if any section has content
      const emailData = buildDailyDigestEmail(
        user.first_name || user.full_name?.split(' ')[0] || 'there',
        [],
        dealAlerts,
        includeScore ? score : null,
        totalMonthly
      );

      if (!emailData) {
        noContent++;
        continue;
      }

      // Send via unified dispatcher
      // Any paid tier, not just essential/pro — a literal check would have
      // downgraded household users to the free-tier digest.
      const isPaid = isPaidTier(user.subscription_tier);

      // Telegram/WhatsApp text — short summary
      const lines: string[] = [];
      if (dealAlerts.length > 0) {
        lines.push(`💡 *${dealAlerts.length} switching deal${dealAlerts.length === 1 ? '' : 's'} found*`);
      }
      if (includeScore && score.topOpportunities.length > 0) {
        lines.push(`🎯 *Opportunity score: ${score.total}* — ${score.topOpportunities[0].provider}: ${score.topOpportunities[0].reason}`);
      }
      lines.push(`\nReply with the provider name (e.g. "switch Sky") and I will draft the action.`);
      const telegramText = lines.join('\n');

      const result = await sendNotification(supabase, {
        userId: user.id,
        event: 'daily_digest',
        email: isPaid && rateCheck.allowed ? { subject: emailData.subject, html: emailData.html } : undefined,
        telegram: { text: telegramText },
        push: {
          title: 'Daily digest ready',
          body: dealAlerts.length > 0
              ? `${dealAlerts.length} switching deal${dealAlerts.length === 1 ? '' : 's'} found`
              : 'Your daily Paybacker digest is ready',
        },
      });

      if (result.delivered.includes('email')) {
        await markEmailSent(
          supabase,
          user.id,
          'daily_digest',
          `Daily digest: ${dealAlerts.length} deals, ${includeScore ? `score ${score.total}` : 'no score'}`
        );
        sent++;
      } else if (result.delivered.length > 0) {
        // Keep the cooldown without consuming a marketing email slot.
        const label = `Daily digest delivered by app: ${dealAlerts.length} deals`;
        const { error } = await supabase.from('tasks').insert({
          user_id: user.id, type: 'daily_digest_dispatch', status: 'completed',
          title: label, description: label,
        });
        if (error) errors.push(`Could not record digest for ${user.id}`);
        sent++;
      } else {
        skipped++;
      }
    } catch (err) {
      errors.push(`User ${user.id}: ${err instanceof Error ? err.message : 'Digest failed'}`);
      console.error(`Daily digest error for ${user.id}:`, err);
    }
  }

  return NextResponse.json({
    ok: true,
    sent,
    skipped,
    no_content: noContent,
    total_users: userRows.length,
    eligible_users: eligibleUserIds.size,
    errors: errors.length > 0 ? errors : undefined,
  });
}
