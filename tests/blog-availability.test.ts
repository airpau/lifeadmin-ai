import { test } from 'node:test';
import assert from 'node:assert/strict';
import { articleBody, articleDescription, isCurrentPost, replacementGuides } from '../src/lib/blog-availability';

test('old promotions point to the case checker and manual tracking without changing bank complaint guidance', () => {
  const guidance = '<p>Ask your bank about a refund.</p>';
  const html = articleBody(guidance + '<li>Connect your bank account once a month to scan charges.</li>' +
    '<p>Connect your bank to Paybacker for results.</p><a href="/auth/signup" class="cta">Scan My Bank Free →</a>');
  assert.ok(html.startsWith(guidance));
  assert.match(html, /renewal emails/);
  assert.match(html, /href="\/check" class="cta">Check my case free/);
  assert.doesNotMatch(html, /connect your bank|scan my bank|auth\/signup/i);
  assert.equal(isCurrentPost({ slug: 'help', title: 'Complain about bank fees' }), true);
  for (const slug of replacementGuides.keys()) assert.equal(isCurrentPost({ slug }), false);
  assert.equal(isCurrentPost({ slug: 'old-post', excerpt: 'Sync your bank with Money Hub' }), false);
});

test('article snippets use the public excerpt instead of a retired promotion or blank metadata', () => {
  const article = { title: 'How to query a charge', excerpt: 'Check your receipt first.' };
  assert.equal(articleDescription({ ...article, meta_description: 'Connect your bank to Paybacker.' }), article.excerpt);
  assert.equal(articleDescription({ ...article, meta_description: '  ' }), article.excerpt);
  assert.equal(articleDescription({ title: article.title }), article.title);
  const current = 'How to dispute unfair bank charges.';
  assert.equal(articleDescription({ ...article, meta_description: current }), current);
});
