/** Quote every cell, including line breaks. Keep untrusted text inert in spreadsheet apps. */
function cell(value: unknown): string {
  const text = value == null ? '' : String(value);
  const formula = typeof value === 'string' && /^(?:\s*[=+@\-＝＋＠－]|[ \u00a0]*[\t\r\n])/.test(text);
  return '"' + (formula ? "'" : '') + text.replaceAll('"', '""') + '"';
}

export function createCsv(columns: Record<string, string>, rows: Record<string, unknown>[]) {
  const keys = Object.keys(columns);
  return '\uFEFF' + [columns, ...rows].map(row => keys.map(key => cell(row[key])).join(',')).join('\r\n') + '\r\n';
}

export const exportColumns = {
  subscriptions: {
    provider_name: 'Provider', category: 'Category', amount: 'Amount (£)', billing_cycle: 'Frequency',
    status: 'Status', next_billing_date: 'Next payment', contract_end_date: 'Contract end',
  },
  disputes: {
    provider_name: 'Provider', issue_type: 'Issue', status: 'Status', disputed_amount: 'Disputed (£)',
    money_recovered: 'Recovered (£)', created_at: 'Created',
  },
} as const;
