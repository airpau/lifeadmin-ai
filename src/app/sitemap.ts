import type { MetadataRoute } from 'next';
import { fetchPublishedPosts } from '@/lib/llms-blog';
import {
  BASE_URL,
  allStaticRoutes,
  assertSitemapNotBlocked,
  BLOG_STATIC_SLUGS,
} from '@/lib/site-routes';

// Pick up published articles between deployments, like the model indexes.
export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const staticRoutes = allStaticRoutes();
  const blocked = new Set(assertSitemapNotBlocked(staticRoutes.map(route => route.path)));
  if (blocked.size) console.error('[sitemap] omitting robots-disallowed routes:', [...blocked]);

  // A deployment date says nothing about when a guide last changed. Only
  // publish lastmod where the publishing pipeline supplies an actual date.
  const entries: MetadataRoute.Sitemap = staticRoutes
    .filter(route => !blocked.has(route.path))
    .map(route => ({
      url: `${BASE_URL}${route.path}`,
      changeFrequency: route.changeFrequency,
      priority: route.priority,
    }));

  const slugs = new Set(BLOG_STATIC_SLUGS);
  for (const slug of slugs) {
    entries.push({ url: `${BASE_URL}/blog/${slug}`, changeFrequency: 'monthly', priority: 0.65 });
  }
  for (const post of await fetchPublishedPosts()) {
    if (slugs.has(post.slug)) continue;
    slugs.add(post.slug);
    const date = post.published_at ? Date.parse(post.published_at) : NaN;
    entries.push({
      url: `${BASE_URL}/blog/${post.slug}`,
      ...(Number.isFinite(date) && date <= Date.now() ? { lastModified: new Date(date).toISOString() } : {}),
      changeFrequency: 'monthly',
      priority: 0.6,
    });
  }

  return entries;
}
