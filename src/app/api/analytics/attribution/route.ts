import { NextRequest, NextResponse } from 'next/server';
import { syncAttribution } from '@/lib/analytics/attribution';

export async function POST(request: NextRequest) {
  const response = new NextResponse(null, { status: 204 });
  // NextURL normalises loopback IPs to localhost. The original Host
  // header matches the browser's Origin even when the URL was normalised.
  const host = request.headers.get('host');
  if (!host || request.headers.get('origin') !== request.nextUrl.protocol + '//' + host) return response;
  const payload = await request.text();
  if (payload.length <= 8000) syncAttribution(request, response, new URLSearchParams(payload));
  return response;
}
