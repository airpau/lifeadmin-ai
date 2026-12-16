import type { SupabaseClient } from '@supabase/supabase-js';
import { errorMessage } from '@/lib/error-message';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import Anthropic from '@anthropic-ai/sdk';
import { authorizeAdminOrCron } from '@/lib/admin-auth';
import { CITATION_ELIGIBLE_STATUSES } from '@/lib/legal-refs-statuses';

export const maxDuration = 300;

function getAdmin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY! });

// Key consumer protection statutes on legislation.gov.uk
const KEY_STATUTES = [
  { name: 'Consumer Rights Act 2015', path: 'ukpga/2015/15' },
  { name: 'Consumer Contracts Regulations 2013', path: 'uksi/2013/3134' },
  { name: 'Financial Services and Markets Act 2000', path: 'ukpga/2000/8' },
  { name: 'Communications Act 2003', path: 'ukpga/2003/21' },
  { name: 'Equality Act 2010', path: 'ukpga/2010/15' },
  { name: 'Data Protection Act 2018', path: 'ukpga/2018/12' },
  { name: 'Consumer Credit Act 1974', path: 'ukpga/1974/39' },
  { name: 'Energy Act 2023', path: 'ukpga/2023/52' },
  { name: 'Electricity Act 1989', path: 'ukpga/1989/29' },
  { name: 'Gas Act 1986', path: 'ukpga/1986/44' },
];

// Regulator news/guidance pages to scan for recent changes.
//
// The full list of UK consumer-facing regulators that affect statutes
// the engine cites. Coverage expansion landed 2026-04-28 to add FOS,
// ICO, CMA, CAA, ORR, MaPS — previously only 4 of the 10 were monitored
// and the docs/marketing claim "every UK statute, regulation, and
// regulator code" wasn't structurally backed.
const REGULATOR_SOURCES = [
  // Existing four — kept verbatim.
  {
    name: 'Ofgem',
    category: 'energy',
    newsUrl: 'https://www.ofgem.gov.uk/check-if-energy-price-cap-affects-you',
    guidanceUrl: 'https://www.ofgem.gov.uk/information-for-household-consumers/your-energy-supply',
  },
  {
    name: 'Ofcom',
    category: 'broadband',
    newsUrl: 'https://www.ofcom.org.uk/phones-and-broadband/tips-for-choosing/changing-provider',
    guidanceUrl: 'https://www.ofcom.org.uk/phones-and-broadband/tips-for-choosing/mobile-complaints',
  },
  {
    name: 'FCA',
    category: 'finance',
    newsUrl: 'https://www.fca.org.uk/consumers/consumer-credit',
    guidanceUrl: 'https://www.fca.org.uk/consumers/making-claim',
  },
  {
    name: 'Citizens Advice',
    category: 'general',
    newsUrl: 'https://www.citizensadvice.org.uk/consumer/somethings-gone-wrong-with-a-purchase/making-a-complaint/',
    guidanceUrl: 'https://www.citizensadvice.org.uk/debt-and-money/',
  },
  // Added 2026-04-28 — coverage expansion.
  {
    // Financial Ombudsman Service: every FOS final decision creates a
    // precedent that affects how regulated firms (insurers, banks,
    // BNPL, motor finance) should treat similar disputes. The decision
    // database is the upstream source of truth for sectors the FCA
    // doesn't separately rule on.
    name: 'Financial Ombudsman Service',
    category: 'finance',
    newsUrl: 'https://www.financial-ombudsman.org.uk/news-events/news',
    guidanceUrl: 'https://www.financial-ombudsman.org.uk/decisions-database',
  },
  {
    // ICO: UK GDPR / DPA 2018 enforcement. Subject Access Requests,
    // data-breach claims, ICO fines on data controllers — all cited
    // by the engine for general / data-handling disputes.
    name: 'ICO',
    category: 'general',
    newsUrl: 'https://ico.org.uk/about-the-ico/media-centre/news-and-blogs/',
    guidanceUrl: 'https://ico.org.uk/your-data-matters/',
  },
  {
    // CMA: Competition and Markets Authority. DMCCA 2024 subscription-
    // traps regime, drip pricing, fake reviews, mergers affecting
    // consumer choice. Direct hits on the subscription / e-commerce
    // sectors named in the strategy doc.
    name: 'CMA',
    category: 'general',
    newsUrl: 'https://www.gov.uk/government/news?departments%5B%5D=competition-and-markets-authority',
    guidanceUrl: 'https://www.gov.uk/government/collections/digital-markets-competition-and-consumers-act-2024',
  },
  {
    // CAA: UK261 enforcement, package travel, ATOL. Travel sector
    // grounding for the worked-example flight-delay use cases (Bott,
    // AirHelp, Flightright).
    name: 'CAA',
    category: 'travel',
    newsUrl: 'https://www.caa.co.uk/news/',
    guidanceUrl: 'https://www.caa.co.uk/passengers/',
  },
  {
    // ORR: Office of Rail and Road. Delay Repay (DR15), NRCoT,
    // Conditions of Travel. Rail sector grounding (LNER, Avanti,
    // GWR, Trainline).
    name: 'ORR',
    category: 'rail',
    newsUrl: 'https://www.orr.gov.uk/about/news',
    guidanceUrl: 'https://www.orr.gov.uk/rail/consumers',
  },
  {
    // MaPS / Money & Pensions Service: government-backed money guidance,
    // National Debtline. Debt sector grounding for StepChange / PayPlan
    // / Tully use cases.
    name: 'MaPS',
    category: 'debt',
    newsUrl: 'https://maps.org.uk/en/about-us/news',
    guidanceUrl: 'https://www.moneyhelper.org.uk/en/money-troubles',
  },
];

