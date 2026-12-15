'use client';

import { Fragment, type ReactNode, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import PageFinder from './PageFinder';
import { adminPage, dashboardLocation, navigation } from './navigation';
import NotificationBell from '@/components/NotificationBell';
import { type PlanTier } from '@/lib/tier-rank';
import { tierDisplayName } from '@/lib/tier-utils';

// ─── Icon library (ported verbatim from redesign/shell.jsx) ─────────────
const I = {
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  wallet: 'M21 12V7H5a2 2 0 0 1 0-4h14v4M3 5v14a2 2 0 0 0 2 2h16v-5',
  card: 'M2 7h20v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2zM2 10h20',
  file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6',
  // Documents vault. A folder, so it does not read as the Disputes row.
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  calendar: 'M3 7h18v14H3zM16 3v4M8 3v4M3 11h18',
  tag: 'M20 12V8H6a2 2 0 0 1-2-2c0-1.1.9-2 2-2h12v4M4 6v12a2 2 0 0 0 2 2h14v-4',
  trophy:
    'M20 12V22H4V12M2 7h20v5H2zM12 22V7M12 7H7.5A2.5 2.5 0 0 1 7.5 2c2 0 4.5 2 4.5 5M12 7h4.5A2.5 2.5 0 0 0 16.5 2c-2 0-4.5 2-4.5 5',
  chat: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  plug:
    'M9 7V2M15 7V2M5 12h14M7 12v3a5 5 0 0 0 10 0v-3M12 20v2',
  shield:
    'M12 2l8 4v6c0 5-3.5 9-8 10-4.5-1-8-5-8-10V6l8-4zM9 12l2 2 4-4',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.35-4.35',
  bell: 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a2 2 0 0 0 3.4 0',
  chev: 'M9 18l6-6-6-6',
  sun: 'M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41',
  moon: 'M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z',
  menu: 'M3 6h18M3 12h18M3 18h18',
  x: 'M18 6L6 18M6 6l12 12',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  // Two figures — the Household (seat management) nav item. `user` is
  // already taken by Profile, and reusing it would make the two rows
  // indistinguishable in the sidebar.
  users:
    'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
} as const;

type IconName = keyof typeof I;

function Icon({ n, ...p }: { n: IconName } & React.SVGProps<SVGSVGElement>) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...p}
    >
      <path d={I[n]} />
    </svg>
  );
}

function initials(firstName: string | null, email: string | null): string {
  if (firstName) {
    const parts = firstName.trim().split(/\s+/).filter(Boolean);
    const a = parts[0]?.[0] ?? '';
    const b = parts[1]?.[0] ?? '';
    return (a + b).toUpperCase() || 'U';
  }
  return (email?.[0] ?? 'U').toUpperCase();
}

function tierLabel(
  tier: UserSummary['tier'],
  isTrial: boolean,
  trialDaysLeft: number | null,
): string {
  if (isTrial) return trialDaysLeft ? `Pro Trial · ${trialDaysLeft}d` : 'Pro Trial';
  // Derived from TIER_DISPLAY_NAME rather than an if-chain — an if-chain
  // silently labelled every new tier (Household) as "Free Plan".
  return `${tierDisplayName(tier)} Plan`;
}

// ─── Public types & component ────────────────────────────────────────────
export type UserSummary = {
  firstName: string | null;
  email: string | null;
  tier: PlanTier;
  isTrial: boolean;
  trialDaysLeft: number | null;
};

export type DashboardShellProps = {
  user: UserSummary;
  isAdmin: boolean;
  onSignOut: () => Promise<void>;
  /** Top banner slot (e.g. TrialBanner). Rendered above page content. */
  topBanner?: ReactNode;
  children: ReactNode;
};

