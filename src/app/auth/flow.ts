// Shared by the auth forms, callback and proxy. Only use root-relative app
// destinations. Resolve dot segments before handing a path to the router.
const base = 'https://paybacker.invalid';

export function returnPath(input: string | null): string | null {
  if (!input?.startsWith('/') || input.startsWith('//') || input.includes('\\') || /[\r\n\t]/.test(input)) return null;
  const url = new URL(input, base);
  if (url.origin !== base || url.pathname.startsWith('//') || /^\/auth(?:\/|$)/.test(url.pathname)) return null;
  return url.pathname + url.search + url.hash;
}

export function signupPath(destination: string | null) {
  const url = new URL(returnPath(destination) ?? '/onboarding', base);
  url.searchParams.set('signup', '1');
  return url.pathname + url.search + url.hash;
}

export const passwordRules = [
  { id: 'length', label: 'At least 8 characters', test: (v: string) => v.length >= 8 },
  { id: 'letter', label: 'Contains a letter', test: (v: string) => /[A-Za-z]/.test(v) },
  { id: 'number', label: 'Contains a number', test: (v: string) => /\d/.test(v) },
] as const;

export function validPassword(password: string) {
  return passwordRules.every(rule => rule.test(password));
}

export function validMobile(input: string) {
  const phone = input.trim();
  if (!phone) return true;
  return /^\+?[\d ()-]+$/.test(phone) && /^\d{7,15}$/.test(phone.replace(/\D/g, ''));
}
