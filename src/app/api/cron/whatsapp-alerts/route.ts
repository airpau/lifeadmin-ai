import { REMINDER_BILL_FILTER } from '@/lib/notifications/bill-filter';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { canUseWhatsApp } from '@/lib/plan-limits';
import { sendNotification } from '@/lib/notifications/dispatch';
import { enqueueDigestItem } from '@/lib/whatsapp/alert-queue';

export const runtime = 'nodejs';
export const maxDuration = 120;
export const dynamic = 'force-dynamic';

function getAdmin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );
}

interface AlertCounts {
  trial_ending: number;
  outcome_check: number;
}

export async function GET(req: NextRequest) {
  const auth = req.headers.get('authorization') ?? '';
  const expected = `Bearer ${process.env.CRON_SECRET ?? ''}`;
  if (!process.env.CRON_SECRET || auth !== expected) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const sb = getAdmin();
  const counts: AlertCounts = {
    trial_ending: 0,
    outcome_check: 0,
  };
  const errors: string[] = [];

  // -------------------------------------------------------
  // Eligible WhatsApp Pro users in scope.
  // -------------------------------------------------------
  const { data: sessions, error: sessErr } = await sb
    .from('whatsapp_sessions')
    .select('user_id, whatsapp_phone')
    .eq('is_active', true)
    .is('opted_out_at', null);

  if (sessErr) {
    console.error('[cron/whatsapp-alerts]', sessErr);
    return NextResponse.json({ ok: false, error: sessErr.message }, { status: 500 });
  }
  if (!sessions || sessions.length === 0) {
    return NextResponse.json({ ok: true, counts, reason: 'no active sessions' });
  }

  const tierResults = await Promise.all(
    sessions.map(async (s) => ({ session: s, allowed: await canUseWhatsApp(s.user_id) })),
  );
  const eligibleSessions = tierResults.filter((r) => r.allowed).map((r) => r.session);

  // -------------------------------------------------------
  // Detection windows
  // -------------------------------------------------------
  const now = new Date();
  const todayStr = now.toISOString().split('T')[0];
  const in3DaysStr = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const eightDaysAgo = new Date(now.getTime() - 8 * 24 * 60 * 60 * 1000).toISOString();

  for (const session of eligibleSessions) {
    const userId = session.user_id;

    // ============================================================
    // 1) TRIAL ENDING — paid trials ending in next 3 days
    // ============================================================
    try {
      const { data: trials } = await sb
        .from('subscriptions')
        .select('id, provider_name, amount, billing_cycle, contract_end_date')
        .eq('user_id', userId)
        .eq('status', 'active')
        .or(REMINDER_BILL_FILTER)
        .not('contract_end_date', 'is', null)
        .gte('contract_end_date', todayStr)
        .lte('contract_end_date', in3DaysStr)
        .ilike('notes', '%trial%')
        .limit(5);

      for (const trial of trials ?? []) {
        // Idempotency per subscription per window
        const { data: alreadyAlerted } = await sb
          .from('notification_log')
          .select('id')
          .eq('user_id', userId)
          .eq('notification_type', 'trial_ending')
          .eq('reference_key', String(trial.id))
          .maybeSingle();
        if (alreadyAlerted) continue;

        const daysLeft = Math.max(
          1,
          Math.ceil(
            (new Date(trial.contract_end_date).getTime() - now.getTime()) /
              (1000 * 60 * 60 * 24),
          ),
        );

        const result = await sendNotification(sb, {
          userId,
          event: 'trial_ending',
          telegram: {
            text:
              `⏰ *Trial ending in ${daysLeft} days*\n\n` +
              `*${trial.provider_name}* is due to renew at £${Number(trial.amount).toFixed(2)} on ${new Date(trial.contract_end_date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}.\n\n` +
              `Reply *CANCEL* to draft a cancellation request.`,
          },
          whatsapp: {
            templateName: 'paybacker_alert_trial_ending',
            templateParameters: [
              trial.provider_name,
              String(daysLeft),
              Number(trial.amount).toFixed(2),
            ],
          },
          push: {
            title: 'Trial ending soon',
            body: `${trial.provider_name} charges in ${daysLeft} days`,
          },
        });

        if (result.delivered.length > 0) {
          counts.trial_ending++;
          await sb.from('notification_log').insert({
            user_id: userId,
            notification_type: 'trial_ending',
            reference_key: String(trial.id),
          });
        }
      }
    } catch (err) {
      const m = err instanceof Error ? err.message : String(err);
      console.error(`[whatsapp-alerts][trial_ending][${userId}] ${m}`);
      errors.push(`trial:${userId}: ${m}`);
    }

    // ============================================================
    // 3) OUTCOME CHECK — T+7d nudge for disputes still open
    //
    // 2026-05-28 fix: the template parameters now carry a friendlier
    // action label (e.g. "energy dispute" not "energy_dispute") and the
    // Telegram body uses the structured reply keywords the user-bot
    // already understands (WON / PARTIAL / REJECTED / ONGOING) instead
    // of the older "escalate X" / "resolved" free-form copy.
    // ============================================================
    try {
      const { data: opens } = await sb
        .from('disputes')
        .select('id, provider_name, issue_type, dispute_type, created_at, first_letter_sent_at, money_recovered, status')
        .eq('user_id', userId)
        .gte('created_at', eightDaysAgo)
        .lt('created_at', sevenDaysAgo)
        .not('status', 'in', '(resolved_won,resolved_lost,resolved_partial,withdrawn,closed,dismissed)')
        .limit(10);

      for (const dispute of opens ?? []) {
        const { data: alreadyAlerted } = await sb
          .from('notification_log')
          .select('id')
          .eq('user_id', userId)
          .eq('notification_type', 'outcome_check')
          .eq('reference_key', String(dispute.id))
          .maybeSingle();
        if (alreadyAlerted) continue;

        // Action-type label — strip "_dispute" / "_complaint" suffixes
        // from the raw issue_type so the template reads "Your Sky energy
        // dispute" not "Your Sky energy_dispute dispute". We also drop
        // the trailing "dispute" word because the template already says
        // "your {{merchant}} {{action_type}}" with the template-side
        // copy assuming the action_type is the noun phrase.
        const rawType = dispute.issue_type || dispute.dispute_type || 'dispute';
        const actionLabel = rawType
          .replace(/_dispute$|_complaint$/i, '')
          .replace(/_/g, ' ')
          .trim() || 'dispute';
        // Days since the letter was sent (falls back to dispute creation
        // when the engine never recorded a send timestamp).
        const sentAt = dispute.first_letter_sent_at || dispute.created_at;
        const daysSince = Math.floor(
          (now.getTime() - new Date(sentAt).getTime()) / 86_400_000,
        );

        const result = await sendNotification(sb, {
          userId,
          event: 'outcome_check',
          telegram: {
            text:
              `📞 *${dispute.provider_name} — outcome check*\n\n` +
              `It's been ${daysSince} day${daysSince === 1 ? '' : 's'} since you sent your ${actionLabel} dispute. ` +
              `Have they responded?\n\n` +
              `Reply *WON*, *PARTIAL*, *REJECTED*, or *ONGOING* and I will update your case. ` +
              `For a follow-up letter, reply CHASE; to refer to the regulator, reply ESCALATE.`,
          },
          push: {
            title: `${dispute.provider_name} — any reply yet?`,
            body: `${daysSince}-day follow-up on your open dispute`,
          },
        });

        // WhatsApp leg → evening digest (2026-08-16).
        const queued = await enqueueDigestItem(sb, {
          userId,
          eventType: 'outcome_check',
          section: 'other',
          line:
            `${dispute.provider_name} ${actionLabel} dispute: ${daysSince} days since you sent it. ` +
            `Reply WON, PARTIAL, REJECTED or ONGOING to update it.`,
          provider: dispute.provider_name,
          url: `paybacker.co.uk/dashboard/disputes/${dispute.id}`,
          templateName: 'paybacker_outcome_check',
          // {{1}} = merchant, {{2}} = action label (e.g. "energy dispute")
          parameters: [dispute.provider_name, `${actionLabel} dispute`],
          dedupKey: `outcome_check_${dispute.id}`,
        });

        if (result.delivered.length > 0 || queued !== 'error') {
          counts.outcome_check++;
          await sb.from('notification_log').insert({
            user_id: userId,
            notification_type: 'outcome_check',
            reference_key: String(dispute.id),
          });
        }
      }
    } catch (err) {
      const m = err instanceof Error ? err.message : String(err);
      console.error(`[whatsapp-alerts][outcome_check][${userId}] ${m}`);
      errors.push(`outcome:${userId}: ${m}`);
    }

    // ============================================================
  }

  console.log(
    `[cron/whatsapp-alerts] users=${eligibleSessions.length} counts=${JSON.stringify(counts)} errors=${errors.length}`,
  );

  return NextResponse.json({
    ok: true,
    users: eligibleSessions.length,
    counts,
    errors: errors.length > 0 ? errors.slice(0, 10) : undefined,
  });
}

