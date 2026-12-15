import { calendarDate } from './inbox-review';

type Reminder = { id: string; provider_name: string; next_billing_date: string };

// Keep content lines within the iCalendar limit, including the leading
// whitespace on continuation lines. A provider name may contain emoji.
function fold(line: string) {
  const encoder = new TextEncoder();
  let result = '';
  let bytes = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (bytes + size > 75) {
      result += '\r\n ';
      bytes = 1;
    }
    bytes += size;
    result += char;
  }
  return result;
}

export function calendarReminder(bill: Reminder, now = new Date()): string {
  const day = calendarDate(bill.next_billing_date);
  if (!day) throw new Error('A valid bill date is required.');
  const provider = bill.provider_name.replace(/[\r\n]+/g, ' ').replace(/[\\,;]/g, '\\$&');
  const date = day.replaceAll('-', '');
  const timestamp = now.toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z';
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Paybacker//Bill reminder//EN',
    'BEGIN:VEVENT', 'UID:' + encodeURIComponent(bill.id) + '-' + date + '@paybacker.co.uk',
    'DTSTAMP:' + timestamp, 'DTSTART;VALUE=DATE:' + date,
    'SUMMARY:' + provider + ' payment due', 'TRANSP:TRANSPARENT',
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-P1D',
    'DESCRIPTION:' + provider + ' payment due tomorrow', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR', '',
  ].map(fold).join('\r\n');
}

export function downloadReminder(bill: Reminder): void {
  const file = new Blob([calendarReminder(bill)], { type: 'text/calendar;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = 'bill-' + bill.next_billing_date + '.ics';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