// Search legislation.gov.uk for recently enacted consumer protection legislation
const NEW_LEGISLATION_FEED = 'https://www.legislation.gov.uk/new-enacted.atom';

interface LegalRef {
  id: string;
  law_name: string;
  section: string | null;
  summary: string;
  source_url: string;
  source_type: string;
  category: string;
  content_hash: string | null;
}

interface Change {
  statuteName?: string;
  statutePath?: string;
  regulatorName?: string;
  sourceUrl: string;
  summary: string;
  rawContent?: string;
}

/**
 * A single <ukm:Effect> parsed out of a legislation.gov.uk *changes feed*
 * (https://www.legislation.gov.uk/changes/affected/{path}/data.feed).
 *
 * The feed — not the Act's data.xml — is the right source for "what changed":
 *   • it is the purpose-built changes endpoint, sorted by `sort=modified`
 *     (newest first) by default, and bounded by `results-count`;
 *   • each <entry> carries a structured <ukm:Effect> with the real metadata
 *     (Modified timestamp, Type, AffectedProvisions, AffectingTitle and a
 *     nested <ukm:InForceDates><ukm:InForce Date="..."/>);
 *   • it is a few KB rather than the multi-megabyte full text of the Act.
 */
interface StatuteEffect {
  /** The raw <ukm:Effect …>…</ukm:Effect> element, fed to Claude as evidence. */
  raw: string;
  /** e.g. "2026-08-28T11:57:14Z" — when the effect record was last modified. */
  modified: string | null;
  /** e.g. "2026-04-29" from <ukm:InForce Date="…"> when the feed supplies one. */
  inForceDate: string | null;
  /** NOTE: this is a BOOLEAN ("true"/"false") in the real data, never a date. */
  applied: string | null;
  requiresApplied: string | null;
  /** e.g. "inserted", "repealed", "words substituted", or "". */
  type: string;
  affectedProvisions: string | null;
  affectingTitle: string | null;
}

/** Read a single XML attribute out of an element's attribute string. */
function readAttr(attrs: string, name: string): string | null {
  const m = attrs.match(new RegExp(`\\b${name}="([^"]*)"`));
  return m ? m[1] : null;
}

/**
 * Regex-parse the <ukm:Effect> elements out of a changes feed.
 * Regex (rather than a real XML parser) is deliberate: the rest of this route
 * already parses legislation.gov.uk XML/ATOM this way and we do not want to
 * add an XML-parser dependency to a cron route.
 */
function parseEffectsFromChangesFeed(feedXml: string): StatuteEffect[] {
  const effects: StatuteEffect[] = [];
  // Matches both the self-closing form (<ukm:Effect …/>) and the form with a
  // nested <ukm:InForceDates> child (<ukm:Effect …>…</ukm:Effect>).
  const effectRegex = /<ukm:Effect\b([^>]*?)(?:\/>|>([\s\S]*?)<\/ukm:Effect>)/g;
  let match: RegExpExecArray | null;
  while ((match = effectRegex.exec(feedXml)) !== null) {
    const attrs = match[1] || '';
    const inner = match[2] || '';
    const inForceMatch = inner.match(/<ukm:InForce\b[^>]*\bDate="(\d{4}-\d{2}-\d{2})"/);
    effects.push({
      raw: match[0],
      modified: readAttr(attrs, 'Modified'),
      inForceDate: inForceMatch ? inForceMatch[1] : null,
      applied: readAttr(attrs, 'Applied'),
      requiresApplied: readAttr(attrs, 'RequiresApplied'),
      type: readAttr(attrs, 'Type') ?? '',
      affectedProvisions: readAttr(attrs, 'AffectedProvisions'),
      affectingTitle: readAttr(attrs, 'AffectingTitle'),
    });
  }
  return effects;
}

/**
 * BUG FIX (the 90-day detector had never once fired).
 *
 * The old code did `e.match(/Applied="(\d{4}-\d{2}-\d{2})"/)` — but `Applied`
 * is a BOOLEAN in the real legislation.gov.uk data (`Applied="true"`), never a
 * date. The match was therefore always null, `recentEffects` was always empty,
 * and the "amendments in the last 90 days" signal could never trigger.
 *
 * The real dates are `Modified="2026-08-28T11:57:14Z"` on the Effect and
 * `Date="2026-04-29"` on the nested <ukm:InForce>. We treat an effect as recent
 * when either of those is after the cutoff. As before, a date in the future
 * (an effect not yet in force) also counts — a pending commencement is exactly
 * the kind of change we want to look at.
 */
