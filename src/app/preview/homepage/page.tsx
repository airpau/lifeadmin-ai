'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight, ArrowUpRight, BadgeCheck, Check, ChevronDown, Droplets,
  Dumbbell, FilePenLine, Inbox, MessageCircle, Send, ShoppingBag, Tags,
} from 'lucide-react';
import { ConsumerHeader, useIsLoggedIn, Wordmark } from '@/components/ConsumerHeader';
import CookieSettingsButton from '@/components/CookieSettingsButton';
import SocialLinks from '@/components/SocialLinks';
import { TIER_PRICE_GBP } from '@/lib/tier-rank';
import BillExample from './BillExample';
import Briefing from './Briefing';
import Voting from './Voting';
import s from './page.module.css';

function Hero() {
  return (
    <section className={s.hero} data-track="hero">
      <div className={s.wrap}>
        <div className={s.intro}>
          <h1>Spot unfair bills.<br />Make your <span>case.<svg viewBox="0 0 184 19" fill="none" aria-hidden>
            <path d="M3 15Q61 -4 181 9Q86 5 27 18L32 14L3 17Z" fill="currentColor" />
          </svg></span></h1>
          <p>Find subscriptions in your emails, check unexpected charges and draft a complaint using UK consumer law.</p>
          <div className={s.actions}>
            <Link className={s.button} href="/check">Check my case free <ArrowRight size={19} aria-hidden /></Link>
            <a href="#pocket-agent" className={s.outline}>See Pocket Agent</a>
          </div>
          <div className={s.trust}><BadgeCheck size={19} aria-hidden /> No sign-up to check <span>·</span> No success fees</div>
        </div>
        <BillExample />
      </div>
    </section>
  );
}

function Pocket({ loggedIn }: { loggedIn: boolean }) {
  return (
    <section className={s.pocket} id="pocket-agent" data-track="pocket" aria-labelledby="pocket-title">
      <svg className={s.waves} preserveAspectRatio="none" viewBox="0 0 1000 520" fill="none" aria-hidden>
        {Array.from({ length: 19 }, (_, i) =>
          <path key={i} d={`M${215 - i * 12} 580 C660 ${470 - i * 10} 380 ${90 + i * 14} 1110 ${30 - i * 15}`} />
        )}
      </svg>
      <div className={s.pocketCopy}>
        <div className={s.agent}>
          <svg width="32" height="32" viewBox="0 0 32 32" fill="currentColor" aria-hidden>
            <path d="M14 3C16 13 18 15 28 17C18 19 16 21 14 31C12 21 10 19 0 17C10 15 12 13 14 3ZM26 0Q27 5 32 6Q27 7 26 12Q25 7 20 6Q25 5 26 0Z" />
          </svg>
          Pocket Agent
        </div>
        <h2 id="pocket-title">What’s due next?</h2>
        <p>See which bills are coming up in the next 7 or 30 days. Check what you’ll pay and save a reminder to your calendar.</p>
        <Link className={s.button} href={loggedIn ? '/dashboard/pocket-agent' : '/pocket-agent'}>
          {loggedIn ? 'Open Pocket Agent' : 'Explore Pocket Agent'} <ArrowRight size={18} aria-hidden />
        </Link>
        <div className={s.channels}>
          <span><Send size={16} aria-hidden /> Telegram on all plans</span>
          <span><MessageCircle size={17} aria-hidden /> WhatsApp with Pro</span>
        </div>
      </div>
      <Briefing />
    </section>
  );
}

const products = [
  {
    id: 'subscriptions', icon: Inbox, title: 'Find recurring bills',
    text: 'Scan a Gmail, Outlook or IMAP inbox for subscriptions. Review possible matches or add a bill by hand.',
    link: 'Track my subscriptions', href: '/auth/signup?redirect=%2Fdashboard%2Fsubscriptions', member: '/dashboard/subscriptions',
  },
  {
    id: 'disputes', icon: FilePenLine, title: 'Challenge a charge',
    text: 'Tell us what went wrong. Review a draft letter and its UK sources before you decide whether to send it.',
    link: 'Draft a complaint', href: '/check',
  },
  {
    id: 'deals', icon: Tags, title: 'Compare deals',
    text: 'Check a new offer against your current bill. We may earn a commission if you switch through a partner link.',
    link: 'Browse UK deals', href: '/deals',
  },
];

