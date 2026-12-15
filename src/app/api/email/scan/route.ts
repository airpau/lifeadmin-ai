import { NextRequest, NextResponse } from 'next/server';
import { runScan } from '@/lib/email/run-scan';

export const maxDuration = 300;

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const connectionId = typeof body?.connectionId === 'string' ? body.connectionId.trim() : '';
  if (!connectionId) return NextResponse.json({ error: 'connectionId is required' }, { status: 400 });
  return runScan({ connectionId, full: request.nextUrl.searchParams.get('full') === '1' });
}
