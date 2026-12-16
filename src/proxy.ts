import { isRetiredApi, isRetiredPage, retiredResponse } from './lib/retired-routes';
import { syncAttribution } from './lib/analytics/attribution';
import { returnPath } from './app/auth/flow';
import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (isRetiredApi(path)) return retiredResponse();
  if (isRetiredPage(path)) return NextResponse.redirect(new URL('/dashboard', request.url));

  // Keep all writes, including attribution, refresh and sign-out cookies,
  // when the session check replaces the response or a gate redirects.
  const pending = NextResponse.next();
  function withCookies(response: NextResponse) {
    for (const cookie of pending.cookies.getAll()) response.cookies.set(cookie);
    return response;
  }
  const redirect = (url: URL) => withCookies(NextResponse.redirect(url));

  syncAttribution(request, pending, request.nextUrl.searchParams);

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          cookiesToSet.forEach(({ name, value, options }) =>
            pending.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const isWaitlistMode = process.env.NEXT_PUBLIC_WAITLIST_MODE === 'true';

  // Waitlist mode: redirect signup and unauthenticated dashboard to home
  if (isWaitlistMode) {
    if (request.nextUrl.pathname === '/auth/signup' && !user) {
      return redirect(new URL('/', request.url));
    }
    if (request.nextUrl.pathname.startsWith('/dashboard') && !user) {
      return redirect(new URL('/', request.url));
    }
  }

  // Protect dashboard routes (non-waitlist or fallback)
  if (request.nextUrl.pathname.startsWith('/dashboard') && !user) {
    const loginUrl = new URL('/auth/login', request.url);
    const redirectPath = request.nextUrl.pathname + request.nextUrl.search;
    loginUrl.searchParams.set('redirect', redirectPath);
    return redirect(loginUrl);
  }

  // Server-side terms-accepted gate. Any authenticated user without a
  // recorded `terms_accepted_at` in user_metadata gets bounced to
  // /auth/accept-terms before they can reach /dashboard or /onboarding.
  // This is the backstop to the /auth/signup client-side consent
  // checkbox — it catches OAuth signups that bypassed the gate, legacy
  // accounts that pre-date the feature, and anyone who edited DOM to
  // re-enable a disabled button. The accept-terms page auto-drains the
  // sessionStorage consent blob from fresh OAuth signups, so normal
  // signups pass through invisibly.
  const needsTermsGate =
    user &&
    !user.user_metadata?.terms_accepted_at &&
    (request.nextUrl.pathname.startsWith('/dashboard') ||
      request.nextUrl.pathname.startsWith('/onboarding'));
  if (needsTermsGate) {
    const url = new URL('/auth/accept-terms', request.url);
    url.searchParams.set('next', request.nextUrl.pathname + request.nextUrl.search);
    return redirect(url);
  }

  // Admin-only path protection
  if (request.nextUrl.pathname.startsWith('/dashboard/admin') && user) {
    const adminEmails = (process.env.NEXT_PUBLIC_ADMIN_EMAILS || 'aireypaul@googlemail.com').split(',');
    if (!adminEmails.includes(user.email || '')) {
      return redirect(new URL('/dashboard', request.url));
    }
  }

  // Keep supporting password emails that link directly to the update
  // page. Exchange their single-use PKCE code on the server, once.
  const { pathname, searchParams } = request.nextUrl;
  if (pathname === '/auth/update-password') {
    if (searchParams.has('error')) return redirect(new URL('/auth/reset-password?error=recovery', request.url));
    const code = searchParams.get('code');
    if (code) {
      const callback = new URL('/auth/callback', request.url);
      callback.searchParams.set('code', code);
      callback.searchParams.set('next', pathname);
      return redirect(callback);
    }
  }

  // Callback, recovery and consent pages need the authenticated session.
  if (user && (pathname === '/auth/login' || pathname === '/auth/signup')) {
    const destination = returnPath(searchParams.get('redirect')) ?? '/dashboard';
    return redirect(new URL(destination, request.url));
  }

  // Deals page is available to all users (affiliate revenue)
  // Scanner shows "coming soon" on the page itself
  // No tier gating needed at middleware level

  return withCookies(NextResponse.next({ request }));
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
