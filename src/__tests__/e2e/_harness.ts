import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { hashLegislationDoc, parseLegislationXml } from '../../lib/legal-data/legislation-gov-uk';

export const SOURCE = 'https://www.legislation.gov.uk/ukpga/2015/15/section/49';
export const CURRENT = 'Service to be performed with reasonable care and skill (FRESH-2026-05).';
export const OLD = 'STALE-2024 cached service-care text';
export const XML = `<?xml version="1.0"?>
<Legislation>
  <Metadata><dc:title>Consumer Rights Act 2015</dc:title></Metadata>
  <Body><P1 id="section-49"><Pnumber>49</Pnumber><P1para><Text>${CURRENT}</Text></P1para></P1></Body>
</Legislation>`;
export const THIRTY_DAYS_AGO = new Date(Date.now() - 30 * 86400_000).toISOString();

export async function statuteRow(xml = XML) {
  const doc = parseLegislationXml(xml, SOURCE);
  assert.ok(doc.sectionText);
  return {
    id: 'ref-cra-49',
    law_name: doc.title,
    section: 's.49',
    category: 'energy',
    summary: doc.sectionText,
    full_text: doc.sectionText,
    source_url: SOURCE,
    source_xml_hash: await hashLegislationDoc(doc),
    verification_status: 'verified',
    last_verified: THIRTY_DAYS_AGO,
    is_stale: false,
  };
}

type Row = Record<string, unknown>;
const DB = 'https://compliance.test';

// Exercise the real Supabase client and provider SDKs. Only their HTTP
// boundaries are replaced, including inserts into the usage and audit tables.
export function fixtures(t: TestContext, ref: Row, xml: string | Error = XML) {
  const env = {
    NEXT_PUBLIC_SUPABASE_URL: DB,
    SUPABASE_SERVICE_ROLE_KEY: 'test-service-key',
    ANTHROPIC_API_KEY: 'test-model-key',
    ANTHROPIC_RESEARCH_API_KEY: 'test-research-key',
    ANTHROPIC_BASE_URL: 'https://api.anthropic.com',
    TELEGRAM_BOT_TOKEN: '',
    RESEND_API_KEY: '',
  };
  const previous = Object.keys(env).map(key => [key, process.env[key]] as const);
  Object.assign(process.env, env);
  const original = globalThis.fetch;
  const unexpected: string[] = [];
  const calls: string[] = [];
  const prompts: string[] = [];
  const tables: Record<string, Row[]> = {
    legal_references: [{ ...ref }],
    legal_ref_corrections: [],
    legal_ref_freshness_audit: [],
    legal_ref_usages: [],
    b2b_api_usage: [],
    b2b_api_keys: [],
    b2b_idempotency_keys: [],
  };

  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    calls.push(request.url);
    if (request.url === SOURCE + '/data.xml') {
      if (xml instanceof Error) throw xml;
      return new Response(xml, { headers: { 'Content-Type': 'application/xml' } });
    }
    if (url.origin === DB && url.pathname.startsWith('/rest/v1/')) {
      const table = url.pathname.slice('/rest/v1/'.length);
      const rows = tables[table] ??= [];
      const matches = rows.filter(row => {
        for (const [column, value] of url.searchParams) {
          if (value.startsWith('eq.') && String(row[column]) !== value.slice(3)) return false;
          if (value.startsWith('in.(') && !value.slice(4, -1).split(',').includes(String(row[column]))) return false;
        }
        return true;
      });
      if (request.method === 'POST') {
        const inserted: Row | Row[] = await request.json();
        rows.push(...(Array.isArray(inserted) ? inserted : [inserted]));
        return new Response(null, { status: 201 });
      }
      if (request.method === 'PATCH') {
        const changes: Row = await request.json();
        for (const row of matches) Object.assign(row, changes);
      }
      if (request.method === 'HEAD') {
        return new Response(null, { headers: { 'Content-Range': `*/${matches.length}` } });
      }
      return Response.json(request.headers.get('accept')?.includes('vnd.pgrst.object') ? matches[0] : matches);
    }

    if (url.origin === 'https://api.anthropic.com' && url.pathname === '/v1/messages') {
      const payload: { messages: { content: string }[] } = await request.json();
      const prompt = payload.messages[0].content;
      prompts.push(prompt);
      const result = prompt.includes('Verify this UK legal citation')
        ? { valid: true, current_url: SOURCE, superseded_by: null, confidence: 'high', notes: 'Fixture verified' }
        : {
            letter: `Under the Consumer Rights Act 2015, s.49, ${prompt.includes(CURRENT) ? CURRENT : OLD}`,
            legalReferences: ['Consumer Rights Act 2015, s.49'],
            estimatedSuccess: 80,
            nextSteps: ['Review the bill'],
            escalationPath: 'Ombudsman',
          };
      return Response.json({
        id: 'test-message', type: 'message', role: 'assistant', stop_reason: 'end_turn',
        usage: { input_tokens: 20, output_tokens: 10 },
        content: [{ type: 'text', text: JSON.stringify(result), citations: [{ url: SOURCE }] }],
      });
    }

    unexpected.push(request.url);
    throw new Error('Unexpected outbound request in compliance test');
  };

  t.after(async () => {
    await setImmediate();
    globalThis.fetch = original;
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    assert.deepEqual(unexpected, [], 'no unmocked requests');
  });

  return { tables, calls, prompts };
}
