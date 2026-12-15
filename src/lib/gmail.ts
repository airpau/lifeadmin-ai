import { classify } from '@/lib/email/classify';
import { errorMessage } from '@/lib/error-message';
import { OAuthRefreshError } from '@/lib/email/oauth-refresh-error';
import { fetchWithRetry, mapWithConcurrency } from '@/lib/email/fetch-retry';
import { extractGmailBodyText } from '@/lib/email/body-text';

const GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/userinfo.email',
].join(' ');

// GOOGLE_REDIRECT_URI takes precedence — set this in Vercel when domain changes.
// Fallback: NEXT_PUBLIC_APP_URL (embedded at build time).
// Both must match an authorised redirect URI in Google Cloud Console.
function getRedirectUri(): string {
  return (
    process.env.GOOGLE_REDIRECT_URI ||
    `${process.env.NEXT_PUBLIC_APP_URL}/api/auth/callback/google`
  );
}

export function getGoogleAuthUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!,
    redirect_uri: getRedirectUri(),
    response_type: 'code',
    scope: GMAIL_SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

export async function exchangeCodeForTokens(code: string): Promise<{
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  email: string;
}> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: getRedirectUri(),
      grant_type: 'authorization_code',
    }),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Token exchange failed: ${err}`);
  }

  const tokens = await res.json();

  // Get user's Gmail address
  const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  const userInfo = await userRes.json();

  return {
    access_token: tokens.access_token,
    refresh_token: tokens.refresh_token,
    expires_in: tokens.expires_in,
    email: userInfo.email,
  };
}

export async function refreshAccessToken(refreshToken: string): Promise<{
  access_token: string;
  expires_in: number;
}> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      refresh_token: refreshToken,
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      grant_type: 'refresh_token',
    }),
  });

  if (!res.ok) {
    let body: Record<string, string> = {};
    try { body = await res.json(); } catch { /* ignore */ }
    // access_denied / invalid_grant = token revoked or app was unverified
    const code = body.error ?? '';
    if (code === 'invalid_grant' || code === 'access_denied') {
      throw new OAuthRefreshError('Gmail access revoked — please reconnect Gmail in the Scanner settings. This can happen if our app verification recently changed.', res.status, code);
    }
    throw new OAuthRefreshError(`Failed to refresh Gmail token (${res.status}): ${body.error_description ?? body.error ?? 'unknown error'}`, res.status, code);
  }
  return res.json();
}

interface GmailMessage {
  id: string;
  threadId: string;
}

interface EmailData {
  id: string;
  subject: string;
  from: string;
  date: string;
  snippet: string;
  body: string;
}

async function fetchEmailList(accessToken: string, query: string, maxResults = 100, deadlineAt?: number): Promise<GmailMessage[]> {
  const allMessages: GmailMessage[] = [];
  let pageToken: string | undefined;

  // Paginate through results to get up to maxResults (stopping early at
  // the caller's deadline with whatever pages we already have).
  while (allMessages.length < maxResults) {
    if (deadlineAt !== undefined && Date.now() >= deadlineAt) break;
    const params = new URLSearchParams({
      q: query,
      maxResults: String(Math.min(100, maxResults - allMessages.length)),
    });
    if (pageToken) params.set('pageToken', pageToken);

    const res = await fetchWithRetry(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages?${params}`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
      { label: 'gmail list', deadlineAt },
    );
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        throw new Error(`Gmail access denied (${res.status}) — token may be expired or revoked. Please reconnect Gmail.`);
      }
      throw new Error(`Failed to fetch email list (${res.status})`);
    }
    const data = await res.json();

    if (data.messages) allMessages.push(...data.messages);
    pageToken = data.nextPageToken;
    if (!pageToken) break;
  }

  return allMessages.slice(0, maxResults);
}