function isRecentEffect(effect: StatuteEffect, cutoff: Date): boolean {
  const candidates = [effect.inForceDate, effect.modified];
  return candidates.some(value => {
    if (!value) return false;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return false;
    return date > cutoff;
  });
}

/**
 * BUG FIX (repeal detection used to fire on essentially every statute).
 *
 * The old check was `xml.includes('repealed') || xml.includes('revoked')` over
 * the FULL text of the Act. Every Act of any age contains those words somewhere
 * in amendment annotations about individual provisions, so it was true almost
 * always and was never evidence that the Act itself had been repealed.
 *
 * Instead we require a structured signal: an Effect whose `Type` attribute
 * describes a repeal or revocation (e.g. Type="repealed", Type="revoked",
 * Type="words repealed").
 */
function isRepealOrRevocationEffect(effect: StatuteEffect): boolean {
  const type = effect.type.toLowerCase();
  return type.includes('repeal') || type.includes('revoke');
}

/**
 * "Unapplied" = the amendment is on the statute book but has not yet been
 * carried through into the revised text, so our stored summary may be stale.
 *
 * Derived from the Effect's own attributes rather than from the presence of a
 * <ukm:UnappliedEffects> container in the Act XML (which the changes feed does
 * not have): either the editors explicitly marked it not-applied
 * (`Applied="false"`), or the effect requires application (`RequiresApplied="true"`)
 * and has not been flagged as applied yet.
 */
function isUnappliedEffect(effect: StatuteEffect): boolean {
  const applied = (effect.applied ?? '').toLowerCase();
  const requiresApplied = (effect.requiresApplied ?? '').toLowerCase();
  if (applied === 'false') return true;
  return requiresApplied === 'true' && applied !== 'true';
}

/**
 * Build the raw evidence we hand to Claude from the matched Effect elements
 * themselves (capped, as before, at ~8000 chars). Strictly better input than
 * the old `xml.slice(0, 8000)`, which was just the front matter of the Act and
 * contained none of the actual changes.
 */
function buildEffectsRawContent(effects: StatuteEffect[], maxChars = 8000): string {
  const parts: string[] = [];
  let length = 0;
  for (const effect of effects) {
    const block = effect.raw.trim();
    if (length + block.length + 1 > maxChars) break;
    parts.push(block);
    length += block.length + 1;
  }
  return parts.join('\n');
}

/**
 * Weekly legal intelligence scan.
 * Schedule: Mondays at 6am — configured in vercel.json
 *
 * 1. Fetches the legislation.gov.uk changes feed for key consumer protection statutes
 * 2. Fetches regulator guidance pages and checks for updates
 * 3. Scans new-enacted feed for relevant new legislation
 * 4. Claude analyses each change, determines affected refs, drafts updates
 * 5. High-confidence → auto-apply; medium/low → queue for review
 * 6. Sends Telegram summary to founder
 */
interface UpdateSummary {
  statutesChecked: number;
  regulatorsChecked: number;
  newLegislationFound: number;
  changesDetected: number;
  autoApplied: number;
  queued: number;
  errors: number;
}

