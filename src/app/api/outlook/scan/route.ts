import type { NextRequest } from 'next/server';
import { runScan } from '@/lib/email/run-scan';

export const maxDuration = 300;

export async function POST(request: NextRequest) {
  return runScan({ provider: 'outlook', full: request.nextUrl.searchParams.get('full') === '1' });
}
