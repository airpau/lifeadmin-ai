import { mentionsRetiredFeature } from './retired-features';

// These older guides were written around integrations which have ended.
// Keep the stored articles intact. Serve the current guides at their links.
export const replacementGuides: ReadonlyMap<string, string> = new Map([
  ['find-hidden-subscriptions-uk', '/hidden-subscriptions'],
  ['best-money-saving-apps-uk-2026', '/tools'],
]);

export function isCurrentPost(post: { slug: string; title?: string | null; excerpt?: string | null }) {
  return !replacementGuides.has(post.slug) && !mentionsRetiredFeature([post.title, post.excerpt].join(' '));
}

// Older search snippets can still advertise a retired feature even when
// the article itself is current. The title and excerpt passed isCurrentPost.
export function articleDescription(post: {
  title: string;
  excerpt?: string | null;
  meta_description?: string | null;
}) {
  const description = post.meta_description?.trim();
  return description && !mentionsRetiredFeature(description) ? description : post.excerpt?.trim() || post.title;
}

// Old articles include a reusable CTA embedded in the stored HTML. Only
// update the retired copy, retaining the original consumer guidance.
export function articleBody(html: string) {
  return html
    .replace(/Connect your bank account once a month[^<]*/gi,
      'Look for renewal emails and add any missing subscriptions by hand to keep track of the next payment.')
    .replace(/Connect your bank to Paybacker[^<]*/gi,
      'Check a bill or describe your problem to get a draft complaint. No account needed.')
    .replace(/href="\/auth\/signup"([^>]*)>Scan My Bank[^<]*/gi, 'href="/check"$1>Check my case free →')
    .replace(/Scan My Bank(?: Free)?/gi, 'Check my case free');
}
