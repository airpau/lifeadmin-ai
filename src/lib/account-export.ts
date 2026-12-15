// A personal data archive should contain the member's records without
// reusable credentials, provider consent IDs or internal retry diagnostics.
const internal = /(?:^|_)(?:token|secret|password|api_key|consent_id|consent_request_id|account_identifications_hashes|revoke_last_error)(?:_|$)/i;

export function exportRecord(row: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(row).filter(([key]) => !internal.test(key)));
}
