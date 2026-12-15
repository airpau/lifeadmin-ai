import { NextRequest, NextResponse } from 'next/server';
import { browserEvents, eventProperties } from '@/lib/analytics/browser-events';
import { POSTHOG_KEY } from '@/lib/posthog-server';

function consentGiven(raw?: string) {
  if (!raw) return false;
  try {
    return JSON.parse(raw.startsWith('{') ? raw : decodeURIComponent(raw))?.analytics === true;
  } catch {
    return false;
  }
}

export async function POST(request: NextRequest) {
  if (!consentGiven(request.cookies.get('pb_consent')?.value)) {
    return new NextResponse(null, { status: 204 });
  }
  const body = await request.json().catch(() => null);
  if (!browserEvents.has(body?.event) || typeof body.distinct_id !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.distinct_id)) {
    return NextResponse.json({ error: 'Invalid event' }, { status: 400 });
  }
  if (!POSTHOG_KEY) return new NextResponse(null, { status: 204 });
  try {
    const response = await fetch('https://eu.i.posthog.com/capture/', {
      method: 'POST', signal: AbortSignal.timeout(4000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: POSTHOG_KEY, event: body.event,
        properties: { ...eventProperties(request.nextUrl.origin, body.properties), distinct_id: body.distinct_id },
      }),
    });
    if (response.ok) return NextResponse.json({ ok: true });
  } catch { /* Don't forward third-party errors to the browser. */ }
  return NextResponse.json({ ok: false }, { status: 502 });
}
