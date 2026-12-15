// src/lib/legal-data/__tests__/legislation-gov-uk.test.ts
//
// Tests for the legislation.gov.uk fetcher. Mirrors the style of
// src/lib/legal-refs-authority.test.ts so the project keeps a single
// test-runner story (node:test, no jest/vitest dep).
//
// Run with:
//   node --experimental-strip-types --test src/lib/legal-data/__tests__/legislation-gov-uk.test.ts

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  fetchStatuteByUri,
  fuzzyTitleMatch,
  isLegislationDocAuthoritative,
  isLegislationGovUkUrl,
  parseAtomFeed,
  parseLegislationXml,
  toXmlUri,
} from '../legislation-gov-uk.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const FIXTURE_PATH = join(__dirname, 'fixtures', 'cra-2015-s9.xml');
const FIXTURE_XML = readFileSync(FIXTURE_PATH, 'utf8');

describe('toXmlUri', () => {
  it('appends /data.xml to a section URL', () => {
    assert.equal(
      toXmlUri('https://www.legislation.gov.uk/ukpga/2015/15/section/9'),
      'https://www.legislation.gov.uk/ukpga/2015/15/section/9/data.xml',
    );
  });
  it('is idempotent when /data.xml is already there', () => {
    assert.equal(
      toXmlUri('https://www.legislation.gov.uk/ukpga/2015/15/section/9/data.xml'),
      'https://www.legislation.gov.uk/ukpga/2015/15/section/9/data.xml',
    );
  });
  it('strips /data.feed before appending /data.xml', () => {
    assert.equal(
      toXmlUri('https://www.legislation.gov.uk/ukpga/2015/15/data.feed'),
      'https://www.legislation.gov.uk/ukpga/2015/15/data.xml',
    );
  });
  it('accepts Akoma-Ntoso bare paths', () => {
    assert.equal(
      toXmlUri('/ukpga/2015/15/section/9'),
      'https://www.legislation.gov.uk/ukpga/2015/15/section/9/data.xml',
    );
  });
  it('rejects non-legislation hosts', () => {
    assert.equal(toXmlUri('https://www.example.com/ukpga/2015/15'), null);
    assert.equal(toXmlUri('https://gov.uk/some/page'), null);
  });
});

describe('isLegislationGovUkUrl', () => {
  it('matches both www and apex hosts', () => {
    assert.equal(isLegislationGovUkUrl('https://www.legislation.gov.uk/ukpga/2015/15'), true);
    assert.equal(isLegislationGovUkUrl('https://legislation.gov.uk/ukpga/2015/15'), true);
  });
  it('rejects other hosts', () => {
    assert.equal(isLegislationGovUkUrl('https://gov.uk/foo'), false);
    assert.equal(isLegislationGovUkUrl('https://evil.legislation.gov.uk.fake.com/x'), false);
    assert.equal(isLegislationGovUkUrl(null), false);
    assert.equal(isLegislationGovUkUrl(''), false);
  });
});

describe('parseLegislationXml — Consumer Rights Act 2015 s.9 fixture', () => {
  const sourceUrl = 'https://www.legislation.gov.uk/ukpga/2015/15/section/9/data.xml';
  const doc = parseLegislationXml(FIXTURE_XML, sourceUrl);

  it('extracts the document title from <dc:title>', () => {
    assert.equal(doc.title, 'Consumer Rights Act 2015');
  });

  it('derives the section number from the source URL', () => {
    assert.equal(doc.sectionNumber, '9');
  });

  it('builds a full citation with the section number', () => {
    assert.equal(doc.fullCitation, 'Consumer Rights Act 2015, section 9');
  });

  it('extracts the section text body', () => {
    assert.ok(doc.sectionText, 'sectionText should be populated');
    assert.match(
      doc.sectionText!,
      /quality of the goods is satisfactory/i,
      'section body should include the canonical s.9(1) language',
    );
    assert.match(
      doc.sectionText!,
      /reasonable person/i,
      'section body should include s.9(2) language',
    );
  });

  it('selects only the requested CLML provision when the P1para is anonymous', () => {
    const xml = '<P1 id="section-90"><P1para>Unrelated</P1para></P1>' +
      '<P1 DocumentURI="example" id="section-9"><Pnumber>9</Pnumber><P1para>Selected text</P1para></P1>';
    assert.equal(parseLegislationXml(xml, sourceUrl).sectionText, '9 Selected text');
  });

  it('does not include the preceding section in a multi-section document', () => {
    const xml = '<Section><Number>8</Number>Other text</Section><Section><Number>9</Number>Correct text</Section>';
    assert.equal(parseLegislationXml(xml, sourceUrl).sectionText, '9 Correct text');
  });

  it('flags pending unapplied effects', () => {
    assert.equal(doc.hasUnappliedEffects, true);
  });

  it('captures last-amended date from <ukm:Modified>', () => {
    assert.equal(doc.lastAmended, '2024-04-06');
  });

  it('preserves the canonical sourceUrl', () => {
    assert.equal(doc.sourceUrl, sourceUrl);
  });

  it('keeps the raw XML for downstream hashing', () => {
    assert.equal(doc.raw, FIXTURE_XML);
  });
});