export async function GET(request: NextRequest) {
  const auth = await authorizeAdminOrCron(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.reason ?? 'Unauthorized' }, { status: auth.status });
  }

  const supabase = getAdmin();

  const { data: allRefs } = await supabase
    .from('legal_references')
    .select('id, law_name, section, summary, source_url, source_type, category, content_hash')
    .in('verification_status', CITATION_ELIGIBLE_STATUSES as unknown as string[]);

  const refs: LegalRef[] = allRefs || [];

  const summary: UpdateSummary = {
    statutesChecked: 0,
    regulatorsChecked: 0,
    newLegislationFound: 0,
    changesDetected: 0,
    autoApplied: 0,
    queued: 0,
    errors: 0,
  };

  const detectedChanges: Array<{ law: string; change: string; confidence: string; action: string }> = [];

  // ── 1. Scan key statutes on legislation.gov.uk ──────────────────────────────
  for (const statute of KEY_STATUTES) {
    try {
      // We used to fetch `/${statute.path}/data.xml` — the FULL revised text of
      // the Act. For Financial Services and Markets Act 2000 (ukpga/2000/8)
      // that is many megabytes, which is why Vercel logged
      // "[legal-updates] Error checking Financial Services and Markets Act 2000:
      // TimeoutError" every run. Downloading the whole Act was the wrong
      // approach regardless of the timeout: the changes feed is the endpoint
      // built for this question. It is sorted newest-first (`sort=modified` by
      // default), bounded by `results-count`, and each entry carries the
      // structured <ukm:Effect> we need. The payload is small, so the 12s
      // timeout below is now generous rather than insufficient.
      const feedUrl = `https://www.legislation.gov.uk/changes/affected/${statute.path}/data.feed?results-count=50`;
      const res = await fetch(feedUrl, {
        headers: {
          'User-Agent': 'Paybacker-LegalMonitor/1.0 (hello@paybacker.co.uk)',
          Accept: 'application/atom+xml, application/xml',
        },
        signal: AbortSignal.timeout(12000),
      });

      if (!res.ok) {
        // Previously a bare `continue` — a source that fails systematically
        // (404 after a path change, rate limit, outage) only ever showed up as
        // an anonymous bump of summary.errors. Log which one and why.
        console.warn(
          `[legal-updates] Changes feed for ${statute.name} returned ${res.status} ${res.statusText} (${feedUrl})`
        );
        summary.errors++;
        continue;
      }

      const feedXml = await res.text();
      summary.statutesChecked++;

      const effects = parseEffectsFromChangesFeed(feedXml);

      // 90-day window, unchanged — but see isRecentEffect(): this now reads the
      // real dates (Modified / InForce Date) instead of the boolean `Applied`
      // attribute, so the signal can actually fire.
      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - 90);

      const recentEffects = effects.filter(e => isRecentEffect(e, cutoff));
      // Structured repeal/revocation evidence, replacing the old substring
      // match over the whole Act (see isRepealOrRevocationEffect()).
      const repealEffects = effects.filter(isRepealOrRevocationEffect);
      const unappliedEffects = effects.filter(isUnappliedEffect);

      const hasUnapplied = unappliedEffects.length > 0;
      const possiblyRepealed = repealEffects.length > 0;

      if (recentEffects.length > 0 || hasUnapplied || possiblyRepealed) {
        // Find our stored refs for this statute
        const affectedRefs = refs.filter(r =>
          r.law_name.toLowerCase().includes(statute.name.toLowerCase().split(' ').slice(0, 3).join(' ').toLowerCase())
        );

        const changeContext = [
          recentEffects.length > 0 && `${recentEffects.length} amendment(s) applied in the last 90 days`,
          hasUnapplied && `${unappliedEffects.length} pending unapplied amendment(s)`,
          possiblyRepealed && `${repealEffects.length} repeal/revocation effect(s) recorded`,
        ]
          .filter(Boolean)
          .join('; ');

        // Evidence for Claude = the Effect elements that actually triggered the
        // signal (feed order, i.e. most recently modified first), not the head
        // of the Act's XML.
        const notableEffects = effects.filter(
          e =>
            recentEffects.includes(e) || unappliedEffects.includes(e) || repealEffects.includes(e)
        );

        const change: Change = {
          statuteName: statute.name,
          statutePath: statute.path,
          // Human-readable landing page, as before — the feed URL is an
          // implementation detail and not useful in a Telegram digest.
          sourceUrl: `https://www.legislation.gov.uk/${statute.path}`,
          summary: changeContext,
          rawContent: buildEffectsRawContent(notableEffects),
        };

        await processStatuteChange(supabase, change, affectedRefs, summary, detectedChanges);
      }
    } catch (err) {
      console.error(`[legal-updates] Error checking ${statute.name}:`, err);
      summary.errors++;
    }

    await delay(300);
  }

  // ── 2. Scan regulator guidance pages ────────────────────────────────────────
  for (const source of REGULATOR_SOURCES) {
    try {
      const pageContent = await fetchPageText(source.newsUrl);
      if (!pageContent) {
        summary.errors++;
        continue;
      }
      summary.regulatorsChecked++;

      const affectedRefs = refs.filter(r => r.category === source.category || r.category === 'general');

      await processRegulatorPage(
        supabase,
        source.name,
        source.newsUrl,
        pageContent,
        affectedRefs,
        summary,
        detectedChanges
      );
    } catch (err) {
      console.error(`[legal-updates] Error scanning ${source.name}:`, err);
      summary.errors++;
    }

    await delay(500);
  }

  // ── 3. Scan new-enacted feed for relevant legislation ───────────────────────
  try {
    const feedRes = await fetch(NEW_LEGISLATION_FEED, {
      headers: { 'User-Agent': 'Paybacker-LegalMonitor/1.0 (hello@paybacker.co.uk)' },
      signal: AbortSignal.timeout(10000),
    });

    if (feedRes.ok) {
      const feedXml = await feedRes.text();
      // Extract entry titles and links from ATOM feed
      const entries: Array<{ title: string; link: string; summary: string }> = [];
      const entryRegex = /<entry>([\s\S]*?)<\/entry>/g;
      let match;
      while ((match = entryRegex.exec(feedXml)) !== null && entries.length < 20) {
        const entryXml = match[1];
        const titleMatch = entryXml.match(/<title[^>]*>([^<]+)<\/title>/);
        const linkMatch = entryXml.match(/<link[^>]*href="([^"]+)"/);
        const summaryMatch = entryXml.match(/<summary[^>]*>([\s\S]*?)<\/summary>/);
        if (titleMatch && linkMatch) {
          entries.push({
            title: titleMatch[1].trim(),
            link: linkMatch[1].trim(),
            summary: summaryMatch ? summaryMatch[1].replace(/<[^>]+>/g, '').trim() : '',
          });
        }
      }

      // Ask Claude if any new legislation is consumer-protection relevant
      if (entries.length > 0) {
        const newLegResult = await scanNewLegislation(supabase, entries, refs, summary, detectedChanges);
        summary.newLegislationFound = newLegResult;
      }
    }
  } catch (err) {
    console.error('[legal-updates] Error fetching new-enacted feed:', err);
    summary.errors++;
  }

  // ── 4. Log to business_log ───────────────────────────────────────────────────
  const logEntry = {
    category: 'legal_intelligence',
    action: 'weekly_scan',
    details: {
      summary: `Weekly legal scan: ${summary.changesDetected} changes detected (${summary.autoApplied} auto-applied, ${summary.queued} queued for review)`,
      ...summary,
      changes: detectedChanges,
    },
  };

  await supabase.from('business_log').insert(logEntry);

  // ── 5. Telegram + email alert ───────────────────────────────────────────────
  if (summary.changesDetected > 0 || summary.errors > 0) {
    const telegramMsg = buildTelegramMessage(summary, detectedChanges);
    await sendTelegram(telegramMsg);
    await sendFounderEmailDigest(summary, detectedChanges);
  }

  console.log('[legal-updates] Scan complete:', summary);
  return NextResponse.json({ ok: true, ...summary, changes: detectedChanges });
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Insert a queue row and report whether it actually landed.
 *
 * Supabase returns write failures in `{ error }` rather than throwing. These
 * inserts were unchecked, so while legal_update_queue did not exist every
 * detected change was dropped on the floor and the scan still counted it as
 * queued and told the founder to go and review it. Callers now only increment
 * `queued` on a real write, and a failure surfaces as an error in the summary.
 */
