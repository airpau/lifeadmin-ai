import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createClient as createAdminClient } from '@supabase/supabase-js';
import { sendNotification } from '@/lib/notifications/dispatch';

/**
 * Fire a money_recovered alert across email + Pocket Agent channels
 * when a dispute is resolved with non-zero money recovered. Idempotent —
 * dedup by dispute_id reference key so multiple PATCH calls won't re-fire.
 */
async function fireMoneyRecoveredAlert(args: {
  userId: string;
  disputeId: string;
  amount: number;
  merchant: string;
}): Promise<void> {
  if (args.amount <= 0) return;
  const sb = createAdminClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  // Idempotency check
  const { data: already } = await sb
    .from('notification_log')
    .select('id')
    .eq('user_id', args.userId)
    .eq('notification_type', 'money_recovered')
    .eq('reference_key', args.disputeId)
    .maybeSingle();
  if (already) return;

  // Lifetime total for the template footer
  const { data: allRecovered } = await sb
    .from('disputes')
    .select('money_recovered')
    .eq('user_id', args.userId)
    .not('money_recovered', 'is', null);
  const lifetime = (allRecovered ?? []).reduce(
    (s, r) => s + (Number(r.money_recovered) || 0),
    0,
  );

  await sendNotification(sb, {
    userId: args.userId,
    event: 'money_recovered',
    telegram: {
      text:
        `💸 *Money recovered: £${args.amount.toFixed(2)}*\n\n` +
        `*${args.merchant}* paid out on a dispute you opened with Paybacker.\n\n` +
        `Lifetime recovery: *£${lifetime.toFixed(2)}*\n\n` +
        `🎉 Want to share your win? Visit: https://paybacker.co.uk/disputes/${args.disputeId}?share=win`,
    },
    whatsapp: {
      templateName: 'paybacker_money_recovered',
      templateParameters: [
        `£${args.amount.toFixed(2)}`,
        args.merchant,
        `£${lifetime.toFixed(2)}`,
      ],
    },
    push: {
      title: 'Money recovered!',
      body: `£${args.amount.toFixed(2)} back from ${args.merchant}`,
    },
  });

  await sb.from('notification_log').insert({
    user_id: args.userId,
    notification_type: 'money_recovered',
    reference_key: args.disputeId,
  });
}

