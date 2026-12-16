import Image from 'next/image';
import { createClient } from '@supabase/supabase-js';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { articleBody, articleDescription, replacementGuides, isCurrentPost } from '@/lib/blog-availability';
import Link from 'next/link';
import type { Metadata } from 'next';
import { BASE_URL, SHARE_IMAGE } from '@/lib/site-meta';
import { PostShell } from '../_shared';
import '../styles.css';

// Force dynamic rendering so new blog posts are available immediately
export const dynamic = 'force-dynamic';

const guideActions = new Map([
  ['online-shopping-rights-uk', {
    fallbackTitle: 'Your online shopping rights in the UK',
    fallbackDescription: 'Check your options for returning an online purchase in the UK and what to do if the seller refuses a refund.',
    title: 'Still waiting for a refund?', detail: 'Tell us what you bought, when it arrived and how the seller responded.',
    label: 'Check my refund options', href: '/check?category=refund_request',
  }],
  ['cancel-gym-membership-guide', {
    fallbackTitle: 'How to cancel a gym membership in the UK',
    fallbackDescription: 'Find out what to check in your gym contract and how to challenge charges if your gym refuses to cancel your membership.',
    title: 'Having trouble cancelling?', detail: 'Tell us about your membership and what happened when you tried to leave.',
    label: 'Check my gym membership', href: '/check?category=gym_membership',
  }],
  ['water-bill-too-high', {
    fallbackTitle: 'What to check if your water bill is too high',
    fallbackDescription: 'Compare your water bill with your meter readings and find out how to query an unexpected charge with your supplier.',
    title: 'Does your water bill look wrong?', detail: 'Compare the bill with your last reading and tell us what changed.',
    label: 'Check my water bill', href: '/check?category=complaint',
  }],
]);

function imageUrl(value?: string | null) {
  if (!value || !/^(https:\/\/|\/(?!\/))/i.test(value)) return;
  try {
    const url = new URL(value, BASE_URL);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch { /* An invalid stored URL should not prevent reading the guide. */ }
}

function articleDate(value?: string | null) {
  if (!value) return;
  const time = Date.parse(value);
  if (Number.isFinite(time) && time <= Date.now()) return new Date(time).toISOString();
}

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

  // Keep the visible heading, metadata and structured data in sync.
  const guide = guideActions.get(slug);
  const title = post.title?.trim() || guide?.fallbackTitle || slug.replace(/[-_]/g, ' ').replace(/^./, c => c.toUpperCase());
  const excerpt = post.excerpt?.trim();
  const description = articleDescription({
    title, excerpt: excerpt || guide?.fallbackDescription, meta_description: post.meta_description,
  });
  const published = articleDate(post.published_at);
  const updated = articleDate(post.updated_at);
  const modified = published && updated && updated > published ? updated : undefined;
  const url = `${BASE_URL}/blog/${encodeURIComponent(slug)}`;
  const src = imageUrl(post.image_url?.trim());
  const image = src ? { url: src, alt: post.image_alt?.trim() || '' } : undefined;
  return { post, title, description, excerpt, url, published, modified, image };
});

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { title, description, url, published, modified, image } = await loadArticle((await params).slug);
  const images = [image ?? SHARE_IMAGE];

  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      title, description, url, images,
      type: 'article',
      siteName: 'Paybacker',
      locale: 'en_GB',
      publishedTime: published,
      modifiedTime: modified,
    },
    twitter: { card: 'summary_large_image', title, description, images },
  };
}

export default async function DynamicBlogPost({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { post, title, description, excerpt, url, published, modified, image } = await loadArticle(slug);
  const action = guideActions.get(slug) ?? {
    title: 'Need help with a consumer problem?', detail: 'Choose a topic and describe what happened.',
    label: 'Check my case', href: '/check',
  };

  const publishedDate = published && new Date(published).toLocaleDateString('en-GB', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London',
  });
  const publisher = {
    '@type': 'Organization',
    '@id': `${BASE_URL}/#organization`,
    name: 'Paybacker',
    url: BASE_URL,
  };
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: title,
    description,
    url,
    inLanguage: 'en-GB',
    image: image?.url,
    datePublished: published,
    dateModified: modified,
    publisher,
    author: publisher,
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
  };

  return (
    <PostShell
      category={post.category || undefined}
      title={title}
      dek={excerpt}
      dateLabel={publishedDate}
      readTime={post.read_time ? `${post.read_time} min read` : undefined}
      aside={{
        desktopOnly: true,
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
      {image ? (
        <Image unoptimized width={1280} height={720}
          src={image.url}
          alt={image.alt}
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
      <div className="post-cta" data-track="article">
        <h2>{action.title}</h2>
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