async function fetchEmailDetail(accessToken: string, messageId: string, deadlineAt?: number): Promise<EmailData> {
  const res = await fetchWithRetry(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${messageId}?format=full`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
    { label: 'gmail get', deadlineAt },
  );
  if (!res.ok) throw new Error(`Failed to fetch message ${messageId} (${res.status})`);
  const msg = await res.json();

  const headers: { name: string; value: string }[] = msg.payload?.headers || [];
  const get = (name: string) => headers.find(h => h.name.toLowerCase() === name.toLowerCase())?.value || '';

  // Walk the whole MIME tree: text/plain if present, otherwise text/html
  // converted to readable text. HTML-only bills used to come back empty.
  const body = extractGmailBodyText(msg.payload);

  return {
    id: msg.id,
    subject: get('Subject'),
    from: get('From'),
    date: get('Date'),
    snippet: msg.snippet || '',
    // Extract useful content — strip HTML, keep up to 1500 chars for better date/amount extraction
    body: body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1500),
  };
}

export interface Opportunity {
  verifiedCharge?: boolean;
  id: string;
  emailId: string;
  correspondenceType?: string | null;
  type: 'subscription' | 'utility_bill' | 'renewal' | 'insurance' | 'loan' | 'overcharge' | 'refund_opportunity' | 'flight_delay' | 'debt_dispute' | 'tax_rebate' | 'price_increase' | 'forgotten_subscription' | 'upcoming_payment' | 'deal_expiry' | 'credit_card' | 'bill' | 'contract' | 'dispute_response' | 'cancellation_confirmation' | 'trial_expiry' | 'insurance_renewal' | 'dd_advance_notice' | 'government';
  category: 'streaming' | 'software' | 'fitness' | 'broadband' | 'mobile' | 'utility' | 'insurance' | 'loan' | 'credit_card' | 'mortgage' | 'council_tax' | 'transport' | 'food' | 'shopping' | 'gambling' | 'other';
  title: string;
  description: string;
  amount: number;
  confidence: number;
  provider: string;
  detected: string;
  status: 'new';
  suggestedAction: 'track' | 'cancel' | 'switch_deal' | 'dispute' | 'claim_refund' | 'claim_compensation' | 'monitor';
  contractEndDate: string | null;
  nextPaymentDate: string | null;
  paymentAmount: number | null;
  previousAmount: number | null;
  priceChangeDate: string | null;
  paymentFrequency: 'monthly' | 'quarterly' | 'yearly' | 'one-time' | null;
  accountNumber: string | null;
  urgency: 'immediate' | 'soon' | 'routine';
}

/**
 * Replace the recency portion of a Gmail query with a different clause.
 * Used to switch between full scans (`newer_than:730d`) and incremental
 * scans (`after:<unix-timestamp>`).
 */
function withRecency(query: string, clause: string): string {
  return query.replace(/newer_than:\d+d/g, clause);
}

// Multiple focused queries run in parallel for comprehensive scanning.
// Query A: subject/keyword based (catches billing emails from any provider)
const SCAN_QUERY_SUBJECT =
  'subject:(bill OR invoice OR statement OR renewal OR "price increase" OR "price change" OR overdue OR "direct debit" OR subscription OR "payment failed" OR "payment due" OR "payment received" OR charge OR receipt OR "notice of" OR "important update" OR "your account" OR "action required" OR "outstanding balance" OR refund OR overcharge OR "final notice" OR "increased" OR "tariff" OR "your plan" OR "your membership" OR "annual review" OR "policy renewal" OR "mortgage" OR "loan" OR "credit card" OR "minimum payment" OR "balance" OR "interest rate" OR "fixed rate" OR "contract end" OR "leaving" OR "switching" OR "cancellation" OR "cancelled" OR "flight" OR "booking confirmation" OR "delay" OR "compensation" OR "council tax") newer_than:730d';

// Query B: sender-based — energy, telecoms, streaming
const SCAN_QUERY_SENDERS_1 = [
  'from:(britishgas OR edfenergy OR octopusenergy OR eon OR npower OR shell OR bulb OR sse OR scottishpower OR utilita OR ovo OR ecotricity OR "good energy" OR greenstar)',
  'from:(sky OR virginmedia OR bt OR talktalk OR vodafone OR o2 OR three OR ee OR plusnet OR smarty OR giffgaff OR lebara OR idmobile OR tesco OR "community fibre" OR hyperoptic OR zen)',
  'from:(netflix OR spotify OR amazon OR disney OR apple OR adobe OR microsoft OR google OR dropbox OR youtube OR dazn OR "now tv" OR paramount OR crunchyroll OR audible)',
].join(' OR ') + ' newer_than:730d';

// Query C: sender-based — finance, insurance, government
const SCAN_QUERY_SENDERS_2 = [
  'from:(barclays OR lloyds OR hsbc OR natwest OR monzo OR starling OR revolut OR halifax OR santander OR tsb OR nationwide OR "first direct" OR metro OR chase OR klarna OR clearpay)',
  'from:(council OR gov.uk OR hmrc OR dvla OR nhs OR "valuation office")',
  'from:(admiral OR aviva OR directline OR comparethemarket OR gocompare OR confused OR moneysupermarket OR "legal and general" OR zurich OR axa OR "many pets" OR "pet plan" OR hastings)',
  'from:(mortgage OR "halifax mortgage" OR "nationwide mortgage" OR skipton OR lendinvest OR "accord mortgages")',
].join(' OR ') + ' newer_than:730d';

// Query D: sender-based — fitness, food, software, transport
const SCAN_QUERY_SENDERS_3 = [
  'from:(puregym OR "david lloyd" OR "the gym" OR nuffield OR "anytime fitness" OR whoop OR peloton OR strava OR fitbit)',
  'from:(deliveroo OR "just eat" OR ubereats OR gousto OR "hello fresh" OR "mindful chef")',
  'from:(experian OR equifax OR "credit karma" OR openai OR anthropic OR github OR notion OR slack OR zoom OR canva OR figma)',
  'from:(trainline OR tfl OR "national rail" OR uber OR bolt OR "parking eye" OR aa OR rac)',
  'from:(ryanair OR easyjet OR "british airways" OR jet2 OR wizz OR tui OR booking OR airbnb)',
].join(' OR ') + ' newer_than:730d';

// Query E: deal expirations, contract endings, renewal notices (HIGH PRIORITY)
const SCAN_QUERY_EXPIRATIONS =
  'subject:("contract end" OR "deal ending" OR "deal expires" OR "coming to an end" OR "out of contract" OR "minimum term" OR "fixed term" OR "renewal date" OR "auto-renew" OR "will renew" OR "renewing soon" OR "expires on" OR "expiring" OR "end date" OR "notice period" OR "30 days notice" OR "your tariff" OR "switching" OR "leaving us" OR "final month" OR "last chance") newer_than:365d';

// Query F: upcoming payments and payment reminders
const SCAN_QUERY_PAYMENTS =
  'subject:("payment due" OR "payment reminder" OR "upcoming payment" OR "next payment" OR "direct debit" OR "amount due" OR "will be charged" OR "will be debited" OR "scheduled payment" OR "payment date" OR "billing date" OR "your bill is ready" OR "new bill" OR "monthly bill" OR "quarterly bill" OR "annual payment") newer_than:180d';

// Query G: price increases and tariff changes
const SCAN_QUERY_PRICE_CHANGES =
  'subject:("price increase" OR "price change" OR "new prices" OR "price update" OR "tariff change" OR "rate increase" OR "going up" OR "increasing" OR "new rate" OR "updated price" OR "cost increase" OR "premium increase" OR "fee increase" OR "charges changing" OR "April price" OR "annual increase" OR "CPI" OR "RPI" OR "inflation") newer_than:365d';

// Query H: bills received as email notifications (energy, broadband, council tax, water)
const SCAN_QUERY_BILLS =
  '(subject:("your bill" OR "bill is ready" OR "new bill" OR "your statement" OR "account statement" OR "monthly bill" OR "quarterly bill" OR "annual bill" OR "council tax bill" OR "water bill" OR "your invoice" OR "invoice enclosed" OR "payment notice" OR "amount due" OR "balance due" OR "overdue notice" OR "final demand") OR from:(gov.uk OR counciltax OR "thames water" OR "anglian water" OR "severn trent" OR "yorkshire water" OR "united utilities" OR "wessex water" OR "southern water" OR "north west water" OR "council" OR "billing")) newer_than:365d';

// Query I: dispute responses — emails from suppliers acknowledging or responding to complaints
const SCAN_QUERY_DISPUTE_RESPONSES =
  'subject:("your complaint" OR "your query" OR "your concern" OR "regarding your complaint" OR "in response to" OR "we have reviewed" OR "we\'ve reviewed" OR "we are looking into" OR "we\'re looking into" OR "your case" OR "your issue" OR "complaint reference" OR "case number" OR "your feedback" OR "resolution" OR "we apologise" OR "we apologize" OR "deadlock letter" OR "final response" OR "ombudsman") newer_than:180d';

// Query J: cancellation confirmations
const SCAN_QUERY_CANCELLATIONS =
  'subject:("cancellation confirmed" OR "cancelled successfully" OR "subscription cancelled" OR "membership cancelled" OR "account closed" OR "account cancelled" OR "your cancellation" OR "we\'ve cancelled" OR "we have cancelled" OR "service ended" OR "direct debit cancelled" OR "direct debit removed" OR "last payment" OR "sad to see you go" OR "you\'ve left" OR "you have left") newer_than:365d';

// Query K: free trial expiry detection (highest priority — auto-converts to paid)
const SCAN_QUERY_TRIALS =
  'subject:("trial ends" OR "trial ending" OR "trial expires" OR "free trial" OR "you\'ll be charged" OR "will be charged on" OR "trial period ends" OR "after your trial" OR "subscription begins" OR "your trial" OR "upgrade required" OR "premium starts") newer_than:90d';

// Query L: insurance renewal notices
const SCAN_QUERY_INSURANCE_RENEWALS =
  '(subject:("renewal notice" OR "policy renewal" OR "your renewal" OR "cover renewal" OR "new premium" OR "renews on" OR "your policy is due") OR (subject:(insurance OR premium) from:(admiral aviva directline axa hastings esure zurich ageas nfu lv swiftcover))) newer_than:365d';

// Query M: direct debit advance notices (Bacs)
const SCAN_QUERY_DD_NOTICES =
  'subject:("advance notice" OR "direct debit" OR "DD advance" OR "payment change" OR "new direct debit" OR "direct debit instruction" OR "mandate received") newer_than:180d';

// Query N: energy and broadband bills from UK providers
const SCAN_QUERY_ENERGY_BROADBAND =
  'from:(octopusenergy britishgas edfenergy eonnext scottishpower sse ovoenergy utilita goodenergy ecotricity sky.com virginmedia bt.com talktalk plusnet hyperoptic zen.co.uk) newer_than:365d';

// Query O: HMRC and government correspondence
const SCAN_QUERY_GOVERNMENT =
  '(from:(hmrc.gov.uk gov.uk dvla.gov.uk nhs.uk dwp.gov.uk studentfinance pension) OR subject:("self assessment" OR "tax return" OR "tax code" OR "P60" OR "P45" OR "P800" OR "council tax" OR "MOT reminder" OR "vehicle tax" OR "HMRC" OR "DVLA" OR "student loan" OR "national insurance" OR "tax rebate" OR "overpayment")) newer_than:730d';

export async function scanEmailsForOpportunities(
  accessToken: string,
  options?: {
    /** If provided, scan only emails newer than this date (incremental scan). */
    sinceISO?: string | null;
    /** User ID — used for the email_scan_cache + cost-ledger attribution. */
    userId?: string | null;
    /**
     * Tier lookback cap in days (PLAN_LIMITS[tier].emailScanDays).
     *
     * 90 on every tier since 2026-08-21. The default below is now 90
     * rather than 730: a caller that forgets to pass this should get
     * the cheap window, not the expensive one. Failing open on cost is
     * how an unbounded bill happens quietly.
     */
    lookbackDays?: number;
    /**
     * Epoch ms after which no new Gmail request is started. The scan then
     * classifies what it already fetched and returns partial: true, so
     * the route can save findings without moving the mailbox's cursor.
     */
    fetchDeadlineAt?: number;
    onClassify?: () => Promise<void>;
  }
): Promise<{ opportunities: Opportunity[]; emailsFound: number; emailsScanned: number; cacheHits?: number; partial?: boolean }> {
  const deadlineAt = options?.fetchDeadlineAt;
  const pastDeadline = () => deadlineAt !== undefined && Date.now() >= deadlineAt;
  let partial = false;
  // Build the recency clause once. Depth is the single largest AI cost
  // in the product, so this is the enforcement point for the Gmail path:
  // every one of the 15 parallel queries below is rewritten through
  // withRecency() with this one clause. The `newer_than:730d` still
  // written into those query literals is overwritten here and never
  // reaches Gmail.
  //
  // When sinceISO is supplied (incremental scan) we narrow further, but
  // never wider than the cap — a dormant account with a stale
  // last_scanned_at must not silently re-open a deeper sweep.
  const lookbackDays = Math.max(1, options?.lookbackDays ?? 90);
  const windowFloorMs = Date.now() - lookbackDays * 24 * 60 * 60 * 1000;
  const cursorMs = options?.sinceISO ? new Date(options.sinceISO).getTime() : NaN;
  const sinceClause = Number.isFinite(cursorMs)
    ? `after:${Math.floor(Math.max(cursorMs, windowFloorMs) / 1000)}`
    : `newer_than:${lookbackDays}d`;
  // Run the queries with limited concurrency. Firing all 15 at once
  // (each paginating) is what produced bursts of 429s from Gmail; three
  // in flight plus fetchWithRetry backoff keeps us inside the per-user
  // quota without making the scan noticeably slower.
  const listJobs: Array<[string, number]> = [
    [SCAN_QUERY_SUBJECT, 250],
    [SCAN_QUERY_SENDERS_1, 250],
    [SCAN_QUERY_SENDERS_2, 250],
    [SCAN_QUERY_SENDERS_3, 250],
    [SCAN_QUERY_EXPIRATIONS, 100],
    [SCAN_QUERY_PAYMENTS, 100],
    [SCAN_QUERY_PRICE_CHANGES, 100],
    [SCAN_QUERY_BILLS, 100],
    [SCAN_QUERY_DISPUTE_RESPONSES, 50],
    [SCAN_QUERY_CANCELLATIONS, 50],
    [SCAN_QUERY_TRIALS, 100],
    [SCAN_QUERY_INSURANCE_RENEWALS, 100],
    [SCAN_QUERY_DD_NOTICES, 100],
    [SCAN_QUERY_ENERGY_BROADBAND, 150],
    [SCAN_QUERY_GOVERNMENT, 100],
  ];
  const [
    subjectMessages, senderMessages1, senderMessages2, senderMessages3,
    expirationMessages, paymentMessages, priceChangeMessages,
    billMessages, disputeResponseMessages, cancellationMessages,
    trialMessages, insuranceRenewalMessages, ddMessages,
    energyBroadbandMessages, governmentMessages,
  ] = await mapWithConcurrency(listJobs, 3, async ([query, max]) => {
    if (pastDeadline()) {
      partial = true;
      return [] as GmailMessage[];
    }
    return fetchEmailList(accessToken, withRecency(query, sinceClause), max, deadlineAt);
  });
  if (pastDeadline()) partial = true;

  const seen = new Set<string>();
  const allMessages = [
    ...subjectMessages, ...senderMessages1, ...senderMessages2, ...senderMessages3,
    ...expirationMessages, ...paymentMessages, ...priceChangeMessages,
    ...billMessages, ...disputeResponseMessages, ...cancellationMessages,
    ...trialMessages, ...insuranceRenewalMessages, ...ddMessages,
    ...energyBroadbandMessages, ...governmentMessages,
  ].filter((m) => {
    if (seen.has(m.id)) return false;
    seen.add(m.id);
    return true;
  });

  if (!allMessages.length) return { opportunities: [], emailsFound: 0, emailsScanned: 0, partial };

  // Fetch message details with at most 8 requests in flight (previously
  // bursts of 25), each retried on 429/5xx. Failures are still settled
  // rather than thrown, but are now counted and logged instead of being
  // dropped silently.
  const emailsToScan = allMessages.slice(0, 200);
  const details: PromiseSettledResult<EmailData>[] = await mapWithConcurrency(
    emailsToScan,
    8,
    async (m): Promise<PromiseSettledResult<EmailData>> => {
      // Out of time: stop starting new fetches; classify what we have.
      if (pastDeadline()) {
        partial = true;
        return { status: 'rejected', reason: new Error('deadline') };
      }
      try {
        return { status: 'fulfilled', value: await fetchEmailDetail(accessToken, m.id, deadlineAt) };
      } catch (reason) {
        return { status: 'rejected', reason };
      }
    },
  );
  const failedDetails = details.filter((d) => d.status === 'rejected').length;
  if (failedDetails > 0) {
    partial = true;
    console.warn(`[gmail] ${failedDetails}/${emailsToScan.length} message fetches failed after retries`);
  }

  const fulfilledEmails = details
    .filter((r): r is PromiseFulfilledResult<EmailData> => r.status === 'fulfilled')
    .map((r) => r.value);

  if (failedDetails && !fulfilledEmails.length) throw new Error('Could not read Gmail messages.');

  // Cheap regex pre-filter — drop emails whose subject+snippet don't contain
  // any of the obvious financial keywords. The Gmail queries already filter
  // by sender/subject keyword but this catches stragglers (e.g. unrelated
  // marketing emails from financial brands) before they hit Claude.
  const { isLikelyFinancialEmail, buildCacheKey } = await import('@/lib/email-scan-prefilter');
  const preFiltered = fulfilledEmails.filter((e) =>
    isLikelyFinancialEmail(e.subject, e.snippet + ' ' + e.body.slice(0, 200))
    || /\b(receipt|trial|renews?|cancellation|cancelled|refund|complaint|deadlock|final response|price change|tariff|contract|expires?)\b/i.test(e.subject)
  );
  console.log(`[gmail] Pre-filter: ${fulfilledEmails.length} → ${preFiltered.length} emails after regex screen`);

  // Include message identity: monthly receipts often have identical subjects
  // but new prices and due dates. For a message that already has a
  // recent classification, skip Claude. We still include cached opportunities
  // in the result. Cache misses go through Claude as normal.
  let cacheHits = 0;
  const cachedOpportunities: Opportunity[] = [];
  let emails = preFiltered;
  if (options?.userId && preFiltered.length) {
    try {
      const { createClient } = await import('@supabase/supabase-js');
      const cacheAdmin = createClient(
        (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim(),
        (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim()
      );
      const senderOf = (e: EmailData) => (e.from || '').replace(/^.*<([^>]+)>.*$/, '$1');
      const keyed = await Promise.all(
        preFiltered.map(async (e) => ({ email: e, key: await buildCacheKey(senderOf(e), e.subject + '|' + e.id) }))
      );
      const allKeys = keyed.map((k) => k.key);
      if (allKeys.length > 0) {
        const { data: cacheRows } = await cacheAdmin
          .from('email_scan_cache')
          .select('cache_key, classification')
          .eq('user_id', options.userId)
          .in('cache_key', allKeys)
          .gt('expires_at', new Date().toISOString());
        const hitMap = new Map<string, Opportunity | { type: 'not_subscription' }>(
          (cacheRows || []).map(r => [r.cache_key, r.classification])
        );
        const remaining: EmailData[] = [];
        for (const { email, key } of keyed) {
          const hit = hitMap.get(key);
          if (hit && hit.type && hit.type !== 'not_subscription') {
            cacheHits++;
            cachedOpportunities.push({ ...hit, emailId: email.id, status: 'new' });
          } else if (hit) {
            cacheHits++;
            // not_subscription cache hit — drop entirely, don't re-classify
          } else {
            remaining.push(email);
          }
        }
        emails = remaining;
        console.log(`[gmail] Cache: ${cacheHits} hits, ${remaining.length} need classification`);
      }
    } catch (cacheErr) {
      console.warn('[gmail] cache lookup failed:', errorMessage(cacheErr, '') || cacheErr);
    }
  }

  if (!emails.length) {
    return { opportunities: cachedOpportunities, emailsFound: allMessages.length, emailsScanned: fulfilledEmails.length, cacheHits, partial };
  }

  const parsed = await classify(emails, 'gmail', options);

  // Persist classifications to email_scan_cache so re-scans skip Claude.
  // Don't cache `not_subscription` (cheap to re-derive) — but Claude only
  // returns positive opportunities, so every entry here is positive.
  if (options?.userId && parsed.length > 0) {
    try {
      const { createClient } = await import('@supabase/supabase-js');
      const cacheAdmin = createClient(
        (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim(),
        (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim()
      );
      const senderOf = (e: EmailData) => (e.from || '').replace(/^.*<([^>]+)>.*$/, '$1');
      const emailIdToEmail = new Map(emails.map((e) => [e.id, e]));
      const rows: { user_id: string; cache_key: string; classification: Opportunity }[] = [];
      for (const opp of parsed) {
        const email = emailIdToEmail.get(opp.emailId);
        if (!email) continue;
        const key = await buildCacheKey(senderOf(email), email.subject + '|' + email.id);
        rows.push({
          user_id: options.userId,
          cache_key: key,
          classification: opp,
        });
      }
      if (rows.length > 0) {
        await cacheAdmin.from('email_scan_cache').insert(rows);
      }
    } catch (writeErr) {
      console.warn('[gmail] cache write failed:', errorMessage(writeErr, '') || writeErr);
    }
  }
  return {
    opportunities: [...parsed, ...cachedOpportunities], emailsFound: allMessages.length,
    emailsScanned: fulfilledEmails.length, cacheHits, partial,
  };
}