// GET /api/disputes/[id] — get full dispute with correspondence thread
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { data: dispute, error } = await supabase
    .from('disputes')
    .select(`
      *,
      correspondence(
        id, entry_type, title, content, summary, attachments, task_id, entry_date, created_at,
        detected_from_email, sender_address, email_thread_id, supplier_message_id, supplier_web_link,
        ai_respond_needed, ai_urgency, ai_rationale
      ),
      contract_extractions(
        id, file_url, file_name, provider_name, contract_start_date, contract_end_date,
        minimum_term, notice_period, cancellation_fee, early_exit_fee, price_increase_clause,
        auto_renewal, cooling_off_period, unfair_clauses, raw_summary, created_at
      )
    `)
    .eq('id', id)
    .eq('user_id', user.id)
    .single();

  if (error || !dispute) {
    return NextResponse.json({ error: 'Dispute not found' }, { status: 404 });
  }

  // Sort correspondence by entry_date ascending (oldest first =
  // thread order). Use created_at as a tiebreaker so entries with the
  // same entry_date (common when a user pastes a manual entry on the
  // same day other activity happened) appear in insert order — most
  // recently saved goes last.
  const correspondence: Array<{
      task_id: string | null; entry_date: string; created_at: string;
    }> = dispute.correspondence ?? [];
    if (correspondence.length) {
    correspondence.sort((a, b) => {
      const da = new Date(a.entry_date).getTime() - new Date(b.entry_date).getTime();
      if (da !== 0) return da;
      return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    });
  }

  // Fetch linked agent_runs for AI letters to get legal refs + success rate
  const letterTaskIds = correspondence
    .filter((c) => c.task_id)
    .map((c) => c.task_id);

  let agentRuns: Array<{ task_id: string; output_data: Record<string, unknown> | null }> = [];
  if (letterTaskIds.length > 0) {
    const { data } = await supabase
      .from('agent_runs')
      .select('task_id, output_data')
      .in('task_id', letterTaskIds);
    agentRuns = data || [];
  }

  // Attach agent run data to correspondence entries
  const enrichedCorrespondence = correspondence.map((c) => {
    if (c.task_id) {
      const run = agentRuns.find((r) => r.task_id === c.task_id);
      if (run?.output_data) {
        return {
          ...c,
          legal_references: run.output_data.legalReferences || [],
          rights_pills: run.output_data.rightsPills || [],
          estimated_success: run.output_data.estimatedSuccess || null,
          next_steps: run.output_data.nextSteps || [],
          escalation_path: run.output_data.escalationPath || null,
        };
      }
    }
    return c;
  });

  // Flag which mail providers the user has connected so the UI can
  // gate the "Open in Gmail" / "Open in Outlook" deep-links — those
  // deep-links only resolve in the matching web mail app, so without
  // the gate clicking them just lands a signed-in user on their own
  // empty inbox.
  const { data: emailConns } = await supabase
    .from('email_connections')
    .select('provider_type')
    .eq('user_id', user.id)
    .eq('status', 'active');
  // Handle both the canonical values ('google', 'outlook') and the legacy
  // aliases ('gmail', 'microsoft') that still exist on older rows — see
  // providerFromConnection in src/lib/dispute-sync/types.ts for the full
  // normalisation table.
  const GMAIL_TYPES = new Set(['google', 'gmail']);
  const OUTLOOK_TYPES = new Set(['outlook', 'microsoft']);
  const userHasGmail = (emailConns ?? []).some((c) => GMAIL_TYPES.has(c.provider_type));
  const userHasOutlook = (emailConns ?? []).some((c) => OUTLOOK_TYPES.has(c.provider_type));

  return NextResponse.json({
    ...dispute,
    correspondence: enrichedCorrespondence,
    user_has_gmail: userHasGmail,
    user_has_outlook: userHasOutlook,
  });
}

