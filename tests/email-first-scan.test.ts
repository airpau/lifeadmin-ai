import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { buildEvidence } from '../src/lib/email/classify';
import { parseFindings, recurringChargeMatches } from '../src/lib/email/scan-evidence';
import { findingId, freshFindings, newSubscriptionRows, saveScan } from '../src/lib/email/save-scan';
import { incomplete, scanMailbox, scanReport, type Mailbox } from '../src/lib/email/scan-mailbox';
import { windowForTier } from '../src/lib/email-scan-window';
import { scanOutlookForOpportunities } from '../src/lib/outlook';

const message = {
  id: 'm-1', subject: 'Subscription renewal', body: 'Your yearly payment is £120.00.',
  date: '2026-10-01', from: 'Accounts <bill@example.test>',
};
const proposal = {
  type: 'subscription', title: 'Example annual plan', provider: 'Example', confidence: 91,
  emailId: message.id, paymentAmount: 120, paymentFrequency: 'yearly', amount: 0,
  nextPaymentDate: '2030-01-31', extraField: 'private', accountNumber: 'private',
};
const [verified] = parseFindings(JSON.stringify([proposal]), [message]);
const conn: Mailbox = {
  email_address: 'person@example.test', user_id: 'member', id: 'connection', auth_method: 'oauth',
  provider_type: 'microsoft', status: 'active', last_full_scanned_at: null, last_scanned_at: null,
  access_token: 'fixture', refresh_token: null, token_expiry: new Date(Date.now() + 3_600_000).toISOString(),
  emails_scanned: 0, imap_host: null, imap_port: null, imap_password_encrypted: null, imap_username: null,
};

test('each sender and dated receipt retains an independent local evidence ID', () => {
  const recent = { ...message, date: '2026-11-01', body: 'Now £140 yearly.', id: 'm-2' };
  const other = { ...message, from: 'Accounts <billing@other.test>', id: 'm-3' };
  const { senders, evidence, summary } = buildEvidence([message, other, recent]);
  assert.equal(senders, 2);
  assert.equal(evidence[0].id, recent.id);
  assert.equal(JSON.parse(summary)[0].messages[1].emailId, '2');
  assert.equal(JSON.parse(summary)[0].messages[1].excerpt, message.body);
  assert.equal(summary.includes(recent.id), false);
});

test('only a matching per-cycle GBP charge can automatically enter the tracker', () => {
  assert.equal(verified.verifiedCharge, true);
  assert.equal(verified.accountNumber, null);
  assert.ok(!('extraField' in verified));
  const [row] = newSubscriptionRows([verified, verified], [], 'member', 'outlook');
  assert.equal(row.billing_cycle, 'yearly');
  assert.equal(row.amount, 120);
  assert.equal(row.next_billing_date, '2030-01-31');
  assert.equal(row.source, 'outlook_scan');
  assert.equal(recurringChargeMatches({ ...message, body: 'GBP 1,299.99 per quarter' }, 1299.99, 'quarterly'), true);
  for (const body of [
    'Yearly £120.50', 'Yearly £120,50', '£120 one-off', 'Yearly $120', 'Yearly £120 or £10 monthly',
    'Trial changes to £120 yearly', 'Cancelled £120 yearly', 'Limited offer £120 yearly', '£120 monthly',
  ]) {
    assert.equal(recurringChargeMatches({ ...message, body }, 120, 'yearly'), false, body);
  }
});

test('uncertain, expired, one-off or cancelled plans remain out of totals', () => {
  const [unknown] = parseFindings(JSON.stringify([{ ...proposal, emailId: 'invented', nextPaymentDate: '2027-02-30' }]), [message]);
  assert.equal(unknown.emailId, '');
  assert.equal(unknown.nextPaymentDate, null);
  assert.equal(unknown.verifiedCharge, false);
  assert.deepEqual(newSubscriptionRows([
    unknown, { ...verified, confidence: 79 }, { ...verified, contractEndDate: '2000-01-01' },
    { ...verified, type: 'forgotten_subscription' }, { ...verified, paymentFrequency: 'one-time' },
  ], [], 'member', 'gmail'), []);
  assert.deepEqual(newSubscriptionRows([
    verified, { ...verified, type: 'cancellation_confirmation' },
  ], [], 'member', 'gmail'), []);
  assert.deepEqual(newSubscriptionRows([verified], [
    { provider_name: 'Ex-am-ple', recurring_group: null },
  ], 'member', 'gmail'), []);
});

