import type { Metadata } from 'next';
import Link from 'next/link';
import type { CSSProperties } from 'react';
import { MarkNav, MarkFoot, SIGNUP_HREF } from '../blog/_shared';
import './styles.css';

export const metadata: Metadata = {
  title: 'How Paybacker works — complaints, subscriptions and reminders',
  description:
    'AI-drafted legal dispute letters, subscription tracking, and Pocket Agent reminders on WhatsApp or Telegram. All from one app, citing real UK consumer law.',
  alternates: { canonical: 'https://paybacker.co.uk/how-it-works' },
  openGraph: {
    title: 'How Paybacker works',
    description:
      'See how to dispute an unfair bill, track renewals and get reminders in WhatsApp or Telegram.',
    url: 'https://paybacker.co.uk/how-it-works',
    siteName: 'Paybacker',
    type: 'website',
  },
  twitter: {
    card: 'summary',
    title: 'How Paybacker works',
    description:
      'See how to dispute an unfair bill, track renewals and get reminders in WhatsApp or Telegram.',
  },
};

export default function HowItWorksPage() {
  return (
    <div className="m-how-root">
      <MarkNav />

      <header className="hero">
        <nav className="jump" aria-label="Jump to section">
          <Link href="#disputes">Disputes</Link>
          <Link href="#subs">Subscriptions</Link>
          <Link href="#agent">Pocket Agent</Link>
        </nav>
        <h1>From your inbox to a <span style={{color: 'var(--accent-mint-deep)'}}>clear next step.</span></h1>
        <p>Start a complaint, track your subscriptions or check a deadline. You can enter the details yourself or connect an email inbox.</p>
      </header>

      {/* 01 — DISPUTES */}
      <Section1Disputes />

      {/* 02 — SUBSCRIPTIONS */}
      <Section2Subscriptions />

      <Section3Telegram />

      <section style={{ padding: '40px 0 0' } as CSSProperties}>
        <div className="wrap" style={{ textAlign: 'center', padding: '60px 0' } as CSSProperties}>
          <h2
            style={{
              fontSize: 36,
              fontWeight: 800,
              letterSpacing: 'var(--track-tight)',
              margin: '0 0 14px',
            } as CSSProperties}
          >
            Ready to see it in your own numbers?
          </h2>
          <p
            style={{
              fontSize: 17,
              color: 'var(--text-secondary)',
              maxWidth: 560,
              margin: '0 auto 28px',
            } as CSSProperties}
          >
            Check your first case for free, or create an account to track it.
          </p>
          <Link href={SIGNUP_HREF} className="btn btn-mint">
            Start free &rarr;
          </Link>
        </div>
      </section>

      <MarkFoot />
    </div>
  );
}

/* ==================================================================== */
/* 01 — AI Disputes Centre                                              */
/* ==================================================================== */

