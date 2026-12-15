import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createClient as createAdminClient } from '@supabase/supabase-js';
import { exchangeCodeForTokens } from '@/lib/gmail';
import { verifyOAuthState, readOAuthNonceCookie, clearOAuthNonceCookie } from '@/lib/oauth-state';
import { encryptToken } from '@/lib/email/token-crypto';
import { saveMailbox } from '../save-mailbox';
import { shouldWriteLegacyGmailTokens } from '@/lib/email/oauth-connections';

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  const state = searchParams.get('state');
  const error = searchParams.get('error');

  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://paybacker.co.uk';
  let returnPath = '/dashboard/profile';

  // Every response from here on clears the one-time nonce cookie.
  const redirect = (to: string) => clearOAuthNonceCookie(NextResponse.redirect(to), 'gmail');

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    console.error('[google-callback] Not logged in');
    return redirect(`${baseUrl}/auth/login`);
  }

  // Signed state: HMAC, purpose, 15 minute expiry, nonce matches the
  // httpOnly cookie set when this flow started, and the user id in the
  // state is the logged-in user. Previously only the user id was
  // compared and the timestamp was never checked.
  const check = verifyOAuthState(state, {
    purpose: 'gmail',
    nonceCookie: readOAuthNonceCookie(request, 'gmail'),
    sessionUserId: user.id,
  });
  if (!check.ok) {
    console.error('[google-callback] Rejected OAuth state:', check.reason);
    return redirect(
      `${baseUrl}${returnPath}?error=${encodeURIComponent('Gmail connection could not be verified. Please try connecting again.')}`
    );
  }

  if (check.onboarding) returnPath = '/onboarding';
  const failed = () => redirect(`${baseUrl}${returnPath}?error=gmail_auth_failed`);
  if (error === 'access_denied') return redirect(`${baseUrl}${returnPath}?error=access_denied`);
  if (error || !code) return failed();

  try {
    const tokens = await exchangeCodeForTokens(code);
    const expiry = new Date(Date.now() + tokens.expires_in * 1000).toISOString();

    const admin = createAdminClient(
      (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim(),
      (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim()
    );

    const { error: saveError } = await saveMailbox(admin, {
      userId: user.id,
      provider: 'google',
      email: tokens.email,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiry,
    });
    if (saveError) {
      console.error('[google-callback] Could not save mailbox:', saveError.code);
      return failed();
    }

    // Legacy gmail_tokens row (one per user). Scanning no longer reads
    // it; it is kept for old readers only. Only (re)written when there is
    // no row yet, when it is this same mailbox, or when it points at a
    // mailbox that is no longer connected, so linking a second Gmail does
    // not repoint it.
    if (await shouldWriteLegacyGmailTokens(admin, user.id, tokens.email)) {
      const { error: gmailErr } = await admin.from('gmail_tokens').upsert({
        user_id: user.id,
        email: tokens.email,
        access_token: encryptToken(tokens.access_token),
        // Omitted (not nulled) when Google sends none, as before.
        ...(tokens.refresh_token ? { refresh_token: encryptToken(tokens.refresh_token) } : {}),
        token_expiry: expiry,
        scopes: 'gmail.readonly userinfo.email',
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id' });

      if (gmailErr) {
        console.error('[google-callback] gmail_tokens upsert error:', gmailErr);
      }
    }

    return redirect(`${baseUrl}${returnPath}?gmail_connected=true`);
  } catch {
    return failed();
  }
}
