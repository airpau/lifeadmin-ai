import type { SupabaseClient } from '@supabase/supabase-js';
import { RETIRED_EVENTS } from './events';

const hiddenTypes = [...RETIRED_EVENTS, 'bank_alert', 'bank_gap', 'bank_connected', 'bank_sync', 'bank_expired', 'bank_reconnect', 'consent_expiry', 'consent_renewal'];

// Both the list and the unread badge need the same filters BEFORE limiting.
// Keep disputes with banks visible. Only the retired integrations are hidden.
export function visibleNotifications(supabase: SupabaseClient, userId: string, countOnly = false) {
  const table = supabase.from('user_notifications');
  const query = countOnly
    ? table.select('id', { count: 'exact', head: true })
    : table.select('id, type, title, body, link_url, dispute_id, metadata, read_at, created_at');
  return query.eq('user_id', userId)
    .not('type', 'in', `(${hiddenTypes.join(',')})`)
    .or('link_url.is.null,and(link_url.not.ilike.*money-hub*,link_url.not.ilike.*connectbank*,link_url.not.ilike.*/api/bank/*,link_url.not.ilike.*yapily*)')
    .not('title', 'ilike', '%money hub%')
    .not('title', 'ilike', '%connect%bank%')
    .not('title', 'ilike', '%bank%connection%')
    .not('title', 'ilike', '%bank%consent%')
    .not('title', 'ilike', '%yapily%')
    .or('body.is.null,and(body.not.ilike.*money hub*,body.not.ilike.*connect your bank*,body.not.ilike.*bank connection*,body.not.ilike.*yapily*)');
}
