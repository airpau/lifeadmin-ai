import { isRetiredAlert } from '@/lib/whatsapp/retired-alerts';
/**
 * Phase 2 release cron — sends WhatsApp alerts that were deferred to the user's
 * preferred hour once that hour arrives. Runs hourly.
 *
 * Reconstructs the original DispatchInput and calls sendNotification with
 * bypassDefer:true so the alert is NOT re-queued. sendNotification still applies
 * quiet-hours, tier and suppression checks, so a released alert goes through the
 * same gates as any other send.
 *
 * 2026-08-16: this cron now SKIPS digest-destined rows (dedup_key prefixed
 * 'digest:'). Those belong to /api/cron/whatsapp-evening-digest, which
 * batches them into ONE 18:00 message per user — releasing them one at a
 * time here would undo the batching that the whole rework exists for.
 * Send-time-optimisation rows written by src/lib/whatsapp/send-time.ts
 * (maybeDeferAlert) keep their original un-prefixed keys and are released
 * exactly as before.
 *
 * Auth: authorizeAdminOrCron (Bearer CRON_SECRET or founder session).
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { authorizeAdminOrCron } from '@/lib/admin-auth';
import { sendNotification } from '@/lib/notifications/dispatch';
import type { NotificationEventType } from '@/lib/notifications/events';
import type { WhatsAppPayload } from '@/lib/notifications/dispatch';
import { DIGEST_DEDUP_PREFIX } from '@/lib/whatsapp/alert-queue';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const MAX_PER_RUN = 200;

function admin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  );
}

export async function GET(req: NextRequest) {
  const auth = await authorizeAdminOrCron(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.reason ?? 'Unauthorized' }, { status: auth.status });
  }

  const sb = admin();
  const { data: due, error } = await sb
    .from('whatsapp_alert_queue')
    .select('id, user_id, event_type, template_name, payload')
    .eq('status', 'pending')
    .lte('release_after', new Date().toISOString())
    // Leave digest-destined rows for /api/cron/whatsapp-evening-digest.
    // Rows with a NULL dedup_key are legacy send-time deferrals and must
    // still be released here, hence the explicit is-null branch.
    .or(`dedup_key.is.null,dedup_key.not.like.${DIGEST_DEDUP_PREFIX}*`)
    .order('release_after', { ascending: true })
    .limit(MAX_PER_RUN);

  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }
  if (!due || due.length === 0) {
    return NextResponse.json({ ok: true, released: 0 });
  }

  let released = 0;
  let failed = 0;
  for (const row of due) {
    try {
      if (isRetiredAlert(row)) {
        await sb.from('whatsapp_alert_queue').update({ status: 'cancelled' }).eq('id', row.id);
        continue;
      }
      const result = await sendNotification(sb, {
        userId: row.user_id as string,
        event: row.event_type as NotificationEventType,
        whatsapp: row.payload as WhatsAppPayload,
        bypassDefer: true,
      });
      const sent = result.delivered.includes('whatsapp');
      await sb
        .from('whatsapp_alert_queue')
        .update(sent ? { status: 'sent', sent_at: new Date().toISOString() } : { status: 'cancelled' })
        .eq('id', row.id);
      if (sent) released += 1;
    } catch (e) {
      failed += 1;
      console.warn('[whatsapp-queue-release] send failed for', row.id, (e as Error)?.message ?? e);
    }
  }

  return NextResponse.json({ ok: true, released, failed });
}
