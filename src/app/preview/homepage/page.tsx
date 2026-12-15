'use client';

/**
 * LIVE homepage — this component IS the production homepage, rendered
 * at `/` via the server-component shell in `src/app/page.tsx` (which
 * owns the route metadata). It also remains reachable at
 * /preview/homepage for design iteration.
 *
 * Dynamic homepage design ported from
 *   design_handoff_paybacker_homepage/index.html
 * with scroll-driven dynamism (intersection-observer reveals,
 * animated counters, scroll progress bar, sticky conversion CTA).
 *
 * Everything is wrapped in `.m-v2-root` so the scoped stylesheet at
 * `./styles.css` cannot leak onto the dashboard or any other surface.
 *
 * Content rules (see redesign/CONTENT_SOURCES_OF_TRUTH.md):
 *   - No fabricated specific savings claims.
 *   - Member counts are forbidden.
 *   - No testimonials anywhere: first-launch trust would suffer from
 *     unverifiable named quotes.
 *   - No outcome guarantees, ever. We say what the product does, never
 *     what a company or an ombudsman will decide.
 *   - The success-fee benchmark is "services that take a percentage",
 *     never solicitors or law firms.
 */

import SocialLinks from '@/components/SocialLinks';
import Link from 'next/link';
import { signupForDraft, rememberDraft } from '@/lib/check/draft';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import PublicMenu from '@/components/PublicMenu';
import BillExample from './BillExample';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  DisputesDemo,
  PocketAgentDemo,
  SubscriptionsDemo,
  DealsDemo,
} from './demos';
import {
  SubscriptionsMobileMock,
  DisputesMobileMock,
  PocketAgentMobileMock,
} from './mobile-mocks';
import { createClient } from '@/lib/supabase/client';
import { TIER_PRICE_GBP } from '@/lib/tier-rank';
import './styles.css';

// React.CSSProperties doesn't know about CSS custom properties.
type CSSVarProperties = CSSProperties & Record<`--${string}`, string | number>;

// ---------------------------------------------------------------------------
// Household pricing — derived, never transcribed.
//
// The rest of this page still hardcodes the Free/Essential/Pro headline
// numbers (they have not moved since launch). Household has moved once
// already (£14.99 → £19.99 on 2026-08-21), so its numbers are computed from
// TIER_PRICE_GBP — the same table the Stripe webhook reports sale amounts
// from — rather than typed in and left to rot.
// ---------------------------------------------------------------------------
const money = (n: number) => `£${n.toFixed(2)}`;
const householdAnnualSaving = TIER_PRICE_GBP.household.monthly * 12 - TIER_PRICE_GBP.household.yearly;
const householdSavingPercent = Math.round(
  (householdAnnualSaving / (TIER_PRICE_GBP.household.monthly * 12)) * 100,
);

// ---------------------------------------------------------------------------
// Reveal — scroll-triggered fade/slide
// ---------------------------------------------------------------------------
type RevealProps = {
  children: ReactNode;
  className?: string;
  delay?: number;
  as?:
    | 'div'
    | 'section'
    | 'article'
    | 'header'
    | 'footer'
    | 'ul'
    | 'li'
    | 'span'
    | 'p'
    | 'h2'
    | 'h3';
};
function Reveal({ children, className = '', delay = 0, as: Tag = 'div' }: RevealProps) {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    if (!node) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced || typeof IntersectionObserver === 'undefined') {
      node.classList.add('in');
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            setInView(true);
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: '0px 0px -40px 0px' }
    );
    io.observe(node);
    return () => io.disconnect();
  }, [node]);

  const classes = ['reveal', inView ? 'in' : '', className].filter(Boolean).join(' ');
  const style: CSSProperties | undefined = delay ? { transitionDelay: `${delay}ms` } : undefined;

  return <Tag ref={setNode} className={classes} style={style}>{children}</Tag>;
}

// ---------------------------------------------------------------------------
// Counter — animated count-up on scroll into view
// ---------------------------------------------------------------------------
type CounterProps = {
  to: number;
  duration?: number;
  prefix?: string;
  suffix?: string;
  fractionDigits?: number;
  /**
   * Skip the count-up and render the final value immediately. Used for the
   * "100% of your refund you keep" stat — counting 0 → 100 there flashes
   * misleading intermediate numbers (e.g. "43%") that read as "you keep 43%".
   */
  instant?: boolean;
};
function Counter({
  to,
  duration = 1400,
  prefix = '',
  suffix = '',
  fractionDigits = 0,
  instant = false,
}: CounterProps) {
  const ref = useRef<HTMLSpanElement | null>(null);
  // Seed with the FINAL value, not 0. The server-rendered HTML (and the
  // first client render, which must match it) therefore always contains
  // the real number — "£1,000+", "30", "100%" — rather than "£0+". That
  // matters for anything that reads the markup without executing JS:
  // LLM crawlers, search engines, previews, no-JS browsers. The count-up
  // is a client-only flourish: the effect below drops the value back to 0
  // once hydrated and animates up when the element scrolls into view.
  const [value, setValue] = useState(to);
  const started = useRef(false);

  useEffect(() => {
    if (instant) return;
    const node = ref.current;
    if (!node || started.current) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // No animation available or wanted: leave the seeded final value alone.
    if (prefersReduced || typeof IntersectionObserver === 'undefined') return;
    let frame = 0;
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting || started.current) return;
          started.current = true;
          io.unobserve(entry.target);
          const start = performance.now();
          const tick = (now: number) => {
            const elapsed = now - start;
            const t = Math.min(1, elapsed / duration);
            const eased = 1 - Math.pow(1 - t, 4);
            setValue(to * eased);
            if (t < 1) frame = requestAnimationFrame(tick);
            else setValue(to);
          };
          frame = requestAnimationFrame(tick);
        });
      },
      { threshold: 0.4 }
    );
    io.observe(node);
    return () => {
      io.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [to, duration, instant]);

  const formatted = value.toLocaleString('en-GB', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });

  return (
    <span ref={ref}>
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}

// ---------------------------------------------------------------------------
// LiveRecoveredStat — first card in the stats grid
// ---------------------------------------------------------------------------
// Fetches the real recovered-so-far total from /api/stats/recovered (a
// public, cached, aggregate-only endpoint) and renders it as a live
// counter with a pulsing dot. Below the threshold the number is too
// small to be persuasive, so we keep showing the original static
// "typical household overcharge" card instead. The copy states only
// what users have recorded, never a promised outcome.
const LIVE_RECOVERED_THRESHOLD_GBP = 10000;

