'use client';

/**
 * Homepage product demos — ported verbatim from
 *   demos-handoff/demos/demo-*.jsx (Claude Design, Apr 2026).
 *
 * Timings, dimensions, refs and copy are preserved pixel-for-pixel.
 * Every demo is gated behind IntersectionObserver so the requestAnimationFrame
 * loop only runs while the stage is within 200px of the viewport.
 */

import {
  useEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';

// ---------------------------------------------------------------------------
// Shared: `t` ticker gated by viewport (IntersectionObserver + rAF)
// ---------------------------------------------------------------------------
function useInViewTicker(period: number) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [t, setT] = useState<number>(0);

  useEffect(() => {
    const node = ref.current;
    if (!node || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let raf = 0;
    let start = 0;
    let running = false;

    const tick = () => {
      setT(((Date.now() - start) / 1000) % period);
      raf = requestAnimationFrame(tick);
    };
    const stop = () => {
      if (!running) return;
      cancelAnimationFrame(raf);
      running = false;
    };
    const play = () => {
      if (running) return;
      running = true;
      start = Date.now();
      raf = requestAnimationFrame(tick);
    };

    if (typeof IntersectionObserver === 'undefined') {
      play();
      return () => stop();
    }

    // Trigger the demo to restart at T=0 every time it scrolls into view
    // (≥25% visible). Small positive rootMargin so it fires just before the
    // user is centred on the stage — no "missed the start" feeling.
    const io = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        if (entry.isIntersecting) {
          stop();
          play();
        } else {
          stop();
        }
      },
      { rootMargin: '0px 0px -15% 0px', threshold: [0, 0.25] },
    );
    io.observe(node);

    return () => {
      io.disconnect();
      stop();
    };
  }, [period]);

  return { ref, t };
}

// Resolve a target element's center relative to a stage element.
function targetCenter(
  stageRef: RefObject<HTMLElement | null>,
  ref: RefObject<HTMLElement | null>,
): { x: number; y: number } | null {
  if (!ref.current || !stageRef.current) return null;
  const s = stageRef.current.getBoundingClientRect();
  const r = ref.current.getBoundingClientRect();
  return { x: r.left - s.left + r.width / 2, y: r.top - s.top + r.height / 2 };
}

const CURSOR_SVG = (
  <svg viewBox="0 0 24 24">
    <path
      d="M4 2.5L4 19L9 15L12 21.5L15.5 20L12.5 13.5L19 13L4 2.5Z"
      fill="#0B1220"
      stroke="#fff"
      strokeWidth="1.2"
    />
  </svg>
);

