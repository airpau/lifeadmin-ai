// An empty optional field is different from a malformed one. Never silently
// change the value of a claim when removing currency formatting.
export function checkAmount(value: unknown): number | null | 'invalid' {
  if (value == null || (typeof value === 'string' && !value.trim())) return null;
  if (typeof value !== 'string' && typeof value !== 'number') return 'invalid';
  const raw = String(value).trim();
  if (!/^£?\s*(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(raw)) return 'invalid';
  const amount = Number(raw.replace(/[£,\s]/g, ''));
  return amount > 0 && amount < 1_000_000 ? amount : 'invalid';
}

export function isIncidentDate(value: unknown, now = new Date()) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value && value <= today;
}
