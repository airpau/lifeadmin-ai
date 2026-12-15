import type { SupabaseClient } from '@supabase/supabase-js';

// The legacy alert table has no source field. Only surface alerts with a
// matching vault record owned by the user. If the lookup fails, fail closed.
export async function documentAlertIds(supabase: SupabaseClient, userId: string, id?: string) {
  const query = supabase
    .from('document_price_rises')
    .select('price_alert_id')
    .eq('user_id', userId);
  if (id) query.eq('price_alert_id', id);
  else query.eq('status', 'active').not('price_alert_id', 'is', null);
  const { data, error } = await query.order('created_at', { ascending: false }).limit(100);
  if (error) return null;
  return (data ?? []).map(row => row.price_alert_id as string);
}