function Features({ loggedIn }: { loggedIn: boolean }) {
  return (
    <section id="how" className={s.section} data-track="features">
      <div className={s.row}>
        <h2>How Paybacker works</h2>
        <Link className={s.textLink} href="/how-it-works">See the full guide <ArrowRight size={18} aria-hidden /></Link>
      </div>
      <div id="features" className={s.features}>
        {products.map(({ id, icon: Icon, title, text, href, link, member }) => (
          <article key={id} id={id}>
            <div className={s.icon}><Icon size={24} aria-hidden /></div>
            <h3>{title}</h3>
            <p>{text}</p>
            <Link className={s.textLink} href={loggedIn && member ? member : href}>{link} <ArrowRight size={17} aria-hidden /></Link>
          </article>
        ))}
      </div>
    </section>
  );
}

const plans = [
  { id: 'free', title: 'Free', features: ['Track unlimited bills', '1 inbox scan every 30 days', '3 letters a month'] },
  { id: 'essential', title: 'Essential', features: ['Up to 3 inboxes', '4 scans a month', 'Unlimited letters'] },
  { id: 'pro', title: 'Pro', features: ['Unlimited inboxes and scans', 'WhatsApp Pocket Agent', 'CSV exports'] },
  { id: 'household', title: 'Household', features: ['Pro for up to 4 people', 'Separate private logins', 'One shared payment'] },
] as const;

