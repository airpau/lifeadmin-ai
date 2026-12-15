import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  const authHeader = request.headers.get('authorization');
  if (!process.env.CRON_SECRET || authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Use stable production URL for self-calls.
  // NEXT_PUBLIC_APP_URL = https://paybacker.co.uk (always correct in prod + local).
  // VERCEL_PROJECT_PRODUCTION_URL = stable Vercel hostname (no https:// prefix).
  // VERCEL_URL changes per deployment — last resort only.
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL
    || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : null)
    || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null)
    || 'http://localhost:3000';

  const now = new Date();
  const hour = now.getUTCHours();
  const dow = now.getUTCDay();  // 0=Sun, 1=Mon, 3=Wed
  const dom = now.getUTCDate(); // 1-31

  const routes: string[] = [];

  if (hour === 8) {
    routes.push('/api/cron/telegram-payment-reminders', '/api/cron/telegram-contract-expiry');
  }
  if (hour === 9) routes.push('/api/cron/telegram-dispute-tracker');
  if (hour === 10 && dow === 0) routes.push('/api/cron/telegram-savings-milestone');

  const headers = { authorization: `Bearer ${process.env.CRON_SECRET}` };

  const results = await Promise.allSettled(
    routes.map((path) =>
      fetch(`${baseUrl}${path}`, { headers }).then((r) => ({
        status: r.status,
        ok: r.ok,
      })),
    ),
  );

  const summary = results.map((r, i) => ({
    path: routes[i],
    ...(r.status === 'fulfilled' ? r.value : { error: String((r as PromiseRejectedResult).reason) }),
  }));

  return NextResponse.json({ ok: true, hour, dow, dom, dispatched: summary });
}