test('month-end billing can move to the last day of a short month without changing cadence', () => {
  const rows = (paymentFrequency: 'monthly' | 'quarterly' | 'yearly', ...dates: string[]) =>
    newSubscriptionRows(dates.map(nextPaymentDate => ({ ...verified, paymentFrequency, nextPaymentDate })), [], 'member', 'imap');
  assert.deepEqual(rows('monthly', '2030-04-30', '2030-02-28', '2030-01-31').map(r => r.next_billing_date), ['2030-04-30']);
  assert.equal(rows('quarterly', '2030-10-31', '2031-01-31', '2031-04-30').length, 1);
  assert.equal(rows('yearly', '2031-02-28', '2032-02-29').length, 1);
  assert.deepEqual(rows('monthly', '2032-01-31', '2032-02-28'), []);
  assert.deepEqual(rows('quarterly', '2030-01-31', '2030-02-28'), []);
  assert.deepEqual(rows('yearly', '2030-01-31', '2031-04-30'), []);
});

test('retry keys survive rewritten subjects and respect prior decisions', () => {
  assert.equal(findingId('u', 'c', verified), findingId('u', 'c', { ...verified, title: 'New wording' }));
  assert.notEqual(findingId('u', 'c', verified), findingId('u', 'other', verified));
  assert.notEqual(findingId('u', 'c', verified), findingId('other', 'c', verified));
  const previous = {
    title: 'Old wording', email_id: verified.emailId, provider: 'EXAMPLE', status: 'new',
    source: 'gmail', finding_type: 'subscription',
  };
  assert.deepEqual(freshFindings([verified], [previous], 'gmail'), []);
  assert.deepEqual(freshFindings([verified, verified], [previous], 'outlook'), [verified]);
  assert.deepEqual(freshFindings([verified], [{ ...previous, status: 'dismissed' }], 'outlook'), []);
  const price = { ...verified, type: 'price_increase' as const };
  assert.deepEqual(freshFindings([price], [{ ...previous, status: 'dismissed' }], 'gmail'), [price]);
});

test('an empty analysis differs from malformed or missing output', () => {
  assert.deepEqual(parseFindings('[]', []), []);
  for (const malformed of ['[{"type": "subscription"}', '{}', undefined, '[null]', '[{}]']) {
    assert.throws(() => parseFindings(malformed, [message]));
  }
});

test('partly successful reports count only completed inboxes and retain failures', () => {
  const error = incomplete(conn, 'error', 'Try again');
  const reconnect = incomplete(conn, 'needs_reauth', 'Reconnect');
  const partial = { ...error, status: 'partial' as const, emailsFound: 12, emailsScanned: 8, opportunities: [verified] };
  const done = { ...error, status: 'scanned' as const, error: undefined };
  const { body, status } = scanReport([error, reconnect, partial, done]);
  assert.equal(status, 200);
  assert.equal(body.inboxesAttempted, 4);
  assert.equal(body.inboxesScanned, 1);
  assert.equal(body.inboxesPartial, 1);
  assert.equal(body.partial, true);
  assert.equal(body.summary[2].count, 1);
  assert.equal(body.emailsScanned, 8);
  assert.equal(body.accounts[1].error, 'Reconnect');
  assert.equal(scanReport([error, reconnect]).status, 502);
  assert.equal(scanReport([reconnect]).status, 401);
  assert.equal(scanReport([done]).body.partial, false);
});