async function insertQueueEntry(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  entry: Record<string, any>,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  summary: any
): Promise<boolean> {
  const { error } = await supabase.from('legal_update_queue').insert(entry);
  if (error) {
    console.error('[legal-updates] legal_update_queue insert failed:', error.message);
    summary.errors++;
    return false;
  }
  return true;
}

async function processStatuteChange(
  supabase: SupabaseClient,
  change: Change,
  affectedRefs: LegalRef[],
  summary: UpdateSummary,
  detectedChanges: Array<{ law: string; change: string; confidence: string; action: string }>
) {
  try {
    const refsContext =
      affectedRefs.length > 0
        ? affectedRefs
            .map(r => `ID: ${r.id}\nLaw: ${r.law_name}${r.section ? `, ${r.section}` : ''}\nSummary: ${r.summary}`)
            .join('\n\n')
        : 'No matching stored references found.';

    const message = await anthropic.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 1024,
      messages: [
        {
          role: 'user',
          content: `You are a UK consumer law analyst monitoring legislative changes for Paybacker, a UK consumer rights platform.

DETECTED CHANGE IN: ${change.statuteName}
Change summary: ${change.summary}
Source: ${change.sourceUrl}

XML EXCERPT (first 6000 chars):
${change.rawContent?.slice(0, 6000) || 'Not available'}

OUR STORED REFERENCES FOR THIS STATUTE:
${refsContext}

Your tasks:
1. Assess whether this change materially affects how consumers can exercise their rights
2. For each stored reference affected, draft a proposed updated summary
3. Assign a confidence score: "high" (clear wording change or repeal), "medium" (possibly affects interpretation), "low" (unclear / unlikely to matter)
4. If there are no material changes for consumers, say so

Return ONLY valid JSON:
{
  "material_change": boolean,
  "change_explanation": "brief plain-English explanation",
  "affected_refs": [
    {
      "ref_id": "uuid",
      "current_summary": "...",
      "proposed_summary": "...",
      "confidence": "high|medium|low",
      "reason": "why this ref needs updating"
    }
  ],
  "new_legislation_notes": "if this introduces NEW rights not yet in our database, describe them here, or empty string"
}`,
        },
      ],
    });

    const text = message.content[0].type === 'text' ? message.content[0].text : '';
    const jsonMatch = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').match(/\{[\s\S]*\}/);
    if (!jsonMatch) return;

    const result = JSON.parse(jsonMatch[0]);
    if (!result.material_change) return;

    summary.changesDetected++;

    for (const affected of result.affected_refs || []) {
      const ref = affectedRefs.find(r => r.id === affected.ref_id);
      if (!ref) continue;

      if (affected.confidence === 'high') {
        // Auto-apply
        await supabase
          .from('legal_references')
          .update({
            summary: affected.proposed_summary,
            verification_status: 'updated',
            last_changed: new Date().toISOString(),
            verification_notes: `Auto-applied by weekly legal scan on ${new Date().toISOString()}. ${result.change_explanation}`,
            updated_at: new Date().toISOString(),
          })
          .eq('id', ref.id);

        // Fan out the statute.updated B2B webhook event. Best-effort
        // (delivery outcome lands in b2b_webhook_deliveries; failures
        // never block the cron). The /for-business/docs §7 webhook
        // contract documents this firing.
        try {
          const { publishStatuteUpdated } = await import('@/lib/b2b/webhook-publisher');
          await publishStatuteUpdated({
            category: ref.category ?? 'general',
            law_name: ref.law_name,
            change_summary: result.change_explanation,
            effective_date: null,
            source_url: change.sourceUrl,
            ref_id: ref.id,
          });
        } catch (whErr) {
          console.warn('[legal-updates] statute.updated webhook publish failed', whErr instanceof Error ? whErr.message : whErr);
        }

        await insertQueueEntry(supabase, {
          legal_reference_id: ref.id,
          change_type: 'content_update',
          source_url: change.sourceUrl,
          detected_change_summary: result.change_explanation,
          proposed_update: affected.proposed_summary,
          confidence: 'high',
          status: 'auto_applied',
          reviewed_at: new Date().toISOString(),
        }, summary);

        await supabase.from('legal_audit_log').insert({
          legal_reference_id: ref.id,
          check_type: 'weekly_scan',
          result: 'updated',
          details: `Auto-applied: ${result.change_explanation}`,
        });

        summary.autoApplied++;
        detectedChanges.push({
          law: `${ref.law_name}${ref.section ? ` ${ref.section}` : ''}`,
          change: result.change_explanation,
          confidence: 'high',
          action: 'auto_applied',
        });
      } else {
        // Queue for review
        const queued = await insertQueueEntry(supabase, {
          legal_reference_id: ref.id,
          change_type: 'content_update',
          source_url: change.sourceUrl,
          detected_change_summary: result.change_explanation,
          proposed_update: affected.proposed_summary,
          confidence: affected.confidence,
          status: 'pending',
        }, summary);
        if (!queued) continue;

        await supabase.from('legal_audit_log').insert({
          legal_reference_id: ref.id,
          check_type: 'weekly_scan',
          result: 'queued',
          details: `Queued for review (${affected.confidence} confidence): ${result.change_explanation}`,
        });

        summary.queued++;
        detectedChanges.push({
          law: `${ref.law_name}${ref.section ? ` ${ref.section}` : ''}`,
          change: result.change_explanation,
          confidence: affected.confidence,
          action: 'queued',
        });
      }
    }

    // If new consumer rights discovered not yet in DB, queue as new_legislation
    if (result.new_legislation_notes && result.new_legislation_notes.length > 20) {
      const queued = await insertQueueEntry(supabase, {
        legal_reference_id: null,
        change_type: 'new_legislation',
        source_url: change.sourceUrl,
        detected_change_summary: `New rights detected in ${change.statuteName}: ${result.new_legislation_notes}`,
        proposed_update: result.new_legislation_notes,
        confidence: 'medium',
        status: 'pending',
      }, summary);
      if (queued) summary.queued++;
    }
  } catch (err) {
    console.error('[legal-updates] Claude error (statute):', err);
    summary.errors++;
  }
}

