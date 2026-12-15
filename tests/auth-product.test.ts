import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mentionsRetiredFeature } from '../src/lib/retired-features';
import { isRetiredAlert } from '../src/lib/whatsapp/retired-alerts';
import { TEMPLATES } from '../src/lib/whatsapp/template-registry';
import { telegramTools } from '../src/lib/telegram/tools';
import { PRODUCT_CONTEXT } from '../src/lib/product-context';
import { INSTAGRAM_KNOWLEDGE } from '../src/lib/instagram-knowledge';
import { findUnverifiableClaims } from '../src/lib/social/claims-guard';
import { TEMPLATES as socialPosts } from '../src/lib/social-templates';
import { ONBOARDING_SEQUENCE, renderOnboardingHtml } from '../src/lib/email/onboarding-sequence';

test('retired product copy is recognised in legacy links, HTML, metadata and prompts', () => {
  for (const phrase of [
    'YAPILY', 'Money Hub', 'money_hub_alerts', 'OpenBanking', '/dashboard/money-hub',
    'bank &amp; email', 'linked banks', 'Bank account connections', 'Link your bank',
    'Connect a <strong>bank</strong>', 'bank and email', 'ongoing bank-sync',
    'Review your transactions', 'Track your spending', 'Budget planner', 'Spending insights',
  ]) assert.ok(mentionsRetiredFeature(phrase), phrase);
  assert.equal(findUnverifiableClaims('Link your bank to start')[0]?.kind, 'retired_feature');
});

test('bank complaints and email or manual subscriptions are still supported', () => {
  for (const phrase of [
    'How can I complain about my bank?', 'Appeal a bank charge',
    'Draft a complaint about a duplicate card payment.', 'Review saved subscriptions',
    'Add a bill by hand or scan your inbox.', 'Please reconnect your email.',
  ]) assert.equal(mentionsRetiredFeature(phrase), false, phrase);
});

test('old queued alerts and templates cannot be delivered through active digests', () => {
  assert.ok(isRetiredAlert({ event_type: 'budget_overrun' }));
  assert.ok(isRetiredAlert({ template_name: 'paybacker_dd_warning' }));
  assert.ok(isRetiredAlert({ payload: { templateName: 'paybacker_payment_outgoing' } }));
  assert.ok(isRetiredAlert({ payload: { url: '/dashboard/money-hub' } }));
  assert.ok(isRetiredAlert({ payload: { section: 'money_in' } }));
  assert.equal(isRetiredAlert({ event_type: 'dispute_reply', payload: { line: 'Your bank replied.' } }), false);
  assert.equal(isRetiredAlert({ event_type: 'renewal_reminder', payload: { section: 'renewals' } }), false);
  for (const [template_name, template] of Object.entries(TEMPLATES)) {
    assert.equal(isRetiredAlert({ template_name, payload: template }), false, template_name);
  }
});

test('Pocket Agent provides saved subscription tools without old financial tools', () => {
  const names = new Set(telegramTools.map(tool => tool.name));
  for (const name of ['add_subscription', 'get_subscriptions', 'get_upcoming_renewals']) assert.ok(names.has(name), name);
  for (const name of ['get_bank_connections', 'get_spending_summary', 'list_transactions', 'get_budget_status']) {
    assert.equal(names.has(name), false, name);
  }
});

test('onboarding emails, social templates and assistant context describe current services', () => {
  for (const email of ONBOARDING_SEQUENCE) {
    const html = renderOnboardingHtml(email.key, 'Example');
    assert.ok(html);
    assert.equal(mentionsRetiredFeature(html), false, email.key);
  }
  for (const text of [PRODUCT_CONTEXT, INSTAGRAM_KNOWLEDGE, ...Object.values(socialPosts).flat().map(post => post.content)]) {
    assert.equal(mentionsRetiredFeature(text), false, text.slice(0, 70));
  }
});