function database(previous: Record<string, unknown>[] = []) {
  const requests: { table: string; method: string; body: Record<string, unknown>[]; query: URLSearchParams }[] = [];
  const client = createClient('https://database.invalid', 'fixture', {
    auth: { persistSession: false },
    global: {
      fetch: async (path, options) => {
        const url = new URL(String(path));
        const table = url.pathname.split('/').pop()!;
        const query = url.searchParams;
        const method = options?.method || 'GET';
        const body = options?.body ? JSON.parse(String(options.body)) : [];
        requests.push({ table, method, body: Array.isArray(body) ? body : [body], query });
        if (table === 'email_connections') return Response.json([{ id: conn.id }]);
        if (table === 'email_scan_findings' && method === 'GET') {
          const fields = query.get('select')!.split(',');
          return Response.json(previous.map(row => Object.fromEntries(fields.map(field => {
            const [name, key] = field.split(':metadata->');
            const metadata = row.metadata as Record<string, unknown> | undefined;
            return [name, key ? metadata?.[key] : row[name]];
          }))));
        }
        if (table === 'email_scan_findings' && method === 'POST') return Response.json(body);
        return Response.json([]);
      },
    },
  });
  return { client, requests };
}

test('conflicting prices are checked before deduplication and stay in review across scans', async () => {
  const first = database();
  const [review] = await saveScan(first.client, 'member', 'connection', 'outlook', [
    verified, { ...verified, paymentAmount: 125 },
  ]);
  assert.equal(review.verifiedCharge, false);
  assert.match(review.title, /conflicting payment/i);
  assert.ok(review.description.includes(verified.title));
  const writes = first.requests.filter(r => r.method === 'POST');
  assert.deepEqual(writes.map(r => r.table), ['email_scan_findings']);
  const [row] = writes[0].body;
  assert.equal(row.status, 'new');
  assert.equal(row.amount, 0);
  assert.equal(row.payment_frequency, null);
  assert.equal(row.due_date, null);
  assert.equal(row.contract_end_date, null);
  const next = database([row]);
  const [retry] = await saveScan(next.client, 'member', 'other', 'imap', [{ ...verified, emailId: 'm-2' }]);
  assert.equal(retry.paymentAmount, null);
  assert.equal(next.requests.some(r => r.table === 'subscriptions' && r.method === 'POST'), false);
});

test('prior cancellation and outstanding charges in another inbox only block the matching provider', async () => {
  for (const prior of [
    { finding_type: 'cancellation_confirmation', status: 'actioned' },
    { finding_type: 'forgotten_subscription', status: 'pending', amount: 130 },
    { finding_type: 'price_increase', status: 'new', amount: 0, metadata: { paymentAmount: 130 } },
  ]) {
    const { client, requests } = database([{
      ...prior, source: 'gmail', provider: 'EX-AM-PLE', title: 'Older message', email_id: 'older', id: 'prior',
    }]);
    const [review, other] = await saveScan(client, 'member', 'connection', 'outlook', [
      verified, { ...verified, emailId: 'other', provider: 'Other' },
    ]);
    assert.match(review.title, prior.finding_type === 'cancellation_confirmation' ? /cancelled/ : /conflicting/);
    assert.equal(review.paymentAmount, null);
    assert.equal(review.verifiedCharge, false);
    assert.equal(other.verifiedCharge, true);
    const bills = requests.find(r => r.table === 'subscriptions' && r.method === 'POST');
    assert.deepEqual(bills?.body.map(row => row.provider_name), ['Other']);
    assert.equal(requests.some(r => r.method === 'PATCH'), false);
  }
});

