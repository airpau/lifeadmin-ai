import { readFileSync, readdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { isRetiredApi, isRetiredPage } from '../src/lib/retired-routes';

const root = '.next/server/app';
const routes = () => Object.values(JSON.parse(readFileSync('.next/app-path-routes-manifest.json', 'utf8')) as Record<string, string>);
const obsolete = /\byapily\b|money[ -]?hub|open banking|(?:connect|link|sync|scan) (?:your|my|a) bank|bank (?:sync|transactions?|connections?|feed)|\/api\/bank\//i;

test('built public pages and discovery files have no retired links or promotions', async ({ request }) => {
  const paths = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter(file => file.endsWith('.html') && !file.startsWith('_') && !file.startsWith('dashboard'))
    .map(file => file === 'index.html' ? '/' : '/' + file.slice(0, -5));
  expect(paths).toContain('/');
  expect(paths.length).toBeGreaterThan(100);
  const xml = await (await request.get('/sitemap.xml')).text();
  const listed = new Set([...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => new URL(match[1]).pathname));
  expect(listed.has('/')).toBe(true);
  paths.push('/llms.txt', '/llms-full.txt', '/.well-known/ai.txt', '/robots.txt', '/sitemap.xml');
  for (const path of paths) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBeLessThan(400);
    const content = await response.text();
    const match = content.match(obsolete);
    expect(match?.[0], path).toBeUndefined();
    if (listed.has(path)) {
      expect(response.status(), path).toBe(200);
      const canonicals = [...content.matchAll(/<link rel="canonical" href="([^"]+)"/g)];
      expect(canonicals.map(link => new URL(link[1]).href), path).toEqual([new URL(path, 'https://paybacker.co.uk').href]);
      expect(content, path).not.toMatch(/<meta name="robots" content="[^"]*noindex/);
      expect(content, path).not.toMatch(/<title>[^<]*Paybacker \| Paybacker/);
    }
    await response.dispose();
  }
  console.log('Checked %d public routes', paths.length);
});

test('homepage search results and sharing metadata are available without JavaScript', async ({ request }) => {
  const html = await (await request.get('/')).text();
  expect(html).toMatch(/<title>[^<]*bills[^<]*subscriptions[^<]*Paybacker<\/title>/i);
  expect(html).toContain('name="twitter:card" content="summary_large_image"');
  expect(html).toContain('property="og:image" content="https://paybacker.co.uk/opengraph-image');
  const data = [...html.matchAll(/<script type="application\/ld\+json">([^<]+)<\/script>/g)]
    .map(match => JSON.parse(match[1]));
  expect(data.find(item => item['@type'] === 'WebPage')).toMatchObject({
    isPartOf: { '@id': 'https://paybacker.co.uk/#website' },
    mainEntity: {
      '@type': 'WebApplication',
      name: 'Paybacker',
      publisher: { '@id': 'https://paybacker.co.uk/#organization' },
      offers: { price: 0, priceCurrency: 'GBP' },
    },
  });
  const preview = await (await request.get('/preview/homepage')).text();
  expect(preview).toMatch(/<meta name="robots" content="[^"]*noindex/);
  expect(preview).not.toContain('<link rel="canonical"');
});

test('published articles preserve the original advice and replace outdated promotions', async ({ request }) => {
  for (const path of ['/blog', '/sitemap.xml', '/llms.txt', '/llms-full.txt']) {
    const text = await (await request.get(path)).text();
    expect(text, path).toContain('fixture-renewals');
    expect(text, path).not.toContain('find-hidden-subscriptions-uk');
  }
  const article = await request.get('/blog/fixture-renewals');
  expect(article.status()).toBe(200);
  const html = await article.text();
  expect(html).toContain('Read your renewal email.');
  expect(html).toContain('Check my case free');
  expect(html).not.toMatch(obsolete);
});

test('the production router closes old APIs and redirects bookmarks before sign-in', async ({ request }) => {
  for (const [oldPath, destination] of [
    ['/switch/moneyhub', '/switch'],
    ['/switch/money-dashboard', '/switch'],
    ['/solutions/money-hub', '/solutions/subscriptions'],
    ['/blog/find-hidden-subscriptions-uk', '/hidden-subscriptions'],
    ['/blog/best-money-saving-apps-uk-2026', '/tools'],
  ]) {
    const response = await request.get(oldPath, { maxRedirects: 0 });
    expect(response.status(), oldPath).toBe(307);
    expect(new URL(response.headers().location, response.url()).pathname).toBe(destination);
    await response.dispose();
  }
  const paths = routes().filter(path => isRetiredApi(path) || path.startsWith('/dashboard'));
  expect(paths).toContain('/api/cron/bank-sync');
  expect(paths).toContain('/dashboard/money-hub');
  for (const path of paths) {
    const url = path.replace(/\[[^/]+?\]/g, 'fixture');
    const response = await request.get(url, { maxRedirects: 0 });
    if (isRetiredApi(path)) {
      expect(response.status(), url).toBe(410);
    } else {
      expect(response.status(), url).toBe(307);
      expect(new URL(response.headers().location, response.url()).pathname, url)
        .toBe(isRetiredPage(path) ? '/dashboard' : '/auth/login');
    }
    await response.dispose();
  }
  console.log('Checked %d retired or protected routes', paths.length);
});
