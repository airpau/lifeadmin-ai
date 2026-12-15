import { createClient } from '@/lib/supabase/server';
import { NextResponse, type NextRequest } from 'next/server';
import { returnPath } from '../flow';

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get('code');
  const next = searchParams.get('next');
  const recovering = next === '/auth/update-password';
  const destination = returnPath(next) ?? '/dashboard';

  if (code && !searchParams.has('error')) {
    try {
      const supabase = await createClient();
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (!error) {
        return NextResponse.redirect(new URL(recovering ? '/auth/update-password' : destination, origin));
      }
    } catch {
      // A network failure should offer a retry, just like an expired code.
    }
  }

  const retry = new URL(recovering ? '/auth/reset-password' : '/auth/login', origin);
  retry.searchParams.set('error', recovering ? 'recovery' : 'callback');
  if (!recovering && destination !== '/dashboard') retry.searchParams.set('redirect', destination);
  return NextResponse.redirect(retry);
}