async function processRegulatorPage(
  supabase: SupabaseClient,
  regulatorName: string,
  sourceUrl: string,
  pageContent: string,
  affectedRefs: LegalRef[],
  summary: UpdateSummary,
  detectedChanges: Array<{ law: string; change: string; confidence: string; action: string }>
) {
  try {
    const refsContext = affectedRefs
      .slice(0, 15)
      .map(r => `ID: ${r.id}\nLaw: ${r.law_name}${r.section ? `, ${r.section}` : ''}\nSummary: ${r.summary}`)
      .join('\n\n');

    const message = await anthropic.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 1024,
      messages: [
        {
          role: 'user',
          content: `You are a UK consumer law analyst monitoring ${regulatorName} for Paybacker.

PAGE CONTENT FROM ${sourceUrl}:
${pageContent.slice(0, 5000)}

OUR STORED REFERENCES FOR THIS REGULATOR:
${refsContext}

Check whether the page content indicates:
1. Changed compensation amounts (e.g. auto-compensation rates, price cap figures)
2. New guidance or rules affecting consumer rights
3. Changed time limits or eligibility criteria
4. Any rights that no longer apply

Return ONLY valid JSON:
{
  "found_changes": boolean,
  "change_summary": "brief plain-English summary or empty string",
  "affected_refs": [
    {
      "ref_id": "uuid",
      "proposed_summary": "updated summary",
      "confidence": "high|medium|low",
      "reason": "specific change found"
    }
  ]
}

If you cannot identify specific material changes to any stored reference, set found_changes to false.`,
        },
      ],
    });

    const text = message.content[0].type === 'text' ? message.content[0].text : '';
    const jsonMatch = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').match(/\{[\s\S]*\}/);
    if (!jsonMatch) return;

    const result = JSON.parse(jsonMatch[0]);
    if (!result.found_changes || !result.affected_refs?.length) return;

    summary.changesDetected++;

    for (const affected of result.affected_refs) {
      const ref = affectedRefs.find(r => r.id === affected.ref_id);
      if (!ref) continue;

      const queueEntry = {
        legal_reference_id: ref.id,
        change_type: 'regulator_change' as const,
        source_url: sourceUrl,
        detected_change_summary: result.change_summary,
        proposed_update: affected.proposed_summary,
        confidence: affected.confidence as 'high' | 'medium' | 'low',
        status: affected.confidence === 'high' ? 'auto_applied' : 'pending',
      };

      if (!(await insertQueueEntry(supabase, queueEntry, summary))) continue;

      if (affected.confidence === 'high') {
        await supabase
          .from('legal_references')
          .update({
            summary: affected.proposed_summary,
            verification_status: 'updated',
            last_changed: new Date().toISOString(),
            verification_notes: `Auto-applied by ${regulatorName} scan on ${new Date().toISOString()}. ${result.change_summary}`,
            updated_at: new Date().toISOString(),
          })
          .eq('id', ref.id);

        // Fan out statute.updated to B2B webhook subscribers.
        try {
          const { publishStatuteUpdated } = await import('@/lib/b2b/webhook-publisher');
          await publishStatuteUpdated({
            category: ref.category ?? 'general',
            law_name: ref.law_name,
            change_summary: result.change_summary,
            effective_date: null,
            source_url: sourceUrl,
            ref_id: ref.id,
          });
        } catch (whErr) {
          console.warn('[legal-updates] statute.updated webhook publish failed', whErr instanceof Error ? whErr.message : whErr);
        }

        summary.autoApplied++;
        detectedChanges.push({
          law: `${ref.law_name}${ref.section ? ` ${ref.section}` : ''}`,
          change: result.change_summary,
          confidence: 'high',
          action: 'auto_applied',
        });
      } else {
        await supabase.from('legal_audit_log').insert({
          legal_reference_id: ref.id,
          check_type: 'weekly_scan',
          result: 'queued',
          details: `${regulatorName} change queued (${affected.confidence}): ${result.change_summary}`,
        });

        summary.queued++;
        detectedChanges.push({
          law: `${ref.law_name}${ref.section ? ` ${ref.section}` : ''}`,
          change: result.change_summary,
          confidence: affected.confidence,
          action: 'queued',
        });
      }
    }
  } catch (err) {
    console.error(`[legal-updates] Claude error (${regulatorName}):`, err);
    summary.errors++;
  }
}

