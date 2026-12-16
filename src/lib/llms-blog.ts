import { isCurrentPost } from '@/lib/blog-availability';
import { createClient } from '@supabase/supabase-js';

/**
 * Published blog posts shared by the sitemap and both model indexes.
 *
 * Fall back to the static entries after five seconds so database
 * downtime cannot block access to the rest of the public site.
 */
export interface LlmsBlogPost {
  slug: string;
  title: string | null;
  excerpt: string | null;
  published_at: string | null;
}

export async function fetchPublishedPosts(limit?: number): Promise<LlmsBlogPost[]> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    return [];
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    );
    const query = supabase
      .from('blog_posts')
      .select('slug, title, excerpt, published_at')
      .eq('status', 'published')
      .order('published_at', { ascending: false })
      .abortSignal(controller.signal);
    if (limit !== undefined) query.limit(limit);
    const { data } = await query;
    // One path segment per post. Keep redirects and retired promotions out
    // of every discovery format, even if an older article is republished.
    const posts: LlmsBlogPost[] = data ?? [];
    return posts.filter(post =>
      typeof post.slug === 'string' && /^[a-z0-9][a-z0-9_-]*$/i.test(post.slug) && isCurrentPost(post),
    );
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}
