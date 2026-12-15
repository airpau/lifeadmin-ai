import { REMINDER_BILL_FILTER } from '@/lib/notifications/bill-filter';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { queueTelegramAlert, sendBatchedDigest } from '@/lib/telegram/queue';
import { isProPocketAgentEligible } from '@/lib/telegram/eligibility';
import {
  dispatchPocketAgentAlert,
  listActivePocketAgentSessions,
} from '@/lib/pocket-agent/dispatch';
import { isPayrollLike } from '@/lib/subscriptions/payroll-filter';

export const runtime = 'nodejs';
export const maxDuration = 120;

function getAdmin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );
}

function fmt(amount: number): string {
  return `£${Math.abs(amount).toFixed(2)}`;
}

function fmtDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export async function GET(request: NextRequest) {
  const secret = request.headers.get('authorization')?.replace('Bearer ', '');
  if (!process.env.CRON_SECRET || secret !== process.env.CRON_SECRET) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabase = getAdmin();
  const results: Array<{ userId: string; type: string; sent: boolean; reason?: string }> = [];

  // 2026-04-28 — was telegram-only, now channel-agnostic. WhatsApp
  // users were getting nothing because the WhatsApp alerts cron was
  // a stub. Pull every active Pocket Agent session across both
  // channels (the mutex guarantees no user is double-counted).
  const sessions = await listActivePocketAgentSessions(supabase);
  if (sessions.length === 0) {
    return NextResponse.json({ ok: true, message: 'No active sessions', sent: 0 });
  }

  // Verify each user is still entitled to Pro Pocket Agent alerts.
  // Eligibility helper handles past_due / unpaid / incomplete (Stripe
  // retry window) so users in the 7d grace period keep getting alerts.
  const userIds = sessions.map((s) => s.user_id);
  const { data: profiles } = await supabase
    .from('profiles')
    .select('id, subscription_tier, subscription_status, stripe_subscription_id, trial_ends_at, trial_converted_at, trial_expired_at')
    .in('id', userIds);

  const proUserIds = new Set(
    (profiles ?? [])
      .filter((p) => isProPocketAgentEligible(p))
      .map((p) => p.id),
  );

  const proSessions = sessions.filter((s) => proUserIds.has(s.user_id));

  for (const session of proSessions) {
    const { user_id: userId } = session;
    // Telegram chat_id retained for backwards-compat with detected_issues
    // rows that store telegram_chat_id. WhatsApp sessions populate this
    // as null — those rows already use telegram_chat_id loosely.
    const chatId = session.channel === 'telegram' ? Number(session.destination) : null;

    // Check for existing active detected_issues to avoid duplicates.
    // Uses get_active_detected_issues() RPC which filters out stale rows
    // whose source subscription no longer exists.
    const since7d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const { data: existingIssues } = await supabase.rpc('get_active_detected_issues', {
      p_user_id: userId,
      p_since: since7d,
    });

    const recentTypes = new Set((existingIssues ?? []).map((i: { issue_type: string; source_id: string | null }) => `${i.issue_type}:${i.source_id}`));

    // --------------------------------------------------------
    // 2. Contracts expiring within 30 days
    // --------------------------------------------------------
    const now = new Date();
    const in30 = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    const today = now.toISOString().split('T')[0];

    const { data: expiringContracts } = await supabase
      .from('subscriptions')
      .select('id, provider_name, amount, billing_cycle, contract_end_date, auto_renews, early_exit_fee')
      .eq('user_id', userId)
      .eq('status', 'active')
      .or(REMINDER_BILL_FILTER)
      .not('contract_end_date', 'is', null)
      .gte('contract_end_date', today)
      .lte('contract_end_date', in30)
      .limit(3);

    for (const contract of expiringContracts ?? []) {
      const key = `contract_expiring:${contract.id}`;
      if (recentTypes.has(key)) continue;

      const endDate = new Date(contract.contract_end_date);
      const daysLeft = Math.ceil((endDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
      const cycle = contract.billing_cycle ?? 'monthly';
      const annualCost = Number(contract.amount) * (cycle === 'monthly' ? 12 : cycle === 'quarterly' ? 4 : 1);

      const title = `${contract.provider_name} contract ends in ${daysLeft} days`;
      const detail =
        `Your ${contract.provider_name} contract ends on ${fmtDate(contract.contract_end_date)}.` +
        (contract.auto_renews
          ? ` It will *auto-renew* if you don't act. Annual cost: ${fmt(annualCost)}.`
          : ` It will expire. Current cost: ${fmt(annualCost)}/year.`);
      const recommendation =
        daysLeft <= 14
          ? `Now is the best time to switch or negotiate — providers often offer better rates when you're about to leave.`
          : `You have time to compare deals before this renews.`;

      const { data: issue } = await supabase
        .from('detected_issues')
        .insert({
          user_id: userId,
          issue_type: 'contract_expiring',
          title,
          detail,
          recommendation,
          source_type: 'subscription',
          source_id: contract.id,
          amount_impact: annualCost,
          telegram_chat_id: chatId,
          status: 'active',
        })
        .select('id')
        .single();

      if (issue) {
        if (daysLeft <= 3 || session.channel === 'whatsapp') {
          // The WhatsApp dispatcher applies its own digest policy.
          const monthlyCost = cycle === 'monthly'
            ? Number(contract.amount)
            : cycle === 'quarterly'
              ? Number(contract.amount) / 3
              : Number(contract.amount) / 12;
          const { ok, messageId } = await dispatchPocketAgentAlert({
            session,
            alertType: 'contract_expiring',
            detectedIssueId: issue.id,
            telegram: { title, detail, recommendation, amount_impact: annualCost },
            whatsappVars: {
              service: contract.provider_name,
              days_left: daysLeft,
              monthly_cost: fmt(monthlyCost),
            },
          });
          if (ok && messageId && session.channel === 'telegram') {
            await supabase
              .from('detected_issues')
              .update({ telegram_message_id: messageId, delivered_at: new Date().toISOString() })
              .eq('id', issue.id);
          } else if (ok) {
            await supabase
              .from('detected_issues')
              .update({ delivered_at: new Date().toISOString() })
              .eq('id', issue.id);
          }
          results.push({ userId, type: 'contract_expiring', sent: ok });
        } else {
          // > 3 days: queue for the daily digest
          const monthStr = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
          await queueTelegramAlert(supabase, {
            userId,
            chatId:      Number(chatId),
            alertType:   'contract_expiring',
            providerName: contract.provider_name,
            amount:      Number(contract.amount),
            referenceKey: `alerts_contract_${contract.id}_${monthStr}`,
            sourceId:    issue.id,
            metadata:    { detected_issue_id: issue.id, source: 'telegram_alerts', days_left: daysLeft },
          });
          await supabase
            .from('detected_issues')
            .update({ delivered_at: new Date().toISOString() })
            .eq('id', issue.id);
          results.push({ userId, type: 'contract_expiring', sent: true });
        }
      }
    }

    // --------------------------------------------------------
    // 5. Subscriptions renewing in 7 days
    // --------------------------------------------------------
    const in7 = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

    const { data: renewingSoon } = await supabase
      .from('subscriptions')
      .select('id, provider_name, category, notes, amount, billing_cycle, next_billing_date, auto_renews')
      .eq('user_id', userId)
      .eq('status', 'active')
      .or(REMINDER_BILL_FILTER)
      .gte('next_billing_date', today)
      .lte('next_billing_date', in7)
      .limit(5);

    for (const sub of renewingSoon ?? []) {
      const key = `renewal_imminent:${sub.id}`;
      if (recentTypes.has(key)) continue;
      // Payroll / salary / wages outgoings get mis-detected as subscriptions
      // by older imports. They are not cancellable subscriptions, so
      // never fire a renewal alert for them.
      if (isPayrollLike(sub)) continue;

      const daysLeft = Math.ceil(
        (new Date(sub.next_billing_date).getTime() - now.getTime()) / (1000 * 60 * 60 * 24),
      );
      if (daysLeft > 3) continue; // Only alert within 3 days

      const cycle = sub.billing_cycle ?? 'monthly';
      const title = `${sub.provider_name} renews in ${daysLeft} day${daysLeft !== 1 ? 's' : ''}`;
      const detail = `${fmt(Number(sub.amount))}/${cycle} will be charged on ${fmtDate(sub.next_billing_date)}.`;
      const recommendation = null; // Cancellation email button handles this

      const { data: issue } = await supabase
        .from('detected_issues')
        .insert({
          user_id: userId,
          issue_type: 'renewal_imminent',
          title,
          detail,
          recommendation,
          source_type: 'subscription',
          source_id: sub.id,
          amount_impact: Number(sub.amount) * (cycle === 'monthly' ? 12 : 1),
          telegram_chat_id: chatId,
          status: 'active',
        })
        .select('id')
        .single();

      if (issue) {
        const monthlyCost = cycle === 'monthly'
          ? Number(sub.amount)
          : cycle === 'quarterly'
            ? Number(sub.amount) / 3
            : Number(sub.amount) / 12;
        const { ok, messageId } = await dispatchPocketAgentAlert({
          session,
          alertType: 'subscription_renewing',
          detectedIssueId: issue.id,
          telegram: { title, detail, recommendation },
          whatsappVars: {
            service: sub.provider_name,
            days_left: daysLeft,
            monthly_cost: fmt(monthlyCost),
          },
        });

        if (ok && messageId && session.channel === 'telegram') {
          await supabase
            .from('detected_issues')
            .update({ telegram_message_id: messageId, delivered_at: new Date().toISOString() })
            .eq('id', issue.id);
        } else if (ok) {
          await supabase
            .from('detected_issues')
            .update({ delivered_at: new Date().toISOString() })
            .eq('id', issue.id);
        }
        results.push({ userId, type: 'renewal_imminent', sent: ok });
      }
    }

    // This daily job also delivers queued inbox findings and reminders.
    if (chatId) {
      try {
        const digest = await sendBatchedDigest(supabase, chatId, userId);
        if (digest.sent) results.push({ userId, type: 'digest', sent: true });
      } catch (error) {
        console.warn('[telegram-alerts] queue delivery failed', error);
      }
    }
  }

  const sent = results.filter((r) => r.sent).length;
  console.log(`[telegram-alerts] Processed ${proSessions.length} users, sent ${sent} alerts`);

  return NextResponse.json({ ok: true, users: proSessions.length, alerts_sent: sent, results });
}
