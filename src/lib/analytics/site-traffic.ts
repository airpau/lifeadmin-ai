// Read only on the server, after the admin API authenticates the request.
// A fixed set of public pages avoids returning paths, referrers or identifiers.
type Period = {
  views: number | null;
  browsers: number | null;
  google: number | null;
  home: number | null;
  check: number | null;
  signup: number | null;
  pocket: number | null;
  pricing: number | null;
};

export type SiteTraffic =
  | { status: 'unconfigured' | 'unavailable' }
  | { status: 'ready'; current: Period; previous: Period; stale: boolean; minimum: number };

// Count distinct browser IDs per segment to avoid attributing several views
// in a single browsing session to several referrals. No raw event fields
// leave PostHog. Google is limited to the .com and .co.uk search hosts.
const query = `SELECT
  if(timestamp >= now() - INTERVAL 30 DAY, 'current', 'previous') AS period,
  count(),
  uniqExact(distinct_id),
  uniqExactIf(distinct_id, match(properties.$referrer, '^https?://(www[.])?google[.](co[.]uk|com)(/|$)')),
  uniqExactIf(distinct_id, properties.$pathname = '/'),
  uniqExactIf(distinct_id, properties.$pathname = '/check'),
  uniqExactIf(distinct_id, properties.$pathname = '/auth/signup'),
  uniqExactIf(distinct_id, properties.$pathname = '/pocket-agent'),
  uniqExactIf(distinct_id, properties.$pathname = '/pricing'),
  countIf(timestamp >= now() - INTERVAL 48 HOUR)
FROM events
WHERE event = '$pageview'
  AND properties.$host = 'paybacker.co.uk'
  AND timestamp >= now() - INTERVAL 60 DAY
  AND timestamp < now()
GROUP BY period`;

const empty: Period = {
  views: null, browsers: null, google: null, home: null, check: null, signup: null, pocket: null, pricing: null,
};

function report(rows: unknown, minimum: number): SiteTraffic {
  if (!Array.isArray(rows) || rows.length > 2) return { status: 'unavailable' };
  const periods: Partial<Record<'current' | 'previous', Period>> = {};
  let stale = true;
  const visible = (count: number) => count >= minimum ? count : null;
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 10) return { status: 'unavailable' };
    const [period, ...counts] = row as unknown[];
    if ((period !== 'current' && period !== 'previous') || periods[period] ||
        !counts.every((n): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0)) return { status: 'unavailable' };
    const [views, browsers, google, home, check, signup, pocket, pricing, recent] = counts;
    if (browsers > views || recent > views || counts.slice(2, -1).some(n => n > browsers)) {
      return { status: 'unavailable' };
    }
    if (period === 'current') stale = recent === 0;
    periods[period] = {
      views: browsers >= minimum ? views : null,
      browsers: visible(browsers), google: visible(google), home: visible(home),
      check: visible(check), signup: visible(signup), pocket: visible(pocket), pricing: visible(pricing),
    };
  }
  // With GROUP BY a window with no recorded activity has no row.
  return { status: 'ready', current: periods.current ?? empty, previous: periods.previous ?? empty, stale, minimum };
}

export async function readSiteTraffic(minimum: number): Promise<SiteTraffic> {
  const apiKey = process.env.POSTHOG_PERSONAL_API_KEY?.trim();
  if (!apiKey) return { status: 'unconfigured' };
  const project = process.env.POSTHOG_PROJECT_ID?.trim() || '145782';
  if (!/^\d+$/.test(project)) return { status: 'unavailable' };
  try {
    const response = await fetch(`https://eu.posthog.com/api/projects/${project}/query/`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: { kind: 'HogQLQuery', query } }),
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return { status: 'unavailable' };
    const data = await response.json();
    if (data.error || data.query_status?.error) return { status: 'unavailable' };
    return report(data.results, minimum);
  } catch {
    // Do not forward request details, PostHog errors or credentials.
    return { status: 'unavailable' };
  }
}