// ---------------------------------------------------------------------------
// 1 · Disputes
// ---------------------------------------------------------------------------
export function DisputesDemo() {
  const { ref: tickerRef, t } = useInViewTicker(12);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const draftBtnRef = useRef<HTMLButtonElement | null>(null);
  const linkBtnRef = useRef<HTMLButtonElement | null>(null);
  const threadItemRef = useRef<HTMLDivElement | null>(null);

  const setBothRefs = (node: HTMLDivElement | null) => {
    stageRef.current = node;
    tickerRef.current = node;
  };

  const composeOpen = t > 1.9;
  const letterText = [
    'Dear Virgin Media,',
    '',
    'On 12 November 2026 my monthly charge increased from £38 to £50 with no prior notice. Under Ofcom General Condition C1.14, you must provide at least one month\u2019s notice of any contractual modification, and under Condition C1.15 I am entitled to terminate at no additional cost.',
    '',
    'Under Consumer Rights Act 2015, Section 49, I am exercising my right to exit without penalty and request a full refund of £312 for charges billed without adequate notice since August.',
  ].join('\n');
  const typeProgress = Math.max(0, Math.min(1, (t - 2.2) / 2.8));
  const typedChars = Math.floor(letterText.length * typeProgress);
  const shownText = letterText.slice(0, typedChars);

  const showInboxPicker = t > 6.4 && t < 8.2;
  const tracking = t > 8.2;
  const showDualAlert = t > 10.3;

  const cursorPos = (() => {
    const easeTo = (
      target: { x: number; y: number } | null,
      p0: number,
      p1: number,
      from: { x: number; y: number },
    ) => {
      if (!target) return { x: 0, y: 0, o: 0 };
      const k = Math.max(0, Math.min(1, (t - p0) / (p1 - p0)));
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      return {
        x: from.x + (target.x - from.x) * e,
        y: from.y + (target.y - from.y) * e,
        o: 1,
      };
    };

    if (t < 2.0) {
      const tgt = targetCenter(stageRef, draftBtnRef);
      if (t < 1.4) return easeTo(tgt, 0.2, 1.4, { x: 80, y: 80 });
      return tgt ? { ...tgt, o: 1 } : { x: 0, y: 0, o: 0 };
    }
    if (t < 5.5) return { x: 0, y: 0, o: 0 };
    if (t < 6.6) {
      const tgt = targetCenter(stageRef, linkBtnRef);
      if (t < 5.9) return easeTo(tgt, 5.5, 5.9, { x: 500, y: 280 });
      return tgt ? { ...tgt, o: 1 } : { x: 0, y: 0, o: 0 };
    }
    if (t < 7.4) return { x: 0, y: 0, o: 0 };
    if (t < 8.3) {
      const tgt = targetCenter(stageRef, threadItemRef);
      if (t < 7.8) return easeTo(tgt, 7.4, 7.8, { x: 820, y: 500 });
      return tgt ? { ...tgt, o: 1 } : { x: 0, y: 0, o: 0 };
    }
    return { x: 0, y: 0, o: 0 };
  })();
  const clickDraft = t > 1.7 && t < 2.0;
  const clickLink = t > 5.8 && t < 6.1;
  const clickThread = t > 7.7 && t < 8.0;

  const timelineStage = !tracking ? 0 : t < 9.0 ? 1 : t < 9.4 ? 2 : t < 10.0 ? 3 : 4;

  const receiptRows = [
    { m: 'Broadband', a: '£42.80', d: 'Today', i: '🛒', h: false },
    { m: 'Virgin Media', a: '£50.00', d: '12 Nov', i: '📶', h: true },
    { m: 'Spotify', a: '£11.99', d: '10 Nov', i: '♫', h: false },
    { m: 'Cloud storage', a: '£2.80', d: '9 Nov', i: '🚇', h: false },
  ];

  return (
    <div className="demo-stage" ref={setBothRefs}>
      <span className="demo-label">
        Disputes · drafts letter · suggests email thread to watch · 12s loop
      </span>

      <div style={{ position: 'absolute', inset: '56px 44px 40px 44px', display: 'flex', gap: 16 }}>
        {/* LEFT: Email receipts */}
        <div
          style={{
            flex: '0 0 340px',
            background: '#fff',
            borderRadius: 14,
            border: '1px solid var(--divider)',
            padding: '16px 18px',
            boxShadow: 'var(--shadow-md)',
            transform: composeOpen ? 'translateX(-6px) scale(.97)' : 'translateX(0) scale(1)',
            transition: 'transform 500ms cubic-bezier(.4,0,.2,1)',
            opacity: composeOpen ? 0.45 : 1,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <div>
              <div className="eyebrow">Email receipts</div>
              <div style={{ fontSize: 16, fontWeight: 700, marginTop: 3 }}>Recent</div>
            </div>
            <span className="pill grey">12 this week</span>
          </div>
          {receiptRows.map((r, i) => (
            <div
              key={i}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '9px 8px',
                borderRadius: 8,
                marginBottom: 3,
                background: r.h && t > 0.5 && t < 2.0 ? 'rgba(245,158,11,.08)' : 'transparent',
                border: r.h && t > 0.5 && t < 2.0 ? '1px solid rgba(245,158,11,.3)' : '1px solid transparent',
                transition: 'all 200ms',
              }}
            >
              <div
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 7,
                  background: '#F3F4F6',
                  display: 'grid',
                  placeItems: 'center',
                  fontSize: 13,
                }}
              >
                {r.i}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 12.5, fontWeight: 600 }}>{r.m}</div>
                <div style={{ fontSize: 10.5, color: 'var(--text-3)' }}>{r.d}</div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 12.5, fontWeight: 600, fontFamily: 'JetBrains Mono,monospace' }}>{r.a}</div>
                {r.h && (
                  <span className="pill orange" style={{ marginTop: 2, fontSize: 9.5 }}>
                    ↑ HIKE
                  </span>
                )}
              </div>
              {r.h && t > 0.8 && t < 2.0 && (
                <button
                  ref={draftBtnRef}
                  style={{
                    fontSize: 10.5,
                    fontWeight: 700,
                    padding: '4px 8px',
                    borderRadius: 5,
                    background: 'var(--ink)',
                    color: '#fff',
                    border: 'none',
                    marginLeft: 2,
                  }}
                >
                  Draft dispute
                </button>
              )}
            </div>
          ))}
        </div>

        {/* RIGHT: Compose / Tracking panel */}
        <div
          style={{
            flex: 1,
            background: '#fff',
            borderRadius: 14,
            border: '1px solid var(--divider)',
            padding: '16px 20px',
            boxShadow: 'var(--shadow-lg)',
            transform: composeOpen ? 'translateX(0)' : 'translateX(100%)',
            opacity: composeOpen ? 1 : 0,
            transition: 'transform 500ms cubic-bezier(.4,0,.2,1), opacity 300ms',
            display: 'flex',
            flexDirection: 'column',
            minWidth: 0,
            position: 'relative',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 10 }}>
            <div>
              <div className="eyebrow">{tracking ? 'Tracking · thread linked' : 'AI-drafted · Virgin Media'}</div>
              <div style={{ fontSize: 15.5, fontWeight: 700, letterSpacing: '-.01em', marginTop: 3 }}>
                {tracking ? 'Dispute #2847 · Virgin Media' : 'Dispute letter'}
              </div>
            </div>
            {!tracking && (
              <div style={{ display: 'flex', gap: 4 }}>
                <span className="pill grey" style={{ fontSize: 10 }}>Formal</span>
                <span className="pill mint" style={{ fontSize: 10 }}>Firm</span>
                <span className="pill grey" style={{ fontSize: 10 }}>Polite</span>
              </div>
            )}
          </div>

          {!tracking ? (
            <>
              <div
                style={{
                  flex: 1,
                  background: '#FAFAF7',
                  borderRadius: 9,
                  padding: '12px 14px',
                  fontSize: 11,
                  lineHeight: 1.6,
                  color: 'var(--text-2)',
                  whiteSpace: 'pre-wrap',
                  overflow: 'hidden',
                  fontFamily: 'Inter,sans-serif',
                  minHeight: 0,
                }}
              >
                {shownText
                  .split(/(Ofcom General Condition C1\.8|Consumer Rights Act 2015, Section 49)/)
                  .map((ch, i) =>
                    ch === 'Ofcom General Condition C1.14' || ch === 'Consumer Rights Act 2015, Section 49' ? (
                      <mark
                        key={i}
                        style={{
                          background: 'rgba(52,211,153,.22)',
                          color: 'var(--mint-dark)',
                          fontWeight: 600,
                          padding: '1px 3px',
                          borderRadius: 3,
                        }}
                      >
                        {ch}
                      </mark>
                    ) : (
                      <span key={i}>{ch}</span>
                    ),
                  )}
                {typeProgress < 1 && <span className="caret" />}
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  marginTop: 10,
                  padding: '7px 10px',
                  background: '#FFFBEB',
                  border: '1px solid #FCD34D',
                  borderRadius: 7,
                  fontSize: 11,
                  color: '#78350F',
                  lineHeight: 1.4,
                }}
              >
                <span style={{ fontSize: 12 }}>ⓘ</span>
                <span>
                  <b>Draft only.</b> We never send on your behalf. Copy the letter, send it yourself, then link the
                  email thread so we can watch for replies.
                </span>
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginTop: 10,
                }}
              >
                <div style={{ fontSize: 10.5, color: 'var(--text-3)' }}>
                  Expected refund{' '}
                  <span style={{ fontWeight: 700, color: 'var(--text)', fontFamily: 'JetBrains Mono,monospace' }}>
                    £312
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    style={{
                      padding: '7px 12px',
                      borderRadius: 7,
                      background: '#F3F4F6',
                      border: 'none',
                      fontSize: 11.5,
                      fontWeight: 600,
                      color: 'var(--text-2)',
                    }}
                  >
                    Copy letter
                  </button>
                  <button
                    ref={linkBtnRef}
                    style={{
                      padding: '7px 14px',
                      borderRadius: 7,
                      background: 'var(--ink)',
                      color: '#fff',
                      border: 'none',
                      fontSize: 11.5,
                      fontWeight: 700,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 5,
                    }}
                  >
                    ✉ Link email thread
                  </button>
                </div>
              </div>
            </>
          ) : (
            <>
              <div
                style={{
                  padding: '10px 12px',
                  background: '#F0F9FF',
                  border: '1px solid #BAE6FD',
                  borderRadius: 8,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  fontSize: 11.5,
                  animation: 'demoFadeInUp 400ms',
                }}
              >
                <div
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: 6,
                    background: 'var(--ink)',
                    color: '#fff',
                    display: 'grid',
                    placeItems: 'center',
                    fontWeight: 800,
                    fontSize: 13,
                  }}
                >
                  ✉
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700, color: '#0C4A6E' }}>
                    Thread linked · &ldquo;Re: Your account 8847261&rdquo;
                  </div>
                  <div style={{ fontSize: 10.5, color: '#075985', marginTop: 1 }}>
                    Watching your inbox. We&rsquo;ll alert you the moment Virgin Media replies.
                  </div>
                </div>
                <span className="pill mint" style={{ fontSize: 10 }}>● LIVE</span>
              </div>

              <div style={{ marginTop: 12, flex: 1 }}>
                <div className="eyebrow" style={{ marginBottom: 8 }}>Timeline</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 7, fontSize: 11.5 }}>
                  {[
                    { s: 1, l: 'Letter drafted by Paybacker', time: 'just now' },
                    { s: 2, l: 'You sent it from your email', time: 'today' },
                    { s: 3, l: 'Virgin Media replied', time: 'day 3', alert: true },
                    { s: 4, l: 'Refund £312 received', time: 'day 5', won: true },
                  ].map((e, i) => (
                    <div
                      key={i}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        opacity: timelineStage >= e.s ? 1 : 0.25,
                        transition: 'opacity 300ms',
                      }}
                    >
                      <div
                        style={{
                          width: 18,
                          height: 18,
                          borderRadius: '50%',
                          background:
                            timelineStage >= e.s ? (e.won ? 'var(--mint-deep)' : 'var(--text-2)') : '#E5E7EB',
                          color: '#fff',
                          fontSize: 10,
                          display: 'grid',
                          placeItems: 'center',
                          fontWeight: 700,
                          animation: e.alert && timelineStage === 3 ? 'demoPingRing 1s ease-out' : 'none',
                        }}
                      >
                        ✓
                      </div>
                      <div style={{ flex: 1 }}>{e.l}</div>
                      <span className="mono" style={{ color: 'var(--text-3)', fontSize: 10.5 }}>{e.time}</span>
                      {e.won && timelineStage >= 4 && (
                        <span className="pill mint" style={{ fontSize: 10 }}>WON</span>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {showDualAlert && (
                <div
                  style={{
                    marginTop: 10,
                    padding: '9px 12px',
                    background: 'var(--ink)',
                    color: '#fff',
                    borderRadius: 8,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    fontSize: 11,
                    animation: 'demoFadeInUp 400ms',
                  }}
                >
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      background: 'var(--mint)',
                      flexShrink: 0,
                      animation: 'demoPulse 1.2s infinite',
                    }}
                  />
                  <span>
                    Alert sent: <b>Paybacker inbox</b> + <b>WhatsApp</b>
                  </span>
                  <div style={{ marginLeft: 'auto', display: 'flex', gap: 4 }}>
                    <div
                      style={{
                        padding: '3px 7px',
                        borderRadius: 4,
                        background: 'rgba(52,211,153,.15)',
                        color: '#6EE7B7',
                        fontSize: 9.5,
                        fontWeight: 700,
                      }}
                    >
                      🔔 App
                    </div>
                    <div
                      style={{
                        padding: '3px 7px',
                        borderRadius: 4,
                        background: 'rgba(52,211,153,.15)',
                        color: '#6EE7B7',
                        fontSize: 9.5,
                        fontWeight: 700,
                      }}
                    >
                      💬 WhatsApp
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {showInboxPicker && (
        <div
          style={{
            position: 'absolute',
            right: 60,
            bottom: 90,
            width: 340,
            background: '#fff',
            borderRadius: 10,
            boxShadow: '0 24px 56px -12px rgba(0,0,0,.28)',
            border: '1px solid var(--divider)',
            zIndex: 40,
            animation: 'demoDropdownIn 250ms cubic-bezier(.4,0,.2,1)',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              padding: '10px 13px',
              borderBottom: '1px solid var(--divider)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <div>
              <div className="eyebrow" style={{ fontSize: 10 }}>Pick an email thread to watch</div>
              <div style={{ fontSize: 12, fontWeight: 700, marginTop: 2 }}>Threads matching Virgin Media</div>
            </div>
            <span className="pill grey" style={{ fontSize: 9.5 }}>3 found</span>
          </div>
          {[
            { subj: 'Re: Your account 8847261', from: 'disputes@virginmedia.com', date: '10 min ago', suggested: true },
            { subj: 'Your Virgin Media bill is ready', from: 'bills@virginmedia.com', date: '3 Nov', suggested: false },
            { subj: 'Welcome to Virgin Media', from: 'hello@virginmedia.com', date: '12 Aug', suggested: false },
          ].map((th, i) => (
            <div
              key={i}
              ref={th.suggested ? threadItemRef : null}
              style={{
                padding: '9px 13px',
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                borderTop: i ? '1px solid #F3F4F6' : 'none',
                background: th.suggested ? 'var(--mint-wash)' : '#fff',
                position: 'relative',
              }}
            >
              <div
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 6,
                  background: th.suggested ? 'var(--mint-deep)' : '#F3F4F6',
                  color: th.suggested ? '#fff' : 'var(--text-2)',
                  display: 'grid',
                  placeItems: 'center',
                  fontSize: 11,
                  fontWeight: 700,
                }}
              >
                ✉
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div
                  style={{
                    fontSize: 11.5,
                    fontWeight: th.suggested ? 700 : 600,
                    color: 'var(--text)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {th.subj}
                </div>
                <div style={{ fontSize: 10, color: 'var(--text-3)', marginTop: 1 }}>
                  {th.from} · {th.date}
                </div>
              </div>
              {th.suggested && (
                <span className="pill mint" style={{ fontSize: 9.5 }}>SUGGESTED</span>
              )}
            </div>
          ))}
          <div
            style={{
              padding: '8px 13px',
              background: '#FAFAF7',
              borderTop: '1px solid var(--divider)',
              fontSize: 10,
              color: 'var(--text-3)',
              lineHeight: 1.45,
            }}
          >
            We only read the subject, sender and reply status — never the body.
          </div>
        </div>
      )}

      <div className="cursor" style={{ left: cursorPos.x, top: cursorPos.y, opacity: cursorPos.o }}>
        {CURSOR_SVG}
      </div>
      {clickDraft && (
        <div className="click-ring" style={{ left: cursorPos.x + 11, top: cursorPos.y + 11 }} key={`c1-${Math.floor(t * 10)}`} />
      )}
      {clickLink && (
        <div className="click-ring" style={{ left: cursorPos.x + 11, top: cursorPos.y + 11 }} key={`c2-${Math.floor(t * 10)}`} />
      )}
      {clickThread && (
        <div className="click-ring" style={{ left: cursorPos.x + 11, top: cursorPos.y + 11 }} key={`c3-${Math.floor(t * 10)}`} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 2 · Pocket Agent · WhatsApp (Pro driver — see CLAUDE.md "main drivers")
//
// Ported from Claude Design v2 "demos-v2/scenes-5to8.jsx → Demo08" (May 2026).
// 11s loop:
//   t0–1.5  : hero counter £0 → £38 "Subscriptions this month"
//   t1.5–2.4: dark green gradient + WhatsApp phone fades in
//   t2.4–4.0: user types "What do my subscriptions cost?"
//   t4.0–5.5: bot reply £38.30 + breakdown
//   t5.5–7.5: alert bubble "British Gas hiked £22 — draft complaint?"
//   t7.5–8.4: user replies "Yes please"
//   t8.4–9.5: bot final "Letter drafted citing CRA 2015 s.49"
//   t9.5–10.8: caption "Ask your money. By text."
// ---------------------------------------------------------------------------
export function PocketAgentDemo() {
  const { ref, t } = useInViewTicker(11);
  const userQ = 'What do my subscriptions cost?';
  const userTyped =
    t > 2.4 && t < 4.0
      ? userQ.slice(0, Math.floor(((t - 2.4) / 1.5) * userQ.length))
      : t >= 4.0
        ? userQ
        : '';

  // Hero counter (£0 → £38) — fades out after t=1.5
  const heroVisible = t <= 1.5 + 0.5;
  const cT0 = 0;
  const cT1 = 1.5 - 0.4; // count finishes 0.4s before fade-out
  const cK = t < cT0 ? 0 : t >= cT1 ? 1 : (t - cT0) / (cT1 - cT0);
  const cE = 1 - Math.pow(1 - cK, 3); // easeOutCubic
  const heroNum = Math.round(0 + (38 - 0) * cE);
  const heroOpacity = t > 1.5 ? Math.max(0, 1 - (t - 1.5) / 0.5) : 1;

  const showChat = t > 1.5;
  const showCaption = t > 9.5 && t < 10.8;

  return (
    <div className="demo-stage dark" ref={ref}>
      <span className="demo-label">
        Pocket Agent · WhatsApp · 11s loop · ported from Demo08
      </span>

      {/* Hero opener — black gradient, big £ count-up */}
      {heroVisible && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'grid',
            placeItems: 'center',
            zIndex: 30,
            background: 'linear-gradient(160deg,#0B1220 0%,#112038 100%)',
            color: '#fff',
            textAlign: 'center',
            opacity: heroOpacity,
            transition: 'opacity 200ms',
            pointerEvents: 'none',
          }}
        >
          <div>
            <div
              style={{
                fontFamily: 'JetBrains Mono, ui-monospace, monospace',
                fontSize: 14,
                color: '#34D399',
                letterSpacing: '0.14em',
                textTransform: 'uppercase',
                fontWeight: 700,
              }}
            >
              Subscriptions
            </div>
            <div
              style={{
                fontSize: 'clamp(72px, 14vw, 140px)',
                fontWeight: 900,
                letterSpacing: '-0.04em',
                lineHeight: 1,
                fontVariantNumeric: 'tabular-nums',
                color: '#fff',
                margin: '14px 0 8px',
              }}
            >
              £{heroNum.toLocaleString('en-GB')}
            </div>
            <div
              style={{
                fontSize: 12,
                color: '#9CA3AF',
                textTransform: 'uppercase',
                letterSpacing: '0.16em',
                fontWeight: 600,
              }}
            >
              this month
            </div>
            <div
              style={{
                fontSize: 13,
                color: '#CBD5E1',
                marginTop: 14,
                maxWidth: 320,
                lineHeight: 1.45,
              }}
            >
              Ask Paybacker: &ldquo;What do my subscriptions cost?&rdquo;
            </div>
          </div>
        </div>
      )}

      {/* Chat stage — WhatsApp green gradient with a phone */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          opacity: showChat ? 1 : 0,
          transition: 'opacity 400ms',
          background: 'linear-gradient(160deg,#075E54,#128C7E)',
          display: 'grid',
          placeItems: 'center',
        }}
      >
        <div
          style={{
            position: 'relative',
            width: 'min(280px, 46%)',
            aspectRatio: '280 / 560',
            background: '#0B1220',
            borderRadius: 38,
            padding: 9,
            boxShadow: '0 24px 60px -16px rgba(0,0,0,.45)',
          }}
        >
          {/* Phone screen */}
          <div
            style={{
              width: '100%',
              height: '100%',
              background: '#fff',
              borderRadius: 30,
              overflow: 'hidden',
              position: 'relative',
            }}
          >
            {/* Notch */}
            <div
              style={{
                position: 'absolute',
                top: 10,
                left: '50%',
                transform: 'translateX(-50%)',
                width: 80,
                height: 22,
                background: '#0B1220',
                borderRadius: 12,
                zIndex: 2,
              }}
              aria-hidden="true"
            />
            <div
              style={{
                position: 'absolute',
                top: 14,
                left: 0,
                right: 0,
                display: 'flex',
                justifyContent: 'space-between',
                padding: '0 24px',
                fontSize: 11,
                fontWeight: 700,
                zIndex: 1,
              }}
              aria-hidden="true"
            >
              <span>9:41</span>
              <span>●●●</span>
            </div>

            {/* Chat surface */}
            <div
              style={{
                height: '100%',
                background: '#E5DDD5',
                display: 'flex',
                flexDirection: 'column',
                paddingTop: 36,
              }}
            >
              {/* WA header */}
              <div
                style={{
                  background: '#075E54',
                  color: '#fff',
                  padding: '10px 14px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  flexShrink: 0,
                }}
              >
                <div
                  style={{
                    width: 30,
                    height: 30,
                    borderRadius: '50%',
                    background: '#34D399',
                    display: 'grid',
                    placeItems: 'center',
                    fontWeight: 900,
                    color: '#0B1220',
                    fontSize: 13,
                  }}
                >
                  P
                </div>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>Paybacker</div>
                  <div style={{ fontSize: 10, opacity: 0.75 }}>online · read-only</div>
                </div>
              </div>

              {/* Messages */}
              <div
                style={{
                  flex: 1,
                  padding: '14px 12px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  overflow: 'hidden',
                }}
              >
                {/* User question */}
                {t > 2.4 && (
                  <div
                    style={{
                      alignSelf: 'flex-end',
                      background: '#DCF8C6',
                      padding: '7px 10px',
                      borderRadius: '10px 10px 2px 10px',
                      fontSize: 11.5,
                      maxWidth: '80%',
                      animation: 'demoMsgIn 250ms',
                      color: '#0A0F1C',
                    }}
                  >
                    {userTyped}
                    {t < 4.0 && <span className="caret" />}
                    <div
                      style={{
                        fontSize: 8.5,
                        color: 'rgba(0,0,0,.4)',
                        textAlign: 'right',
                        marginTop: 2,
                      }}
                      aria-hidden="true"
                    >
                      9:41 ✓✓
                    </div>
                  </div>
                )}

                {/* Subscription total */}
                {t > 4.0 && (
                  <div
                    style={{
                      alignSelf: 'flex-start',
                      background: '#fff',
                      padding: '8px 11px',
                      borderRadius: '10px 10px 10px 2px',
                      fontSize: 11.5,
                      maxWidth: '82%',
                      animation: 'demoMsgIn 300ms',
                      lineHeight: 1.4,
                      color: '#0A0F1C',
                    }}
                  >
                    <b>£38.30</b> for 3 subscriptions.
                    <br />
                    <span style={{ color: '#B45309' }}>Next renewal</span> on Friday.
                    <div
                      style={{
                        marginTop: 6,
                        padding: '6px 8px',
                        background: '#FAFAF7',
                        borderRadius: 6,
                        fontSize: 10,
                        color: '#4B5563',
                      }}
                    >
                      Music £10 · Streaming £18 · Cloud £10.30
                    </div>
                    <div
                      style={{ fontSize: 8.5, color: '#6B7280', marginTop: 3 }}
                      aria-hidden="true"
                    >
                      9:41
                    </div>
                  </div>
                )}

                {/* Alert bubble */}
                {t > 5.5 && (
                  <div
                    style={{
                      alignSelf: 'flex-start',
                      background: '#FFF7E1',
                      padding: '8px 11px',
                      borderRadius: '10px 10px 10px 2px',
                      fontSize: 11.5,
                      maxWidth: '82%',
                      animation: 'demoMsgIn 350ms',
                      lineHeight: 1.4,
                      border: '1px solid #FCD34D',
                      color: '#0A0F1C',
                    }}
                  >
                    ⚠ <b>British Gas direct debit went up £22</b> on 1 Nov.
                    <br />
                    Want me to draft a complaint?
                    <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                      <span
                        style={{
                          padding: '4px 9px',
                          background: '#0B1220',
                          color: '#fff',
                          borderRadius: 14,
                          fontSize: 10,
                          fontWeight: 700,
                        }}
                      >
                        Yes please
                      </span>
                      <span
                        style={{
                          padding: '4px 9px',
                          background: '#fff',
                          color: '#4B5563',
                          borderRadius: 14,
                          fontSize: 10,
                          fontWeight: 600,
                          border: '1px solid #E5E7EB',
                        }}
                      >
                        Not now
                      </span>
                    </div>
                  </div>
                )}

                {/* User accepts */}
                {t > 7.5 && (
                  <div
                    style={{
                      alignSelf: 'flex-end',
                      background: '#DCF8C6',
                      padding: '7px 10px',
                      borderRadius: '10px 10px 2px 10px',
                      fontSize: 11.5,
                      animation: 'demoMsgIn 250ms',
                      color: '#0A0F1C',
                    }}
                  >
                    Yes please
                    <div
                      style={{
                        fontSize: 8.5,
                        color: 'rgba(0,0,0,.4)',
                        textAlign: 'right',
                        marginTop: 2,
                      }}
                      aria-hidden="true"
                    >
                      9:42 ✓✓
                    </div>
                  </div>
                )}

                {/* Bot final: letter drafted */}
                {t > 8.4 && (
                  <div
                    style={{
                      alignSelf: 'flex-start',
                      background: '#fff',
                      padding: '8px 11px',
                      borderRadius: '10px 10px 10px 2px',
                      fontSize: 11.5,
                      maxWidth: '80%',
                      animation: 'demoMsgIn 350ms',
                      lineHeight: 1.4,
                      color: '#0A0F1C',
                    }}
                  >
                    Letter drafted citing{' '}
                    <mark
                      style={{
                        background: 'rgba(52,211,153,.2)',
                        color: '#065F46',
                        fontWeight: 700,
                        padding: '1px 3px',
                        borderRadius: 3,
                      }}
                    >
                      Consumer Rights Act 2015 s.49
                    </mark>
                    .
                    <br />
                    Approve here ✓
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* "● LIVE on WhatsApp" pill — top right, only after chat opens */}
      <div
        style={{
          position: 'absolute',
          top: 18,
          right: 18,
          zIndex: 40,
          opacity: showChat ? 1 : 0,
          transition: 'opacity 400ms',
        }}
        aria-hidden="true"
      >
        <span
          style={{
            background: '#25D366',
            color: '#fff',
            fontSize: 11,
            padding: '5px 12px',
            borderRadius: 999,
            fontWeight: 700,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            boxShadow: '0 4px 12px -2px rgba(0,0,0,.25)',
          }}
        >
          ● LIVE on WhatsApp
        </span>
      </div>

      {/* Caption */}
      {showCaption && (
        <div
          style={{
            position: 'absolute',
            left: '50%',
            bottom: '6%',
            transform: 'translateX(-50%)',
            background: 'rgba(11,18,32,.92)',
            color: '#fff',
            padding: '10px 18px',
            borderRadius: 10,
            fontSize: 15,
            fontWeight: 600,
            letterSpacing: '-0.01em',
            maxWidth: '80%',
            textAlign: 'center',
            lineHeight: 1.3,
            boxShadow: '0 12px 30px -8px rgba(0,0,0,.4)',
            zIndex: 60,
            backdropFilter: 'blur(8px)',
            animation: 'demoFadeIn 350ms backwards',
          }}
        >
          Ask your money. By text.
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
/* ==================== DEMO 4 · SUBSCRIPTIONS TRACKER ==================== */
type SubRow = {
  name: string;
  provider: string;
  price: string;
  cat: string;
  i: string;
  in: number;
  pill?: { t: string; c: 'red' | 'mint' | 'orange' };
};

export function SubscriptionsDemo() {
  const { ref: tickerRef, t } = useInViewTicker(11);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const pillRef = useRef<HTMLSpanElement | null>(null);
  const setBothRefs = (node: HTMLDivElement | null) => {
    stageRef.current = node;
    tickerRef.current = node;
  };

  const rows: SubRow[] = [
    { name: 'Mortgage', provider: 'NatWest · 5-yr fixed', price: '£1,142.00', cat: 'Mortgage', i: '🏠', in: 3.0 },
    { name: 'Funding Circle loan', provider: 'Business loan · rate jumped 32%', price: '£189.50', cat: 'Loan', i: '£', in: 3.2, pill: { t: 'CHALLENGEABLE', c: 'red' } },
    { name: 'Car insurance', provider: 'Aviva · renews 14 May', price: '£67.40', cat: 'Insurance', i: '🛡', in: 3.4 },
    { name: 'Virgin Media', provider: 'Broadband + TV · last hike 12 Nov', price: '£56.36', cat: 'Telecom', i: '📶', in: 3.6, pill: { t: 'SAVE £460/yr', c: 'mint' } },
    { name: 'Octopus Energy', provider: 'Electricity · tracker tariff', price: '£94.00', cat: 'Utility', i: '⚡', in: 3.8 },
    { name: 'Spotify Family', provider: 'Music · 4 profiles used', price: '£19.99', cat: 'Subscription', i: '♫', in: 4.0 },
    { name: 'Netflix Premium', provider: 'Streaming · watched today', price: '£17.99', cat: 'Subscription', i: '▶', in: 4.2 },
    { name: 'Audible', provider: 'Audiobooks · not used 94 days', price: '£7.99', cat: 'Subscription', i: '🎧', in: 4.4, pill: { t: 'DORMANT', c: 'orange' } },
  ];

  const scanProgress = Math.min(100, (t / 2.0) * 100);
  const scanning = t < 2.0;

  const cursor = (() => {
    if (t < 7.5 || t > 9.5) return { x: 0, y: 0, o: 0 };
    const tgt = targetCenter(stageRef, pillRef);
    if (!tgt) return { x: 0, y: 0, o: 0 };
    if (t < 7.9) {
      const k = Math.max(0, Math.min(1, (t - 7.5) / 0.4));
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      const from = { x: 100, y: 120 };
      return { x: from.x + (tgt.x - from.x) * e, y: from.y + (tgt.y - from.y) * e, o: 1 };
    }
    return { ...tgt, o: 1 };
  })();
  const showTip = t > 7.9 && t < 9.5;

  const tipPos = (() => {
    const pc = targetCenter(stageRef, pillRef);
    return {
      left: pc ? Math.max(20, pc.x - 240 + 30) : 420,
      top: pc ? pc.y - 80 : 355,
    };
  })();

  return (
    <div className="demo-stage" ref={setBothRefs}>
      <span className="demo-label">Subscriptions tracker · every fixed outgoing in one view · 10s loop</span>

      <div style={{ position: 'absolute', inset: '48px 44px' }}>
        {/* Header card */}
        <div style={{ background: '#fff', borderRadius: 12, border: '1px solid var(--divider)', padding: '14px 20px', boxShadow: 'var(--shadow-md)', marginBottom: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <div>
              <div className="eyebrow">Renewals · Subscriptions</div>
              <div style={{ fontSize: 16, fontWeight: 700, letterSpacing: '-.01em', marginTop: 3 }}>
                {scanning ? 'Scanning your inbox…' : '27 subscriptions tracked'}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 2 }}>
                Subscriptions · loans · mortgage · insurance · utilities · telecom — all in one view.
              </div>
            </div>
            {!scanning && (
              <div style={{ display: 'flex', gap: 14, fontSize: 11.5 }}>
                <div>
                  <div style={{ color: 'var(--text-3)', fontSize: 10.5 }}>Tracked / mo</div>
                  <div className="mono" style={{ fontWeight: 700, fontSize: 14 }}>£1,847.23</div>
                </div>
                <div>
                  <div style={{ color: 'var(--mint-deep)', fontSize: 10.5 }}>Savings in Deals</div>
                  <div className="mono" style={{ fontWeight: 700, fontSize: 14, color: 'var(--mint-deep)' }}>£523/yr</div>
                </div>
              </div>
            )}
          </div>
          <div style={{ height: 4, background: '#F3F4F6', borderRadius: 4, overflow: 'hidden' }}>
            <div style={{ width: `${scanProgress}%`, height: '100%', background: 'linear-gradient(90deg,var(--mint),var(--mint-deep))', transition: 'width 80ms linear' }} />
          </div>
          {/* Category chips */}
          {t > 2.0 && (
            <div style={{ display: 'flex', gap: 5, marginTop: 10, flexWrap: 'wrap' }}>
              {['All · 27', 'Subscriptions · 11', 'Utilities · 4', 'Telecom · 3', 'Insurance · 3', 'Loans · 2', 'Mortgage · 1', 'Dormant · 4'].map((c, i) => (
                <span
                  key={i}
                  className={i === 0 ? 'pill ink' : 'pill grey'}
                  style={{
                    fontSize: 10.5,
                    padding: '4px 9px',
                    opacity: t > 2.0 + i * 0.1 ? 1 : 0,
                    transform: t > 2.0 + i * 0.1 ? 'translateY(0)' : 'translateY(4px)',
                    transition: 'opacity 250ms, transform 250ms',
                  }}
                >
                  {c}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Rows */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {rows.map((r, i) => {
            const visible = t > r.in;
            const isVirgin = r.name === 'Virgin Media';
            const highlight = isVirgin && showTip;
            return (
              <div
                key={i}
                style={{
                  background: '#fff',
                  borderRadius: 9,
                  border: '1px solid var(--divider)',
                  padding: '10px 14px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  opacity: visible ? 1 : 0,
                  transform: visible ? 'translateY(0)' : 'translateY(4px)',
                  transition: 'opacity 250ms, transform 250ms, box-shadow 200ms',
                  boxShadow: highlight ? '0 0 0 2px var(--mint-deep)' : 'none',
                }}
              >
                <div style={{ width: 30, height: 30, borderRadius: 7, background: '#F3F4F6', display: 'grid', placeItems: 'center', fontSize: 13 }}>{r.i}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 600 }}>{r.name}</div>
                  <div style={{ fontSize: 10.5, color: 'var(--text-3)', marginTop: 1 }}>{r.provider}</div>
                </div>
                <span className="pill grey" style={{ fontSize: 9.5, whiteSpace: 'nowrap' }}>{r.cat}</span>
                {r.pill && (
                  <span ref={isVirgin ? pillRef : null} className={`pill ${r.pill.c}`} style={{ fontSize: 10, whiteSpace: 'nowrap' }}>
                    {r.pill.t}
                  </span>
                )}
                <div className="mono" style={{ fontSize: 12.5, fontWeight: 700, width: 72, textAlign: 'right' }}>{r.price}</div>
              </div>
            );
          })}
        </div>

        {/* Virgin Media savings tooltip */}
        {showTip && (
          <div
            style={{
              position: 'absolute',
              left: tipPos.left,
              top: tipPos.top,
              width: 240,
              background: 'var(--ink)',
              color: '#fff',
              borderRadius: 8,
              padding: '9px 11px',
              fontSize: 10.5,
              lineHeight: 1.5,
              boxShadow: '0 16px 32px -8px rgba(0,0,0,.35)',
              animation: 'demoFadeInUp 250ms',
              zIndex: 20,
            }}
          >
            <div style={{ fontWeight: 700, color: 'var(--mint)', marginBottom: 3 }}>£460/yr cheaper deal available</div>
            <div style={{ color: 'rgba(255,255,255,.75)' }}>Open in Deals tab to compare side-by-side.</div>
          </div>
        )}
      </div>

      {/* Cursor */}
      <div className="cursor" style={{ left: cursor.x, top: cursor.y, opacity: cursor.o }}>
        {CURSOR_SVG}
      </div>
    </div>
  );
}

/* ==================== DEMO 7 · DEALS TAB ==================== */
export function DealsDemo() {
  const { ref: tickerRef, t } = useInViewTicker(12);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const guideBtnRef = useRef<HTMLButtonElement | null>(null);
  const setBothRefs = (node: HTMLDivElement | null) => {
    stageRef.current = node;
    tickerRef.current = node;
  };

  const deals = [
    { cat: 'Broadband', icon: '📶', from: { n: 'Virgin Media', p: '£56.36' }, to: { n: 'Vodafone Fibre', p: '£17.99' }, save: 460, ends: '14 May', in: 1.6, hl: true },
    { cat: 'Car insurance', icon: '🛡', from: { n: 'Aviva', p: '£67.40' }, to: { n: 'Admiral', p: '£49.20' }, save: 218, ends: '30 Jun', in: 1.9, hl: false },
    { cat: 'Energy', icon: '⚡', from: { n: 'British Gas', p: '£118.00' }, to: { n: 'Octopus Tracker', p: '£94.00' }, save: 288, ends: 'rolling', in: 2.2, hl: false },
  ];

  const showComparison = t > 3.5;
  const showGuide = t > 7.5;
  const cursor = (() => {
    if (t < 5.0 || t > 7.3) return { x: 0, y: 0, o: 0 };
    const tgt = targetCenter(stageRef, guideBtnRef);
    if (!tgt) return { x: 0, y: 0, o: 0 };
    if (t < 5.5) {
      const k = Math.max(0, Math.min(1, (t - 5.0) / 0.5));
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      const from = { x: 120, y: 140 };
      return { x: from.x + (tgt.x - from.x) * e, y: from.y + (tgt.y - from.y) * e, o: 1 };
    }
    return { ...tgt, o: 1 };
  })();
  const clickGuide = t > 7.2 && t < 7.5;
  const savingsTick = Math.max(0, Math.min(460, (t - 9.5) * 460 / 1.0));

  const compareRows = [
    { l: 'Monthly price', c: '£56.36', d: '£17.99', s: '−£38.37' },
    { l: 'Speed', c: '350 Mbps', d: '500 Mbps', s: '+150' },
    { l: 'Contract', c: 'Rolling', d: '24 months', s: '' },
    { l: 'Setup fee', c: '—', d: '£0', s: '' },
  ];

  const guideSteps = [
    { n: 1, t: 'Check exit right', d: 'Ofcom rule — mid-contract price rise = penalty-free exit within 30 days' },
    { n: 2, t: 'Order Vodafone Fibre', d: 'New connection scheduled before old one ends. No downtime.' },
    { n: 3, t: 'Cancel Virgin Media', d: 'We provide template letter. You send it from your email.' },
    { n: 4, t: 'Confirm first Vodafone bill', d: 'Compare the first bill in your inbox with the agreed price.' },
  ];

  return (
    <div className="demo-stage" ref={setBothRefs}>
      <span className="demo-label">Deals · links bills to better prices · guidance, not auto-switch · 11s loop</span>

      <div style={{ position: 'absolute', inset: '48px 44px', display: 'flex', gap: 14, flexDirection: 'column' }}>
        {/* Hero strip */}
        <div
          style={{
            background: 'linear-gradient(120deg, var(--mint-wash), #fff 70%)',
            borderRadius: 13,
            border: '1px solid var(--mint)',
            padding: '14px 20px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <div>
            <div className="eyebrow" style={{ color: 'var(--mint-deep)' }}>Deals · verified weekly</div>
            <div style={{ fontSize: 18, fontWeight: 800, letterSpacing: '-.015em', marginTop: 3 }}>
              53 deals matched to <span style={{ color: 'var(--mint-deep)' }}>your</span> bills
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 2 }}>We compare your current suppliers to live market offers. You choose what to switch.</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 10.5, color: 'var(--text-3)', textTransform: 'uppercase', letterSpacing: '.08em', fontWeight: 600 }}>Potential savings</div>
            <div className="mono" style={{ fontSize: 24, fontWeight: 800, color: 'var(--mint-deep)', letterSpacing: '-.01em' }}>
              £2,840<span style={{ fontSize: 13, color: 'var(--text-3)', fontWeight: 600 }}>/yr</span>
            </div>
          </div>
        </div>

        {/* Main */}
        <div style={{ display: 'flex', gap: 14, flex: 1, minHeight: 0 }}>
          {/* Left: deal cards */}
          <div style={{ flex: '0 0 440px', display: 'flex', flexDirection: 'column', gap: 8 }}>
            {deals.map((d, i) => {
              const visible = t > d.in;
              const highlighted = d.hl && showComparison;
              return (
                <div
                  key={i}
                  style={{
                    background: '#fff',
                    borderRadius: 10,
                    border: '1px solid var(--divider)',
                    padding: '11px 13px',
                    opacity: visible ? 1 : 0,
                    transform: visible ? 'translateX(0)' : 'translateX(-10px)',
                    transition: 'opacity 350ms, transform 350ms, box-shadow 250ms',
                    boxShadow: highlighted ? '0 0 0 2px var(--mint-deep), var(--shadow-md)' : 'var(--shadow-sm)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 7 }}>
                    <div style={{ width: 28, height: 28, borderRadius: 7, background: '#F3F4F6', display: 'grid', placeItems: 'center', fontSize: 13 }}>{d.icon}</div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 11.5, color: 'var(--text-3)', textTransform: 'uppercase', letterSpacing: '.05em', fontWeight: 600 }}>{d.cat}</div>
                      <div style={{ fontSize: 10.5, color: 'var(--text-3)' }}>Deal ends {d.ends}</div>
                    </div>
                    <span className="pill mint" style={{ fontSize: 10.5 }}>SAVE £{d.save}/yr</span>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', gap: 8, alignItems: 'center', padding: '7px 0' }}>
                    <div>
                      <div style={{ fontSize: 9.5, color: 'var(--text-3)', textTransform: 'uppercase', letterSpacing: '.06em', fontWeight: 600 }}>Your supplier</div>
                      <div style={{ fontSize: 12, fontWeight: 600, marginTop: 2 }}>{d.from.n}</div>
                      <div className="mono" style={{ fontSize: 12.5, color: 'var(--text-2)', textDecoration: 'line-through', marginTop: 1 }}>{d.from.p}/mo</div>
                    </div>
                    <div style={{ color: 'var(--mint-deep)', fontSize: 16, fontWeight: 800 }}>→</div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontSize: 9.5, color: 'var(--mint-deep)', textTransform: 'uppercase', letterSpacing: '.06em', fontWeight: 700 }}>Best deal</div>
                      <div style={{ fontSize: 12, fontWeight: 700, marginTop: 2 }}>{d.to.n}</div>
                      <div className="mono" style={{ fontSize: 13, color: 'var(--mint-deep)', fontWeight: 800, marginTop: 1 }}>{d.to.p}/mo</div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Right: comparison + guide panel */}
          <div
            style={{
              flex: 1,
              background: '#fff',
              borderRadius: 12,
              border: '1px solid var(--divider)',
              padding: '16px 18px',
              boxShadow: 'var(--shadow-md)',
              minWidth: 0,
              opacity: showComparison ? 1 : 0,
              transform: showComparison ? 'translateX(0)' : 'translateX(20px)',
              transition: 'opacity 500ms, transform 500ms',
              display: 'flex',
              flexDirection: 'column',
              position: 'relative',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <div className="eyebrow">Comparison · Virgin Media → Vodafone</div>
                <div style={{ fontSize: 15, fontWeight: 700, letterSpacing: '-.01em', marginTop: 3 }}>Side-by-side</div>
              </div>
              <span className="pill mint" style={{ fontSize: 10 }}>Ofcom verified</span>
            </div>

            {/* Comparison table */}
            <div style={{ marginTop: 11, border: '1px solid var(--divider)', borderRadius: 8, overflow: 'hidden' }}>
              {compareRows.map((r, i) => (
                <div
                  key={i}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1.1fr 1fr 1fr 0.9fr',
                    padding: '7px 10px',
                    fontSize: 11,
                    background: i % 2 ? '#FAFAF7' : '#fff',
                    borderTop: i ? '1px solid var(--divider)' : 'none',
                  }}
                >
                  <div style={{ color: 'var(--text-3)' }}>{r.l}</div>
                  <div style={{ textDecoration: r.l === 'Monthly price' ? 'line-through' : 'none', color: 'var(--text-2)' }}>{r.c}</div>
                  <div style={{ fontWeight: 700 }}>{r.d}</div>
                  <div className="mono" style={{ color: r.s.startsWith('−') ? 'var(--mint-deep)' : 'var(--text-3)', fontWeight: 600, textAlign: 'right' }}>{r.s}</div>
                </div>
              ))}
            </div>

            {/* Savings number (ticking) */}
            <div style={{ marginTop: 10, padding: '10px 12px', background: 'var(--mint-wash)', borderRadius: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: 10.5, color: 'var(--mint-dark)', textTransform: 'uppercase', letterSpacing: '.06em', fontWeight: 700 }}>Annual saving if you switch</div>
                <div style={{ fontSize: 10.5, color: 'var(--text-3)', marginTop: 1 }}>You keep every penny. We charge 0% success fee.</div>
              </div>
              <div className="mono" style={{ fontSize: 22, fontWeight: 800, color: 'var(--mint-deep)', letterSpacing: '-.01em' }}>
                £{Math.round(t > 9.5 ? savingsTick : 460)}
              </div>
            </div>

            {/* Actions */}
            <div style={{ marginTop: 10, display: 'flex', gap: 7 }}>
              <button style={{ flex: 1, padding: '9px 10px', borderRadius: 7, background: '#F3F4F6', border: 'none', fontSize: 11.5, fontWeight: 600, color: 'var(--text-2)' }}>Save for later</button>
              <button ref={guideBtnRef} style={{ flex: 2, padding: '9px 10px', borderRadius: 7, background: 'var(--ink)', color: '#fff', border: 'none', fontSize: 11.5, fontWeight: 700 }}>
                See switching guide →
              </button>
            </div>

            {/* Guide panel (overlay) */}
            {showGuide && (
              <div
                style={{
                  position: 'absolute',
                  inset: '12px 12px 12px 12px',
                  background: '#fff',
                  borderRadius: 10,
                  border: '1px solid var(--divider)',
                  padding: '14px 16px',
                  animation: 'demoSlideInRight 350ms cubic-bezier(.4,0,.2,1)',
                  display: 'flex',
                  flexDirection: 'column',
                  boxShadow: 'var(--shadow-lg)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div>
                    <div className="eyebrow">Switching guide · Vodafone Fibre</div>
                    <div style={{ fontSize: 14, fontWeight: 700, letterSpacing: '-.01em', marginTop: 3 }}>4 steps · you stay in control</div>
                  </div>
                  <span style={{ fontSize: 14, color: 'var(--text-3)' }}>×</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 7, marginTop: 10, fontSize: 11.5 }}>
                  {guideSteps.map((s, i) => (
                    <div key={i} style={{ display: 'flex', gap: 9, alignItems: 'flex-start', padding: '7px 9px', background: '#FAFAF7', borderRadius: 7 }}>
                      <div style={{ width: 22, height: 22, borderRadius: '50%', background: 'var(--ink)', color: '#fff', fontSize: 11, display: 'grid', placeItems: 'center', fontWeight: 700, flexShrink: 0 }}>{s.n}</div>
                      <div>
                        <div style={{ fontWeight: 700 }}>{s.t}</div>
                        <div style={{ color: 'var(--text-3)', fontSize: 10.5, marginTop: 1, lineHeight: 1.45 }}>{s.d}</div>
                      </div>
                    </div>
                  ))}
                </div>
                <div style={{ marginTop: 10, padding: '8px 10px', background: '#FFFBEB', border: '1px solid #FCD34D', borderRadius: 7, fontSize: 10.5, color: '#78350F', lineHeight: 1.45, display: 'flex', gap: 7 }}>
                  <span style={{ fontSize: 12 }}>ⓘ</span>
                  <span>
                    <b>You decide.</b> Review the terms and confirm the switch with your chosen supplier.
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Cursor */}
      <div className="cursor" style={{ left: cursor.x, top: cursor.y, opacity: cursor.o }}>
        {CURSOR_SVG}
      </div>
      {clickGuide && <div className="click-ring" style={{ left: cursor.x + 11, top: cursor.y + 11 }} key={`c1-${Math.floor(t * 10)}`} />}
    </div>
  );
}
