import { errorMessage } from '@/lib/error-message';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

export async function GET() {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { data, error } = await supabase
      .from('email_connections')
      .select('id, email_address, provider_type, auth_method, status, last_scanned_at, created_at')
      .eq('user_id', user.id)
      .is('archived_at', null)
      .in('status', ['active', 'needs_reauth', 'expired'])
      .order('created_at', { ascending: false });

    if (error) {
      console.error('[email/connections] DB error:', error);
      return NextResponse.json({ error: 'Failed to fetch connections' }, { status: 500 });
    }

    return NextResponse.json({ connections: data || [] });
  } catch (err) {
    console.error('[email/connections] Error:', errorMessage(err));
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const connectionId = searchParams.get('id');
    if (!connectionId) {
      return NextResponse.json({ error: 'Connection ID is required' }, { status: 400 });
    }

    // Soft-delete: set status to disconnected (preserves audit trail)
    const { data, error } = await supabase
      .from('email_connections')
      .update({ status: 'disconnected' })
      .eq('id', connectionId)
      .eq('user_id', user.id)
      .is('archived_at', null)
      .select('id').maybeSingle();

    if (error) {
      console.error('[email/connections] Delete error:', error);
      return NextResponse.json({ error: 'Failed to disconnect' }, { status: 500 });
    }

    if (!data) return NextResponse.json({ error: 'Inbox not found' }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('[email/connections] Error:', errorMessage(err));
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
