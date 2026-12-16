import type { Metadata } from 'next';
import Link from 'next/link';
import { PocketHeader } from '@/components/ConsumerHeader';
import {
  ArrowDown, ArrowRight, CalendarDays, CheckCheck, FileText, Headphones,
  MessageCircle, MessagesSquare, Phone, Send, Wifi,
} from 'lucide-react';
import styles from './page.module.css';

const title = 'Paybacker Pocket Agent for bills and renewals';
const description =
  'See your next 7 or 30 days of bills, save a calendar reminder or ask about your subscriptions on Telegram or WhatsApp.';
const url = 'https://paybacker.co.uk/pocket-agent';
const social = {
  title: 'Paybacker Pocket Agent on Telegram and WhatsApp',
  description,
  images: [{ url: '/logo.png', alt: 'Paybacker' }],
};

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: url },
  openGraph: { ...social, url, siteName: 'Paybacker', type: 'website', locale: 'en_GB' },
  twitter: { ...social, card: 'summary' },
};

const examples = [
  {
    topic: 'Bills',
    question: 'What’s due this week?',
    answer: <>Two of your bills renew this week, totalling <strong>£38.99</strong>.</>,
    items: [
      { Icon: Wifi, name: 'Broadband', detail: 'Thursday', value: '£28.00' },
      { Icon: Headphones, name: 'Music', detail: 'Sunday', value: '£10.99' },
    ],
  },
  {
    topic: 'Inbox',
    question: 'What did my last scan find?',
    answer: <>I found two possible subscriptions for you to review.</>,
    items: [
      { Icon: Phone, name: 'Mobile plan', detail: 'Monthly', value: '£14.00' },
      { Icon: FileText, name: 'Magazine', detail: 'Yearly', value: '£45.00' },
    ],
  },
  {
    topic: 'Disputes',
    question: 'Which disputes are still open?',
    answer: <>Two are open. Your mobile complaint is still a draft.</>,
    items: [
      { Icon: Wifi, name: 'Broadband', detail: 'Price rise', value: 'Sent' },
      { Icon: Phone, name: 'Mobile', detail: 'Extra charge', value: 'Draft' },
    ],
  },
];

function ChatPreview() {
  return (
    <figure className={styles.preview} data-track="example">
      <figcaption>
        <MessagesSquare size={23} aria-hidden />
        Pocket Agent
        <span>Sample chat</span>
      </figcaption>
      <fieldset className={styles.topics}>
        <legend className="sr-only">Choose a sample conversation</legend>
        {examples.map(({ topic }, index) => (
          <label key={topic}>
            <input
              type="radio"
              name="topic"
              value={topic}
              defaultChecked={index === 0}
              className="sr-only"
              data-action="sample_changed"
            />
            {topic}
          </label>
        ))}
      </fieldset>
      <div className={styles.conversation} aria-live="polite" aria-atomic="true">
        {examples.map(({ topic, question, answer, items }) => (
          <div key={topic} data-topic={topic}>
            <p className={styles.question}>{question}<CheckCheck size={17} aria-hidden /></p>
            <div className={styles.answer}>
              <p>{answer}</p>
              <ul>
                {items.map(({ Icon, name, detail, value }) => (
                  <li key={name}>
                    <Icon size={19} aria-hidden />
                    <span>{name}<small>{detail}</small></span>
                    <strong>{value}</strong>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ))}
      </div>
    </figure>
  );
}

export default function PocketAgentPage() {
  return (
    <div className={styles.page}>
      <PocketHeader />

      <main className={styles.wrap}>
        <section className={styles.hero} data-track="hero">
          <div>
            <p className={styles.label}><MessageCircle size={17} aria-hidden /> Pocket Agent</p>
            <h1>Ask about <span>your bills.</span></h1>
            <p className={styles.intro}>
              Your Paybacker briefing shows what’s due in the next 7 or 30 days. Ask about your tracked bills on Telegram or WhatsApp.
            </p>
            <div className={styles.actions}>
              <Link href="/dashboard/pocket-agent" className={styles.primary}>
                Open my briefing <ArrowRight size={18} aria-hidden />
              </Link>
              <a href="#setup">Set up chat <ArrowDown size={17} aria-hidden /></a>
            </div>
            <p className={styles.note}>
              <CalendarDays size={17} aria-hidden />
              Scheduled reminders and digests are paused. You can still save a renewal to your calendar from your briefing.
            </p>
          </div>
          <ChatPreview />
        </section>

        <section className={styles.setup} id="setup" data-track="features">
          <h2>Connect a chat app</h2>
          <p>
            Your briefing works without chat. To switch apps, disconnect your current chat first. Generating a WhatsApp code disconnects Telegram immediately.
          </p>
          <div className={styles.channels}>
            <article>
              <h3><Send size={21} aria-hidden /> Telegram <span>All plans</span></h3>
              <ol>
                <li>Sign in and open the Telegram bot linked in Pocket Agent.</li>
                <li>Tap <strong>Start</strong> in Telegram, then generate a link code in Paybacker. It lasts 15 minutes.</li>
                <li>Choose <strong>Copy command</strong> in Paybacker, then send the <code>/link</code> command and code to the bot.</li>
              </ol>
              <Link href="/dashboard/pocket-agent?channel=telegram#channels">
                Set up Telegram <ArrowRight size={17} aria-hidden />
              </Link>
            </article>
            <article>
              <h3><MessageCircle size={22} aria-hidden /> WhatsApp <span>Pro only</span></h3>
              <ol>
                <li>Sign in with Pro and generate a link code in Pocket Agent. It lasts 10 minutes.</li>
                <li>Tap <strong>Open WhatsApp</strong> and send the prefilled <code>LINK</code> message from your phone.</li>
                <li>Check your dashboard for confirmation. Paybacker saves your verified number if your profile has none.</li>
              </ol>
              <Link href="/dashboard/pocket-agent?channel=whatsapp#channels">
                Set up WhatsApp <ArrowRight size={17} aria-hidden />
              </Link>
            </article>
          </div>
        </section>

        <section className={styles.controls} data-track="features">
          <h2>Managing your chat</h2>
          <div>
            <p>
              Only ask for details you’re comfortable seeing in your messaging app.
              To disconnect, send <code>/unlink</code> on Telegram or <code>STOP</code> on WhatsApp.
            </p>
            <Link href="/dashboard/pocket-agent#channels">Channel settings</Link>
            <Link href="/dashboard/settings/notifications">Notification preferences</Link>
          </div>
        </section>
      </main>

      <footer className={styles.wrap} data-track="footer">
        <Link href="/">Paybacker</Link>
        <Link href="/pricing">Pricing</Link>
        <Link href="/privacy-policy">Privacy</Link>
      </footer>
    </div>
  );
}