describe('parseAtomFeed', () => {
  it('returns [] for empty feed input', () => {
    assert.deepEqual(parseAtomFeed('<feed></feed>'), []);
  });
  it('extracts entries with title and link', () => {
    const xml = `<?xml version="1.0"?>
      <feed xmlns="http://www.w3.org/2005/Atom" xmlns:ukm="http://www.legislation.gov.uk/namespaces/metadata">
        <entry>
          <title>Consumer Rights Act 2015</title>
          <link href="https://www.legislation.gov.uk/ukpga/2015/15"/>
          <published>2015-03-26T00:00:00Z</published>
          <ukm:Year Value="2015"/>
          <ukm:Number Value="15"/>
          <ukm:DocumentMainType Value="UnitedKingdomPublicGeneralAct"/>
        </entry>
      </feed>`;
    const out = parseAtomFeed(xml);
    assert.equal(out.length, 1);
    assert.equal(out[0].title, 'Consumer Rights Act 2015');
    assert.equal(out[0].url, 'https://www.legislation.gov.uk/ukpga/2015/15');
    assert.equal(out[0].year, 2015);
    assert.equal(out[0].number, 15);
  });
});

describe('fetchStatuteByUri — mocked fetch', () => {
  const realFetch = globalThis.fetch;
  before(() => {
    globalThis.fetch = (async (input: any) => {
      const url = typeof input === 'string' ? input : input?.url ?? '';
      if (url.endsWith('/data.xml')) {
        return new Response(FIXTURE_XML, {
          status: 200,
          headers: { 'content-type': 'application/xml' },
        });
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;
  });
  after(() => {
    globalThis.fetch = realFetch;
  });

  it('returns a parsed LegislationDoc for a legislation.gov.uk URL', async () => {
    const doc = await fetchStatuteByUri(
      'https://www.legislation.gov.uk/ukpga/2015/15/section/9',
    );
    assert.ok(doc, 'expected a LegislationDoc');
    assert.equal(doc!.title, 'Consumer Rights Act 2015');
    assert.equal(doc!.sectionNumber, '9');
    assert.match(doc!.sectionText ?? '', /satisfactory/i);
  });

  it('returns null for non-authority hosts', async () => {
    const doc = await fetchStatuteByUri('https://example.com/ukpga/2015/15/section/9');
    assert.equal(doc, null);
  });

  it('uses the supplied cache to dedupe repeat fetches', async () => {
    let calls = 0;
    const counting: typeof fetch = (async (...args: Parameters<typeof fetch>) => {
      calls += 1;
      return realFetch
        ? new Response(FIXTURE_XML, { status: 200 })
        : new Response(FIXTURE_XML, { status: 200 });
    }) as typeof fetch;
    globalThis.fetch = counting;
    const cache = new Map();
    const a = await fetchStatuteByUri(
      'https://www.legislation.gov.uk/ukpga/2015/15/section/9',
      { cache },
    );
    const b = await fetchStatuteByUri(
      'https://www.legislation.gov.uk/ukpga/2015/15/section/9',
      { cache },
    );
    assert.ok(a && b);
    assert.equal(calls, 1, 'second call should hit cache');
  });
});

describe('isLegislationDocAuthoritative — Codex P1 #415 guard', () => {
  const sectionUrl = 'https://www.legislation.gov.uk/ukpga/2015/15/section/9/data.xml';
  const wholeActUrl = 'https://www.legislation.gov.uk/ukpga/2015/15';

  it('(a) section URI with parser hit → authoritative', () => {
    const doc = parseLegislationXml(FIXTURE_XML, sectionUrl);
    const ref = {
      source_url: sectionUrl,
      law_name: 'Consumer Rights Act 2015',
    };
    const result = isLegislationDocAuthoritative(doc, ref);
    assert.equal(result.authoritative, true, result.reason);
    assert.equal(result.reason, 'doc:section-match');
  });

  it('(b) section URI with parser miss → NOT authoritative (fallback to Perplexity)', () => {
    // Strip the <Section>…</Section> block so the parser cannot find s.9.
    const xmlMissingSection = FIXTURE_XML.replace(
      /<Section>[\s\S]*?<\/Section>/,
      '<!-- section removed for test -->',
    );
    const doc = parseLegislationXml(xmlMissingSection, sectionUrl);
    // Sanity: parse still extracted the title, but section text is null.
    assert.equal(doc.title, 'Consumer Rights Act 2015');
    assert.equal(doc.sectionText, null);
    const ref = {
      source_url: sectionUrl,
      law_name: 'Consumer Rights Act 2015',
    };
    const result = isLegislationDocAuthoritative(doc, ref);
    assert.equal(result.authoritative, false);
    assert.equal(result.reason, 'doc:section-text-missing');
  });

  it('(c) whole-Act URI with matching title → authoritative', () => {
    const doc = parseLegislationXml(FIXTURE_XML, wholeActUrl);
    const ref = {
      source_url: wholeActUrl,
      // Stored title may include the chapter suffix; fuzzy match handles it.
      law_name: 'Consumer Rights Act 2015 (c. 15)',
    };
    const result = isLegislationDocAuthoritative(doc, ref);
    assert.equal(result.authoritative, true, result.reason);
    assert.equal(result.reason, 'doc:title-match');
  });

  it('whole-Act URI with mismatched title → NOT authoritative', () => {
    const doc = parseLegislationXml(FIXTURE_XML, wholeActUrl);
    const ref = {
      source_url: wholeActUrl,
      law_name: 'Equality Act 2010',
    };
    const result = isLegislationDocAuthoritative(doc, ref);
    assert.equal(result.authoritative, false);
    assert.match(result.reason, /title-mismatch/);
  });

  it('null doc → NOT authoritative', () => {
    const result = isLegislationDocAuthoritative(null, {
      source_url: sectionUrl,
      law_name: 'Consumer Rights Act 2015',
    });
    assert.equal(result.authoritative, false);
    assert.equal(result.reason, 'doc:null');
  });
});

describe('fuzzyTitleMatch', () => {
  it('matches identical titles after normalisation', () => {
    assert.equal(fuzzyTitleMatch('Consumer Rights Act 2015', 'consumer rights act 2015'), true);
  });
  it('matches when one contains the other (chapter suffix)', () => {
    assert.equal(
      fuzzyTitleMatch('Consumer Rights Act 2015', 'Consumer Rights Act 2015 (c. 15)'),
      true,
    );
  });
  it('rejects unrelated titles', () => {
    assert.equal(fuzzyTitleMatch('Consumer Rights Act 2015', 'Equality Act 2010'), false);
  });
});

// Set LIVE_LEGISLATION=1 for the public network check. CI stays offline.
describe('fetchStatuteByUri — live network (Consumer Rights Act 2015 s.9)', {
  skip: process.env.LIVE_LEGISLATION !== '1',
}, () => {
  it('hits the real legislation.gov.uk endpoint', async () => {
    const doc = await fetchStatuteByUri(
      'https://www.legislation.gov.uk/ukpga/2015/15/section/9',
      { timeoutMs: 15_000 },
    );
    assert.ok(doc, 'expected a real fetch to return a doc');
    assert.match(doc!.title, /Consumer Rights Act 2015/i);
    assert.equal(doc!.sectionNumber, '9');
    assert.ok(doc!.sectionText && doc!.sectionText.length > 0);
  });
});