export default function DashboardShell({
  user,
  isAdmin,
  onSignOut,
  topBanner,
  children,
}: DashboardShellProps) {
  const pathname = usePathname();
  const drawer = useRef<HTMLDialogElement>(null);
  const { section, label } = dashboardLocation(pathname);

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 980px)');
    const closeDrawer = () => drawer.current?.close();
    closeDrawer();
    desktop.addEventListener('change', closeDrawer);
    return () => desktop.removeEventListener('change', closeDrawer);
  }, [pathname]);

  const sidebar = (
    <Sidebar
      user={user}
      isAdmin={isAdmin}
      activeHref={section}
      onSignOut={onSignOut}
      onNavigate={() => drawer.current?.close()}
    />
  );

  return (
    <div className="shell-v2">
      <a className="dash-skip" href="#dashboard-content">Skip to content</a>
      <dialog
        ref={drawer}
        id="dashboard-menu"
        className="shell-v2-drawer"
        aria-label="Dashboard navigation"
        onClick={event => {
          if (event.target === event.currentTarget) drawer.current?.close();
        }}
      >
        <button
          type="button"
          className="icon-btn shell-v2-drawer-close"
          aria-label="Close menu"
          onClick={() => drawer.current?.close()}
        >
          <Icon n="x" />
        </button>
        {sidebar}
      </dialog>
      <div className="shell">
        {sidebar}
        <div className="main">
          <header className="topbar shell-v2-mob-header">
            <Link href="/dashboard" className="brand" aria-label="Paybacker overview">
              <Image src="/brand/paybacker-mark-transparent.png" alt="" width={28} height={28} />
              <div className="brand-name">Pay<span>backer</span></div>
            </Link>
            <nav className="crumb" aria-label="Breadcrumb">
              <Link href="/dashboard">Dashboard</Link>
              {label !== 'Dashboard' && <><Icon n="chev" /><strong aria-current="page">{label}</strong></>}
            </nav>
            <Link
              href="/dashboard/settings/billing"
              className="shell-v2-mob-tier"
              title="Manage your plan"
              data-tier={user.tier}
            >
              {tierLabel(user.tier, user.isTrial, user.trialDaysLeft)}
            </Link>
            <PageFinder key={pathname} isAdmin={isAdmin} />
            <NotificationBell />
            <button
              type="button"
              className="icon-btn dash-menu-button"
              aria-haspopup="dialog"
              aria-controls="dashboard-menu"
              aria-label="Open menu"
              onClick={() => drawer.current?.showModal()}
            >
              <Icon n="menu" />
            </button>
          </header>
          <div className="main-inner" id="dashboard-content" tabIndex={-1}>
            {topBanner}
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Sidebar ─────────────────────────────────────────────────────────────
function Sidebar({
  user,
  isAdmin,
  activeHref,
  onSignOut,
  onNavigate,
}: {
  user: UserSummary;
  isAdmin: boolean;
  activeHref?: string;
  onSignOut: () => Promise<void>;
  onNavigate: () => void;
}) {
  const [signOut, setSignOut] = useState<'idle' | 'pending' | 'failed'>('idle');
  const showUpgrade = user.tier === 'free' && !user.isTrial;

  return (
    <nav className="sidebar" aria-label="Dashboard">
      <Link href="/dashboard" className="brand" onClick={onNavigate}>
        <Image src="/brand/paybacker-mark-transparent.png" alt="" width={28} height={28} className="object-contain" />
        <div className="brand-name">
          Pay<span>backer</span>
        </div>
      </Link>

      <div className="user-card">
        <div className="avatar">{initials(user.firstName, user.email)}</div>
        <div>
          <div className="u-name" title={user.firstName ?? ''}>
            {user.firstName ?? 'You'}
          </div>
          <div className="u-email" title={user.email ?? ''}>
            {user.email ?? ''}
          </div>
          <span className="u-plan">
            {tierLabel(user.tier, user.isTrial, user.trialDaysLeft)}
          </span>
        </div>
      </div>

      {navigation.map((grp) => (
        <Fragment key={grp.group}>
          <div className="nav-section-label">{grp.group}</div>
          {grp.items.map((it) => (
            <Link
              key={it.href}
              href={it.href}
              onClick={onNavigate}
              aria-current={it.href === activeHref ? 'page' : undefined}
              className={`nav-item ${it.href === activeHref ? 'active' : ''}`}
            >
              <Icon n={it.icon} className="n-icon" />
              <span>{it.label}</span>
            </Link>
          ))}
        </Fragment>
      ))}

      {isAdmin && (
        <>
          <div className="nav-section-label">Admin</div>
          <Link
            href={adminPage.href}
            aria-current={activeHref === adminPage.href ? 'page' : undefined}
            onClick={onNavigate}
            className={`nav-item ${activeHref === adminPage.href ? 'active' : ''}`}
          >
            <Icon n="shield" className="n-icon" />
            <span>Admin</span>
          </Link>
        </>
      )}

      <div className="sidebar-footer">
        {showUpgrade && (
          <div className="upgrade-card">
            <h5>Get more from Paybacker</h5>
            <p>Write more dispute letters and get renewal reminders.</p>
            <Link className="btn" href="/pricing" onClick={onNavigate}>
              Upgrade →
            </Link>
          </div>
        )}
        <button
          type="button"
          className="nav-item shell-v2-signout"
          onClick={() => {
            onNavigate();
            window.dispatchEvent(new Event('paybacker:open_chat'));
          }}
        >
          <Icon n="chat" className="n-icon" />
          <span>Chat with support</span>
        </button>
        <button
          type="button"
          disabled={signOut === 'pending'}
          onClick={async () => {
            setSignOut('pending');
            try { await onSignOut(); }
            catch { setSignOut('failed'); }
          }}
          className="nav-item shell-v2-signout"
        >
          <Icon n="logout" className="n-icon" />
          <span>{signOut === 'pending' ? 'Signing out…' : 'Sign out'}</span>
        </button>
        {signOut === 'failed' && (
          <p role="alert" className="px-2 py-1 text-sm text-red-700">You’re still signed in. Please try again.</p>
        )}
      </div>
    </nav>
  );
}
