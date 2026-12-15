import { record, records, text } from '../lib/json';
import { errorMessage } from '../lib/errors';
import { defineTool, type ToolDef } from './definition';
const POSTHOG_HOST = process.env.POSTHOG_HOST || 'https://eu.posthog.com';
const POSTHOG_KEY = process.env.POSTHOG_PERSONAL_API_KEY || '';

function parseEvents(response: unknown) {
  const results = record(response).results;
  if (!Array.isArray(results)) return null;
  return records(results).map(event => {
    const props = record(event.properties);
    const person = record(record(event.person).properties);
    return {
      event: text(event.event),
      timestamp: text(event.timestamp),
      distinct_id: text(event.distinct_id),
      email: text(person.email),
      url: text(props.$current_url) || '',
      referrer: text(props.$referrer) || 'direct',
      browser: text(props.$browser) || '?',
      path: text(props.$pathname) || '/',
      screen: `${props.$screen_width || '?'}x${props.$screen_height || '?'}`,
      country: text(props.$geoip_country_name) || '?',
      city: text(props.$geoip_city_name) || '?',
    };
  });
}

const getRecentVisitors = defineTool({
  name: 'posthog_get_recent_visitors',
  description: 'Get recent website visitors and page views from PostHog analytics. Shows which pages were visited, referrer sources, and device info.',
  schema: {
    type: 'object',
    properties: {
      limit: { type: 'number', default: 20, description: 'Number of events to retrieve' },
    },
  },
  handler: async (args) => {
    if (!POSTHOG_KEY) return 'POSTHOG_PERSONAL_API_KEY not configured.';

    try {
      const res = await fetch(`${POSTHOG_HOST}/api/projects/@current/events/?limit=${args.limit || 20}&order=-timestamp`, {
        headers: { 'Authorization': `Bearer ${POSTHOG_KEY}` },
      });
      const events = parseEvents(await res.json());
      if (!events?.length) return 'No recent events found.';

      // Filter out Vercel build previews (800x600 from Ashburn)
      const real = events.filter(e => !e.url.includes('vercel.app') && e.screen !== '800x600');

      if (real.length === 0) return 'No real visitor events found (only Vercel build previews detected).';

      return real.map(e =>
        `${e.timestamp?.substring(0, 19) || '?'} | ${e.event} | ${e.url.substring(0, 60) || '?'} | from: ${e.referrer.substring(0, 40)} | ${e.country}, ${e.city} | ${e.screen} | ${e.email || 'anonymous'}`
      ).join('\n');
    } catch (err) {
      return `PostHog error: ${errorMessage(err)}`;
    }
  },
});

const getVisitorStats = defineTool({
  name: 'posthog_get_visitor_stats',
  description: 'Get visitor statistics: total page views, unique visitors, top pages, and traffic sources for a given period.',
  schema: {
    type: 'object',
    properties: {
      days: { type: 'number', default: 7, description: 'Number of days to look back' },
    },
  },
  handler: async (args) => {
    if (!POSTHOG_KEY) return 'POSTHOG_PERSONAL_API_KEY not configured.';

    try {
      const since = new Date(Date.now() - (args.days || 7) * 24 * 60 * 60 * 1000).toISOString();
      const res = await fetch(`${POSTHOG_HOST}/api/projects/@current/events/?limit=1000&after=${since}&event=$pageview`, {
        headers: { 'Authorization': `Bearer ${POSTHOG_KEY}` },
      });
      const data = parseEvents(await res.json());
      if (!data) return 'No data returned.';

      // Filter out Vercel previews
      const events = data.filter(e => !e.url.includes('vercel.app') && e.screen !== '800x600');

      const uniqueVisitors = new Set(events.map(e => e.distinct_id)).size;

      // Top pages
      const pages: Record<string, number> = {};
      events.forEach(e => {
        const path = e.path;
        pages[path] = (pages[path] || 0) + 1;
      });

      // Top referrers
      const referrers: Record<string, number> = {};
      events.forEach(e => {
        const ref = e.referrer;
        const source = ref === '' ? 'direct' : ref.substring(0, 50);
        referrers[source] = (referrers[source] || 0) + 1;
      });

      // Google Ads clicks
      const adClicks = events.filter(e => e.url.includes('gclid=')).length;

      const topPages = Object.entries(pages).sort((a, b) => b[1] - a[1]).slice(0, 10);
      const topRefs = Object.entries(referrers).sort((a, b) => b[1] - a[1]).slice(0, 5);

      return `Visitor Stats (last ${args.days || 7} days):
- Total page views: ${events.length}
- Unique visitors: ${uniqueVisitors}
- Google Ads clicks: ${adClicks}

Top Pages:
${topPages.map(([p, c]) => `  ${p}: ${c} views`).join('\n')}

Top Referrers:
${topRefs.map(([r, c]) => `  ${r}: ${c}`).join('\n')}`;
    } catch (err) {
      return `PostHog error: ${errorMessage(err)}`;
    }
  },
});

export const posthogTools: ToolDef[] = [getRecentVisitors, getVisitorStats];