function LiveRecoveredStat() {
  const [liveTotal, setLiveTotal] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/stats/recovered')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { total_gbp?: number } | null) => {
        if (cancelled || !data) return;
        const total = Number(data.total_gbp);
        if (Number.isFinite(total)) setLiveTotal(total);
      })
      .catch(() => {
        // Static fallback card already covers the failure path.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (liveTotal !== null && liveTotal >= LIVE_RECOVERED_THRESHOLD_GBP) {
    return (
      <Reveal className="stat-card" delay={0}>
        <div className="label">
          <span className="live-dot" aria-hidden="true" />
          Recovered by Paybacker users so far
        </div>
        <div className="num">
          <Counter to={liveTotal} prefix="£" />
        </div>
        <div className="underline" />
        <div className="blurb">
          Real outcomes recorded by users when their disputes resolve. This
          number updates automatically.
        </div>
      </Reveal>
    );
  }

  return (
    <Reveal className="stat-card" delay={0}>
      <div className="label">Typical household overcharge</div>
      <div className="num">
        <Counter to={1000} prefix="£" suffix="+" /> <span className="unit">/yr</span>
      </div>
      <div className="underline" />
      <div className="blurb">
        Most of it hides in mid-contract price rises, forgotten subscriptions
        and estimated bills nobody checks. Paybacker can spot price changes in emailed bills.
      </div>
    </Reveal>
  );
}

// ---------------------------------------------------------------------------
// Nav — pill nav with scroll-shrink + scroll-progress bar
// ---------------------------------------------------------------------------
// Client-side auth probe used by the marketing nav / mobile drawer to
// swap "Sign in / Start free" → "Open Dashboard" for users who already
// have a valid Supabase session. Without this, signed-in users land
// here in a new tab, see the prominent "Sign in" button, and assume
// their session has expired — even though the cookie is still valid
// (proxy.ts has been refreshing it on every request). Returns:
//   null  → not yet resolved (initial server-matched render)
//   true  → logged in
//   false → logged out
function useIsLoggedIn(): boolean | null {
  const [isLoggedIn, setIsLoggedIn] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    const supabase = createClient();
    supabase.auth.getUser().then(({ data }) => {
      if (cancelled) return;
      setIsLoggedIn(!!data.user);
    }).catch(() => {
      if (cancelled) return;
      setIsLoggedIn(false);
    });
    // Pick up sign-in / sign-out that happened in another tab.
    const { data: sub } = supabase.auth.onAuthStateChange((_evt, session) => {
      if (cancelled) return;
      setIsLoggedIn(!!session?.user);
    });
    return () => {
      cancelled = true;
      sub.subscription.unsubscribe();
    };
  }, []);
  return isLoggedIn;
}

function Nav() {
  const [scrolled, setScrolled] = useState(false);
  const isLoggedIn = useIsLoggedIn();

  useEffect(() => {
    let rafId = 0;
    let ticking = false;
    const update = () => {
      ticking = false;
      const y = window.scrollY;
      setScrolled((prev) => {
        const next = y > 20;
        return next === prev ? prev : next;
      });
      const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const progress = Math.min(1, Math.max(0, y / max));
      document.documentElement.style.setProperty('--m-v2-progress', progress.toFixed(4));
    };
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      rafId = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      cancelAnimationFrame(rafId);
    };
  }, []);

  // Tuples: [label, href]. An href starting with `/` is a page route
  // (rendered as a Next Link); anything else (e.g. `#how`) is an
  // in-page anchor (rendered as a plain `<a>` so the browser handles
  // the smooth-scroll). Both desktop nav + mobile drawer iterate this
  // array so adding a route here surfaces it in both surfaces at once.
  const navLinks: ReadonlyArray<readonly [string, string]> = [
    ['How it works', '#how'],
    ['Product', '#features'],
    ['Deals', '#deals'],
    ['Pricing', '#pricing'],
    ['Blog', '/blog'],
    ['For Business', '/for-business'],
  ];

  return (
    <>
      <div className={`nav-shell${scrolled ? ' scrolled' : ''}`}>
        <nav className="nav-pill" aria-label="Primary">
          <Link className="nav-logo" href="/">
            <span className="pay">Pay</span>
            <span className="backer">backer</span>
          </Link>
          <div className="nav-links">
            {navLinks.map(([label, href]) =>
              href.startsWith('/') ? (
                <Link key={href} href={href}>{label}</Link>
              ) : (
                <a key={href} href={href}>{label}</a>
              )
            )}
          </div>
          <div className="nav-cta-row">
            {/*
              While the auth probe is in flight (`isLoggedIn === null`)
              we render the logged-out CTAs but visually hide them so
              the slot reserves layout (matches SSR + prevents layout
              shift) and signed-in users don't see a flash of
              "Sign in / Start free" before the probe resolves. Codex
              P2 on PR #450 — the whole point of this hook is to kill
              that flash.
            */}
            {isLoggedIn === true ? (
              <Link className="nav-start" href="/dashboard">
                Open Dashboard
              </Link>
            ) : isLoggedIn === false ? (
              <>
                <Link className="nav-signin" href="/auth/login">
                  Sign in
                </Link>
                <Link className="nav-start" href="/auth/signup">
                  Start free
                </Link>
              </>
            ) : (
              <span
                aria-hidden="true"
                style={{ visibility: 'hidden', display: 'inline-flex', gap: 'var(--m-v2-cta-gap, 8px)' }}
              >
                <span className="nav-signin">Sign in</span>
                <span className="nav-start">Start free</span>
              </span>
            )}
            <PublicMenu links={navLinks} loggedIn={isLoggedIn === true} />
          </div>
        </nav>
      </div>
      <div
        className="nav-progress"
        aria-hidden="true"
        style={{ ['--progress' as string]: 'var(--m-v2-progress, 0)' } as CSSVarProperties}
      />

    </>
  );
}

// ---------------------------------------------------------------------------
// HeroDemo — interactive issue picker with live citation preview
// ---------------------------------------------------------------------------
type Issue = { id: string; label: string; cite: string; placeholder: string };
const ISSUES: Issue[] = [
  {
    id: 'broadband_complaint',
    label: 'Mid-contract price rise (broadband / mobile)',
    cite: 'Ofcom General Conditions C1 + Consumer Rights Act 2015 s.49',
    placeholder: 'My Virgin bill jumped £12 without warning…',
  },
  {
    id: 'flight_compensation',
    label: 'Delayed or cancelled flight',
    cite: 'Regulation (EC) 261/2004 retained as UK261',
    placeholder: 'Easyjet to Malaga delayed 4h 20m on 14 Sept…',
  },
  {
    id: 'refund_request',
    label: 'Faulty goods or service',
    cite: 'Consumer Rights Act 2015 s.9, s.49 & s.20',
    placeholder: 'Sofa arrived with frame split, retailer refusing…',
  },
  {
    id: 'energy_dispute',
    label: 'Energy billing error',
    cite: 'Ofgem Standard Licence Conditions 21B & 31A',
    placeholder: 'British Gas estimated bill is £180 over my actual usage…',
  },
];

