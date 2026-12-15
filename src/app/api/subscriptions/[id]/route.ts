import { deriveRecurringGroup } from '@/lib/subscription-key';
import { errorMessage } from '@/lib/error-message';
import { trackerRow, validSubscriptionDetails } from '@/lib/subscriptions/tracker';
import { cancellationSavings, subscriptionTotals } from '@/lib/subscriptions/billing';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { awardPoints } from '@/lib/loyalty';
import { learnFromCorrection } from '@/lib/learning-engine';
import { logAlertInteraction } from '@/lib/alert-interactions';

async function getTotals(supabase: Awaited<ReturnType<typeof createClient>>, userId: string) {
  const { data, error } = await supabase.from('subscriptions')
    .select('provider_name, category, amount, billing_cycle, detection_status, needs_review')
    .eq('user_id', userId)
    .eq('status', 'active')
    .is('dismissed_at', null)
    .is('archived_at', null);
  if (error) {
    console.error('[subscriptions] total unavailable:', error.message);
    return null;
  }
  return subscriptionTotals(data);
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await params;
    const body = await request.json().catch(() => null);
    if (!body || !validSubscriptionDetails(body, true)) {
      return NextResponse.json({ error: 'Invalid provider, amount, billing cycle or date' }, { status: 400 });
    }
    if (body.provider_name !== undefined) body.provider_name = body.provider_name.trim();
    if (body.amount !== undefined) body.amount = Number(body.amount);

    // Allowlist: only permit these fields to be updated (prevent mass assignment)
    const ALLOWED_FIELDS = new Set([
      'provider_name', 'category', 'amount', 'billing_cycle', 'next_billing_date',
      'account_email', 'contract_type', 'contract_end_date', 'contract_start_date',
      'contract_term_months', 'auto_renews', 'early_exit_fee', 'provider_type',
      'current_tariff', 'alerts_enabled', 'alert_before_days', 'contract_end_source',
      'status', 'needs_review', 'notes', 'dismissed_at', 'cancelled_at',
      'subcategory',
    ]);
    const sanitisedBody: Record<string, unknown> = {};
    for (const key of Object.keys(body)) {
      if (ALLOWED_FIELDS.has(key)) {
        sanitisedBody[key] = body[key];
      }
    }

    // A user confirming or restoring a subscription makes it visible again.
    // "I don't recognise this" also sends needs_review:false, together
    // with status 'flagged'; that is NOT a confirmation.
    const userConfirmed =
      body.needs_review === false && (body.status === undefined || body.status === 'active');
    const userRestored = body.detection_status === 'confirmed';
    const detectionFields: Record<string, unknown> = {};
    if (userConfirmed || userRestored) {
      detectionFields.detection_status = 'confirmed';
      detectionFields.detection_reason = userRestored ? 'user_restored' : 'user_confirmed';
      detectionFields.detection_checked_at = new Date().toISOString();
      if (userRestored) sanitisedBody.needs_review = false;
    }

    // Fetch original before update (for learning)
    const { data: original, error: lookupError } = await supabase
      .from('subscriptions')
      .select('provider_name, category, amount, billing_cycle, status')
      .eq('id', id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (lookupError) throw lookupError;
    if (!original) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    if (body.provider_name && body.provider_name !== original.provider_name) {
      sanitisedBody.recurring_group = deriveRecurringGroup(body.provider_name);
    }

    // Only the request that actually transitions this row can credit a saving.
    // Derive it from the stored terms, never an amount supplied by the browser.
    const cancelling = body.status === 'cancelled';
    if (cancelling && original.status === 'cancelled') {
      const totals = await getTotals(supabase, user.id);
      return NextResponse.json({ id, status: 'cancelled', subscription_totals: totals, alreadyCancelled: true });
    }
    const savings = cancellationSavings(original);
    if (cancelling) sanitisedBody.money_saved = savings.monthly;

    const runUpdate = (fields: Record<string, unknown>) => {
      const update = supabase
        .from('subscriptions')
        .update(fields)
        .eq('id', id)
        .eq('user_id', user.id);
      if (cancelling) update.eq('status', original.status);
      return update.select().maybeSingle();
    };

    let { data, error } = await runUpdate({ ...sanitisedBody, ...detectionFields });
    // detection_* columns arrive with migration 20261014120000; until it
    // is applied, save the user's change without them.
    if (
      error &&
      Object.keys(detectionFields).length > 0 &&
      (error.code === '42703' || error.code === 'PGRST204' || /detection_/.test(error.message || ''))
    ) {
      ({ data, error } = await runUpdate(sanitisedBody));
    }

    if (error?.code === '23505') {
      return NextResponse.json({ error: 'You already track a subscription with that name.' }, { status: 409 });
    }
    if (error) throw error;
    if (!data) return NextResponse.json({ error: 'Subscription changed. Refresh and try again.' }, { status: 409 });

    // Subscription marked cancelled → log as an 'acted' interaction
    // on the unused_subscription / subscription alert track.
    if (cancelling) {
      void logAlertInteraction({
        userId: user.id,
        alertType: 'subscription',
        alertKey: id,
        action: 'acted',
        surface: 'web',
        metadata: {
          provider: data.provider_name,
          amount: data.amount,
          billing_cycle: data.billing_cycle,
          reason: 'marked_cancelled',
        },
      });
    }
    if (body.dismissed_at && original) {
      void logAlertInteraction({
        userId: user.id,
        alertType: 'subscription',
        alertKey: id,
        action: 'dismissed',
        surface: 'web',
        metadata: { provider: data.provider_name },
      });
    }

    // Award loyalty points and track savings when subscription is cancelled
    if (cancelling) {
      await awardPoints(user.id, 'subscription_cancelled', {
        provider: data.provider_name,
        amount: data.amount,
      }).catch(err => console.error('Failed to award cancel points:', err));

      // Await the write before the next bulk cancellation reads this total.
      // A failed read must never reset the profile's running total to zero.
      if (savings.annual > 0) {
        const { data: profile, error: profileError } = await supabase.from('profiles')
          .select('total_money_recovered').eq('id', user.id).single();
        if (profileError) {
          console.error('Failed to read recovered total:', profileError.message);
        } else {
          const current = Number(profile.total_money_recovered ?? 0);
          const { error: saveError } = await supabase.from('profiles')
            .update({ total_money_recovered: Number((current + savings.annual).toFixed(2)) })
            .eq('id', user.id);
          if (saveError) console.error('Failed to update recovered total:', saveError.message);
        }
      }
    }

    if ((body.category && body.category !== original.category) ||
        (body.provider_name && body.provider_name !== original.provider_name)) {
      await learnFromCorrection({
        rawName: original.provider_name,
        displayName: data.provider_name,
        category: data.category || 'other',
        userId: user.id,
      }).catch(() => console.warn('Could not learn provider category'));
    }

    // If status changed to cancelled, return updated totals
    if (body.status === 'cancelled') {
      const totals = await getTotals(supabase, user.id);
      return NextResponse.json({ ...trackerRow(data), subscription_totals: totals });
    }

    return NextResponse.json(trackerRow(data));
  } catch (error) {
    console.error('Error updating subscription:', error);
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}

// PUT handler — same as PATCH (frontend uses PUT for needs_review updates)
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  return PATCH(request, { params });
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await params;

    // Preserve the existing soft-dismissal behaviour, without calculating
    // the result against historical transaction data.
    const { data: existing, error: lookupError } = await supabase.from('subscriptions')
      .select('status').eq('user_id', user.id).eq('id', id).maybeSingle();
    if (lookupError) throw lookupError;
    if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const { data: dismissed, error } = await supabase.from('subscriptions')
      .update({ dismissed_at: new Date().toISOString(), ...(existing.status === 'active' ? { status: 'cancelled' } : {}) })
      .eq('user_id', user.id).eq('id', id).eq('status', existing.status)
      .select('id').maybeSingle();
    if (error) throw error;
    if (!dismissed) return NextResponse.json({ error: 'Subscription changed. Refresh and try again.' }, { status: 409 });
    const totals = await getTotals(supabase, user.id);

    void logAlertInteraction({
      userId: user.id,
      alertType: 'subscription',
      alertKey: id,
      action: 'dismissed',
      surface: 'web',
    });

    return NextResponse.json({ success: true, ...totals });
  } catch (error) {
    console.error('Error deleting subscription:', error);
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}
