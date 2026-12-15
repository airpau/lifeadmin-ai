import { logAnthropicCall } from '@/lib/cost-ledger';
import { logClaudeCall } from '@/lib/claude-rate-limit';
import { detectionRules, parseFindings, senderKey, type MailEvidence } from './scan-evidence';

type Message = MailEvidence & { date: string; from: string };
type Options = { userId?: string | null; onClassify?: () => Promise<void> };

/** Use compact local evidence IDs to avoid asking the model to reproduce
 * long Graph IDs. Keep the date, subject and excerpt tied to each message.
 */
export function buildEvidence(messages: Message[]) {
  const groups = new Map<string, Message[]>();
  const evidence: Message[] = [];
  for (const message of [...messages].sort((a, b) => Date.parse(b.date) - Date.parse(a.date))) {
    const key = senderKey(message.from);
    const group = groups.get(key) ?? [];
    if (group.length < 8) {
      group.push({ ...message, id: String(evidence.length + 1) });
      evidence.push(message);
    }
    groups.set(key, group);
  }
  const maxChars = Math.min(1200, Math.floor(280_000 / Math.max(1, evidence.length)));
  const summary = Array.from(groups.values(), group => ({
    from: group[0].from.slice(0, 180),
    messages: group.map((m, index) => ({
      emailId: m.id, date: m.date.slice(0, 65), subject: m.subject.slice(0, 200),
      excerpt: index < 3 ? (m.body || m.snippet || '').slice(0, maxChars) : undefined,
    })),
  }));
  return { summary: JSON.stringify(summary), evidence, senders: groups.size };
}

export async function classify(
  messages: Message[], source: 'gmail' | 'outlook' | 'imap', options?: Options,
) {
  if (!messages.length) return [];
  const { summary, evidence, senders } = buildEvidence(messages);
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic({ timeout: 42_000, maxRetries: 0 });
  const model = 'claude-haiku-4-5-20251001';
  logClaudeCall({
    userId: options?.userId ?? source + '-scan', route: 'lib/email/classify/' + source, model,
    estimatedInputTokens: Math.round(summary.length / 4) + 1000, estimatedOutputTokens: 4000,
  });
  await options?.onClassify?.();
  const message = await client.messages.create({
    model, max_tokens: 8192,
    system: `Review UK consumer emails for confirmed charges, bills, disputes, savings and deadlines. Today is ${new Date().toISOString().slice(0, 10)}.
${detectionRules}
Return only a JSON array. Ignore adverts, charity mail, newsletters, unrelated personal, legal and court correspondence.
Prefer the most recent reliable evidence for each distinct service, with confidence 60 or higher. A supplier response to a complaint is dispute_response. Include each distinct response.
Identify paid recurring plans (subscription), renewals, cancellation confirmations, trial expiry, actual upcoming payments, bills, contract terms and deals ending.
For price increases and direct debit advance notices extract old and new prices and the effective date. For bills extract the actual amount and due date. For cancellations use the effective date as nextPaymentDate. Use exact dates only. Interpret dated evidence using UK DD/MM/YYYY and the message date.
Flag specific refund opportunities, flight delays, tax rebates, debt disputes, insurance renewals and government deadlines. Never promise eligibility or savings.
Each item must have:
- emailId (the supplied numeric string), provider (company name), title (max 80 chars), description (one sentence describing the evidence and a useful next step), confidence (number 60-100)
- type: subscription, forgotten_subscription, bill, contract, renewal, insurance_renewal, price_increase, deal_expiry, upcoming_payment, trial_expiry, dispute_response, cancellation_confirmation, dd_advance_notice, tax_rebate, flight_delay, debt_dispute, refund_opportunity or government
- category: streaming, software, fitness, broadband, mobile, utility, insurance, loan, credit_card, mortgage, council_tax, transport, food, shopping, gambling or other
- suggestedAction: track, cancel, switch_deal, dispute, claim_refund, claim_compensation or monitor
- urgency: immediate, soon or routine
Include these fields only where available:
- paymentAmount (actual GBP amount charged or due), previousAmount, amount (actual refund or compensation only), paymentFrequency (monthly, quarterly, yearly or one-time)
- contractEndDate, nextPaymentDate, priceChangeDate as YYYY-MM-DD
- correspondenceType for disputes: acknowledgement, rejection, resolution, escalation or holding_reply.`,
    messages: [{ role: 'user', content: summary }],
  });
  logAnthropicCall({
    model, userId: options?.userId ?? null, endpoint: 'lib/email/classify/' + source,
    inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens, metadata: { senders },
  });
  if (message.stop_reason === 'max_tokens') throw new Error('Incomplete inbox analysis.');
  const block = message.content.find(part => part.type === 'text');
  const aliases = evidence.map((m, index) => ({ ...m, id: String(index + 1) }));
  return parseFindings(block?.text, aliases).map(item => ({
    ...item, emailId: evidence[Number(item.emailId) - 1]?.id ?? '',
  }));
}