// PUT /api/disputes/[id] — update dispute status (calls update_dispute_status RPC)
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json();
  const validStatuses = ['open', 'in_progress', 'awaiting_response', 'escalated', 'ombudsman'];
  if (!body.status || !validStatuses.includes(body.status)) {
    return NextResponse.json({ error: 'Invalid status. Must be one of: ' + validStatuses.join(', ') }, { status: 400 });
  }

  // Try the RPC first; fall back to direct update if the function doesn't exist yet
  const { data: rpcData, error: rpcError } = await supabase.rpc('update_dispute_status', {
    p_user_id: user.id,
    p_dispute_id: id,
    p_status: body.status,
    p_notes: body.notes || null,
  });

  if (rpcError) {
    // Fallback to direct update if RPC not available
    const { data, error } = await supabase
      .from('disputes')
      .update({ status: body.status, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('user_id', user.id)
      .select()
      .single();

    if (error) {
      console.error('Failed to update dispute status:', error);
      return NextResponse.json({ error: 'Failed to update dispute status' }, { status: 500 });
    }
    return NextResponse.json(data);
  }

  // Re-fetch the updated dispute
  const { data: updated } = await supabase
    .from('disputes')
    .select()
    .eq('id', id)
    .eq('user_id', user.id)
    .single();

  return NextResponse.json(updated || rpcData);
}

// PATCH /api/disputes/[id] — resolve dispute or update details
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json();

  // If resolving the dispute (outcome is provided), use the resolve_dispute RPC
  if (body.outcome) {
    const validOutcomes = ['won', 'partial', 'lost', 'withdrawn'];
    if (!validOutcomes.includes(body.outcome)) {
      return NextResponse.json({ error: 'Invalid outcome. Must be one of: ' + validOutcomes.join(', ') }, { status: 400 });
    }

    // Accept both string ('4990.21') and number payloads; guard NaN so a
    // malformed value records 0 rather than failing the numeric column.
    const moneyRecoveredRaw = body.money_recovered ? parseFloat(body.money_recovered) : 0;
    const moneyRecovered = Number.isFinite(moneyRecoveredRaw) ? moneyRecoveredRaw : 0;

    // Outcome audit payload — set on every code path (RPC success + fallback).
    // PATCH is user-driven from the web UI: confidence='confirmed', set_by='user'.
    // Mirrors the schema in 20260512000000_dispute_outcome_audit_fields.sql.
    const nowIso = new Date().toISOString();
    const outcomeAudit = {
      outcome: body.outcome as 'won' | 'partial' | 'lost' | 'withdrawn',
      outcome_set_at: nowIso,
      outcome_set_by: 'user' as const,
      outcome_confidence: 'confirmed' as const,
      recovered_amount_gbp: moneyRecovered,
    };
    if (moneyRecovered === 0 && (body.outcome === 'won' || body.outcome === 'partial')) {
      console.warn(`[disputes.resolve] dispute ${id} resolved as '${body.outcome}' with recovered_amount_gbp=0 — confirm with user`);
    }

    // Try the RPC first
    const { error: rpcError } = await supabase.rpc('resolve_dispute', {
      p_user_id: user.id,
      p_dispute_id: id,
      p_outcome: body.outcome,
      p_money_recovered: moneyRecovered,
      p_outcome_notes: body.outcome_notes || null,
    });

    if (rpcError) {
      // Fallback: direct update
      const statusMap: Record<string, string> = {
        won: 'resolved_won',
        partial: 'resolved_partial',
        lost: 'resolved_lost',
        withdrawn: 'closed',
      };

      const { data, error } = await supabase
        .from('disputes')
        .update({
          status: statusMap[body.outcome] || 'closed',
          money_recovered: moneyRecovered,
          outcome_notes: body.outcome_notes || null,
          resolved_at: nowIso,
          updated_at: nowIso,
          ...outcomeAudit,
        })
        .eq('id', id)
        .eq('user_id', user.id)
        .select()
        .single();

      if (error) {
        console.error('Failed to resolve dispute:', error);
        return NextResponse.json({ error: 'Failed to resolve dispute' }, { status: 500 });
      }
      // Same subscription auto-cancel as the RPC path — same guards:
      // outcome='won' AND issue_type='cancellation'. See the longer
      // comment below for rationale.
      // Fire money_recovered alert across channels if a non-zero amount
      // was recovered. Non-blocking — failures don't break the API.
      if (moneyRecovered > 0 && data?.provider_name) {
        fireMoneyRecoveredAlert({
          userId: user.id,
          disputeId: id,
          amount: moneyRecovered,
          merchant: data.provider_name,
        }).catch((e) => console.error('[disputes.PATCH] money_recovered alert failed:', e));
      }
      if (body.outcome === 'won' && data?.provider_name && data?.issue_type === 'cancellation') {
        const { error: cancelErr } = await supabase
          .from('subscriptions')
          .update({
            status: 'cancelled',
            cancelled_at: new Date().toISOString(),
            notes: `Auto-cancelled on dispute resolution (${id.slice(0, 8)})`,
          })
          .eq('user_id', user.id)
          .eq('status', 'pending_cancellation')
          .ilike('provider_name', data.provider_name);
        if (cancelErr) {
          console.error('[disputes.resolve.fallback] subscription auto-cancel failed:', cancelErr.message);
        }
      }
      return NextResponse.json(data);
    }

    // Defensive: ensure the outcome audit fields are populated even if the
    // resolve_dispute RPC doesn't (it predates these columns). This is
    // idempotent — running it after a future RPC that already sets them is
    // a no-op overwrite with the same values. Bug surfaced on dispute
    // dfcdbc85 (Virgin) which the RPC left with outcome=NULL.
    const { error: auditErr } = await supabase
      .from('disputes')
      .update(outcomeAudit)
      .eq('id', id)
      .eq('user_id', user.id);
    if (auditErr) {
      console.error('[disputes.resolve] outcome audit update failed:', auditErr.message);
    }

    // Re-fetch after RPC success
    const { data: resolved } = await supabase
      .from('disputes')
      .select()
      .eq('id', id)
      .eq('user_id', user.id)
      .single();

    // Close the cancellation loop. When a dispute that was opened
    // specifically to cancel a subscription resolves as "won", the
    // matching subscription is still sitting at pending_cancellation
    // because nothing else progresses it. Flip it to cancelled + stamp
    // cancelled_at so Money Hub, subscription counts and the
    // Subscriptions UI all catch up without the user having to mark
    // two things manually.
    //
    // GUARDS:
    //  - outcome must be 'won' — 'partial' = reduced-rate deal kept,
    //    'lost' = cancellation refused, 'withdrawn' = user backed out.
    //  - dispute issue_type must be 'cancellation' — Codex P1: a 'won'
    //    energy/refund dispute against the same provider as an active
    //    subscription must NOT auto-cancel that subscription. Only
    //    cancellation-flow disputes signal cancel intent.
    // Fire money_recovered alert (RPC success path).
    if (moneyRecovered > 0 && resolved?.provider_name) {
      fireMoneyRecoveredAlert({
        userId: user.id,
        disputeId: id,
        amount: moneyRecovered,
        merchant: resolved.provider_name,
      }).catch((e) => console.error('[disputes.PATCH] money_recovered alert failed:', e));
    }
    if (body.outcome === 'won' && resolved?.provider_name && resolved?.issue_type === 'cancellation') {
      const { data: matched, error: cancelErr } = await supabase
        .from('subscriptions')
        .update({
          status: 'cancelled',
          cancelled_at: new Date().toISOString(),
          notes: `Auto-cancelled on dispute resolution (${id.slice(0, 8)})`,
        })
        .eq('user_id', user.id)
        .eq('status', 'pending_cancellation')
        .ilike('provider_name', resolved.provider_name)
        .select('id, provider_name');
      if (cancelErr) {
        // Codex P2 — surface the error rather than just throwing past
        // it. Still non-fatal so the dispute resolution response
        // returns OK; admins can see the failure in the logs.
        console.error('[disputes.resolve] subscription auto-cancel failed:', cancelErr.message);
      } else if (matched && matched.length > 0) {
        console.log(`[disputes.resolve] auto-cancelled ${matched.length} subscription(s) for ${resolved.provider_name}`);
      }
    }

    return NextResponse.json(resolved);
  }

  // Otherwise, general field update (existing behaviour)
  const allowedFields: Record<string, unknown> = {};
  if (body.status) allowedFields.status = body.status;
  if (body.provider_name) allowedFields.provider_name = body.provider_name;
  if (body.desired_outcome !== undefined) allowedFields.desired_outcome = body.desired_outcome;
  if (body.disputed_amount !== undefined) allowedFields.disputed_amount = body.disputed_amount ? parseFloat(body.disputed_amount) : null;
  if (body.money_recovered !== undefined) {
    // Guard null / non-numeric input: parseFloat(null) is NaN and would
    // fail the numeric column write.
    const parsed = body.money_recovered == null ? NaN : parseFloat(body.money_recovered);
    allowedFields.money_recovered = Number.isFinite(parsed) ? parsed : null;
  }
  if (body.outcome_notes !== undefined) allowedFields.outcome_notes = body.outcome_notes;
  if (body.account_number !== undefined) allowedFields.account_number = body.account_number;
  if (body.issue_summary !== undefined) allowedFields.issue_summary = body.issue_summary;
  if (body.issue_type !== undefined) {
    const allowed = new Set(['complaint','energy_dispute','broadband_complaint','flight_compensation','parking_appeal','debt_dispute','refund_request','hmrc_tax_rebate','council_tax_band','dvla_vehicle','nhs_complaint']);
    if (allowed.has(body.issue_type)) allowedFields.issue_type = body.issue_type;
  }

  // Auto-set resolved_at when status changes to resolved, and derive the
  // outcome audit fields from the status so analytics never sees a
  // resolved row with NULL outcome (the dfcdbc85 Virgin bug). PATCH from
  // the web UI is user-driven: set_by='user', confidence='confirmed'.
  const nowIso = new Date().toISOString();
  if (body.status?.startsWith('resolved_') || body.status === 'closed') {
    allowedFields.resolved_at = nowIso;
    const statusToOutcome: Record<string, 'won' | 'partial' | 'lost' | 'withdrawn'> = {
      resolved_won: 'won',
      resolved_partial: 'partial',
      resolved_lost: 'lost',
      closed: 'withdrawn',
    };
    const derivedOutcome = statusToOutcome[body.status as keyof typeof statusToOutcome];
    if (derivedOutcome) {
      allowedFields.outcome = derivedOutcome;
      allowedFields.outcome_set_at = nowIso;
      allowedFields.outcome_set_by = 'user';
      allowedFields.outcome_confidence = 'confirmed';
      const recovered = (allowedFields.money_recovered as number | undefined) ?? 0;
      allowedFields.recovered_amount_gbp = recovered;
      if (recovered === 0 && (derivedOutcome === 'won' || derivedOutcome === 'partial')) {
        console.warn(`[disputes.patch] dispute ${id} status set to '${body.status}' with recovered_amount_gbp=0 — confirm with user`);
      }
    }
  }

  allowedFields.updated_at = nowIso;

  const { data, error } = await supabase
    .from('disputes')
    .update(allowedFields)
    .eq('id', id)
    .eq('user_id', user.id)
    .select()
    .single();

  if (error) {
    console.error('Failed to update dispute:', error);
    return NextResponse.json({ error: 'Failed to update dispute' }, { status: 500 });
  }

  // Fire money_recovered alert when this PATCH set a non-zero amount.
  // dedup inside the helper means an idempotent send.
  if (
    body.money_recovered !== undefined &&
    parseFloat(body.money_recovered) > 0 &&
    data?.provider_name
  ) {
    fireMoneyRecoveredAlert({
      userId: user.id,
      disputeId: id,
      amount: parseFloat(body.money_recovered),
      merchant: data.provider_name,
    }).catch((e) => console.error('[disputes.PATCH] money_recovered alert failed:', e));
  }

  return NextResponse.json(data);
}

