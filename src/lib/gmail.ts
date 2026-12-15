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
    console.warn(`[gmail] ${failedDetails}/${emailsToScan.length} message fetches failed after retries`);
  }

  const fulfilledEmails = details
    .filter((r): r is PromiseFulfilledResult<EmailData> => r.status === 'fulfilled')
    .map((r) => r.value);

  // Cheap regex pre-filter — drop emails whose subject+snippet don't contain
  // any of the obvious financial keywords. The Gmail queries already filter
  // by sender/subject keyword but this catches stragglers (e.g. unrelated
  // marketing emails from financial brands) before they hit Claude.
  const { isLikelyFinancialEmail, buildCacheKey } = await import('@/lib/email-scan-prefilter');
  const preFiltered = fulfilledEmails.filter((e) =>
    isLikelyFinancialEmail(e.subject, `${e.snippet} ${e.body?.slice(0, 200) || ''}`)
  );
  console.log(`[gmail] Pre-filter: ${fulfilledEmails.length} → ${preFiltered.length} emails after regex screen`);

  // Cache lookup — for any email whose (sender|subject) hash already has a
  // recent classification, skip Claude. We still include cached opportunities
  // in the result. Cache misses go through Claude as normal.
  let cacheHits = 0;
  const cachedOpportunities: Opportunity[] = [];
  let emails = preFiltered;
  if (options?.userId) {
    try {
      const { createClient } = await import('@supabase/supabase-js');
      const cacheAdmin = createClient(
        (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim(),
        (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim()
      );
      const senderOf = (e: EmailData) => (e.from || '').replace(/^.*<([^>]+)>.*$/, '$1');
      const keyed = await Promise.all(
        preFiltered.map(async (e) => ({ email: e, key: await buildCacheKey(senderOf(e), e.subject) }))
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

  // Use Claude Haiku to analyse the emails (cost-efficient for categorisation)
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const { logClaudeCall } = await import('@/lib/claude-rate-limit');
  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

  const SCAN_MODEL = 'claude-haiku-4-5-20251001';
  const allOpportunities: Opportunity[] = [];

  // Group emails by sender for efficient analysis
  const senderMap = new Map<string, { from: string; subjects: string[]; snippets: string[]; dates: string[]; bodies: string[]; emailIds: string[] }>();
  for (const e of emails) {
    const sender = (e.from || '').toLowerCase().replace(/<[^>]+>/, '').trim();
    const key = sender.substring(0, 50);
    if (!senderMap.has(key)) {
      senderMap.set(key, { from: e.from, subjects: [], snippets: [], dates: [], bodies: [], emailIds: [] });
    }
    const group = senderMap.get(key)!;
    group.subjects.push(e.subject);
    group.snippets.push(e.snippet);
    group.dates.push(e.date);
    group.bodies.push((e.body || '').substring(0, 500));
    group.emailIds.push(e.id);
  }

  // Build compact summary grouped by sender — include multiple body excerpts for date/amount extraction
  const senderSummary = Array.from(senderMap.entries())
    .map(([, group], i) => {
      const recentSubjects = group.subjects.slice(0, 8).join(' | ');
      const recentSnippets = group.snippets.slice(0, 3).join('\n  ');
      const recentBodies = group.bodies.slice(0, 3).join('\n  ');
      return `--- Provider ${i + 1} (${group.emailIds.length} emails) ---\nFrom: ${group.from}\nRecent subjects: ${recentSubjects}\nSnippets:\n  ${recentSnippets}\nBody excerpts:\n  ${recentBodies}\nDates: ${group.dates.slice(0, 5).join(', ')}\nEmail ID: ${group.emailIds[0]}`;
    })
    .join('\n\n');

  console.log(`[gmail] Grouped ${emails.length} emails into ${senderMap.size} unique senders. Summary: ${senderSummary.length} chars`);

  // If summary is too long, truncate to fit within token limits
  const truncatedSummary = senderSummary.length > 400000 ? senderSummary.substring(0, 400000) : senderSummary;

  logClaudeCall({
    userId: 'gmail-scan',
    route: '/api/gmail/scan (lib/gmail)',
    model: SCAN_MODEL,
    estimatedInputTokens: Math.round(truncatedSummary.length / 4) + 1000,
    estimatedOutputTokens: 4000,
  });

  try {
    const today = new Date().toISOString().split('T')[0];
    // If everything came from cache, skip the Claude call entirely.
    if (emails.length === 0 && cachedOpportunities.length > 0) {
      console.log('[gmail] All emails served from cache — skipping Claude call');
      allOpportunities.push(...cachedOpportunities);
      return { opportunities: allOpportunities, emailsFound: allMessages.length, emailsScanned: fulfilledEmails.length, cacheHits, partial };
    }
    const message = await anthropic.messages.create({
      model: SCAN_MODEL,
      max_tokens: 8192,
    system: `You are a UK consumer finance analyst scanning a user's inbox. Your job is to find EVERY financial opportunity. Today's date: ${today}.

## PRIORITY DETECTION CATEGORIES (extract dates and amounts wherever possible)

### 1. DEAL EXPIRATIONS & CONTRACT ENDINGS (highest value)
Look for: "contract end", "deal ending", "out of contract", "minimum term ending", "fixed rate ending", "renewal date", "expires", "auto-renew", "your deal", "tariff ending"
- Extract the EXACT END DATE if mentioned (e.g. "your deal ends on 15 March 2026" → contractEndDate: "2026-03-15")
- If already expired or ending within 30 days → confidence: 95, suggestedAction: "switch_deal"
- If ending within 90 days → confidence: 85, suggestedAction: "switch_deal"
- Common patterns: broadband contracts (18/24 month), energy fixed tariffs, mobile contracts, insurance policies

### 2. UPCOMING PAYMENTS & BILLS
Look for: "payment due", "amount due", "will be charged", "direct debit", "next payment", "your bill", "billing date", amounts like "£XX.XX"
- Extract EXACT AMOUNT (e.g. "Your next bill is £45.99" → paymentAmount: 45.99)
- Extract PAYMENT DATE if mentioned (e.g. "due on 1st April" → nextPaymentDate: "2026-04-01")
- Extract FREQUENCY from context (monthly direct debit → "monthly", annual renewal → "yearly")

### 3. PRICE INCREASES (dispute opportunity)
Look for: "price increase", "new prices from", "going up", "increasing by", "tariff change", "April price rise", "CPI", "RPI + 3.9%"
- Extract OLD and NEW amounts if both mentioned (e.g. "from £30 to £34" → previousAmount: 30, paymentAmount: 34)
- Extract INCREASE DATE (e.g. "from 1 April 2026" → priceChangeDate: "2026-04-01")
- These are HIGH VALUE — users can often negotiate or switch. UK Consumer Rights Act 2015 s.62 on unfair terms.

### 4. UNKNOWN SUBSCRIPTIONS (from receipts, renewal and trial messages)
Look for: recurring emails from services that charge (newsletters with premium tiers, apps, cloud storage, gaming, SaaS tools, meal kits, beauty boxes)
- If same sender appears regularly with billing/receipt/payment subjects → likely active subscription
- Extract amount if visible in any email body

### 5. STANDARD DETECTION (as before)
- Streaming/software/fitness subscriptions → review if still needed
- Energy/broadband/mobile from known providers → switching opportunity
- Insurance emails → renewal comparison
- Airline emails → flight delay compensation (UK261, up to £520)
- Bank/lender emails → rate monitoring
- Council/HMRC emails → tax challenge opportunity
- Debt collector emails → dispute citing Consumer Credit Act 1974

## DATA EXTRACTION RULES
- ALWAYS try to extract amounts: look for £ signs, "GBP", numbers near "payment", "bill", "charge", "price", "cost", "fee", "premium"
- ALWAYS try to extract dates: look for DD/MM/YYYY, "1st January", "March 2026", "next month", relative dates
- For relative dates, calculate from today (${today})
- If a subject says "Your March 2026 bill - £45.99" → paymentAmount: 45.99, paymentFrequency: "monthly"
- If body mentions "£9.99/month" → paymentAmount: 9.99, paymentFrequency: "monthly"

## OUTPUT FORMAT
Return a JSON array. Each entry:
{
  "id": "opp_1",
  "emailId": "the_email_id",
  "type": "subscription|utility_bill|renewal|insurance|loan|overcharge|refund_opportunity|flight_delay|debt_dispute|tax_rebate|price_increase|forgotten_subscription|upcoming_payment|deal_expiry|bill|contract|dispute_response|cancellation_confirmation|trial_expiry|insurance_renewal|dd_advance_notice|government",
  "category": "streaming|software|fitness|broadband|mobile|utility|insurance|loan|credit_card|mortgage|council_tax|transport|food|shopping|gambling|other",
  "title": "short actionable title max 80 chars",
  "description": "2-3 sentences: what was found, exact dates/amounts, what user should do, UK consumer rights if relevant",
  "amount": 0,
  "confidence": 70,
  "provider": "Clean Company Name",
  "detected": "${today}",
  "status": "new",
  "suggestedAction": "track|cancel|switch_deal|dispute|claim_refund|claim_compensation|monitor",
  "contractEndDate": "YYYY-MM-DD or null",
  "nextPaymentDate": "YYYY-MM-DD or null",
  "paymentAmount": 45.99,
  "previousAmount": null,
  "priceChangeDate": "YYYY-MM-DD or null",
  "paymentFrequency": "monthly|quarterly|yearly|one-time|null",
  "accountNumber": "reference if found or null",
  "urgency": "immediate|soon|routine",
  "correspondenceType": "acknowledgement|rejection|resolution|escalation|holding_reply|null"
}

urgency values:
- "immediate": deal expired, payment overdue, price increase imminent (within 14 days)
- "soon": contract ending within 90 days, payment due within 30 days
- "routine": ongoing monitoring, subscription review

### 6. BILLS RECEIVED BY EMAIL
Look for: energy bills, broadband bills, water bills, council tax bills, mobile bills, insurance premium notices sent as email notifications.
- Extract AMOUNT DUE, DUE DATE, SUPPLIER, ACCOUNT NUMBER if present
- type: "bill", category: "utility" / "broadband" / "council_tax" / "mobile" / "insurance" as appropriate
- paymentAmount: the amount due, nextPaymentDate: due date
- Note in description if amount seems unusually high vs typical rates (e.g. energy bill > £200 in summer)
- urgency: "immediate" if overdue, "soon" if due within 14 days, "routine" otherwise

### 7. CONTRACTS AND AGREEMENTS
Look for: emails containing contract terms, welcome/activation emails that reference a contract length, T&C acceptance emails, service agreements, "your agreement", "terms and conditions", "contract start date", "minimum term"
- type: "contract"
- Extract: CONTRACT START DATE, CONTRACT END DATE / MINIMUM TERM, MONTHLY COST if mentioned
- contractEndDate: exact end date if found, or calculated from start + term
- suggestedAction: "monitor" (save to vault)
- description: include key terms found (auto-renewal clause, exit fee, notice period)
- Only include if a financial product/service with a binding commitment

### 8. DISPUTE RESPONSES FROM SUPPLIERS
Look for: emails that appear to be a supplier responding to a complaint or query — "regarding your complaint", "in response to your email", "we've reviewed your case", "complaint reference", "case number", "our final response", "deadlock letter", "we apologise for"
- type: "dispute_response"
- Extract: SUPPLIER NAME, complaint type if mentioned, outcome (resolved/rejected/holding/escalation)
- correspondence_type field (add to metadata): one of "acknowledgement", "rejection", "resolution", "escalation", "holding_reply"
- suggestedAction: "dispute" (help draft follow-up response)
- description: summarise what the supplier said and what next step is recommended
- urgency: "soon" if it looks like a final response or rejection (user needs to escalate)

### 9. CANCELLATION CONFIRMATIONS
Look for: "your cancellation has been confirmed", "subscription cancelled", "membership cancelled", "account closed", "we're sorry to see you go", "direct debit removed", "your last payment"
- type: "cancellation_confirmation"
- Extract: PROVIDER, EFFECTIVE DATE, FINAL CHARGE if mentioned
- nextPaymentDate: effective cancellation date (when service ends)
- suggestedAction: "monitor" (keep the cancellation confirmation and check any later invoices)
- description: confirm what was cancelled and effective date

### 10. FREE TRIAL EXPIRY (critical — auto-converts to paid)
Look for: "trial ends", "trial ending", "you'll be charged", "will be charged on", "trial expires", "trial period ends", "after your trial", "subscription begins", "upgrade required"
- Extract the EXACT TRIAL END DATE
- Extract the AMOUNT that will be charged after the trial
- type: "trial_expiry", suggestedAction: "cancel" if expiring within 30 days, urgency: "immediate" if within 7 days
- These are critical — users often forget free trials convert automatically

### 11. INSURANCE RENEWALS
Look for: "renewal notice", "policy renewal", "your premium", "your cover renews", "new premium from [date]", "your insurance is due for renewal"
- Extract OLD premium, NEW premium (if increased), RENEWAL DATE
- Providers: Admiral, Aviva, Direct Line, AXA, Hastings Direct, LV=, NFU, Zurich, Ageas, esure
- type: "insurance_renewal", suggestedAction: "switch_deal"
- UK tip: always compare before auto-renewing — insurers often raise premiums 20-40% at renewal

### 12. DIRECT DEBIT ADVANCE NOTICES (Bacs)
Look for: "advance notice", "direct debit change", "new direct debit instruction", Bacs advance notice
- Extract PAYEE NAME, OLD AMOUNT, NEW AMOUNT, EFFECTIVE DATE
- type: "dd_advance_notice", urgency: "soon" if effective within 30 days
- Users have the right to cancel a DD before the payment date

### 13. ENERGY AND BROADBAND BILLS
Look for: energy/broadband provider bills (Octopus Energy, British Gas, EDF, E.ON, Sky, BT, Virgin Media, etc.)
- Extract CURRENT BILL AMOUNT, DUE DATE, and USAGE DATA if present
- type: "bill", suggestedAction: "switch_deal" if user appears on same tariff for many months
- UK tip: switching energy tariff or provider can save £200-500/year

### 14. HMRC AND GOVERNMENT CORRESPONDENCE
Look for: emails from gov.uk, hmrc.gov.uk, dvla.gov.uk, nhs.uk, student finance, council
- Tax rebate: P800 overpayment letter → type: "tax_rebate", urgency: "immediate"
- Self Assessment deadlines → type: "government", urgency based on deadline proximity
- DVLA renewals → type: "government", suggestedAction: "monitor"
- UK tip: P800 letters mean HMRC calculated an overpayment — user can claim online at gov.uk

## RULES
- ONLY include genuine financial opportunities — subscriptions, bills, recurring payments, overcharges, compensation claims, contracts, dispute responses, cancellation confirmations
- DO NOT include personal emails, charity updates, newsletters, marketing emails, social media notifications, or anything NOT a financial product/service the user pays for or has a dispute with
- DO NOT include emails from: courts, tribunals, law firms, solicitors, barristers, police, charities, political organisations, schools, churches, community groups
- Group by provider: multiple emails from same company = ONE opportunity (use the most recent/relevant email data). Exception: dispute responses — each distinct response gets its own entry.
- Only include items with confidence >= 60. If you are not reasonably confident this is a genuine financial opportunity, exclude it.
- Quality over quantity — it is far better to return 5 accurate results than 30 with false positives. Users lose trust when they see personal/irrelevant items.
- For deal expirations and price increases, ALWAYS include the extracted date even if approximate (e.g. "April 2026" → "2026-04-01")
- Return ONLY the JSON array, no markdown, no explanation.`,
    messages: [{ role: 'user', content: `Analyse these ${senderMap.size} email providers and find every financial opportunity. Extract all dates, amounts, and frequencies you can find:\n\n${truncatedSummary}` }],
  });

  // Log to internal cost ledger (fire-and-forget).
  try {
    const { logAnthropicCall } = await import('@/lib/cost-ledger');
    logAnthropicCall({
      model: SCAN_MODEL,
      inputTokens: message.usage?.input_tokens ?? 0,
      outputTokens: message.usage?.output_tokens ?? 0,
      endpoint: 'lib/gmail.scanEmailsForOpportunities',
      userId: options?.userId ?? null,
      metadata: { senders: senderMap.size },
    });
  } catch { /* never throw from cost-ledger */ }

  const content = message.content[0];
  if (content.type === 'text') {
    let raw = content.text.trim();
    console.log(`[gmail] Claude response: ${raw.length} chars. First 500: ${raw.substring(0, 500)}`);

    // Strip markdown code fences if present
    raw = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');

    // Find JSON array
    const jsonMatch = raw.match(/\[[\s\S]*\]/);
    if (jsonMatch) {
      try {
        const cleaned = jsonMatch[0].replace(/,\s*([}\]])/g, '$1');
        const parsed: Opportunity[] = JSON.parse(cleaned);
        console.log(`[gmail] Found ${parsed.length} opportunities`);
        allOpportunities.push(...parsed.map((o) => ({ ...o, status: 'new' as const })));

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
              const key = await buildCacheKey(senderOf(email), email.subject);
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
      } catch (e) {
        console.error(`[gmail] JSON parse error:`, e);
      }
    } else {
      console.error(`[gmail] No JSON array found. Response: ${raw.substring(0, 300)}`);
    }
  }
  } catch (claudeErr) {
    console.error(`[gmail] Claude API error: ${errorMessage(claudeErr)}`);
  }

  // Merge cached opportunities (already added if early-return path) into final list.
  if (cachedOpportunities.length > 0 && !allOpportunities.some((o) => cachedOpportunities.includes(o))) {
    allOpportunities.push(...cachedOpportunities);
  }

  // ---- £ body-fallback pass ----
  // For high-confidence opportunities where Claude returned no paymentAmount,
  // fetch the full message body and try regex first, then fall back to a
  // cheap targeted Claude call.
  // Optional extra pass; skipped when we are already out of time.
  if (!pastDeadline()) {
    await runPriceFallback(allOpportunities, fulfilledEmails, accessToken, anthropic);
  }

  return { opportunities: allOpportunities, emailsFound: allMessages.length, emailsScanned: fulfilledEmails.length, cacheHits, partial };
}

const PRICEY_CONTEXT_RE = /(total|amount|charged|due|pay|renews|renewal|subscription|premium|bill|invoice|cost|price)/i;

/** Pulls the largest GBP amount in a "price-y" context (within 80 chars). */
export function extractPriceFromBody(body: string): number | null {
  if (!body) return null;
  const re = /£\s?(\d{1,4}(?:[.,]\d{2})?)/g;
  let best: number | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    const start = Math.max(0, m.index - 80);
    const end = Math.min(body.length, m.index + m[0].length + 80);
    const window = body.slice(start, end);
    if (!PRICEY_CONTEXT_RE.test(window)) continue;
    const num = parseFloat(m[1].replace(',', '.'));
    if (!isFinite(num)) continue;
    if (best === null || num > best) best = num;
  }
  return best;
}

async function runPriceFallback(
  opportunities: Opportunity[],
  emails: EmailData[],
  accessToken: string,
  anthropic: import('@anthropic-ai/sdk').default,
): Promise<void> {
  const targets = opportunities.filter(
    (o) => (o.paymentAmount === null || o.paymentAmount === undefined) && (o.confidence ?? 0) >= 70 && o.emailId,
  );
  if (!targets.length) return;

  const emailById = new Map(emails.map((e) => [e.id, e]));

  for (const opp of targets.slice(0, 20)) {
    const cached = emailById.get(opp.emailId!);
    let body = cached?.body || '';

    // The cached body is truncated to 1500 chars. For the fallback, fetch the
    // full message body from Gmail.
    try {
      const res = await fetchWithRetry(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${opp.emailId}?format=full`,
        { headers: { Authorization: `Bearer ${accessToken}` } },
        { label: 'gmail get (price fallback)', retries: 2 },
      );
      if (res.ok) {
        const msg = await res.json();
        const full = extractGmailBodyText(msg.payload || {});
        if (full) body = full.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      }
    } catch {
      // ignore — fall through with whatever body we have
    }

    if (!body) continue;

    const regexHit = extractPriceFromBody(body);
    if (regexHit !== null) {
      opp.paymentAmount = regexHit;
      if (!opp.amount) opp.amount = regexHit;
      continue;
    }

    // Final attempt: ask Claude haiku one targeted question.
    try {
      const resp = await anthropic.messages.create({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 120,
        system: 'You extract recurring subscription prices from UK emails. Return STRICT JSON only.',
        messages: [{
          role: 'user',
          content: `Extract the recurring subscription amount in GBP from this email. Return JSON {amount: number|null, frequency: 'monthly'|'yearly'|'weekly'|null}.\n\nEmail body (first 4000 chars):\n${body.slice(0, 4000)}`,
        }],
      });
      const txt = resp.content?.[0];
      if (txt?.type === 'text') {
        const cleaned = txt.text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
        const match = cleaned.match(/\{[\s\S]*\}/);
        if (match) {
          const parsed = JSON.parse(match[0]);
          if (typeof parsed.amount === 'number') {
            opp.paymentAmount = parsed.amount;
            if (!opp.amount) opp.amount = parsed.amount;
          }
          if (parsed.frequency && !opp.paymentFrequency) {
            opp.paymentFrequency = parsed.frequency;
          }
        }
      }
    } catch (err) {
      console.warn('[gmail] body-fallback haiku failed:', errorMessage(err, '') || err);
    }
  }
}