test('a verified charge resolves only matching open prompts from previous inboxes', async () => {
  const prior = {
    finding_type: 'subscription', status: 'pending', source: 'gmail', provider: 'EX-AM-PLE',
    title: 'Older message', email_id: 'older', amount: 120,
  };
  const { client, requests } = database([
    { ...prior, id: 'first' }, { ...prior, id: 'second', status: 'new' },
    { ...prior, id: 'other', provider: 'Other' }, { ...prior, id: 'notice', finding_type: 'renewal' },
  ]);
  await saveScan(client, 'member', 'connection', 'outlook', [verified]);
  const updates = requests.filter(r => r.method === 'PATCH');
  assert.equal(updates.length, 1);
  assert.equal(updates[0].body[0].status, 'actioned');
  assert.equal(updates[0].query.get('user_id'), 'eq.member');
  assert.equal(updates[0].query.get('status'), 'in.(new,pending)');
  assert.equal(updates[0].query.get('id'), 'in.(first,second)');
});

test('review findings use the original evidence, dates and price with no duplicate pending task', async () => {
  const { client, requests } = database();
  let added = 0;
  const [saved] = await saveScan(client, 'member', 'connection', 'outlook', [verified, verified], false, count => { added += count; });
  assert.equal(added, 1);
  assert.ok(saved.findingId);
  const posted = requests.filter(r => r.method === 'POST');
  assert.deepEqual(posted.map(r => r.table), ['subscriptions', 'email_scan_findings']);
  assert.equal(posted[0].body.length, 1);
  assert.equal(posted[1].body.length, 1);
  assert.equal(posted[1].body[0].id, saved.findingId);
  assert.equal(posted[1].body[0].email_id, message.id);
  assert.equal(posted[1].body[0].due_date, proposal.nextPaymentDate);
  assert.equal(posted[1].body[0].amount, 120);
  assert.equal(posted[1].body[0].status, 'actioned');
});

test('scheduled detections and uncertain IMAP receipts are staged for review', async () => {
  for (const scheduled of [true, false]) {
    const { client, requests } = database();
    const found = { ...verified, verifiedCharge: scheduled };
    const saved = await saveScan(client, 'member', 'connection', 'imap', [found], scheduled);
    assert.equal(saved.length, 1);
    const changes = requests.filter(r => r.method === 'POST');
    assert.deepEqual(changes.map(r => r.table), ['email_scan_findings']);
    assert.equal(changes[0].body[0].status, 'new');
  }
});

test('inactive inboxes and skipped runs cannot request credentials or change cursors', async () => {
  const { client, requests } = database();
  const options = { window: windowForTier('pro'), deadline: Date.now() + 100_000 };
  for (const status of ['disconnected', 'needs_reauth', 'expired']) {
    const result = await scanMailbox(client, { ...conn, status }, options);
    assert.equal(result.status, status === 'disconnected' ? 'skipped' : 'needs_reauth');
  }
  assert.equal((await scanMailbox(client, conn, { ...options, deadline: Date.now() })).status, 'skipped');
  assert.deepEqual(requests, []);
});

test('failed IMAP reads preserve the previous cursor and return a safe error', async () => {
  const { client, requests } = database();
  const result = await scanMailbox(client, { ...conn, auth_method: 'imap', provider_type: 'imap' }, {
    window: windowForTier('free'), deadline: Date.now() + 100_000,
  });
  assert.equal(result.status, 'error');
  assert.equal(requests.length, 1);
  assert.ok(requests[0].body[0].last_error);
  assert.ok(!('last_scanned_at' in requests[0].body[0]));
  assert.doesNotMatch(JSON.stringify(result), /fixture|password|credential/i);
});

test('Outlook excludes old mail, honours an incremental cursor and surfaces search errors', async t => {
  let failure = false;
  let ageDays = 91;
  t.mock.method(globalThis, 'fetch', async () => failure
    ? Response.json({ error: 'Private error details' }, { status: 401 })
    : Response.json({ value: [{ id: 'a', receivedDateTime: new Date(Date.now() - ageDays * 86_400_000).toISOString() }] }));
  // Avoid retaining the retry helper's real 20-second timers for mock replies.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  assert.equal((await scanOutlookForOpportunities('fixture')).emailsFound, 0);
  ageDays = 4;
  const result = await scanOutlookForOpportunities('fixture', {
    sinceISO: new Date(Date.now() - 86_400_000).toISOString(),
  });
  assert.equal(result.emailsScanned, 0);
  failure = true;
  const { client, requests } = database();
  const failed = await scanMailbox(client, conn, { window: windowForTier('pro'), deadline: Date.now() + 100_000 });
  assert.equal(failed.status, 'needs_reauth');
  assert.doesNotMatch(JSON.stringify(failed), /Private error/);
  assert.ok(requests.every(r => !('last_scanned_at' in r.body[0])));
});