function Section1Disputes() {
  return (
    <section className="demo" id="disputes">
      <div className="demo-head">
        <div>
          <div className="demo-num">01 &middot; AI DISPUTES CENTRE</div>
          <h2 className="demo-title">
            Formal complaint letters citing exact UK law, in 30 seconds.{' '}
            <span style={{ color: 'var(--accent-orange-deep)' } as CSSProperties}>
              You send them. We track the replies.
            </span>
          </h2>
          <p className="demo-sub">
            We write the letter, you send it from your own inbox &mdash; then Paybacker&rsquo;s
            AI watches the email thread for you. When the provider replies, we analyse it,
            draft your rebuttal, and alert you in-app when action is needed.
          </p>
        </div>
        <span className="vs-badge">vs. Which? / Resolver</span>
      </div>

      <div className="stage plain">
        <div className="dispute-flow">
          <div className="dispute-card">
            <h4>Letter preview</h4>
            <div className="letter-preview">
              <div className="letter-meta">
                &#x2728; Generated in 0:28 &middot; CRA 2015 s.49 &middot; Ofcom Fairness Framework
              </div>
              <p style={{ margin: '0 0 10px' } as CSSProperties}>
                <strong>To:</strong> complaints@virginmedia.co.uk<br />
                <strong>Subject:</strong> Formal dispute &mdash; mid-contract price increase of
                £12 applied 1 October
              </p>
              <p style={{ margin: '0 0 10px' } as CSSProperties}>Dear Virgin Media Customer Relations,</p>
              <p style={{ margin: '0 0 10px' } as CSSProperties}>
                I am writing to formally dispute the{' '}
                <span className="hl">£12 CPI+3.9% increase</span> applied to my broadband
                contract on 1 October, reference <span className="hl">VM-774-2245</span>.
              </p>
              <p style={{ margin: '0 0 10px' } as CSSProperties}>
                Under <span className="hl">Ofcom&rsquo;s Fairness Framework (2021)</span> and
                the <span className="hl">Consumer Rights Act 2015, s.49</span>, you are obliged
                to provide clear and reasonable notice of price increases and a penalty-free
                right to exit where material terms change mid-contract&hellip;
              </p>
            </div>
            <div className="copy-actions">
              <span className="copy-btn primary">Copy letter to clipboard</span>
              <span className="copy-btn">Download .pdf</span>
              <span className="copy-btn">Open in your email app</span>
            </div>
          </div>

          <div className="dispute-card">
            <h4>What you filled in (30 seconds)</h4>
            <div className="form-field">
              <label>Category</label>
              <div className="v">Mid-contract price rise &middot; Broadband</div>
            </div>
            <div className="form-field">
              <label>Provider</label>
              <div className="v">Virgin Media</div>
            </div>
            <div className="form-field">
              <label>What happened</label>
              <div className="v">My bill jumped £12 without my agreement. Contract was fixed.</div>
            </div>
            <div className="form-field">
              <label>Paybacker picked for you</label>
              <div className="v picked">✓ CRA 2015 s.49 &middot; ✓ Ofcom Fairness Framework</div>
            </div>
          </div>

          <div className="clarity-banner">
            <div className="icon">i</div>
            <div>
              <strong>You send it &mdash; we watch the reply.</strong> Paybacker never emails
              providers on your behalf. You send from your own inbox, then our AI monitors that
              email thread: when a reply lands, we analyse the provider&rsquo;s response, draft
              your counter-reply, and alert you in-app when action is needed.
            </div>
          </div>

          <div className="thread-monitor">
            <div className="live">
              <div className="dot" />
              <div className="live-label">Live &middot; Monitoring 1 thread</div>
              <div className="inbox">Gmail &middot; connected</div>
            </div>
            <div className="thread-row">
              <span>&#x1F4E4;</span>
              <div>
                <strong>You &rarr; Virgin Media</strong> &middot; Formal dispute &mdash;
                mid-contract price increase
              </div>
              <span className="dt">Mon 14:22</span>
            </div>
            <div className="thread-row">
              <span>&#x1F4E5;</span>
              <div>
                <strong>Virgin Media &rarr; You</strong> &middot; &ldquo;We&rsquo;ve received
                your complaint&hellip;&rdquo;
              </div>
              <span className="dt">Tue 09:04</span>
            </div>
            <div className="thread-row alert">
              <span>&#x1F916;</span>
              <div>
                <strong style={{ color: 'var(--accent-orange-deep)' } as CSSProperties}>
                  Paybacker AI flagged this reply.
                </strong>{' '}
                Virgin is offering £6/mo credit but not dropping the hike. Draft rebuttal ready
                citing Ofcom para 4.2.
              </div>
              <span className="dt">ACT NOW</span>
            </div>
          </div>

          <div className="clarity-banner">
            <div className="icon">+</div>
            <div>
              <strong>Bonus: we scan your inbox too.</strong> Paybacker reads Gmail or Outlook
              (read-only) for hidden refunds, forgotten subscriptions, flight-delay claims, and
              debt disputes you&rsquo;d otherwise miss. All plans scan up to <strong>90 days</strong>{' '}
              of email history.
            </div>
          </div>
        </div>
      </div>

      <div className="caption-row">
        <div className="caption-col">
          <h3>How to use it</h3>
          <p>
            Pick a category (bill hike, flight delay, bad service, etc.), tell us what happened
            in a sentence or two, and the AI drafts a legally-grounded letter. Copy it, download
            as PDF, or open in your email app pre-filled. Then just connect your Gmail or
            Outlook &mdash; Paybacker reads incoming replies in that thread, flags them by
            urgency, drafts your counter-reply, and pings you the moment action is needed.
          </p>
        </div>
        <div className="caption-col">
          <h3>Why it&rsquo;s different</h3>
          <ul>
            <li>Cites specific UK statutes &mdash; not generic &ldquo;I&rsquo;m unhappy&rdquo; prose</li>
            <li>Monitors email threads end-to-end &mdash; knows when a reply lands</li>
            <li>Drafts rebuttals automatically when providers push back</li>
            <li>In-app alerts the moment you need to act</li>
            <li>Works across Ofcom / Ofgem / FCA / UK261 / CRA 2015</li>
          </ul>
        </div>
      </div>
    </section>
  );
}

