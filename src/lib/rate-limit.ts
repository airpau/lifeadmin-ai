/**
 * IP-based fixed-window rate limiter backed by Supabase.
 *
 * Privacy-first: raw IPs are SHA-256 hashed before storage so we never
 * persist identifiable addresses. Designed for Vercel serverless —
 * stateless, no Redis required.
 */

import { createHash } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const WINDOW_MS = 60 * 1000; // 1 minute
const DEFAULT_MAX_REQUESTS = 5;

function hashIp(ip: string): string {
  return createHash('sha256').update(ip).digest('hex');
}

function getWindowStart(now: number): Date {
  const t = Math.floor(now / WINDOW_MS) * WINDOW_MS;
  return new Date(t);
}

function admin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: Date;
  retryAfterMs: number;
}

/**
 * Check whether a request from the given IP is within the rate limit
 * for the specified route. If the limit is exceeded, returns allowed=false
 * with Retry-After timing.
 */
export async function checkIpRateLimit(
  ip: string | null,
  route: string,
  maxRequests: number = DEFAULT_MAX_REQUESTS,
): Promise<RateLimitResult> {
  if (!ip) {
    // No IP available (unusual in production) — allow but log
    console.warn('[rate-limit] no client IP available for', route);
    return { allowed: true, remaining: maxRequests, resetAt: new Date(Date.now() + WINDOW_MS), retryAfterMs: 0 };
  }

  const ipHash = hashIp(ip);
  const now = Date.now();
  const windowStart = getWindowStart(now);
  const resetAt = new Date(windowStart.getTime() + WINDOW_MS);
  const retryAfterMs = Math.max(0, resetAt.getTime() - now);

  const sb = admin();

  // One atomic increment per request, including concurrent calls.
  const { data: currentCount, error } = await sb.rpc('increment_rate_limit', {
    p_ip_hash: ipHash,
    p_route: route,
    p_window_start: windowStart.toISOString(),
  });

  if (error || !Number.isSafeInteger(currentCount) || currentCount < 1) {
    console.error('[rate-limit] counter unavailable', error?.code);
    // Preserve the existing outage behaviour for public forms.
    return { allowed: true, remaining: maxRequests, resetAt, retryAfterMs: 0 };
  }

  if (currentCount > maxRequests) {
    return { allowed: false, remaining: 0, resetAt, retryAfterMs };
  }

  const remaining = Math.max(0, maxRequests - currentCount);
  return { allowed: true, remaining, resetAt, retryAfterMs: 0 };
}

/**
 * Extract the best-effort client IP from a NextRequest.
 * Trusts x-forwarded-for first, falls back to x-real-ip.
 */
export function getClientIp(request: Request): string | null {
  const fwd = request.headers.get('x-forwarded-for');
  if (fwd) {
    return fwd.split(',')[0].trim();
  }
  return request.headers.get('x-real-ip') || null;
}
