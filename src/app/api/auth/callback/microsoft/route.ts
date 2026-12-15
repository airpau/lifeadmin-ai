import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createClient as createAdminClient } from '@supabase/supabase-js';
import { exchangeMicrosoftCode } from '@/lib/outlook';
import { verifyOAuthState, readOAuthNonceCookie, clearOAuthNonceCookie } from '@/lib/oauth-state';
import { saveMailbox } from '../save-mailbox';

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  const state = searchParams.get('state');
  const error = searchParams.get('error');

  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://paybacker.co.uk';
  let returnPath = '/dashboard/profile';

  // Every response from here on clears the one-time nonce cookie.
  const redirect = (to: string) => clearOAuthNonceCookie(NextResponse.redirect(to), 'outlook');

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return redirect(`${baseUrl}${returnPath}?error=${encodeURIComponent('Not logged in. Please log in and try again.')}`);
  }

  // Signed state check (this callback previously never looked at state):
  // HMAC, purpose, 15 minute expiry, nonce cookie, and user id match.
  const check = verifyOAuthState(state, {
    purpose: 'outlook',
    nonceCookie: readOAuthNonceCookie(request, 'outlook'),
    sessionUserId: user.id,
  });
  if (!check.ok) {
    console.error('[outlook-callback] Rejected OAuth state:', check.reason);
    return redirect(
      `${baseUrl}${returnPath}?error=${encodeURIComponent('Outlook connection could not be verified. Please try connecting again.')}`
    );
  }

  if (check.onboarding) returnPath = '/onboarding';
  const failed = () => redirect(`${baseUrl}${returnPath}?error=outlook_auth_failed`);
  if (error === 'access_denied') return redirect(`${baseUrl}${returnPath}?error=access_denied`);
  if (error || !code) return failed();

  let tokens;
  try {
    tokens = await exchangeMicrosoftCode(code);
  } catch {
    return failed();
  }
  if (!tokens.email) return failed();

  // Step 2: Save to database
  try {
    const admin = createAdminClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );

    const expiry = new Date(Date.now() + tokens.expires_in * 1000).toISOString();

    const { error: saveError } = await saveMailbox(admin, {
      userId: user.id,
      provider: 'outlook',
      email: tokens.email,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiry,
    });
    if (saveError) {
      console.error('[microsoft-callback] Could not save mailbox:', saveError.code);
      return failed();
    }

    return redirect(`${baseUrl}${returnPath}?outlook_connected=true`);
  } catch {
    return failed();
  }
}
