// The signup redirect may be logged or forwarded by email. Keep the user's
// words in this tab only, and never carry an account/reference number.
export const DRAFT_KEY = 'pb_case_draft';
const lifetime = 30 * 60_000;

export interface CaseDraft {
  type: string;
  issue: string;
  provider?: string;
  amount?: string;
  outcome?: string;
  incidentDate?: string;
}

export function signupForDraft(source: 'check' | 'homepage_demo', type: string) {
  const params = new URLSearchParams({ new: '1', type, draft: '1' });
  const signup = new URLSearchParams({ from: source, redirect: '/dashboard/disputes?' + params });
  return '/auth/signup?' + signup;
}

export function rememberDraft(draft: CaseDraft) {
  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, expires: Date.now() + lifetime }));
  } catch {
    // Signup must still work when browser storage is unavailable.
  }
}

export function readDraft(type: string | null): CaseDraft | null {
  if (!type) return null;
  try {
    const draft = JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? 'null');
    if (draft?.type !== type || typeof draft.expires !== 'number' || draft.expires <= Date.now()) return null;
    if (typeof draft.issue !== 'string') return null;
    return {
      type, issue: draft.issue.slice(0, 1200),
      provider: typeof draft.provider === 'string' ? draft.provider.slice(0, 120) : '',
      amount: typeof draft.amount === 'string' ? draft.amount : '',
      outcome: typeof draft.outcome === 'string' ? draft.outcome.slice(0, 240) : '',
      incidentDate: typeof draft.incidentDate === 'string' ? draft.incidentDate : '',
    };
  } catch {
    return null;
  }
}

export function forgetDraft() {
  try { sessionStorage.removeItem(DRAFT_KEY); } catch { /* private browsing */ }
}