/* ==================================================================== */
/* 02 — Subscriptions                                                   */
/* ==================================================================== */

function Section2Subscriptions() {
  return (
    <section className="demo" id="subs">
      <div className="demo-head">
        <div>
          <div className="demo-num">02 &middot; SUBSCRIPTIONS TRACKER</div>
          <h2 className="demo-title">See your subscriptions and renewal dates.</h2>
          <p className="demo-sub">
            Bring in renewal emails or enter a service yourself. Check the price, note the
            renewal date and decide what to keep.
          </p>
        </div>
        <span className="vs-badge">vs. Emma &middot; Snoop</span>
      </div>

      <div className="stage">
        <div className="iphone tilt">
          <div className="iphone-inner">
            <div className="iphone-screen">
              <div className="island" />
              <div className="status-bar dark-text">
                <span>9:41</span>
                <span>●●● 100%</span>
              </div>
              <div className="tracker-screen">
                <div className="tracker-head">
                  <div className="t">Subscriptions</div>
                  <div className="tot">18 active</div>
                </div>
                <div className="tracker-total">
                  <div className="lbl">Monthly spend</div>
                  <div className="big">£284.16</div>
                  <div className="delta">
                    &uarr; £38 vs. last month &middot;{' '}
                    <strong style={{ color: 'var(--accent-orange)' } as CSSProperties}>
                      4 need review
                    </strong>
                  </div>
                </div>
                <SubRow logo="N" color="#E50914" name="Netflix Premium" tag="hike" tagLabel="+£3 hike" meta="Monthly · Next: 14 Nov" amt="£17.99" />
                <SubRow logo="V" color="#D9232A" name="Virgin Media" tag="hike" tagLabel="+£12 hike" meta="Monthly · Next: 1 Nov" amt="£49.00" />
                <SubRow logo="A" color="#00A693" name="Audible" meta="Monthly · Next: 18 Nov" amt="£7.99" />
                <SubRow logo="T" color="#9146FF" name="Twitch Turbo" tag="dup" tagLabel="Duplicate" meta="You also have Prime" amt="£8.99" />
                <SubRow logo="C" color="#FF6A00" name="Canva Pro" tag="trial" tagLabel="Trial ends 3d" meta="Charges £12.99 on 15 Nov" amt="£0.00" />
                <SubRow logo="S" color="#1DB954" name="Spotify Family" meta="Monthly · Next: 22 Nov" amt="£17.99" />
                <SubRow logo="P" color="#0F9D58" name="PureGym" tag="renewal" tagLabel="Renews in 5d" meta="Monthly · Next: 5 Nov" amt="£34.99" />
              </div>
            </div>
          </div>
        </div>

        <div style={{ flex: 1, maxWidth: 420, display: 'flex', flexDirection: 'column', gap: 14 } as CSSProperties}>
          <div className="dispute-card" style={{ padding: '18px 22px' } as CSSProperties}>
            <h4 style={{ marginBottom: 8, color: 'var(--accent-orange-deep)' } as CSSProperties}>
              4 flagged this month
            </h4>
            <div style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--text-secondary)' } as CSSProperties}>
              <div style={{ marginBottom: 10 } as CSSProperties}>
                <strong>Netflix Premium</strong> &mdash; silently raised £3 this month. Fight or cancel?
              </div>
              <div style={{ marginBottom: 10 } as CSSProperties}>
                <strong>Virgin Media</strong> &mdash; mid-contract hike. Ofcom allows exit.
              </div>
              <div style={{ marginBottom: 10 } as CSSProperties}>
                <strong>Twitch Turbo</strong> &mdash; duplicate with Prime benefits.
              </div>
              <div>
                <strong>Canva trial</strong> &mdash; auto-renews in 3 days unless you act.
              </div>
            </div>
          </div>
          <div className="dispute-card" style={{ padding: '18px 22px' } as CSSProperties}>
            <h4 style={{ marginBottom: 8 } as CSSProperties}>One tap &middot; three outcomes</h4>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 } as CSSProperties}>
              <div style={{ display: 'flex', justifyContent: 'space-between' } as CSSProperties}>
                <span>&rarr; Cancel</span>
                <span style={{ color: 'var(--accent-mint-deep)', fontWeight: 700 } as CSSProperties}>
                  Deep-link to provider
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' } as CSSProperties}>
                <span>&rarr; Dispute</span>
                <span style={{ color: 'var(--accent-mint-deep)', fontWeight: 700 } as CSSProperties}>
                  Hand-off to Disputes
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' } as CSSProperties}>
                <span>&rarr; Switch</span>
                <span style={{ color: 'var(--accent-mint-deep)', fontWeight: 700 } as CSSProperties}>
                  Show cheaper deal
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="caption-row">
        <div className="caption-col">
          <h3>How to use it</h3>
          <p>
            Start with a receipt in your inbox. Add any missing services by hand,
            then review the dates and choose whether to cancel or compare a deal.
          </p>
        </div>
        <div className="caption-col">
          <h3>Why it beats Emma / Snoop</h3>
          <ul>
            <li>Emma shows subs. We flag <em>why</em> you should act on each one.</li>
            <li>Every row has a next-step action, not just a line item.</li>
            <li>Direct hand-off to the AI Disputes Centre on hikes.</li>
          </ul>
        </div>
      </div>
    </section>
  );
}

