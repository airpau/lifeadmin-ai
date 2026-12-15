// Remove the saved connection. The user's own spreadsheet is unchanged.
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

export async function POST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const { error } = await supabase
    .from('google_sheets_connections')
    .delete()
    .eq('user_id', user.id);

  if (error) return NextResponse.json({ error: 'Could not remove the connection' }, { status: 500 });
  return NextResponse.json({ ok: true });
}