test('Gmail deduplicates search hits and retries incomplete detail reads from the same cursor', async t => {
  const queries: string[] = [];
  let detailReads = 0;
  let failed = true;
  t.mock.method(globalThis, 'fetch', async (path: string) => {
    const url = new URL(path);
    if (url.pathname.endsWith('/messages')) {
      queries.push(url.searchParams.get('q')!);
      return Response.json({ messages: [{ id: 'a' }, { id: 'b' }] });
    }
    detailReads++;
    if (url.pathname.endsWith('/b') && failed) return Response.json({}, { status: 404 });
    return Response.json({ id: url.pathname.split('/').pop(), payload: { headers: [] } });
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { client, requests } = database();
  const cursor = new Date(Date.now() - 2 * 86_400_000).toISOString();
  const gmail = { ...conn, provider_type: 'gmail', last_full_scanned_at: cursor, last_scanned_at: cursor };
  const options = { window: windowForTier('pro'), deadline: Date.now() + 100_000 };
  const first = await scanMailbox(client, gmail, options);
  assert.equal(first.status, 'partial');
  assert.equal(first.emailsFound, 2);
  assert.equal(first.emailsScanned, 1);
  assert.equal(detailReads, 2);
  const write = requests.find(r => r.method === 'PATCH');
  assert.ok(write);
  assert.ok(!('last_scanned_at' in write.body[0]));
  failed = false;
  const second = await scanMailbox(client, gmail, options);
  assert.equal(second.status, 'scanned');
  assert.equal(second.emailsScanned, 2);
  assert.equal(detailReads, 4);
  assert.ok(queries.every(q => q.includes('after:' + Math.floor(Date.parse(cursor) / 1000))));
  const last = requests.at(-1)!;
  assert.equal(last.method, 'PATCH');
  assert.ok(last.body[0].last_scanned_at);
  assert.ok(!('last_full_scanned_at' in last.body[0]));
  assert.equal(last.body[0].last_error, null);
});

test('IMAP returns partial results when a later batch fails and throws on complete failure', async t => {
  const { ImapFlow } = await import('imapflow');
  const { scanEmailsViaImap } = await import('../src/lib/imap-scanner');
  let released = 0;
  let loggedOut = 0;
  let batch = 0;
  t.mock.method(ImapFlow.prototype, 'connect', async () => {});
  t.mock.method(ImapFlow.prototype, 'logout', async () => { loggedOut++; });
  t.mock.method(ImapFlow.prototype, 'getMailboxLock', async () => ({ release: () => { released++; } }));
  t.mock.method(ImapFlow.prototype, 'search', async () => Array.from({ length: 26 }, (_, i) => i + 1));
  t.mock.method(ImapFlow.prototype, 'fetch', async function* () {
    if (batch++ > 0) throw new Error('Mock fetch failed');
    yield { internalDate: new Date(), uid: 26, envelope: { subject: 'Invoice' } };
  });
  const result = await scanEmailsViaImap('mail.invalid', 993, 'fixture', 'fixture');
  assert.equal(result.partial, true);
  assert.equal(result.emails.length, 1);
  assert.equal(result.emails[0].subject, 'Invoice');
  await assert.rejects(scanEmailsViaImap('mail.invalid', 993, 'fixture', 'fixture'), /Could not read IMAP/);
  assert.equal(released, 2);
  assert.equal(loggedOut, 2);
});