async function scanNewLegislation(
  supabase: SupabaseClient,
  entries: Array<{ title: string; link: string; summary: string }>,
  existingRefs: LegalRef[],
  summary: UpdateSummary,
  detectedChanges: Array<{ law: string; change: string; confidence: string; action: string }>
): Promise<number> {
  try {
    const entriesList = entries
      .map((e, i) => `${i + 1}. "${e.title}" — ${e.link}\n   ${e.summary}`)
      .join('\n');

    const existingLawNames = existingRefs.map(r => r.law_name).join(', ');

    const message = await anthropic.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 512,
      messages: [
        {
          role: 'user',
          content: `You are a UK consumer law analyst. Review these recently enacted UK laws and identify any that affect consumer rights in these areas: energy bills, broadband/mobile contracts, financial services, travel, parking, debt, general consumer rights, GDPR/data protection.

RECENTLY ENACTED LEGISLATION:
${entriesList}

LAWS WE ALREADY TRACK: ${existingLawNames}

Identify legislation NOT already tracked that is relevant to consumer rights.

Return ONLY valid JSON:
{
  "relevant_new_laws": [
    {
      "title": "law title",
      "link": "legislation.gov.uk URL",
      "relevance": "how it affects consumer rights",
      "suggested_category": "energy|broadband|finance|travel|parking|debt|general"
    }
  ]
}

Return an empty array if nothing is relevant.`,
        },
      ],
    });

    const text = message.content[0].type === 'text' ? message.content[0].text : '';
    const jsonMatch = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').match(/\{[\s\S]*\}/);
    if (!jsonMatch) return 0;

    const result = JSON.parse(jsonMatch[0]);
    const newLaws = result.relevant_new_laws || [];

    for (const law of newLaws) {
      const queued = await insertQueueEntry(supabase, {
        legal_reference_id: null,
        change_type: 'new_legislation',
        source_url: law.link,
        detected_change_summary: `New legislation detected: ${law.title}. ${law.relevance}`,
        proposed_update: `Consider adding to ${law.suggested_category} category: ${law.title} — ${law.relevance}`,
        confidence: 'medium',
        status: 'pending',
      }, summary);
      if (!queued) continue;

      summary.queued++;
      detectedChanges.push({
        law: law.title,
        change: law.relevance,
        confidence: 'medium',
        action: 'queued (new legislation)',
      });
    }

    return newLaws.length;
  } catch (err) {
    console.error('[legal-updates] Error scanning new legislation:', err);
    summary.errors++;
    return 0;
  }
}

async function fetchPageText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Paybacker-LegalMonitor/1.0 (hello@paybacker.co.uk)' },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return null;
    const html = await res.text();
    return html
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 6000);
  } catch {
    return null;
  }
}

