import { classify } from '@/lib/email/classify';
import { OAuthRefreshError } from '@/lib/email/oauth-refresh-error';
import { fetchWithRetry, mapWithConcurrency } from '@/lib/email/fetch-retry';
import { graphBodyToText } from '@/lib/email/body-text';

const OUTLOOK_SCOPES = [
  'openid',
  'profile',
  'email',
  'offline_access',
  'https://graph.microsoft.com/Mail.Read',
  'https://graph.microsoft.com/User.Read',
].join(' ');

const REDIRECT_URI = 'https://paybacker.co.uk/api/auth/callback/microsoft';
const TENANT = 'common'; // supports personal + work accounts

export function getMicrosoftAuthUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: process.env.MICROSOFT_CLIENT_ID!,
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    scope: OUTLOOK_SCOPES,
    response_mode: 'query',
    state,
  });
  return `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/authorize?${params}`;
}

export async function exchangeMicrosoftCode(code: string): Promise<{
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  email: string;
}> {
  const res = await fetch(
    `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: process.env.MICROSOFT_CLIENT_ID!,
        client_secret: process.env.MICROSOFT_CLIENT_SECRET!,
        redirect_uri: REDIRECT_URI,
        grant_type: 'authorization_code',
      }),
    }
  );
  if (!res.ok) throw new Error(`Microsoft token exchange failed: ${await res.text()}`);
  const tokens = await res.json();

  // Get user's email address
  const meRes = await fetch('https://graph.microsoft.com/v1.0/me', {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  const me = await meRes.json();

  return {
    access_token: tokens.access_token,
    refresh_token: tokens.refresh_token,
    expires_in: tokens.expires_in,
    email: me.mail || me.userPrincipalName,
  };
}

export async function refreshMicrosoftToken(refreshToken: string): Promise<{
  access_token: string;
  refresh_token?: string;
  expires_in: number;
}> {
  const res = await fetch(
    `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        refresh_token: refreshToken,
        client_id: process.env.MICROSOFT_CLIENT_ID!,
        client_secret: process.env.MICROSOFT_CLIENT_SECRET!,
        grant_type: 'refresh_token',
        scope: OUTLOOK_SCOPES,
      }),
    }
  );
  if (!res.ok) {
    // Same message as before for existing callers; the status and OAuth
    // error code let new callers decide whether a reconnect is needed.
    let code = '';
    try {
      const body = await res.json();
      code = typeof body?.error === 'string' ? body.error : '';
    } catch { /* ignore */ }
    throw new OAuthRefreshError('Failed to refresh Microsoft token', res.status, code);
  }
  return res.json();
}

// ---------- Opportunity type (shared with Gmail) ----------
export interface Opportunity {
  verifiedCharge?: boolean;
  id: string;
  emailId: string;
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

// ---------- Microsoft Graph helpers ----------
interface GraphMessage {
  id: string;
  subject: string;
  from: { emailAddress: { name: string; address: string } };
  receivedDateTime: string;
  bodyPreview: string;
  body: { content: string; contentType: string };
}

interface EmailData {
  id: string;
  subject: string;
  from: string;
  date: string;
  snippet: string;
  body: string;
}

/**
 * Fetch messages from Microsoft Graph using $search (KQL).
 * Graph $search requires ConsistencyLevel: eventual header.
 * Returns up to `maxResults` messages, following @odata.nextLink pagination.
 */
async function fetchMessagesBySearch(
  accessToken: string,
  kqlQuery: string,
  maxResults = 100,
  deadlineAt?: number,
): Promise<GraphMessage[]> {
  const allMessages: GraphMessage[] = [];
  let url: string | null =
    `https://graph.microsoft.com/v1.0/me/messages?` +
    new URLSearchParams({
      $search: `"${kqlQuery}"`,
      $select: 'id,subject,from,receivedDateTime,bodyPreview,body',
      $top: String(Math.min(50, maxResults)),
      $count: 'true',
    }).toString();

  while (url && allMessages.length < maxResults) {
    // Stop paginating at the caller's deadline; keep what we have.
    if (deadlineAt !== undefined && Date.now() >= deadlineAt) break;
    const res: Response = await fetchWithRetry(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ConsistencyLevel: 'eventual',
      },
    }, { label: 'graph search', deadlineAt });
    if (!res.ok) {
      throw new Error(`Microsoft mailbox search failed (${res.status}).`);
    }
    const data: { value?: GraphMessage[]; '@odata.nextLink'?: string } = await res.json();
    const msgs: GraphMessage[] = data.value || [];
    allMessages.push(...msgs);
    url = data['@odata.nextLink'] || null;
  }

  return allMessages.slice(0, maxResults);
}

/** Extract plain text body from a Graph message, stripping HTML. */
function extractBody(msg: GraphMessage): string {
  // Shared converter: drops head/style/script, decodes named and numeric
  // entities (the old version deleted numeric ones such as &#163; for £),
  // then normalise whitespace and keep up to 1500 chars as before.
  return graphBodyToText(msg.body)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1500);
}