// DELETE /api/disputes/[id] — permanently remove a dispute and all its
// child rows. Used by the disputes centre to clean up duplicate rows
// (the from-email flow used to create a fresh dispute on every retry
// before the idempotency guard landed).
//
// FK cascades handle the heavy lifting: correspondence,
// dispute_watchdog_links, dispute_outcome_events, dispute_agent_decisions,
// dispute_shares are all ON DELETE CASCADE. tasks /
// last_alert_dispute_id are ON DELETE SET NULL so historical references
// survive.
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  // Confirm ownership before delete. We do this even though RLS would
  // gate it — explicit 404 is friendlier than a silent no-op when the
  // user happens to be staring at a stale tab.
  const { data: existing } = await supabase
    .from('disputes')
    .select('id, user_id')
    .eq('id', id)
    .eq('user_id', user.id)
    .maybeSingle();
  if (!existing) {
    return NextResponse.json({ error: 'Dispute not found' }, { status: 404 });
  }

  // Use the admin client so the cascade reaches rows in
  // dispute_agent_decisions etc that may be RLS-restricted to the
  // service role.
  const admin = createAdminClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );
  const { error } = await admin
    .from('disputes')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id);

  if (error) {
    console.error('Failed to delete dispute:', error);
    return NextResponse.json({ error: 'Failed to delete dispute' }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
