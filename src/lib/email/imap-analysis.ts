import { decryptPassword, scanEmailsViaImap } from '@/lib/imap-scanner';
import { classify } from './classify';

export interface ImapCredentials {
  imap_host: string | null;
  imap_port: number | null;
  imap_username: string | null;
  imap_password_encrypted: string | null;
}

export async function scanImap(
  conn: ImapCredentials & { id: string; user_id: string; email_address: string },
  options: { sinceISO: string | null; lookbackDays: number; fetchDeadlineAt: number; onClassify?: () => Promise<void> },
) {
  if (!conn.imap_host || !conn.imap_port || !conn.imap_password_encrypted) {
    throw new Error('Incomplete IMAP connection.');
  }
  const { emails, partial } = await scanEmailsViaImap(
    conn.imap_host, conn.imap_port, conn.imap_username || conn.email_address,
    decryptPassword(conn.imap_password_encrypted), options.lookbackDays, options.sinceISO, options.fetchDeadlineAt,
  );
  if (!emails.length) return { opportunities: [], emailsFound: 0, emailsScanned: 0, partial };
  const opportunities = await classify(
    // IMAP UIDs and UIDVALIDITY can be identical in two unrelated inboxes.
    emails.map(m => ({ ...m, id: conn.id + '-' + m.id, from: m.sender, body: m.bodyPreview })), 'imap',
    { userId: conn.user_id, onClassify: options.onClassify },
  );
  return { opportunities, emailsFound: emails.length, emailsScanned: emails.length, partial };
}