type SubRowProps = {
  logo: string;
  color: string;
  name: string;
  meta: string;
  amt: string;
  tag?: 'hike' | 'dup' | 'trial' | 'unused' | 'renewal';
  tagLabel?: string;
};

function SubRow({ logo, color, name, meta, amt, tag, tagLabel }: SubRowProps) {
  return (
    <div className="sub-item">
      <div className="sub-logo" style={{ background: color } as CSSProperties}>{logo}</div>
      <div className="sub-info">
        <div className="sub-name">
          {name}
          {tag && tagLabel && <span className={`sub-tag ${tag}`}>{tagLabel}</span>}
        </div>
        <div className="sub-meta">{meta}</div>
      </div>
      <div className="sub-amt">{amt}</div>
    </div>
  );
}

/* ==================================================================== */
/* 03 — Pocket Agent (Telegram + WhatsApp) — LIVE                       */
/* ==================================================================== */

function Section3Telegram() {
  return (
    <section className="demo dark" id="agent">
      <div className="demo-head">
        <div>
          <div className="demo-num">03 &middot; POCKET AGENT</div>
          <h2 className="demo-title">
            Ask anything about your money &mdash; in Telegram or WhatsApp.
          </h2>
          <p className="demo-sub">
            Your subscriptions and disputes, in one chat. Telegram is free on
            every plan; WhatsApp is Pro-only. Push alerts when bills hike. Natural language for
            every action.
          </p>
        </div>
        <span className="vs-badge">Live now</span>
      </div>

      <div className="stage" style={{ minHeight: 620 } as CSSProperties}>
        <div className="iphone">
          <div className="iphone-inner">
            <div className="iphone-screen">
              <div className="island" />
              <div className="status-bar light-text">
                <span>9:41</span>
                <span>●●● 100%</span>
              </div>
              <div className="tg-app">
                <div className="tg-header">
                  <div className="av">PB</div>
                  <div className="info">
                    <div className="nm">Paybacker &middot; Pocket Agent</div>
                    <div className="st">Telegram bot &middot; same agent on WhatsApp (Pro)</div>
                  </div>
                </div>
                <div className="tg-body" tabIndex={0} role="region" aria-label="Example chat">
                  <div className="tg-msg in">
                    Your latest Virgin Media bill shows £49 &mdash; that&rsquo;s{' '}
                    <strong>£12 more</strong> than last month. Want to fight it?
                    <div className="buttons">
                      <span className="ibtn">Fight it</span>
                      <span className="ibtn">Details</span>
                      <span className="ibtn">Dismiss</span>
                    </div>
                    <div className="time">09:14</div>
                  </div>
                  <div className="tg-msg out">
                    Fight it<div className="time">09:14 ✓✓</div>
                  </div>
                  <div className="tg-msg in">
                    Letter drafted &mdash; Ofcom Fairness Framework + CRA 2015 s.49
                    <div className="buttons">
                      <span className="ibtn">Copy text</span>
                      <span className="ibtn">Open in email</span>
                    </div>
                    <div className="time">09:14</div>
                  </div>
                  <div className="tg-msg out">
                    Is my energy bill fair?<div className="time">09:22 ✓✓</div>
                  </div>
                  <div className="tg-msg in">
                    British Gas &middot; £128/mo. UK median for your postcode is{' '}
                    <strong>£94</strong>. Octopus Tracker would save you{' '}
                    <strong>£287/yr</strong> on current usage.
                    <div className="buttons">
                      <span className="ibtn">See deal</span>
                      <span className="ibtn">Switch me</span>
                    </div>
                    <div className="time">09:22</div>
                  </div>
                </div>
                <div className="tg-input">
                  <div className="field">Ask anything…</div>
                  <div className="send">▶</div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="tg-scenarios">
          <div className="tg-scenario"><div className="q">&ldquo;Cancel my gym&rdquo;</div><div className="a">&rarr; Finds PureGym DD, opens cancel link</div></div>
          <div className="tg-scenario"><div className="q">&ldquo;Is £68 fair for 100Mb broadband?&rdquo;</div><div className="a">&rarr; Compares to postcode median, shows cheaper option</div></div>
          <div className="tg-scenario"><div className="q">&ldquo;What subscriptions renew this week?&rdquo;</div><div className="a">&rarr; Lists upcoming charges + any trial expiries</div></div>
          <div className="tg-scenario"><div className="q">&ldquo;Draft a letter for my delayed flight&rdquo;</div><div className="a">&rarr; UK261 complaint in 30s</div></div>
          <div className="tg-scenario"><div className="q">&ldquo;Has my provider replied?&rdquo;</div><div className="a">&rarr; Check the latest dispute correspondence</div></div>
        </div>
      </div>

      <div className="caption-row">
        <div className="caption-col">
          <h3>How to use it</h3>
          <p>
            Connect Telegram (free) or WhatsApp (Pro) in 30 seconds. From then on, just ask:
            &ldquo;cancel my gym,&rdquo; &ldquo;is my energy bill fair?&rdquo;, &ldquo;what
            renews this week?&rdquo; &mdash; and it answers from your own data. The agent also
            pushes proactive alerts the moment it spots a bill hike, with a one-tap &ldquo;Fight
            it&rdquo; button.
          </p>
        </div>
        <div className="caption-col">
          <h3>Why Telegram + WhatsApp</h3>
          <ul>
            <li>Use the channel you already have open &mdash; alerts come to you.</li>
            <li>Telegram free on every plan; WhatsApp Pro-only because Meta charges per send.</li>
            <li>Both channels share one Pocket Agent &mdash; alerts go to whichever you&rsquo;ve linked.</li>
            <li>Zero-friction approval for actions, cross-device, notification-first.</li>
          </ul>
        </div>
      </div>
    </section>
  );
}
