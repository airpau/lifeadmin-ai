import type { NextRequest, NextResponse } from 'next/server';
import { readConsent } from '@/lib/consent';

const fields = ['awc', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'gclid', 'gad_campaignid', 'fbclid'];

export function campaignParams(search: URLSearchParams) {
  const campaign = new URLSearchParams();
  for (const key of fields) {
    const value = search.get(key);
    if (value && value.length <= 256 && !/[\r\n@]/.test(value)) campaign.set(key, value);
  }
  return campaign;
}

// On a return visit the proxy can read an existing preference. On a first
// visit a same-origin POST can apply the visitor's choice without a reload.
export function syncAttribution(request: NextRequest, response: NextResponse, search: URLSearchParams) {
  const allowed = readConsent(request.cookies.get('pb_consent')?.value)?.marketing;
  const params = campaignParams(search);
  for (const field of fields) {
    const affiliate = field === 'awc';
    const name = affiliate ? 'awc' : 'pb_' + field;
    if (!allowed) {
      if (request.cookies.has(name)) response.cookies.delete(name);
      continue;
    }
    const value = params.get(field);
    if (value) response.cookies.set(name, value, {
      httpOnly: affiliate, secure: true, sameSite: 'lax', path: '/',
      maxAge: 86400 * (affiliate ? 365 : 30),
    });
  }
}
