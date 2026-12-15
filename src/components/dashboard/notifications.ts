import { isRetiredPage } from '@/lib/retired-routes';

export const readEvent = 'paybacker:notification-read';

export function notificationDestination(link: string | null, origin: string) {
  if (!link) return null;
  try {
    const url = new URL(link, origin);
    const path = decodeURIComponent(url.pathname);
    if (url.origin !== origin || !/^\/dashboard(?:\/|$)/.test(path) || isRetiredPage(path)) return null;
    return url.pathname + url.search + url.hash;
  } catch {
    return null;
  }
}

// The full inbox and its toolbar popover share one read state. Dispatch
// only after the server accepts the change so failed requests can be retried.
export async function markNotificationsRead(id?: string) {
  const response = await fetch('/api/notifications/mark-read', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(id ? { id } : { all: true }),
  });
  if (!response.ok) throw new Error('Could not save');
  window.dispatchEvent(new CustomEvent(readEvent, { detail: { id } }));
}

export function markRows<T extends { id: string; read_at: string | null }>(items: T[], id?: string): T[] {
  const readAt = new Date().toISOString();
  return items.map(item => !item.read_at && (!id || item.id === id) ? { ...item, read_at: readAt } : item);
}
