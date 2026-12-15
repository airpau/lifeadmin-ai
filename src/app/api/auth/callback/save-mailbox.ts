import type { SupabaseClient } from '@supabase/supabase-js';
import { PROVIDER_TYPE_ALIASES, type OAuthScanProvider } from '@/lib/email/oauth-connections';
import { encryptToken } from '@/lib/email/token-crypto';

interface MailboxGrant {
  userId: string;
  provider: OAuthScanProvider;
  email: string;
  accessToken: string;
  refreshToken?: string | null;
  expiry: string;
}

export async function saveMailbox(admin: SupabaseClient, grant: MailboxGrant) {
  // A reconnect must preserve the mailbox id, scan history, custom settings
  // and the previous refresh token when the provider omits a replacement.
  // Never overwrite a different provider that happens to share the address.
  const credentials = {
    provider_type: grant.provider,
    auth_method: 'oauth',
    access_token: encryptToken(grant.accessToken),
    ...(grant.refreshToken ? { refresh_token: encryptToken(grant.refreshToken) } : {}),
    token_expiry: grant.expiry,
    status: 'active',
    last_error: null,
    last_error_at: null,
    archived_at: null,
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await admin.from('email_connections')
    .update(credentials)
    .eq('user_id', grant.userId)
    .eq('email_address', grant.email)
    .eq('auth_method', 'oauth')
    .in('provider_type', PROVIDER_TYPE_ALIASES[grant.provider])
    .select('id');

  if (error || data?.length) return { error };
  return admin.from('email_connections').insert({
    ...credentials,
    user_id: grant.userId,
    email_address: grant.email,
  });
}
