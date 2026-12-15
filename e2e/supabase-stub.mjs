// Loopback only. This runs beside the production build during browser tests,
// so that server-side rendering also exercises the retired blog promotions.
import { createServer } from 'node:http';

const posts = [
  ...['online-shopping-rights-uk', 'cancel-gym-membership-guide', 'water-bill-too-high'].map(slug => ({
    slug, title: 'Example consumer guide', excerpt: 'Learn about your options.',
    content: '<p>Review your receipt.</p>', published_at: '2026-01-01T12:00:00Z',
  })),
  {
    slug: 'fixture-renewals', title: 'Example guide to renewals', excerpt: 'Review a renewal.',
    published_at: '2026-01-01T12:00:00Z', category: 'Subscriptions',
    content: '<p>Read your renewal email.</p><p>Connect your bank to Paybacker for a scan.</p><a href="/auth/signup">Scan My Bank Free →</a>',
  },
  {
    slug: 'find-hidden-subscriptions-uk', title: 'Connect your bank', excerpt: 'Money Hub',
    published_at: '2026-01-01T12:00:00Z',
  },
];

createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1:54329');
  function send(value, status = 200) {
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
  }
  if (url.pathname === '/health') return send({ ok: true });
  if (req.method !== 'GET' && req.method !== 'HEAD') return send({}, 405);
  if (url.pathname === '/auth/v1/user' && req.headers.authorization === 'Bearer fixture') {
    return send({
      id: 'fixture', email: 'member@example.test',
      user_metadata: { terms_accepted_at: '2026-01-01', welcome_sent_at: '2026-01-01', first_name: 'Emma' },
    });
  }
  if (url.pathname === '/rest/v1/blog_posts') {
    const slug = url.searchParams.get('slug');
    const rows = slug ? posts.filter(p => slug === 'eq.' + p.slug) : posts;
    return send(req.headers.accept?.includes('vnd.pgrst.object') ? rows[0] ?? null : rows);
  }
  if (url.pathname.startsWith('/rest/v1/')) return send([]);
  return send({}, 401);
}).listen(54329, '127.0.0.1');
