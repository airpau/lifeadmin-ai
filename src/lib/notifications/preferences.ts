import { EVENT_CATALOG, getEventMeta, type NotificationEventType } from './events';

export type ChannelState = { email: boolean; telegram: boolean; whatsapp: boolean; push: boolean };
interface PutBody {
  events?: Array<ChannelState & { event: NotificationEventType }>;
  quiet_hours_start?: string | null;
  quiet_hours_end?: string | null;
  newsletter_opted_in?: boolean;
  digest_frequency?: 'daily' | 'weekly' | 'off';
}

export function trimTimeOfDay(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return /^((?:[01]\d|2[0-3]):[0-5]\d)(?::[0-5]\d)?$/.exec(value)?.[1] ?? null;
}

export function validPreferences(value: unknown): value is PutBody {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const body = value as PutBody;
  if (!Object.keys(body).length || Object.keys(body).some(key =>
    !['events', 'quiet_hours_start', 'quiet_hours_end', 'newsletter_opted_in', 'digest_frequency'].includes(key))) return false;
  if (body.events !== undefined) {
    if (!Array.isArray(body.events) || body.events.length > EVENT_CATALOG.length) return false;
    const seen = new Set<string>();
    for (const row of body.events) {
      if (!row || !getEventMeta(row.event) || seen.has(row.event)) return false;
      if (![row.email, row.telegram, row.whatsapp, row.push].every(flag => typeof flag === 'boolean')) return false;
      seen.add(row.event);
    }
  }
  if (body.newsletter_opted_in !== undefined && typeof body.newsletter_opted_in !== 'boolean') return false;
  if (body.digest_frequency !== undefined && !['daily', 'weekly', 'off'].includes(body.digest_frequency)) return false;
  const start = body.quiet_hours_start;
  const end = body.quiet_hours_end;
  if (start === undefined && end === undefined) return true;
  if ((start === null || start === '') && (end === null || end === '')) return true;
  return !!trimTimeOfDay(start) && !!trimTimeOfDay(end) && trimTimeOfDay(start) !== trimTimeOfDay(end);
}

export function eventRows(userId: string, events: NonNullable<PutBody['events']>, isPro: boolean) {
  return events.flatMap(row => {
    const meta = getEventMeta(row.event);
    if (!meta || (meta.proOnly && !isPro)) return [];
    return [{
      user_id: userId,
      event_type: row.event,
      email: meta.allowedChannels.includes('email') && row.email,
      telegram: meta.allowedChannels.includes('telegram') && row.telegram,
      whatsapp: isPro && meta.allowedChannels.includes('whatsapp') && row.whatsapp,
      push: meta.allowedChannels.includes('push') && row.push,
      updated_at: new Date().toISOString(),
    }];
  });
}

// The database stores a DATE. Mutes end at the start of that UTC day,
// matching the dispatcher and the dates a member selects in chat.
export function pauseDate(days: number, now = new Date()) {
  return new Date(now.getTime() + days * 86400000).toISOString().slice(0, 10);
}

export function validPauseDate(date: unknown, now = new Date()): date is string {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const time = Date.parse(date);
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(date)
    && date > pauseDate(0, now) && date <= pauseDate(30, now);
}

export function bulkEvents(channel: keyof ChannelState, enable: boolean) {
  return EVENT_CATALOG.filter(event =>
    event.allowedChannels.includes(channel) && (enable ? event.group !== 'marketing' : !event.mandatory));
}