type DemoStatus = 'idle' | 'drafting' | 'ready';

function HeroDemo() {
  const [issueId, setIssueId] = useState<string>(ISSUES[0].id);
  const [desc, setDesc] = useState<string>('');
  const [status, setStatus] = useState<DemoStatus>('idle');

  const issue = useMemo(() => ISSUES.find((i) => i.id === issueId) ?? ISSUES[0], [issueId]);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (status !== 'idle') return;
    setStatus('drafting');
    window.setTimeout(() => setStatus('ready'), 900);
  };

  // Only pass the category. Complaint details must stay out of URLs and analytics.
  const signupHref = signupForDraft('homepage_demo', issueId);

  return (
    <form className="mini-form" onSubmit={handleSubmit}>
      <label htmlFor="hero-demo-issue">What&rsquo;s the issue?</label>
      <select
        id="hero-demo-issue"
        value={issueId}
        onChange={(e) => {
          setIssueId(e.target.value);
          setStatus('idle');
        }}
      >
        {ISSUES.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>

      <label htmlFor="hero-demo-desc">Brief description</label>
      <input
        id="hero-demo-desc"
        type="text"
        placeholder={issue.placeholder}
        value={desc}
        onChange={(e) => setDesc(e.target.value)}
      />

      <div
        style={{
          fontFamily: 'var(--font-mono)',
          fontSize: '11px',
          letterSpacing: '0.06em',
          textTransform: 'uppercase',
          color: 'var(--text-on-ink-dim)',
          marginTop: '10px',
        }}
      >
        We&rsquo;ll cite: <span style={{ color: 'var(--accent-mint)' }}>{issue.cite}</span>
      </div>

      {status !== 'ready' && (
        <button type="submit" disabled={status === 'drafting'}>
          {status === 'idle' && 'Generate letter →'}
          {status === 'drafting' && 'Drafting…'}
        </button>
      )}

      {status === 'ready' && (
        <>
          <div
            style={{
              marginTop: '14px',
              padding: '16px 18px',
              borderRadius: '12px',
              background: 'rgba(52, 211, 153, 0.08)',
              border: '1px solid rgba(52, 211, 153, 0.3)',
              fontSize: '12.5px',
              lineHeight: 1.6,
              color: 'var(--text-on-ink-dim)',
            }}
          >
            <div
              style={{
                fontSize: '10px',
                fontWeight: 700,
                letterSpacing: '0.1em',
                textTransform: 'uppercase',
                color: 'var(--accent-mint)',
                marginBottom: 8,
              }}
            >
              ✓ Letter ready · preview
            </div>
            <p style={{ margin: 0, color: 'var(--text-on-ink)' }}>
              <strong>Dear Sir/Madam,</strong>
            </p>
            <p style={{ margin: '8px 0 0' }}>
              I am writing to formally dispute{' '}
              {desc
                ? `the following issue: "${desc}"`
                : 'the matter described below'}
              . Under{' '}
              <span style={{ color: 'var(--accent-mint)', fontWeight: 600 }}>{issue.cite}</span>,
              you are required to…
            </p>
            <p style={{ margin: '8px 0 0', fontStyle: 'italic', opacity: 0.7 }}>
              [… the rest of the letter, including the specific remedy we&rsquo;re
              asking for and the statutory deadline for their response, is only
              shown once you sign up for a free account.]
            </p>
          </div>

          <Link
            href={signupHref}
            onClick={() => rememberDraft({ type: issueId, issue: desc.trim() })}
            style={{ display: 'block', marginTop: 10, textDecoration: 'none' }}
          >
            <span
              style={{
                display: 'block',
                width: '100%',
                padding: 12,
                background: 'var(--accent-mint)',
                color: '#052E1C',
                borderRadius: 10,
                fontWeight: 700,
                fontSize: 14,
                textAlign: 'center',
              }}
            >
              Sign up free to finish your draft →
            </span>
          </Link>

          <div
            style={{
              marginTop: 6,
              fontSize: 11,
              textAlign: 'center',
              color: 'var(--text-on-ink-dim)',
            }}
          >
            No card. Free tier gets 3 letters / month — this one is on us.
          </div>

          <button
            type="button"
            onClick={() => setStatus('idle')}
            style={{
              marginTop: 4,
              background: 'transparent',
              border: 0,
              color: 'var(--text-on-ink-dim)',
              fontSize: 11.5,
              cursor: 'pointer',
              fontFamily: 'inherit',
              width: '100%',
              padding: 6,
            }}
          >
            Try another issue
          </button>
        </>
      )}
    </form>
  );
}

// ---------------------------------------------------------------------------
// StickyCTA — appears past the hero, hides before the final CTA
// ---------------------------------------------------------------------------
function StickyCTA() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let rafId = 0;
    let ticking = false;
    const update = () => {
      ticking = false;
      // Never show on mobile — fixed pill overlaps demo content on small screens.
      if (window.innerWidth <= 768) { setVisible(false); return; }
      const y = window.scrollY;
      const finalCta = document.querySelector('.m-v2-root .final-cta');
      const finalTop = finalCta
        ? finalCta.getBoundingClientRect().top + window.scrollY
        : Number.POSITIVE_INFINITY;
      const past = y > 720;
      const beforeFinal = y + window.innerHeight < finalTop + 200;
      setVisible(past && beforeFinal);
    };
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      rafId = requestAnimationFrame(update);
    };
    // Resize must always run the mobile-width check immediately,
    // even when the scroll tick guard is already active.
    const onResize = () => {
      if (window.innerWidth <= 768) { setVisible(false); return; }
      onScroll();
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <div className={`sticky-cta mobile-hidden${visible ? ' shown' : ''}`} inert={!visible}>
      <span>Find what you are owed. Keep 100% of it. No card.</span>
      <Link href="/auth/signup">Start free →</Link>
    </div>
  );
}

