import { runScan } from '@/lib/email/run-scan';

export const maxDuration = 300;

// Legacy preview endpoint shares consent and quota checks but never
// advances a cursor or creates subscriptions on the user's behalf.
export async function POST() {
  return runScan({ provider: 'google', full: true, preview: true });
}
