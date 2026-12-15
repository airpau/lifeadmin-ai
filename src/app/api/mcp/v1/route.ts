/** Per-user, read-only Paybacker Assistant. Each tool uses the caller’s own token. */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { NextRequest, NextResponse } from 'next/server';
import { authenticateMcp, isAuthSuccess } from '@/lib/mcp-auth';

export const runtime = 'nodejs';

const SERVER_NAME = 'paybacker-assistant';
const SERVER_VERSION = '1.0.0';
/** Keep in sync with the server.tool(...) registrations below. */
const TOOL_COUNT = 7;

function appBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || 'https://paybacker.co.uk').replace(/\/$/, '');
}

/**
 * Proxy one tool call to its REST route using the caller's own token.
 *
 * Errors are returned as readable text rather than thrown: an MCP client
 * showing "Your Paybacker token has expired" is far more use than a
 * generic tool failure, and the user can act on it.
 */
async function callRest(
  path: string,
  params: Record<string, string | number | boolean | undefined>,
  bearer: string,
): Promise<{ content: Array<{ type: 'text'; text: string }> }> {
  const url = new URL(`${appBaseUrl()}${path}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }

  try {
    const res = await fetch(url.toString(), {
      headers: { Authorization: bearer, Accept: 'application/json' },
      cache: 'no-store',
    });

    const text = await res.text();

    if (!res.ok) {
      let hint = `Paybacker returned ${res.status}.`;
      if (res.status === 401) {
        hint =
          'Your Paybacker token is invalid, revoked or expired. Generate a new one at ' +
          'paybacker.co.uk/dashboard/settings/mcp and update it in your connector settings.';
      } else if (res.status === 403) {
        hint =
          'Paybacker Assistant requires an active Pro plan. Check your subscription at ' +
          'paybacker.co.uk/pricing.';
      }
      return { content: [{ type: 'text', text: `${hint}\n\n${text.slice(0, 500)}` }] };
    }

    return { content: [{ type: 'text', text }] };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      content: [{ type: 'text', text: `Could not reach Paybacker: ${message}` }],
    };
  }
}

function createAssistantServer(bearer: string): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { capabilities: { tools: {} } },
  );

  server.tool(
    'get_subscriptions',
    'Lists tracked subscriptions and recurring payments with amount, billing cycle, category and next billing date.',
    {
      include_dismissed: z
        .boolean()
        .optional()
        .describe('Include dismissed subscriptions. Defaults to false.'),
    },
    async ({ include_dismissed }) =>
      callRest('/api/mcp/subscriptions', { include_dismissed }, bearer),
  );

  server.tool(
    'get_open_disputes',
    'Lists bill disputes and complaints with their status, the merchant, and where each has got to.',
    {
      include_closed: z.boolean().optional().describe('Include resolved disputes.'),
      limit: z.number().min(1).max(200).optional(),
    },
    async (args) => callRest('/api/mcp/disputes', args, bearer),
  );

  server.tool(
    'search_documents',
    'Searches the user\'s documents vault: receipts, invoices, bills, statements, certificates, policies, contracts and letters filed from their inbox or Google Drive. Each result has supplier, amount, VAT, document date and any due, renewal or expiry date. Use get_document for a download link.',
    {
      q: z.string().max(80).optional().describe('Free text across supplier, filename, summary and email subject.'),
      type: z
        .enum(['receipt', 'invoice', 'bill', 'statement', 'certificate', 'policy', 'contract', 'letter', 'other'])
        .optional(),
      supplier: z.string().max(80).optional().describe('Supplier name contains this text.'),
      from: z.string().optional().describe('ISO date, inclusive lower bound on the document date.'),
      to: z.string().optional().describe('ISO date, inclusive upper bound on the document date.'),
      limit: z.number().min(1).max(200).optional(),
      offset: z.number().min(0).optional(),
    },
    async (args) => callRest('/api/mcp/documents', args, bearer),
  );

  server.tool(
    'get_document',
    'Gets one document from the vault by id (from search_documents) with a download link that works for 10 minutes.',
    { id: z.string().regex(/^[0-9a-f-]{36}$/i).describe('Document id from search_documents.') },
    async ({ id }) => callRest(`/api/mcp/documents/${encodeURIComponent(id)}`, {}, bearer),
  );

  server.tool(
    'list_email_findings',
    'Lists what the inbox scanner found: bills, renewals, price increases, refund opportunities and upcoming payments. Dismissed findings are left out unless status is given.',
    {
      type: z.string().max(40).optional().describe('finding_type, e.g. renewal, price_increase, bill.'),
      status: z.enum(['new', 'actioned', 'dismissed', 'pending']).optional(),
      since: z.string().optional().describe('ISO date, only findings created on or after.'),
      limit: z.number().min(1).max(200).optional(),
    },
    async (args) => callRest('/api/mcp/email-findings', args, bearer),
  );

  server.tool(
    'list_packs',
    'Lists the user\'s document packs: dispute evidence bundles, mortgage or lender packs, tax year packs and insurance claim packs, with what each is missing and whether it has been built. Use get_pack for the full checklist and a download link.',
    {
      type: z.enum(['dispute_evidence', 'lender', 'tax_year', 'insurance_claim']).optional(),
      limit: z.number().min(1).max(50).optional(),
    },
    async (args) => callRest('/api/mcp/packs', args, bearer),
  );

  server.tool(
    'get_pack',
    'Gets one document pack by id (from list_packs): its checklist, the documents in it and, when built, a download link for the ZIP that works for 10 minutes. Read only: it never builds or shares a pack.',
    { id: z.string().regex(/^[0-9a-f-]{36}$/i).describe('Pack id from list_packs.') },
    async ({ id }) => callRest(`/api/mcp/packs/${encodeURIComponent(id)}`, {}, bearer),
  );

  return server;
}

async function handle(req: NextRequest): Promise<Response> {
  // Authenticate ONCE here so a bad or non-Pro token fails on connect
  // rather than on the first tool call, which is a far clearer failure
  // for someone setting up a connector. authenticateMcp returns a ready
  // NextResponse on failure.
  const auth = await authenticateMcp(req);
  if (!isAuthSuccess(auth)) return auth;

  // Normalise the credential BEFORE proxying.
  //
  // authenticateMcp accepts the token either as an Authorization header
  // OR as a ?token= query parameter. The transport check above therefore
  // passes for both. But this route proxies each tool to its REST route
  // by forwarding the Authorization HEADER, so a caller who authenticated
  // by query param used to connect fine, list tools fine, and then fail
  // on every single tool call with "invalid token".
  //
  // That matters because it is not a hypothetical: ChatGPT's developer
  // mode supports OAuth or no auth and does NOT allow custom headers, so
  // the query parameter is the only way to connect it. Half-working is
  // the worst outcome here, because the tool scan succeeds and the
  // failure only shows up later, in normal use.
  const queryToken = new URL(req.url).searchParams.get('token');
  const bearer =
    req.headers.get('authorization') || (queryToken ? `Bearer ${queryToken}` : '');

  const server = createAssistantServer(bearer);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // stateless, same as the founder server
  });

  await server.connect(transport);
  return transport.handleRequest(req);
}

export async function POST(req: NextRequest) {
  return handle(req);
}

export async function GET(req: NextRequest) {
  // Unauthenticated health check, so a connector can be pointed here and
  // verified before a token is involved. Mirrors /api/mcp.
  if (!req.headers.get('accept')?.includes('text/event-stream')) {
    return NextResponse.json(
      {
        status: 'ok',
        server: SERVER_NAME,
        version: SERVER_VERSION,
        tools: TOOL_COUNT,
        auth: 'Bearer pbk_… token from /dashboard/settings/mcp. Pro plan required.',
        note: 'Read-only view of your own Paybacker data. No tool here can move money or change anything.',
      },
      { headers: { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' } },
    );
  }
  return handle(req);
}

export async function DELETE(req: NextRequest) {
  return handle(req);
}

export async function PUT() {
  return NextResponse.json({ error: 'Method not allowed' }, { status: 405 });
}

export async function PATCH() {
  return NextResponse.json({ error: 'Method not allowed' }, { status: 405 });
}
