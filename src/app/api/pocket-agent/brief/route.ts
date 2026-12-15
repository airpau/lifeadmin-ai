import { createClient } from '@/lib/supabase/server';
import { loadBrief } from '@/lib/pocket-agent/brief';

export async function GET() {
  const db = await createClient();
  const { data: { user }, error } = await db.auth.getUser();
  if (!user || error) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const brief = await loadBrief(db, user.id);
    return Response.json(brief, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return Response.json({ error: 'Could not load your briefing.' }, { status: 503 });
  }
}
