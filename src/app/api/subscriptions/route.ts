import { errorMessage } from '@/lib/error-message';
import { trackerRow, validSubscriptionDetails } from '@/lib/subscriptions/tracker';
import { nextBillingDate } from '@/lib/subscriptions/billing';
import { after, NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { deriveRecurringGroup } from '@/lib/subscription-key';
import { providerKey, researchCancellationForProvider } from '@/lib/cancellation-provider';

export async function GET() {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { data, error } = await supabase
      .from('subscriptions')
      .select('*')
      .eq('user_id', user.id)
      .is('dismissed_at', null)
      .order('created_at', { ascending: false });

    if (error) throw error;

    // A small difference in price can indicate a separate plan.
    const seen = new Set<string>();
    const deduped = (data || []).filter((sub) => {
      const key = JSON.stringify([
        sub.provider_name?.trim().toLowerCase(), sub.billing_cycle, Number(sub.amount),
        sub.status, !!sub.archived_at, sub.detection_status === 'dismissed_by_system',
      ]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    // Only advance expired dates. Guard the write against concurrent edits.
    const now = new Date();
    const advances = deduped.flatMap((sub) => {
      const before = sub.next_billing_date;
      if (!before || sub.status !== 'active' || sub.archived_at || sub.detection_status === 'dismissed_by_system') return [];
      const next = nextBillingDate(before, sub.billing_cycle, now);
      if (next === before) return [];
      sub.next_billing_date = next;
      return [{ id: sub.id, cycle: sub.billing_cycle, before, next }];
    });
    if (advances.length) after(async () => {
      for (let i = 0; i < advances.length; i += 8) {
        await Promise.all(advances.slice(i, i + 8).map(async ({ id, cycle, before, next }) => {
          const { error } = await supabase.from('subscriptions')
            .update({ next_billing_date: next })
            .eq('id', id).eq('user_id', user.id).eq('status', 'active')
            .eq('billing_cycle', cycle).eq('next_billing_date', before);
          if (error) console.error('Failed to advance billing date:', error.message);
        }));
      }
    });

    // Batch-attach provider_cancellation_info so the client doesn't
    // have to issue an N+1 lookup per provider. One query for all
    // unique providers in this user's list; rows that don't have a
    // matching info row get cancellation_info: null and the legacy
    // research path will populate it asynchronously.
    const providerKeys = Array.from(
      new Set(
        deduped
          .map((sub) => providerKey(sub.provider_name || ''))
          .filter((k: string) => !!k),
      ),
    );

    const infoByKey: Record<string, { url: string | null; email: string | null; phone: string | null }> = {};
    if (providerKeys.length > 0) {
      const { data: infoRows } = await supabase
        .from('provider_cancellation_info')
        .select('provider, display_name, city, method, email, phone, url, tips, notice_period_days, last_verified_at, confidence, data_source')
        .in('provider', providerKeys);
      for (const row of infoRows || []) {
        infoByKey[row.provider] = row;
      }
    }

    const enriched = deduped.map((sub) => {
      const key = providerKey(sub.provider_name || '');
      const info = key ? infoByKey[key] || null : null;
      return {
        ...trackerRow(sub),
        cancellation_info: info,
        has_cancellation_info: !!(info && (info.url || info.email || info.phone)),
      };
    });

    return NextResponse.json(enriched);
  } catch (error) {
    console.error('Error fetching subscriptions:', error);
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}

function duplicateProvider() {
  return NextResponse.json({ error: 'You already track this provider. Edit the saved bill instead.' }, { status: 409 });
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json().catch(() => null);

    if (!body || !validSubscriptionDetails(body)) {
      return NextResponse.json(
        { error: 'Check the provider, amount, billing cycle and any dates' },
        { status: 400 }
      );
    }

    body.provider_name = body.provider_name.trim();

    // Canonical key for
    // the partial unique index on (user_id, recurring_group). See
    // 20260422020000.
    const recurringGroup = deriveRecurringGroup(body.provider_name);

    // The tracker only creates new bills. Preserve the existing merge path
    // for callers adding contract details to a known subscription.
    if (recurringGroup) {
      const { data: existing, error: lookupError } = await supabase
        .from('subscriptions')
        .select('id')
        .eq('user_id', user.id)
        .eq('recurring_group', recurringGroup)
        .is('dismissed_at', null)
        .eq('status', 'active')
        .limit(1)
        .maybeSingle();

      if (lookupError) throw lookupError;
      if (existing) {
        if (body.create_only === true || body.source === 'email') return duplicateProvider();
        const patch: Record<string, unknown> = {
          updated_at: new Date().toISOString(),
          amount: Number(body.amount),
          billing_cycle: body.billing_cycle,
        };
        if (body.category)            patch.category = body.category;
        if (body.next_billing_date)   patch.next_billing_date = body.next_billing_date;
        if (body.contract_end_date)   patch.contract_end_date = body.contract_end_date;
        if (body.contract_start_date) patch.contract_start_date = body.contract_start_date;
        if (body.provider_type)       patch.provider_type = body.provider_type;
        if (body.current_tariff)      patch.current_tariff = body.current_tariff;
        if (body.notes)               patch.notes = body.notes;

        const { data: updated, error: updErr } = await supabase
          .from('subscriptions')
          .update(patch)
          .eq('id', existing.id)
          .eq('user_id', user.id)
          .select()
          .single();

        if (updErr) throw updErr;
        return NextResponse.json(trackerRow(updated), { status: 200 });
      }
    }

    const { data, error } = await supabase
      .from('subscriptions')
      .insert({
        user_id: user.id,
        provider_name: body.provider_name,
        category: body.category || null,
        amount: Number(body.amount),
        currency: 'GBP',
        billing_cycle: body.billing_cycle,
        next_billing_date: body.next_billing_date || null,
        last_used_date: body.last_used_date || null,
        usage_frequency: body.usage_frequency || 'sometimes',
        account_email: body.account_email || null,
        notes: body.notes || null,
        status: 'active',
        contract_type: body.contract_type || null,
        contract_end_date: body.contract_end_date || null,
        contract_start_date: body.contract_start_date || null,
        contract_term_months: body.contract_term_months || null,
        auto_renews: body.auto_renews !== undefined ? body.auto_renews : true,
        early_exit_fee: body.early_exit_fee || null,
        provider_type: body.provider_type || null,
        current_tariff: body.current_tariff || null,
        alerts_enabled: body.alerts_enabled !== undefined ? body.alerts_enabled : true,
        alert_before_days: body.alert_before_days || 30,
        contract_end_source: body.contract_end_source || (body.contract_end_date ? 'manual' : null),
        source: body.source === 'email' ? 'email' : 'manual',
        recurring_group: recurringGroup,
      })
      .select()
      .single();

    // A simultaneous scan or save may have won the unique-index race.
    if (error?.code === '23505') return duplicateProvider();
    if (error) throw error;

    // Fire-and-forget: research cancellation contact for this provider in the
    // background. Branch-aware (see researchCancellationForProvider for the
    // UK-locality logic). Errors are swallowed so they don't break the create.
    void researchCancellationForProvider(body.provider_name).catch((err) => {
      console.error('[subscriptions] cancellation research failed:', err?.message || err);
    });

    return NextResponse.json(trackerRow(data), { status: 201 });
  } catch (error) {
    console.error('Error creating subscription:', error);
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}