// ---------------------------------------------------------------------------
// FeatureVoteSection — "You decide what we build next" (#vote)
//
// Counts come from GET /api/feature-votes → { counts: Record<string, number> }.
// A vote is POST /api/feature-votes { feature } → { ok: true, counts }.
// Voted keys are remembered in localStorage 'pb_feature_votes' so a voter
// sees a "Voted" state and cannot re-click. All fetch errors are swallowed:
// if the API is unavailable we simply hide the counts and leave the buttons
// enabled.
// ---------------------------------------------------------------------------
const VOTE_STORAGE_KEY = 'pb_feature_votes';
const VOTE_OPTIONS: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'native_app', label: 'Native iPhone and Android app' },
  { key: 'sms_agent', label: 'Pocket Agent over SMS, no smartphone needed' },
  // 'household' (shared household accounts) was removed on 2026-08-21: it is
  // built AND on sale (see the Household strip in the pricing section), so
  // inviting votes for it was misleading. Replaced with an option that
  // genuinely is not built. Do not re-add household here.
  { key: 'landlord_disputes', label: 'Deposit and landlord disputes' },
  { key: 'autopilot', label: 'Savings autopilot that switches you automatically' },
  { key: 'insurance', label: 'Car and home insurance disputes' },
];

function readStoredVotes(): string[] {
  try {
    const raw = window.localStorage.getItem(VOTE_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

function FeatureVoteSection() {
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [voted, setVoted] = useState<ReadonlySet<string>>(new Set());
  const [pending, setPending] = useState<string | null>(null);

  useEffect(() => {
    setVoted(new Set(readStoredVotes()));
    let cancelled = false;
    fetch('/api/feature-votes')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { counts?: Record<string, number> } | null) => {
        if (cancelled) return;
        if (data && data.counts && typeof data.counts === 'object') {
          setCounts(data.counts);
        }
      })
      .catch(() => {
        /* API unavailable — hide counts, keep voting buttons usable. */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleVote = useCallback(
    async (key: string) => {
      if (voted.has(key) || pending) return;
      setPending(key);
      try {
        const res = await fetch('/api/feature-votes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ feature: key }),
        });
        if (!res.ok) return;
        const data: { ok?: boolean; counts?: Record<string, number> } | null =
          await res.json().catch(() => null);
        if (data?.ok && data.counts) setCounts(data.counts);
        setVoted((prev) => {
          const next = new Set(prev);
          next.add(key);
          try {
            window.localStorage.setItem(VOTE_STORAGE_KEY, JSON.stringify([...next]));
          } catch {}
          return next;
        });
      } catch {
        /* Network error — fail silently, the visitor can try again. */
      } finally {
        setPending(null);
      }
    },
    [voted, pending]
  );

  return (
    <section className="vote-section section-light" id="vote">
      <div className="wrap">
        <Reveal className="section-head section-head--center">
          <span className="eyebrow">Feature voting</span>
          <h2>You decide what we build next</h2>
          <p>Vote for the next feature. We build the winners.</p>
        </Reveal>
        <div className="vote-grid">
          {VOTE_OPTIONS.map((option, index) => {
            const hasVoted = voted.has(option.key);
            const count = counts?.[option.key];
            return (
              <Reveal className="vote-card" key={option.key} delay={index * 60}>
                <div className="vote-card__label">{option.label}</div>
                <div className="vote-card__actions">
                  <button
                    type="button"
                    className={`vote-btn${hasVoted ? ' vote-btn--voted' : ''}`}
                    onClick={() => handleVote(option.key)}
                    disabled={hasVoted || pending === option.key}
                    aria-pressed={hasVoted}
                  >
                    {hasVoted ? 'Voted ✓' : pending === option.key ? 'Voting…' : 'Vote'}
                  </button>
                  {typeof count === 'number' && (
                    <span className="vote-count">
                      {count.toLocaleString('en-GB')} {count === 1 ? 'vote' : 'votes'}
                    </span>
                  )}
                </div>
              </Reveal>
            );
          })}
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------
export default function HomepageV3PreviewPage() {
  return (
    <div className="m-v2-root">
      <Nav />

      <main>
      <section className="bill-hero" aria-labelledby="home-title">
        <div className="wrap bill-grid">
          <div className="bill-copy">
            <a className="bill-kicker" href="#pocket-agent">
              <ShieldCheck size={18} aria-hidden /> Meet your Pocket Agent <ArrowRight size={15} aria-hidden />
            </a>
            <h1 id="home-title">Spot unfair bills.<br /><span>Keep every penny</span> you recover.</h1>
            <p>Add a bill or scan your inbox for price rises. Paybacker helps you draft a complaint backed by UK law and track the reply.</p>
            <div className="bill-actions">
              <Link className="btn btn-mint" href="/check">
                Check my case free <ArrowRight size={18} aria-hidden />
              </Link>
              <Link className="btn btn-ghost" href="/auth/signup">Start free</Link>
            </div>
            <p className="bill-note">No account needed to check. No success fees, ever.</p>
          </div>
          <BillExample />
        </div>
      </section>

      {/* ========== Stats (mint wash) ========== */}
      <section className="stats-section section-mint" id="stats">
        <div className="wrap">
          <Reveal className="section-head">
            <span className="eyebrow">Why Paybacker exists</span>
            <h2>
              From a surprise charge to a clear complaint
            </h2>
            <p>
              See the rule behind your complaint, get a draft you can edit and
              keep track of when to follow up.
            </p>
          </Reveal>

          <div className="stats-grid">
            {/* Live "recovered so far" counter when the real total clears
                the threshold; the original static benchmark card otherwise.
                See LiveRecoveredStat above. */}
            <LiveRecoveredStat />

            <Reveal className="stat-card" delay={80}>
              <div className="label">Draft a UK-law complaint in</div>
              <div className="num">
                <Counter to={30} /> <span className="unit">seconds</span>
              </div>
              <div className="underline" />
              <div className="blurb">
                The letter names the exact provision, Consumer Rights Act 2015 s.49,
                UK261, Ofcom or Ofgem rules, and links the official source it came
                from. Citations are drawn from a maintained library, not generated
                by the model.
              </div>
            </Reveal>

            <Reveal className="stat-card" delay={160}>
              <div className="label">Of anything recovered, you keep</div>
              <div className="num">
                <Counter to={100} instant />
                <span className="unit">%</span>
              </div>
              <div className="underline" />
              <div className="blurb">
                Services that work on a success fee commonly take 25% to 35% of what
                you recover, and the FCA caps claims-management charges on smaller
                consumer-credit claims at 30% plus VAT. Paybacker takes none of it:
                a flat monthly subscription and nothing else.
              </div>
            </Reveal>
          </div>
        </div>
      </section>

      <section className="features-intro section-light" id="features">
        <div className="wrap">
          <Reveal className="section-head section-head--center">
            <span className="eyebrow">How Paybacker helps</span>
            <h2>Check the bill. Challenge the charge. Track the reply.</h2>
            <p>Start with a bill you already have, or connect an email inbox to find
              subscriptions, renewal notices and price changes.</p>
          </Reveal>
        </div>
      </section>

      {/* ----- Pocket Agent · your AI financial helper, in your pocket ----- */}
      <section className="feature-section feature-section--ink" id="pocket-agent">
        <div className="wrap">
          <div className="feature-grid">
            <Reveal className="feature-copy">
              <h2 className="feature-title">Never miss money you are owed</h2>
              <p className="feature-tagline">
                Your Pocket Agent chases replies and deadlines for you, on
                WhatsApp and Telegram.
              </p>
              <p>
                It tells you when a dispute is ready to send, when the company
                replies, and when the 8-week ombudsman clock hits. Tap to
                approve. That is the whole job: no chasing, no hold music, and
                nothing sent without you saying so.
              </p>
              <ul className="feature-bullets">
                <li>Drafts ready in 30 seconds, approved with one tap</li>
                <li>Watches your inbox for the provider&rsquo;s response</li>
                <li>Flags the 8-week ombudsman point and drafts the escalation for you to approve</li>
                <li>
                  <strong>WhatsApp Pocket Agent</strong>{' '}
                  <span className="tier-chip tier-chip--pro">Pro</span> — £9.99/month.
                  Your money, managed from the app you already use every day.
                </li>
                <li>
                  Also available on{' '}
                  <strong>Telegram</strong>{' '}
                  <span className="tier-chip tier-chip--free">Free</span> — same agent, any plan.
                </li>
              </ul>
              {/* Why chat beats a native app — and the honest pressure valve
                  for people who still want one (feature voting below). */}
              <div className="no-app-block">
                <h3 className="no-app-block__title">No new app to download</h3>
                <p>
                  Pocket Agent lives in WhatsApp and Telegram, the apps already
                  on your phone. Nothing to install, nothing to learn. Alerts
                  arrive where you already look.
                </p>
                <p>
                  Want a native app as well?{' '}
                  <a href="#vote">Vote for it below</a> and if enough people
                  ask, we will build it.
                </p>
              </div>
              <div className="feature-cta-row">
                <Link className="btn btn-mint" href="/pocket-agent">
                  Set up your Pocket Agent →
                </Link>
              </div>
            </Reveal>
            <Reveal className="feature-stage desktop-demo" delay={120}>
              <PocketAgentDemo />
            </Reveal>
            <div className="mobile-mock">
              <PocketAgentMobileMock />
            </div>
          </div>
        </div>
      </section>

      {/* ----- 01 · AI Disputes Centre (copy + demo merged) ----- */}
      <section className="feature-section section-light" id="disputes">
        <div className="wrap">
          <div className="feature-grid">
            <Reveal className="feature-copy">
              <h2 className="feature-title">Turn a bad bill into money back</h2>
              <p className="feature-tagline">
                Letters citing the exact law in 30 seconds. Cases tracked to
                the ombudsman deadline.
              </p>
              <p>
                Type one sentence. Paybacker writes the formal letter, names the
                exact regulation that applies to your facts, and links the
                official source so the company can check it as easily as you can.
              </p>
              <p className="freshness-chip">
                <span className="freshness-chip__dot" aria-hidden="true" />
                Every citation verified today against legislation.gov.uk, GOV.UK and Find Case Law.{' '}
                <a className="freshness-chip__link" href="#compliance">
                  See how &rarr;
                </a>
              </p>
              <ul className="feature-bullets">
                <li>Consumer Rights Act 2015, Ofcom, Ofgem, UK261, DVSA, HMRC</li>
                <li>Energy, broadband, parking, flight delays, council tax</li>
                <li>Pre-send freshness gate blocks any letter citing stale law</li>
                <li>3 free letters / month. Unlimited on Essential and Pro.</li>
              </ul>
              <div className="feature-cta-row">
                <Link className="btn btn-mint" href="/auth/signup?redirect=%2Fdashboard%2Fcomplaints">
                  Draft your first letter →
                </Link>
              </div>
            </Reveal>
            <Reveal className="feature-stage desktop-demo" delay={120}>
              <DisputesDemo />
            </Reveal>
            <div className="mobile-mock">
              <DisputesMobileMock />
            </div>
          </div>
        </div>
      </section>

      {/* ----- 02 · Compliance pipeline (trust strip between Disputes
              and Subscriptions) ----- */}
      <section
        className="compliance-pipeline section-light"
        id="compliance"
        aria-label="How citations are kept current"
      >
        <div className="wrap">
          <Reveal className="section-head section-head--center">
            <span className="eyebrow">Compliance pipeline</span>
            <h2 className="compliance-pipeline__title">
              Every citation verified today.
            </h2>
            <p className="compliance-pipeline__lead">
              A daily cron checks every UK statute and regulator citation in our
              library against the canonical source, recovers dead URLs, and flags
              anything stale &mdash; before a letter ever leaves your inbox.
            </p>
          </Reveal>

          <Reveal className="compliance-pipeline__grid">
            <div className="compliance-source">
              <div className="compliance-source__name">legislation.gov.uk</div>
              <div className="compliance-source__sub">Primary statute source</div>
              <div className="compliance-source__detail">
                Consumer Rights Act 2015, Consumer Credit Act 1974, UK261, every
                regulation in scope.
              </div>
            </div>
            <div className="compliance-source">
              <div className="compliance-source__name">GOV.UK &middot; CMA</div>
              <div className="compliance-source__sub">Regulator + market guidance</div>
              <div className="compliance-source__detail">
                Ofcom, Ofgem, FCA, CMA published rules and enforcement notices.
              </div>
            </div>
            <div className="compliance-source">
              <div className="compliance-source__name">Find Case Law</div>
              <div className="compliance-source__sub">TNA case-law authority</div>
              <div className="compliance-source__detail">
                Tribunal and court decisions that bind the regulator and the
                provider.
              </div>
            </div>
          </Reveal>

          <Reveal className="compliance-pipeline__callout">
            <strong>Pre-send freshness gate:</strong> if any citation in your draft has
            gone stale or its source URL has died, Paybacker blocks the send and
            surfaces a fresh alternative &mdash; so no letter ever cites
            yesterday&rsquo;s law.
          </Reveal>
        </div>
      </section>

      {/* ----- 04 · Subscriptions tracker (alt bg; copy above demo) ----- */}
      <section
        className="feature-section feature-section--alt"
        id="subscriptions"
      >
        <div className="wrap">
          <div className="feature-grid">
            <Reveal className="feature-copy">
              <h2 className="feature-title">Stop paying for things you forgot</h2>
              <p className="feature-tagline">
                Price rises flagged. One tap to start a cancellation.
              </p>
              <p>
                Find subscriptions in your inbox or add them yourself.
                Review renewal dates and look for duplicate services.
                When you&apos;re ready to walk away, we draft the letter, address
                it to the right team, and track their reply in Disputes for you.
              </p>
              <ul className="feature-bullets">
                <li>One-tap cancellation — letter drafted with UK consumer law, pre-addressed to the provider&apos;s cancellation team</li>
                <li>Auto-reply tracking — Watchdog picks up the provider&apos;s response from your inbox and progresses the dispute without you chasing</li>
                <li>Renewal reminders 30, 14 and 7 days before charge</li>
                <li>Contract end-date tracking for broadband, energy &amp; mobile</li>
              </ul>
              <div className="feature-cta-row">
                <Link className="btn btn-mint" href="/auth/signup?redirect=%2Fdashboard%2Fsubscriptions">
                  See every subscription →
                </Link>
              </div>
            </Reveal>
            <Reveal className="feature-stage desktop-demo" delay={120}>
              <SubscriptionsDemo />
            </Reveal>
            <div className="mobile-mock">
              <SubscriptionsMobileMock />
            </div>
          </div>
        </div>
      </section>

      {/* ========== Real win — OneStream broadband ========== */}
      {/* Real Paybacker case used here as social-proof + ROI proof
          point. Sits after the trust band so credentials → real proof
          → product features in the homepage flow. Don't claim the
          dispute is settled — frame as "what was offered vs what UK
          law entitles you to" and let the gap speak for itself. */}
      <section className="real-win section-mint" id="real-win" aria-label="Real Paybacker case — broadband outage compensation">
        <div className="wrap">
          <Reveal className="section-head section-head--center">
            <span className="eyebrow">A real Paybacker win — this week</span>
            <h2>
              Their offer: £106.96.
              <br className="br-lg" />
              <span style={{ color: 'var(--accent-orange-deep)' }}>What the law actually said: £505.46.</span>
            </h2>
            <p>
              Two flats. 35 days and 17 days without broadband. The provider offered
              roughly 1.5 months&rsquo; service charges as &ldquo;goodwill&rdquo;. Paybacker
              cited the Ofcom Voluntary Automatic Compensation Scheme — £10.07 per
              calendar day from day three of an outage — plus £31.19 per missed
              engineer appointment. The gap is £398.50.
            </p>
          </Reveal>

          <div className="real-win__grid">
            <Reveal className="real-win__card real-win__card--lose">
              <div className="real-win__label">What the supplier offered</div>
              <div className="real-win__amount">£106.96</div>
              <ul className="real-win__list">
                <li>1 month of service charges on Flat 2 — £38.65</li>
                <li>1.5 months of service charges on Flat 1 — £68.31</li>
                <li>Framed as &ldquo;goodwill&rdquo;, not entitlement</li>
                <li>No mention of Ofcom Auto-Comp Scheme</li>
                <li>No allowance for missed engineer visits</li>
              </ul>
              <div className="real-win__caption">What most people would just accept.</div>
            </Reveal>

            <div className="real-win__arrow" aria-hidden="true">
              <svg viewBox="0 0 64 24" fill="none">
                <path d="M2 12 H56 M48 4 L60 12 L48 20" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>

            <Reveal className="real-win__card real-win__card--win">
              <div className="real-win__label">What UK law actually says</div>
              <div className="real-win__amount">£505.46</div>
              <ul className="real-win__list">
                <li>£312.17 — Auto-Comp on Flat 1 (31 days × £10.07)</li>
                <li>£130.91 — Auto-Comp on Flat 2 (13 days × £10.07)</li>
                <li>£62.38 — 2 missed engineer appointments × £31.19</li>
                <li>Plus journey costs &amp; tenant losses on top</li>
                <li>Cited from Ofcom GC C3.13, CRA 2015 s.49 + s.62</li>
              </ul>
              <div className="real-win__caption">What Paybacker&rsquo;s letter demanded — in 30 seconds.</div>
            </Reveal>
          </div>

          <Reveal className="real-win__roi">
            <div className="real-win__roi-headline">
              <span className="real-win__roi-multiple">~4&times;</span>
              <span>your annual Pro subscription, recovered on a single dispute.</span>
            </div>
            <p className="real-win__roi-detail">
              Pro is £94.99/year. The gap on this one case alone (£398.50) is more
              than 4× the cost of a year&rsquo;s Pro membership — recovered from one
              outage, one letter, one click.
            </p>
            <div className="real-win__equivalents">
              <div className="real-win__equivalents-label">£398 is about:</div>
              <ul>
                <li>🏖️ A long weekend in Lisbon</li>
                <li>☕ 130 flat whites at your local</li>
                <li>📡 A whole year of broadband</li>
                <li>🎬 40 cinema tickets</li>
                <li>🏋️ A year of Pure Gym</li>
                <li>🛒 4 weeks of family food shopping</li>
              </ul>
            </div>
          </Reveal>

          <Reveal className="real-win__footnote">
            Real Paybacker case. Provider name and figures from the actual provider
            email, dated 28 April 2026. Compensation rates published by Ofcom and
            effective from 1 April 2026. Final settlement may differ — Paybacker
            cites the law and tracks the case through the provider&rsquo;s formal
            complaint process and Ombudsman Services if needed.
          </Reveal>
        </div>
      </section>

      {/* ========== How it works (dark) ========== */}
      <section className="how-section section-ink" id="how">
        <div className="wrap">
          <Reveal className="section-head">
            <span className="eyebrow on-ink">How it works</span>
            <h2>
              Three steps. Ten minutes.
              <br className="br-lg" />
              Then we do the chasing.
            </h2>
            <p className="sub">
              You don&rsquo;t have to connect anything to see it work. Try the
              Disputes Centre for free — no account needed.
            </p>
          </Reveal>

          <div className="how-steps">
            <Reveal className="how-step" delay={0}>
              <div className="num">01</div>
              <h3>Describe your dispute, get a formal letter in 30 seconds.</h3>
              <p>
                Pick the category, type a sentence. We cite the law, you send the
                letter.
              </p>
              <HeroDemo />
            </Reveal>

            <Reveal className="how-step" delay={80}>
              <div className="num">02</div>
              <h3>Find forgotten subscriptions.</h3>
              <p>Scan receipts in your inbox, or add the service and renewal date yourself.</p>
              <div className="inbox-list">
                <div className="inbox-row"><span className="n">Manual entry</span><span className="v">Available</span></div>
                <div className="inbox-row"><span className="n">Gmail · inbox scan</span><span className="v orange">3 hikes</span></div>
                <div className="inbox-row"><span className="n">Outlook · work</span><span className="v orange">1 duplicate</span></div>
              </div>
            </Reveal>

            <Reveal className="how-step" delay={160}>
              <div className="num">03</div>
              <h3>We keep the case moving: provider first, then the ombudsman.</h3>
              <p>Watchdog reads the provider&rsquo;s reply, drafts the escalation at the 8-week point if you have been ignored, and keeps a record of every step. You keep 100% of anything that comes back.</p>
              <div style={{ marginTop: 'auto' }}>
                <div className="deal-row">
                  <div>
                    <div className="cat">Step 1</div>
                    <div className="name">Provider escalation</div>
                  </div>
                  <div className="save">Auto</div>
                </div>
                <div className="deal-row">
                  <div>
                    <div className="cat">Step 2</div>
                    <div className="name">Ombudsman at 8 weeks</div>
                  </div>
                  <div className="save">Auto</div>
                </div>
                <div className="deal-row">
                  <div>
                    <div className="cat">Step 3</div>
                    <div className="name">Anything recovered</div>
                  </div>
                  <div className="save">100% yours</div>
                </div>
              </div>
            </Reveal>
          </div>

          <div className="how-cta-row">
            <Link className="btn btn-mint" href="/auth/signup">
              Start free →
            </Link>
          </div>
        </div>
      </section>

      {/* ========== Deals ========== */}
      <section className="deals-section section-mint" id="deals">
        <div className="wrap">
          <Reveal className="section-head section-head--center">
            <span className="eyebrow">53+ verified UK partners</span>
            <h2 style={{ margin: '12px 0' }}>
              Pay less for the same thing.
            </h2>
            <p>
              Real prices from verified UK partners, matched against what you
              already pay. Switch when the deal beats your bill.
            </p>
          </Reveal>

          <div className="logo-cloud">
            {['BT', 'Sky', 'Virgin', 'EE', 'E.ON', 'EDF', 'OVO', 'Vodafone', 'Three', 'O2', 'giffgaff', 'Plusnet', 'RAC', 'Habito', '+40 more'].map((l) => (
              <span className="logo-chip" key={l}>{l}</span>
            ))}
          </div>

          <Reveal className="demo-block">
            <div className="demo-slot">
              <DealsDemo />
            </div>
          </Reveal>

          <p className="commission-note">
            We earn a commission if you switch — you pay nothing extra, and we stay
            free to use.
          </p>
        </div>
      </section>

      {/* ========== Feature voting ========== */}
      <FeatureVoteSection />

      {/* ========== Pricing ========== */}
      <section className="pricing-section section-light" id="pricing">
        <div className="wrap">
          <Reveal className="section-head section-head--center">
            <span className="eyebrow">Flat subscription · 0% success fee</span>
            <h2 style={{ margin: '12px 0' }}>
              A flat monthly fee, and no cut
              <br className="br-lg" />
              of anything you recover.
            </h2>
            <p>
              Services that work on a percentage commonly take 25% to 35% of what
              comes back. On a £216 recovery that is £54 to £76 gone. Paybacker
              charges the same amount whether you recover nothing or thousands,
              which is the only arrangement where our advice and your interests
              point the same way.
            </p>
            <p className="pricing-free-line">
              Start on the free plan. Upgrade only if it pays for itself.
            </p>
          </Reveal>

          <div className="pricing-grid">
            <Reveal className="price-card" delay={0}>
              <div className="tier">Free</div>
              <div className="price">£0<span className="per">/forever</span></div>
              <div className="founding" style={{ visibility: 'hidden' }}>—</div>
              <ul>
                <li>3 AI dispute letters / month</li>
                <li>1 email inbox · Watchdog reply monitoring</li>
                <li>Unlimited subscription tracker</li>
                <li>Telegram Pocket Agent + AI chatbot — free on every plan</li>
              </ul>
              {/* Free CTA is deliberately btn-mint: the free plan is the
                  default choice we push visitors towards. */}
              <Link className="btn btn-mint cta" href="/auth/signup" style={{ justifyContent: 'center' }}>
                Start free →
              </Link>
            </Reveal>

            <Reveal className="price-card featured" delay={80}>
              <span className="ribbon">Most popular</span>
              <div className="tier">Essential</div>
              <div className="price">£4.99<span className="per">/month</span></div>
              <div className="founding">or £44.99 a year · saves £14.89 · about 25% off</div>
              <ul>
                <li>Unlimited AI dispute letters</li>
                <li>3 email inboxes · Watchdog reply monitoring</li>
                <li>AI cancellation emails + renewal reminders</li>
                <li>Price-increase alerts by email</li>
                <li>Telegram Pocket Agent included</li>
              </ul>
              <Link className="btn btn-mint cta" href="/auth/signup" style={{ justifyContent: 'center' }}>
                Get Essential →
              </Link>
            </Reveal>

            <Reveal className="price-card" delay={160}>
              <div className="tier">Pro</div>
              <div className="price">£9.99<span className="per">/month</span></div>
              <div className="founding">or £94.99 a year · saves £24.89 · about 21% off</div>
              <ul>
                <li>Everything in Essential</li>
                <li>Unlimited email connections</li>
                <li><strong>WhatsApp Pocket Agent</strong> (Pro-only), your AI money agent on chat 24/7:
                  <ul style={{ marginTop: 6 }}>
                    <li>Better-deal alerts when a cheaper tariff is found</li>
                    <li>Instant price-increase alerts</li>
                    <li>Read &amp; reply to merchant correspondence on the move</li>
                    <li>Bill-due reminders + FCA 8-week clock alerts on open disputes</li>
                    <li>Dispute Agent next-step prompts (approve / override / snooze)</li>
                    <li>Quick search across UK consumer-rights references</li>
                  </ul>
                </li>
                <li>Paybacker MCP (Claude Desktop)</li>
                <li>Subscription and dispute CSV exports · priority support</li>
              </ul>
              <Link className="btn btn-ghost cta" href="/auth/signup" style={{ justifyContent: 'center' }}>
                Go Pro →
              </Link>
            </Reveal>
          </div>

          {/* ==============================================================
              Household strip.
              --------------------------------------------------------------
              Occupies the slot the withdrawn Dispute Pro strip used to
              hold (commit dae12446), reusing the same `.recovery-strip`
              styles. It sits below the Free/Essential/Pro grid rather than
              becoming a fourth column because four cards at 1240px leave
              each under ~270px, which breaks the nested WhatsApp list in
              the Pro card.

              HARD LIMITS ON THIS COPY — the Dispute Pro strip was pulled
              because its differentiators did not survive scrutiny. Do not
              repeat the mistake here:
                - Seats are the ONLY differentiator. Household is
                  entitlement-identical to Pro (src/lib/plan-limits.ts).
                - No priority queue, no faster Watchdog, no included
                  escalation packs. None of those are real.
                - No "cheaper for a couple". £19.99 is a penny more than
                  two Pro subscriptions. Two people get one bill and room
                  to grow, not a discount, and we say exactly that.
                - No outcome or success-rate promises anywhere.
              Prices come from TIER_PRICE_GBP so the strip cannot drift
              from what Stripe actually charges.
              ============================================================== */}
          <Reveal className="recovery-strip">
            <div className="recovery-strip__lead">
              <span className="recovery-strip__badge">For couples and families</span>
              <div className="recovery-strip__tier">Household</div>
              <div className="recovery-strip__price">
                {money(TIER_PRICE_GBP.household.monthly)}<span className="per">/month</span>
              </div>
              <div className="recovery-strip__annual">
                or {money(TIER_PRICE_GBP.household.yearly)} a year · saves {money(householdAnnualSaving)} · about {householdSavingPercent}% off
              </div>
              <p className="recovery-strip__sub">
                Everyone in the house covered by one subscription. Up to four
                people, each with their own login and their own private view of
                their own money, on a single bill.
              </p>
              <Link className="btn btn-orange cta" href="/pricing" style={{ justifyContent: 'center' }}>
                See what Household includes →
              </Link>
            </div>

            <ul className="recovery-strip__list">
              <li>
                <strong>Up to 4 people.</strong> Couples, families, flatmates,
                whoever shares the bills. Start with two and add the others
                whenever you like.
              </li>
              <li>
                <strong>Everything in Pro, for each person.</strong> Unlimited AI
                dispute letters, unlimited email connections, the
                WhatsApp Pocket Agent and CSV exports.
              </li>
              <li>
                <strong>Nobody sees anyone else&rsquo;s money.</strong> Accounts,
                subscriptions, documents and disputes stay completely private to
                each person. The only thing shared is the bill.
              </li>
              <li>
                <strong>One card, one renewal date.</strong> That works out at{' '}
                {money(TIER_PRICE_GBP.household.monthly / 4).replace(/\.00$/, '')} each
                a month with four people.
              </li>
            </ul>
          </Reveal>

          {/* One-off purchase, so deliberately not a pricing card. */}
          <p className="oneoff-note">
            <strong>Mid-dispute and need to escalate?</strong> An Ombudsman
            escalation pack is £14.99 as a one-off, on any plan including Free.
            It bundles your dispute correspondence as numbered exhibits and
            tracks the referral deadline, alongside the escalation letter
            Paybacker drafts for you on every plan.
          </p>

          <p className="compare-link">
            <Link href="/pricing">See the full feature comparison →</Link>
          </p>
        </div>
      </section>

      {/* ========== Final CTA (dark) ========== */}
      <section
        className="final-cta section-ink glow-wrap"
        style={{ ['--glow-opacity' as string]: '0.14' } as CSSVarProperties}
      >
        <div className="wrap">
          <Reveal>
            <h2>
              Stop absorbing it.
              <br className="br-lg" />
              Start <span className="mint">claiming</span> it back.
            </h2>
          </Reveal>
          <Reveal as="p" className="fc-sub">
            We find the charge, write the letter that cites the actual law, and
            chase the reply. Whatever comes back is yours: we never take a
            percentage of it.
          </Reveal>
          <Reveal className="fc-btn-row">
            <Link className="btn btn-mint" href="/auth/signup">
              Find what you are owed, free →
            </Link>
          </Reveal>
          <p className="fine">No card. Cancel anytime. Your data stays in the UK.</p>
        </div>
      </section>

      </main>

      {/* ========== Footer ========== */}
      <footer>
        <div className="wrap">
          <div className="footer-grid">
            <div className="footer-brand">
              <div className="logo">
                <span>Pay</span>
                <span className="backer">backer</span>
              </div>
              <p>
                The UK&rsquo;s AI money-back engine. We find what you&rsquo;re losing
                and fight to get it back.
              </p>
              <p
                style={{
                  marginTop: '14px',
                  fontSize: '11px',
                  color: 'var(--text-on-ink-dim)',
                  maxWidth: '320px',
                }}
              >
                AI-generated letters are for guidance only and do not constitute legal
                advice. For complex disputes, always consult a qualified solicitor.
              </p>
            </div>
            <div className="footer-col">
              <h5>Product</h5>
              <Link href="/check">Free case check</Link>
              <a href="#disputes">Disputes Centre</a>
              <a href="#subscriptions">Subscriptions</a>
              <a href="#pocket-agent">Pocket Agent</a>
              <a href="#deals">Deals</a>
              <Link href="/templates">Letter templates</Link>
              <Link href="/tools">Free tools</Link>
              <Link href="/switch">Switching from a closed app</Link>
              <Link href="/pricing">Pricing</Link>
            </div>
            <div className="footer-col">
              <h5>Company</h5>
              <Link href="/about">About</Link>
              <Link href="/how-it-works">How it works</Link>
              <Link href="/blog">Blog</Link>
              <Link href="/careers">Careers</Link>
              <a href="mailto:hello@paybacker.co.uk">Contact</a>
            </div>
            <div className="footer-col">
              <h5>Legal</h5>
              <Link href="/privacy-policy">Privacy</Link>
              <Link href="/terms-of-service">Terms</Link>
              <Link href="/legal/methodology">Methodology</Link>
              <Link href="/legal/ethics-code">Ethics Code</Link>
              <Link href="/cookie-policy">Cookies</Link>
              <Link href="/ico-notice">ICO notice</Link>
            </div>
            <div className="footer-col">
              <h5>Connect</h5>
              <div className="footer-socials" style={{ marginBottom: '14px' }}>
                <SocialLinks />
              </div>
              <a href="mailto:hello@paybacker.co.uk">hello@paybacker.co.uk</a>
            </div>
          </div>
          <div className="footer-bottom">
            <div>© 2026 Paybacker LTD · Company no. 17107323 · Registered in England &amp; Wales</div>
            <div>paybacker.co.uk · Made in London 🇬🇧</div>
          </div>
        </div>
      </footer>

      <StickyCTA />
    </div>
  );
}