/** Convert a GraphMessage to our normalised EmailData. */
function toEmailData(msg: GraphMessage): EmailData {
  return {
    id: msg.id,
    subject: msg.subject || '',
    from: msg.from?.emailAddress?.address || msg.from?.emailAddress?.name || '',
    date: msg.receivedDateTime || '',
    snippet: msg.bodyPreview || '',
    body: extractBody(msg),
  };
}

// ---------- Search queries (mirrors Gmail's 7 parallel queries) ----------

// Query A: subject/keyword based — catches billing emails from any provider
const KQL_SUBJECT =
  'subject:bill OR subject:invoice OR subject:statement OR subject:renewal OR subject:"price increase" OR subject:"price change" OR subject:overdue OR subject:"direct debit" OR subject:subscription OR subject:"payment failed" OR subject:"payment due" OR subject:charge OR subject:receipt OR subject:"action required" OR subject:refund OR subject:overcharge OR subject:"final notice" OR subject:tariff OR subject:"your plan" OR subject:mortgage OR subject:"credit card" OR subject:"contract end" OR subject:cancellation OR subject:compensation OR subject:"council tax"';

// Query B: sender-based — energy, telecoms, streaming (KQL from: syntax)
const KQL_SENDERS_1 =
  'from:britishgas OR from:edfenergy OR from:octopusenergy OR from:eon OR from:npower OR from:sse OR from:scottishpower OR from:ovo OR from:sky OR from:virginmedia OR from:bt OR from:talktalk OR from:vodafone OR from:o2 OR from:three OR from:ee OR from:plusnet OR from:giffgaff OR from:netflix OR from:spotify OR from:amazon OR from:disney OR from:apple OR from:adobe OR from:microsoft OR from:google OR from:dropbox OR from:youtube OR from:dazn';

// Query C: sender-based — finance, insurance, government
const KQL_SENDERS_2 =
  'from:barclays OR from:lloyds OR from:hsbc OR from:natwest OR from:monzo OR from:starling OR from:revolut OR from:halifax OR from:santander OR from:tsb OR from:nationwide OR from:chase OR from:klarna OR from:council OR from:hmrc OR from:dvla OR from:nhs OR from:admiral OR from:aviva OR from:directline OR from:comparethemarket OR from:moneysupermarket';

// Query D: sender-based — fitness, food, software, transport, airlines
const KQL_SENDERS_3 =
  'from:puregym OR from:davidlloyd OR from:nuffield OR from:deliveroo OR from:ubereats OR from:gousto OR from:hellofresh OR from:experian OR from:equifax OR from:openai OR from:anthropic OR from:github OR from:notion OR from:slack OR from:zoom OR from:trainline OR from:uber OR from:ryanair OR from:easyjet OR from:jet2 OR from:wizz OR from:tui OR from:booking OR from:airbnb';

// Query E: deal expirations, contract endings (HIGH PRIORITY)
const KQL_EXPIRATIONS =
  'subject:"contract end" OR subject:"deal ending" OR subject:"deal expires" OR subject:"out of contract" OR subject:"minimum term" OR subject:"fixed term" OR subject:"renewal date" OR subject:"auto-renew" OR subject:"will renew" OR subject:"renewing soon" OR subject:"expires on" OR subject:"end date" OR subject:"notice period" OR subject:"switching" OR subject:"leaving us"';

// Query F: upcoming payments and payment reminders
const KQL_PAYMENTS =
  'subject:"payment due" OR subject:"payment reminder" OR subject:"upcoming payment" OR subject:"next payment" OR subject:"direct debit" OR subject:"amount due" OR subject:"will be charged" OR subject:"scheduled payment" OR subject:"your bill is ready" OR subject:"new bill" OR subject:"monthly bill"';

// Query G: price increases and tariff changes
const KQL_PRICE_CHANGES =
  'subject:"price increase" OR subject:"price change" OR subject:"new prices" OR subject:"tariff change" OR subject:"rate increase" OR subject:"going up" OR subject:"increasing" OR subject:"new rate" OR subject:"cost increase" OR subject:"premium increase" OR subject:"annual increase" OR subject:CPI OR subject:RPI';

// Query H: free trial expiry (highest priority — auto-converts to paid)
const KQL_TRIALS =
  'subject:"trial ends" OR subject:"trial ending" OR subject:"trial expires" OR subject:"free trial" OR subject:"will be charged" OR subject:"upgrade to continue" OR subject:"after your trial" OR subject:"your trial"';

// Query I: insurance renewal notices
const KQL_INSURANCE =
  'subject:"renewal notice" OR subject:"policy renewal" OR subject:"your renewal" OR subject:"cover renewal" OR subject:"new premium" OR subject:"renews on" OR subject:"insurance renewal"';

