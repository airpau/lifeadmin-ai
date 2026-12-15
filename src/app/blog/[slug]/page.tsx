import Image from 'next/image';
import { createClient } from '@supabase/supabase-js';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { articleBody, replacementGuides, isCurrentPost } from '@/lib/blog-availability';
import Link from 'next/link';
import { Metadata } from 'next';
import { PostShell } from '../_shared';
import '../styles.css';

// Force dynamic rendering so new blog posts are available immediately
export const dynamic = 'force-dynamic';

const loadArticle = cache(async (slug: string) => {
  const alternative = replacementGuides.get(slug);
  if (alternative) redirect(alternative);
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  );
  const { data: post, error } = await supabase
    .from('blog_posts')
    .select('*')
    .eq('slug', slug)
    .eq('status', 'published')
    .maybeSingle();
  if (error) throw new Error('Unable to load this article.');
  if (!post || !isCurrentPost({ slug, title: post.title, excerpt: post.excerpt })) notFound();
  return post;
});

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const post = await loadArticle((await params).slug);
  const slug = post.slug;
  // Use the per-post hero image as the social-share image when present —
  // makes blog links look post-specific in WhatsApp / Slack / X previews.
  const ogImages = post.image_url
    ? [{ url: post.image_url as string, alt: (post.image_alt as string) || (post.title as string) }]
    : undefined;

  return {
    title: post.title,
    description: post.meta_description,
    openGraph: {
      title: post.title,
      description: post.meta_description || '',
      url: `https://paybacker.co.uk/blog/${slug}`,
      type: 'article',
      siteName: 'Paybacker',
      ...(ogImages ? { images: ogImages } : {}),
    },
    twitter: {
      card: post.image_url ? 'summary_large_image' : 'summary',
      title: post.title,
      description: post.meta_description || '',
      ...(post.image_url ? { images: [post.image_url as string] } : {}),
    },
    alternates: {
      canonical: `https://paybacker.co.uk/blog/${slug}`,
    },
  };
}

const guideActions = new Map([
  ['online-shopping-rights-uk', {
    title: 'Still waiting for a refund?', detail: 'Tell us what you bought, when it arrived and how the seller responded.',
    label: 'Check my refund options', href: '/check?category=refund_request',
  }],
  ['cancel-gym-membership-guide', {
    title: 'Having trouble cancelling?', detail: 'Tell us about your membership and what happened when you tried to leave.',
    label: 'Check my gym membership', href: '/check?category=gym_membership',
  }],
  ['water-bill-too-high', {
    title: 'Does your water bill look wrong?', detail: 'Compare the bill with your last reading and tell us what changed.',
    label: 'Check my water bill', href: '/check?category=complaint',
  }],
]);

export default async function DynamicBlogPost({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const post = await loadArticle(slug);
  const action = guideActions.get(slug) ?? {
    title: 'Need help with a consumer problem?', detail: 'Choose a topic and describe what happened.',
    label: 'Check my case', href: '/check',
  };

  const publishedDate = new Date(post.published_at).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: post.title,
    description: post.meta_description || post.excerpt,
    url: `https://paybacker.co.uk/blog/${post.slug}`,
    datePublished: post.published_at,
    dateModified: post.published_at,
    publisher: {
      '@type': 'Organization',
      name: 'Paybacker',
      url: 'https://paybacker.co.uk',
    },
    author: {
      '@type': 'Organization',
      name: 'Paybacker',
      url: 'https://paybacker.co.uk',
    },
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': `https://paybacker.co.uk/blog/${post.slug}`,
    },
  };

  return (
    <PostShell
      category={post.category || undefined}
      title={post.title}
      dek={post.excerpt || undefined}
      dateLabel={publishedDate}
      readTime={post.read_time ? `${post.read_time} min read` : undefined}
      aside={{
        eyebrow: 'Try Paybacker',
        title: action.title,
        description: action.detail,
        ctaLabel: action.label,
        ctaHref: action.href,
      }}
      jsonLd={jsonLd}
    >
      {/* Hero image — generated per-post by the publish-blog cron via Imagen.
          Rendered above the content so it's the first thing the reader sees,
          and used as the og:image / twitter:image in the metadata above. */}
      {post.image_url ? (
        <Image unoptimized width={1280} height={720}
          src={post.image_url}
          alt={post.image_alt || post.title}
          style={{
            width: '100%',
            height: 'auto',
            aspectRatio: '16 / 9',
            objectFit: 'cover',
            borderRadius: 16,
            marginBottom: 32,
            background: '#0f172a',
          }}
        />
      ) : null}

      {/* Body — content is stored as HTML in Supabase. Post-body CSS in styles.css
          styles the p / h2 / h3 / ul / ol / blockquote / a / strong / table inside. */}
      <div dangerouslySetInnerHTML={{ __html: articleBody(post.content ?? '') }} />

      {/* Inline CTA ---------------------------------------------------- */}
      <div className="post-cta">
        <h3>{action.title}</h3>
        <p>{action.detail} We’ll help you work out what to do next.</p>
        <Link className="btn btn-mint" href={action.href}>{action.label}</Link>
      </div>

      {/* Deal section if relevant */}
      {post.deal_category ? (
        <div className="post-cta" style={{ background: 'var(--surface-soft-mint)', color: 'var(--text-primary)' }}>
          <h3 style={{ color: 'var(--text-primary)' }}>Looking for a better deal?</h3>
          <p style={{ color: 'var(--text-secondary)' }}>
            Compare {post.deal_category} deals from top UK providers. Free to browse, no signup needed.
          </p>
          <Link className="btn btn-mint" href="/dashboard/deals">Browse {post.deal_category} deals</Link>
        </div>
      ) : null}
    </PostShell>
  );
}