function Pricing({ loggedIn }: { loggedIn: boolean }) {
  const [cycle, setCycle] = useState<'monthly' | 'yearly'>('monthly');
  return (
    <section id="pricing" className={s.pricing} data-track="pricing" aria-label="Pricing">
      <div className={s.wrap}>
        <div className={s.row}>
          <div>
            <h2>Start free. Keep what you recover.</h2>
            <p>We never take a percentage of your refund.</p>
          </div>
          <div className={s.switcher} role="group" aria-label="Billing period">
            {(['monthly', 'yearly'] as const).map(value =>
              <button type="button" key={value} aria-pressed={cycle === value} data-action="billing_changed"
                onClick={() => setCycle(value)}>{value === 'monthly' ? 'Monthly' : 'Yearly'}</button>
            )}
          </div>
        </div>
        <div className={s.plans} aria-live="polite">
          {plans.map(({ id, title, features }) => (
            <article key={id}>
              <h3>{title}</h3>
              <div className={s.price}>{id === 'free' ? '£0' : '£' + TIER_PRICE_GBP[id][cycle].toFixed(2)}
                <span>{id === 'free' ? 'forever' : cycle === 'monthly' ? '/ month' : '/ year'}</span>
              </div>
              <ul>{features.map(item => <li key={item}><Check size={16} aria-hidden />{item}</li>)}</ul>
              {id === 'free' ?
                <Link className={s.button} href={loggedIn ? '/dashboard' : '/auth/signup'}>{loggedIn ? 'Open dashboard' : 'Start free'} <ArrowRight size={17} aria-hidden /></Link> :
                <Link className={s.outline} href={`/pricing?billing=${cycle}#${id}`}>View {title} <ArrowRight size={17} aria-hidden /></Link>}
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

const guides = [
  { slug: 'online-shopping-rights-uk', title: 'Your online shopping rights in the UK', icon: ShoppingBag },
  { slug: 'cancel-gym-membership-guide', title: 'How to cancel a gym membership', icon: Dumbbell },
  { slug: 'water-bill-too-high', title: 'What to check if your water bill is too high', icon: Droplets },
];

function Recoveries() {
  const [total, setTotal] = useState<number>();
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/stats/recovered', { signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(data => {
        if (Number.isFinite(data?.total_gbp) && data.total_gbp >= 10_000) setTotal(data.total_gbp);
      })
      .catch(() => { /* Omit an unavailable or unverified figure. */ });
    return () => controller.abort();
  }, []);
  return total ? <> Members have reported recovering £{total.toLocaleString('en-GB')} across resolved cases.</> : null;
}

function Resources() {
  return (
    <section className={s.resources} data-track="faq">
      <div>
        <h2>Consumer guides</h2>
        {guides.map(({ slug, title, icon: Icon }) => (
          <Link key={slug} href={'/blog/' + slug}>
            <Icon size={21} aria-hidden /> {title} <ArrowUpRight size={19} aria-hidden />
          </Link>
        ))}
        <Link className={s.textLink} href="/blog">All guides <ArrowRight size={17} aria-hidden /></Link>
      </div>
      <div>
        <h2>Common questions</h2>
        <details>
          <summary data-action="faq_opened">Do I need to connect my email?<ChevronDown size={20} aria-hidden /></summary>
          <p>No. You can add a subscription by hand with its amount and renewal date. If you prefer, start an <Link href="/solutions/email-scanner">email scan</Link> from your dashboard and review the results.</p>
        </details>
        <details>
          <summary data-action="faq_opened">Will I get renewal reminders?<ChevronDown size={20} aria-hidden /></summary>
          <p>Scheduled reminders are paused. Open <Link href="/pocket-agent">Pocket Agent</Link> whenever you want a briefing, then download a reminder for your own calendar.</p>
        </details>
        <details>
          <summary data-action="faq_opened">How much does a case check cost?<ChevronDown size={20} aria-hidden /></summary>
          <p>The <Link href="/check">case check</Link> is free. You choose whether to send the letter. We never take a share of any refund and can’t guarantee an outcome.<Recoveries /></p>
        </details>
        <Voting />
      </div>
    </section>
  );
}

const footerLinks = {
  Product: [
    ['Free case check', '/check'], ['Subscription tracker', '/solutions/subscriptions'], ['Pocket Agent', '/pocket-agent'],
    ['Deals', '/deals'], ['Complaint guides', '/complaints'], ['Letter templates', '/templates'], ['Free tools', '/tools'], ['Switching apps', '/switch'], ['Pricing', '/pricing'],
  ],
  Company: [
    ['About us', '/about'], ['How it works', '/how-it-works'], ['For Business', '/for-business'], ['Blog', '/blog'],
    ['Careers', '/careers'], ['Contact', 'mailto:hello@paybacker.co.uk'],
  ],
  Legal: [
    ['Privacy', '/privacy-policy'], ['Terms', '/terms-of-service'], ['Methodology', '/legal/methodology'],
    ['Ethics Code', '/legal/ethics-code'], ['Cookies', '/cookie-policy'], ['ICO notice', '/ico-notice'],
  ],
};

function Footer() {
  return (
    <footer className={s.footer} data-track="footer">
      <div className={s.wrap}>
        <div className={s.footerGrid}>
          <div>
            <Wordmark />
            <p>AI-generated letters are for guidance only and do not constitute legal advice. For complex disputes, consult a qualified solicitor.</p>
            <div className={s.socials}><SocialLinks /></div>
          </div>
          {Object.entries(footerLinks).map(([name, links]) =>
            <div key={name}>
              <h2>{name}</h2>
              {links.map(([label, url]) => <Link href={url} key={url}>{label}</Link>)}
              {name === 'Legal' && <CookieSettingsButton />}
            </div>
          )}
        </div>
        <div className={s.legal}>
          <span>© {new Date().getFullYear()} Paybacker LTD · Company 17107323 · Registered in England &amp; Wales</span>
          <a href="mailto:hello@paybacker.co.uk">hello@paybacker.co.uk</a>
        </div>
      </div>
    </footer>
  );
}

export default function Homepage() {
  const loggedIn = useIsLoggedIn();
  return (
    <div className={s.home}>
      <ConsumerHeader loggedIn={loggedIn} />
      <main>
        <Hero />
        <div className={s.wrap}>
          <Pocket loggedIn={!!loggedIn} />
          <Features loggedIn={!!loggedIn} />
        </div>
        <Pricing loggedIn={!!loggedIn} />
        <div className={s.wrap}><Resources /></div>
      </main>
      <Footer />
    </div>
  );
}
