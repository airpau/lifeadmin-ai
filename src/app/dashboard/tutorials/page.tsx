'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  LayoutDashboard, ScanSearch, FileText, Shield, CreditCard,
  Tag, ChevronDown, ChevronUp, ArrowRight, Sparkles, BookOpen,
} from 'lucide-react';

interface Tutorial {
  id: string;
  title: string;
  subtitle: string;
  icon: typeof FileText;
  colour: string;
  link: string;
  steps: string[];
}

const TUTORIALS: Tutorial[] = [
  {
    id: 'overview',
    title: 'Dashboard Overview',
    subtitle: 'Check your bills, renewals and disputes at a glance.',
    icon: LayoutDashboard,
    colour: 'text-blue-600',
    link: '/dashboard',
    steps: [
      'See what your subscriptions cost each month and which contracts are ending soon.',
      'Action items highlight things that need your attention: overcharges, expiring contracts, or savings opportunities found by our inbox scan.',
      'Use Add a bill to start tracking a subscription without connecting your email.',
      'Better Deals shows cheaper alternatives for your current services.',
    ],
  },
  {
    id: 'ai-letters',
    title: 'Disputes',
    subtitle: 'Tell us your problem in plain English. Our AI writes a complaint letter citing exact UK law.',
    icon: FileText,
    colour: 'text-emerald-600',
    link: '/dashboard/disputes',
    steps: [
      'Click "New dispute" and tell us what happened in your own words. No legal knowledge needed.',
      'Our AI writes a formal complaint letter citing the exact UK consumer law that protects you.',
      'Each dispute tracks the whole conversation: your letters, their responses, phone calls, notes.',
      'Upload their reply and we write an even stronger follow-up that references what they said.',
      'Upload your contract and we extract the key terms to use against them in your letter.',
      'Every letter comes with a confidence score and links to the laws we cited.',
    ],
  },
  {
    id: 'contracts',
    title: 'My Contracts',
    subtitle: 'Upload any contract and our AI reads the key terms, flags unfair clauses, and strengthens your complaints.',
    icon: Shield,
    colour: 'text-purple-600',
    link: '/dashboard/contracts',
    steps: [
      'Upload a PDF or photo of any contract you have signed.',
      'Our AI reads the entire document and extracts key terms: notice period, cancellation fee, minimum term, price increase clause.',
      'We flag any clauses that may be unfair under the Consumer Rights Act 2015.',
      'When you write a complaint letter, we automatically reference your contract terms to build a stronger argument.',
      'You will get alerts when contracts are expiring soon so you can negotiate or switch.',
    ],
  },
  {
    id: 'subscriptions',
    title: 'Subscriptions',
    subtitle: 'Track every subscription, see annual costs, and draft cancellation emails.',
    icon: CreditCard,
    colour: 'text-sky-600',
    link: '/dashboard/subscriptions',
    steps: [
      'Add a subscription manually or scan a connected inbox for recurring bills.',
      'See the total monthly and annual cost of all your subscriptions.',
      'Click any subscription to see details, set renewal reminders, or generate a cancellation email.',
      'The cancellation email cites UK consumer law for maximum impact.',
      'Contract end dates are tracked with 30/14/7-day reminders so you never get locked in.',
    ],
  },
  {
    id: 'inbox-scan',
    title: 'Inbox Scan',
    subtitle: 'Connect your email. We automatically detect subscriptions, overcharges, and savings opportunities.',
    icon: ScanSearch,
    colour: 'text-orange-600',
    link: '/dashboard/profile?tab=accounts',
    steps: [
      'Connect your Gmail or Outlook to scan your inbox for bills, contracts, and savings opportunities.',
      'The Inbox Scan finds overcharges, flight delay claims, and debt dispute opportunities.',
      'Review each finding before adding it to your subscriptions, starting a dispute or dismissing it.',
    ],
  },
  {
    id: 'deals',
    title: 'Deals',
    subtitle: 'Find cheaper alternatives for your current services. We compare energy, broadband, mobile, and insurance.',
    icon: Tag,
    colour: 'text-red-600',
    link: '/dashboard/deals',
    steps: [
      'Browse deals by category: energy, broadband, mobile, streaming, insurance, and more.',
      'Each deal shows the monthly price, savings compared to average, and key features.',
      'Click through to the provider to switch directly.',
      'We regularly update deals so you always see the latest offers.',
    ],
  },
];

function TutorialCard({ tutorial }: { tutorial: Tutorial }) {
  const [expanded, setExpanded] = useState(false);
  const Icon = tutorial.icon;

  return (
    <div className="bg-white border border-slate-200 shadow-sm rounded-2xl overflow-hidden hover:border-emerald-300 hover:shadow-md transition-all">
      <button
        onClick={() => setExpanded(!expanded)}
        className="w-full text-left p-5"
      >
        <div className="flex items-start gap-3">
          <div className={`w-10 h-10 rounded-lg bg-slate-100 flex items-center justify-center flex-shrink-0 ${tutorial.colour}`}>
            <Icon className="h-5 w-5" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between">
              <h3 className="text-slate-900 font-semibold">{tutorial.title}</h3>
              {expanded ? <ChevronUp className="h-4 w-4 text-slate-500" /> : <ChevronDown className="h-4 w-4 text-slate-500" />}
            </div>
            <p className="text-slate-600 text-sm mt-1">{tutorial.subtitle}</p>
          </div>
        </div>
      </button>

      {expanded && (
        <div className="px-5 pb-5 border-t border-slate-200 pt-4">
          <ol className="space-y-3">
            {tutorial.steps.map((step, i) => (
              <li key={i} className="flex items-start gap-3 text-sm">
                <span className="bg-emerald-500 text-slate-900 text-xs font-bold w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5">
                  {i + 1}
                </span>
                <p className="text-slate-700">{step}</p>
              </li>
            ))}
          </ol>
          <Link
            href={tutorial.link}
            className="inline-flex items-center gap-2 mt-4 text-sm text-emerald-600 hover:text-emerald-700 font-medium transition-all"
          >
            Try it now <ArrowRight className="h-3 w-3" />
          </Link>
        </div>
      )}
    </div>
  );
}

export default function TutorialsPage() {
  return (
    <div className="max-w-4xl">
      <div className="mb-6">
        <div className="page-title-row">
        <div>
          <h1 className="page-title">How to Use Paybacker</h1>
        </div>
      </div>
        <p className="text-slate-600 mt-1">Step-by-step guides for every feature</p>
      </div>

      <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-5 mb-6">
        <div className="flex items-start gap-3">
          <Sparkles className="h-5 w-5 text-emerald-600 mt-0.5 flex-shrink-0" />
          <div>
            <p className="text-slate-900 font-medium text-sm">New here?</p>
            <p className="text-slate-700 text-sm mt-1">
              Start with <strong className="text-slate-900">Disputes</strong> to write your first complaint letter in 30 seconds, or add a bill in <strong className="text-slate-900">Subscriptions</strong> to track its cost and renewal date.
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-3">
        {TUTORIALS.map(t => <TutorialCard key={t.id} tutorial={t} />)}
      </div>
    </div>
  );
}
