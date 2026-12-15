// The sidebar, page finder and breadcrumb share a single list of destinations.
// Search only these labels and synonyms, never personal or financial records.
export const navigation = [
  {
    group: 'Main',
    items: [
      { label: 'Overview', icon: 'grid', href: '/dashboard', keywords: 'dashboard home summary email inbox scan scanner review' },
      { label: 'Subscriptions', icon: 'card', href: '/dashboard/subscriptions', keywords: 'bills renew cancel recurring add manual email upcoming calendar payments' },
      { label: 'Disputes', icon: 'file', href: '/dashboard/disputes', keywords: 'complaint letters claim refund' },
      { label: 'Contract Vault', icon: 'calendar', href: '/dashboard/contract-vault', keywords: 'renewals expiry agreements end dates documents' },
      { label: 'Documents', icon: 'folder', href: '/dashboard/documents', keywords: 'upload receipts warranties drive' },
    ],
  },
  {
    group: 'Save money',
    items: [
      { label: 'Deals', icon: 'tag', href: '/dashboard/deals', keywords: 'switch compare offers' },
      { label: 'Rewards', icon: 'trophy', href: '/dashboard/rewards', keywords: 'refer friends referral' },
      { label: 'Pocket Agent', icon: 'chat', href: '/dashboard/pocket-agent', keywords: 'chat bot briefing daily reminders alerts' },
      { label: 'Paybacker Assistant', icon: 'plug', href: '/dashboard/settings/mcp', keywords: 'mcp' },
    ],
  },
  {
    group: 'Account',
    items: [
      { label: 'Export', icon: 'download', href: '/dashboard/export', keywords: 'download csv data' },
      { label: 'Household', icon: 'users', href: '/dashboard/settings/household', keywords: 'members family invite' },
      { label: 'Profile', icon: 'user', href: '/dashboard/profile', keywords: 'settings account connections email inbox password connect reconnect outlook gmail imap' },
    ],
  },
] as const;

export const adminPage = { label: 'Admin', icon: 'shield', href: '/dashboard/admin', keywords: '' } as const;

const destinations = [
  ...navigation.flatMap(({ items }) => [...items]),
  { label: 'Billing & subscription', href: '/dashboard/settings/billing', keywords: 'settings plan upgrade invoices cancel' },
  { label: 'Notifications', href: '/dashboard/notifications', keywords: 'alerts inbox' },
  { label: 'Notification preferences', href: '/dashboard/settings/notifications', keywords: 'settings alerts reminders email preferences' },
  { label: 'WhatsApp', href: '/dashboard/settings/whatsapp', keywords: 'settings pocket agent' },
  { label: 'Telegram', href: '/dashboard/settings/telegram', keywords: 'settings pocket agent' },
  { label: 'Contracts', href: '/dashboard/contracts', keywords: 'agreements' },
  { label: 'Daily brief', href: '/dashboard/brief', keywords: 'summary' },
  { label: 'Forms & government letters', href: '/dashboard/forms', keywords: 'documents' },
  { label: 'Tutorials', href: '/dashboard/tutorials', keywords: 'help how to' },
];

export function findPages(query: string, isAdmin: boolean) {
  const pages = isAdmin ? [...destinations, adminPage] : destinations;
  const words = query.toLowerCase().trim().split(/\s+/);
  return pages.filter(({ label, keywords }) => {
    const text = (label + ' ' + keywords).toLowerCase();
    return words.every(word => text.includes(word));
  });
}

function matches(pathname: string, href: string) {
  return pathname === href || (href !== '/dashboard' && pathname.startsWith(href + '/'));
}

const sidebar = [...navigation.flatMap(({ items }) => [...items]), adminPage];

export function dashboardLocation(pathname: string) {
  const path = pathname.replace(/\/$/, '');
  const section = sidebar.find(({ href }) => matches(path, href));
  const page = destinations.find(({ href }) => href === path);
  const label = page?.label ?? section?.label ?? (path === '/dashboard/upgrade' ? 'Upgrade' : 'Dashboard');
  return { section: section?.href, label };
}