function buildTelegramMessage(
  summary: UpdateSummary,
  changes: Array<{ law: string; change: string; confidence: string; action: string }>
): string {
  const lines = [
    `*Weekly Legal Intelligence Scan*`,
    ``,
    `Statutes checked: ${summary.statutesChecked}`,
    `Regulators scanned: ${summary.regulatorsChecked}`,
    `Changes detected: *${summary.changesDetected}*`,
    `Auto-applied: ${summary.autoApplied}`,
    `Queued for review: ${summary.queued}`,
    summary.errors > 0 ? `Errors: ${summary.errors}` : null,
    ``,
  ].filter(l => l !== null);

  if (changes.length > 0) {
    lines.push(`*Changes:*`);
    for (const c of changes.slice(0, 8)) {
      const icon = c.confidence === 'high' ? '✅' : c.confidence === 'medium' ? '⚠️' : '🔍';
      lines.push(`${icon} ${c.law}: ${c.change.slice(0, 120)}`);
    }
    if (changes.length > 8) {
      lines.push(`...and ${changes.length - 8} more`);
    }
  }

  if (summary.queued > 0) {
    lines.push(``, `Review at: paybacker.co.uk/dashboard/admin/legal-updates`);
  }

  return lines.join('\n');
}

async function sendTelegram(text: string) {
  try {
    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    const chatId = process.env.TELEGRAM_FOUNDER_CHAT_ID;
    if (!botToken || !chatId) return;

    await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'Markdown',
      }),
    });
  } catch (err) {
    console.error('[legal-updates] Telegram error:', err);
  }
}

function delay(ms: number) {
  return new Promise(r => setTimeout(r, ms));
}

async function sendFounderEmailDigest(
  summary: { statutesChecked: number; regulatorsChecked: number; changesDetected: number; autoApplied: number; queued: number; errors: number },
  changes: Array<{ law: string; change: string; confidence: string; action: string }>,
) {
  try {
    if (!process.env.RESEND_API_KEY) return;
    const { resend, FROM_EMAIL } = await import('@/lib/resend');
    const founder = process.env.FOUNDER_EMAIL || 'aireypaul@googlemail.com';
    const date = new Date().toISOString().slice(0, 10);
    const items = changes
      .map(
        c => `<li style="margin-bottom:6px;"><strong>${escapeHtmlSafe(c.law)}</strong> — ${escapeHtmlSafe(c.change)} <em style="color:#64748b;">(${escapeHtmlSafe(c.confidence)} · ${escapeHtmlSafe(c.action)})</em></li>`,
      )
      .join('');
    const errorBadge = summary.errors > 0
      ? `<p style="background:#fef2f2;border-left:3px solid #b91c1c;padding:10px 14px;color:#991b1b;border-radius:6px;">${summary.errors} check(s) failed — investigate in /dashboard/admin/legal-refs.</p>`
      : '';
    const queuedBadge = summary.queued > 0
      ? `<p style="background:#fefce8;border-left:3px solid #ca8a04;padding:10px 14px;color:#854d0e;border-radius:6px;"><strong>${summary.queued}</strong> change(s) queued for your review at <a href="https://paybacker.co.uk/dashboard/admin/legal-updates">/dashboard/admin/legal-updates</a>.</p>`
      : '';
    const html = `
      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:640px;margin:auto;color:#0f172a;">
        <h2 style="margin:0 0 6px;">Legal updates digest · ${date}</h2>
        <p style="color:#475569;margin:0 0 18px;">Daily scan of UK statutes + regulator pages.</p>
        <table style="border-collapse:collapse;font-size:14px;margin:0 0 18px;">
          <tr><td style="padding:4px 16px 4px 0;color:#64748b;">Statutes checked</td><td><strong>${summary.statutesChecked}</strong></td></tr>
          <tr><td style="padding:4px 16px 4px 0;color:#64748b;">Regulators checked</td><td><strong>${summary.regulatorsChecked}</strong></td></tr>
          <tr><td style="padding:4px 16px 4px 0;color:#64748b;">Changes detected</td><td><strong>${summary.changesDetected}</strong></td></tr>
          <tr><td style="padding:4px 16px 4px 0;color:#64748b;">Auto-applied</td><td><strong>${summary.autoApplied}</strong></td></tr>
          <tr><td style="padding:4px 16px 4px 0;color:#64748b;">Queued for review</td><td><strong>${summary.queued}</strong></td></tr>
          <tr><td style="padding:4px 16px 4px 0;color:#64748b;">Errors</td><td><strong>${summary.errors}</strong></td></tr>
        </table>
        ${queuedBadge}
        ${errorBadge}
        ${items ? `<h3 style="margin:18px 0 8px;">What changed</h3><ul style="margin:0 0 18px;padding-left:20px;">${items}</ul>` : ''}
        <p style="font-size:13px;color:#94a3b8;border-top:1px solid #e2e8f0;padding-top:12px;">paybacker.co.uk · automated digest from /api/cron/legal-updates</p>
      </div>`;
    await resend.emails.send({
      from: FROM_EMAIL,
      to: founder,
      subject: `📚 Legal digest · ${summary.changesDetected} changes${summary.errors > 0 ? ` · ${summary.errors} errors` : ''}`,
      html,
    });
  } catch (e) {
    console.error('[legal-updates] founder email failed:', errorMessage(e));
  }
}

function escapeHtmlSafe(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
