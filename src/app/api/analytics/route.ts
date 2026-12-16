import { NextRequest, NextResponse } from 'next/server';
import { browserEvents, eventProperties, isBrowserId } from '@/lib/analytics/browser-events';
import { readConsent } from '@/lib/consent';
import { POSTHOG_KEY, POSTHOG_HOST } from '@/lib/posthog-server';

export async function POST(request: NextRequest) {
  if (!readConsent(request.cookies.get('pb_consent')?.value)?.analytics) {
    return new NextResponse(null, { status: 204 });
  }
  const body = await request.json().catch(() => null);
  if (!browserEvents.has(body?.event) || !isBrowserId(body.distinct_id)) {
    return NextResponse.json({ error: 'Invalid event' }, { status: 400 });
  }
  const properties = eventProperties(request.nextUrl.origin, body.properties);
  if (!properties.$pathname
      || (body.event === 'cta_clicked' && !properties.destination)
      || (body.event === 'product_interaction' && !properties.action)) {
    return new NextResponse(null, { status: 204 });
  }
  if (!POSTHOG_KEY) return new NextResponse(null, { status: 204 });
  try {
    const response = await fetch(POSTHOG_HOST + '/capture/', {
      method: 'POST', signal: AbortSignal.timeout(4000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: POSTHOG_KEY, event: body.event,
        properties: { ...properties, distinct_id: body.distinct_id, $process_person_profile: false, $geoip_disable: true },
      }),
    });
    if (response.ok) return NextResponse.json({ ok: true });
  } catch { /* Don't forward third-party errors to the browser. */ }
  return NextResponse.json({ ok: false }, { status: 502 });
}