// Query J: direct debit advance notices
const KQL_DD =
  'subject:"advance notice" OR subject:"direct debit" OR subject:"payment change" OR subject:"new direct debit" OR subject:"direct debit instruction"';

// Query K: HMRC and government correspondence
const KQL_GOVERNMENT =
  'from:hmrc.gov.uk OR from:gov.uk OR from:dvla.gov.uk OR from:nhs.uk OR subject:"self assessment" OR subject:"tax return" OR subject:"tax code" OR subject:"P60" OR subject:"P45" OR subject:"P800" OR subject:HMRC OR subject:DVLA OR subject:"council tax" OR subject:"student loan" OR subject:"MOT reminder"';

/**
 * Graph's `$search` cannot be combined with `$filter`, so unlike Gmail we
 * cannot push the date bound into the query. We apply it client-side on
 * `receivedDateTime` immediately after the fetch and BEFORE any Claude
 * call, which is where the actual cost is — every message that survives
 * this filter becomes an Anthropic call.
 *
 * Always enforce the lookback, even for the standard 90-day sweep.
 */
export async function scanOutlookForOpportunities(
  accessToken: string,
  options?: {
    /** Tier lookback cap in days (PLAN_LIMITS[tier].emailScanDays). */
    lookbackDays?: number;
    sinceISO?: string | null;
    userId?: string;
    /** Epoch ms after which no new Graph request is started (partial scan). */
    fetchDeadlineAt?: number;
    onClassify?: () => Promise<void>;
  }
): Promise<{ opportunities: Opportunity[]; emailsFound: number; emailsScanned: number; partial?: boolean }> {
  const deadlineAt = options?.fetchDeadlineAt;
  const pastDeadline = () => deadlineAt !== undefined && Date.now() >= deadlineAt;
  let partial = false;
  // Run all queries in parallel (same strategy as Gmail)
  console.log('[outlook] Starting comprehensive email scan (11 queries, 3 at a time)...');
  const lookbackDays = Math.max(1, options?.lookbackDays ?? 90);
  const cursor = options?.sinceISO ? Date.parse(options.sinceISO) : NaN;
  const cutoffMs = Math.max(Date.now() - lookbackDays * 86_400_000, Number.isFinite(cursor) ? cursor : 0);

  // Three searches in flight at a time (was all eleven at once, which is
  // what Graph throttles with 429 + Retry-After). fetchWithRetry handles
  // the throttling responses that still happen.
  const searchJobs: Array<[string, number]> = [
    [KQL_SUBJECT, 200],
    [KQL_SENDERS_1, 200],
    [KQL_SENDERS_2, 200],
    [KQL_SENDERS_3, 200],
    [KQL_EXPIRATIONS, 100],
    [KQL_PAYMENTS, 100],
    [KQL_PRICE_CHANGES, 100],
    [KQL_TRIALS, 100],
    [KQL_INSURANCE, 100],
    [KQL_DD, 100],
    [KQL_GOVERNMENT, 100],
  ];
  const [
    subjectMsgs, senderMsgs1, senderMsgs2, senderMsgs3,
    expirationMsgs, paymentMsgs, priceChangeMsgs,
    trialMsgs, insuranceMsgs, ddMsgs, governmentMsgs,
  ] = await mapWithConcurrency(searchJobs, 3, async ([kql, max]) => {
    if (pastDeadline()) {
      partial = true;
      return [] as GraphMessage[];
    }
    return fetchMessagesBySearch(accessToken, kql, max, deadlineAt);
  });
  if (pastDeadline()) partial = true;

  // Deduplicate by message ID
  const seen = new Set<string>();
  const allMessages = [
    ...subjectMsgs, ...senderMsgs1, ...senderMsgs2, ...senderMsgs3,
    ...expirationMsgs, ...paymentMsgs, ...priceChangeMsgs,
    ...trialMsgs, ...insuranceMsgs, ...ddMsgs, ...governmentMsgs,
  ].filter((m) => {
    if (seen.has(m.id)) return false;
    seen.add(m.id);
    return Date.parse(m.receivedDateTime) >= cutoffMs;
  }).sort((a, b) => Date.parse(b.receivedDateTime) - Date.parse(a.receivedDateTime));

  console.log(`[outlook] Total unique messages: ${allMessages.length} (subject: ${subjectMsgs.length}, senders1: ${senderMsgs1.length}, senders2: ${senderMsgs2.length}, senders3: ${senderMsgs3.length}, expirations: ${expirationMsgs.length}, payments: ${paymentMsgs.length}, priceChanges: ${priceChangeMsgs.length})`);

  if (!allMessages.length) return { opportunities: [], emailsFound: 0, emailsScanned: 0, partial };

  // Convert to EmailData and extract bodies (Graph already returns body inline)
  const emails: EmailData[] = allMessages.slice(0, 200).map(toEmailData);

  const opportunities = await classify(emails, 'outlook', options);
  return { opportunities, emailsFound: allMessages.length, emailsScanned: emails.length, partial };
}
