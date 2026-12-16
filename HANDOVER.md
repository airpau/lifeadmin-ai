# Paybacker handover · 16 December 2026

Paul asked to replace the oversized “No new app to download” panel, improve the rest of the site, check current traffic and strengthen SEO and tracking.

## Current release

- PR #635 is live on master at `673ef4fc`. PR #634 had already removed bank setup and retired jobs. No additional production release has been made for the changes below.
- Branch `codex/homepage-pocket-redesign` is the follow-up for GitHub review. No database migrations, production writes, environment changes or scheduled jobs. Keep the private traffic report, query results and screenshots outside Git.

## What changed

- Rebuilt the homepage and public Pocket Agent page with one session-aware header, a labelled bill example, an interactive seven or thirty day example, chat examples and setup steps. Removed the app promotion, mocked outcome stories, auto-playing demos and floating navigation. Keep the feature vote under common questions. Pricing carries the selected plan and billing period to the comparison.
- Repaired titles, canonicals, sharing cards, JSON-LD, article metadata and the sitemap. The preview stays out of search results. The homepage links to the main consumer guides, complaint directory and case checker. Email scan and reminder copy reflects the current on-demand product.
- Analytics opt-in covers page views, discovery clicks, signup, the case checker, inbox and bill events, Pocket Agent, calendar downloads, alert preferences and verified checkout returns. Browser journeys use a random browser ID. The event schema excludes complaint text, email addresses, account IDs, amounts and query strings. Marketing attribution has its own permission and removal path. Background and webhook calls without current analytics consent no longer count as individual PostHog conversions. Stripe and Supabase remain the sources for billing and registration totals.
- Admin analytics now reads aggregate production traffic from the EU PostHog project using the existing server-side read key. It compares two 30-day windows, omits small groups, distinguishes an unavailable report and warns if no page view is recorded for 48 hours. Google referrals exclude sign-in redirects. IDs, clicks and people are different measures. Coverage changed on 15 December and will change again with this release.

## Release checks and next actions

- Strict lint, TypeScript and 711 automated tests passed with the live legislation checks. All 28 Chrome tests passed using a production build and loopback fixtures, including 188 public and 127 protected or retired routes. Reviewed the mobile and desktop renders, validated homepage links and tested delivery through a local collector. No test traffic was sent to the production analytics services. The live traffic query was read-only.

- Review the PR and the mobile and desktop previews. After release, verify the site traffic panel while signed in as an admin. Check a consented public journey in PostHog and the GA4 realtime view, then verify Search Console picks up the sitemap, homepage and updated article metadata. Search visibility depends on recrawling. Existing third-party webhook and affiliate accounting remain separate from the browser measurements.
- Leave the Vercel scheduler paused. Do not re-enable the old bank providers or the full scheduled job list. Scheduled reminders and digests remain paused. No real mailbox connection, chat hand-off, payment or outbound email is needed to test this branch. Retain the earlier delivery validation checklist below.

---

# Previous handover · 15 December 2026

Paul asked for stronger email-based subscription tracking, Pocket Agent, alerting and a review of real use after the previous production release.

## Release status

PR #634 was merged and released as `4af1401c`. It removed bank setup and the 13 retired schedules and cleared the old lint backlog. The migration from `20261215145520_restrict_server_counters.sql` is already recorded on the hosted database under version `20261215172036`. Do not replay it.

That follow-up was released in PR #635. No production data, environment variables or schedules changed in this follow-up. There is no new database migration. The hosted schema was inspected read-only. Keep the private traffic report and account counts outside Git.

## Changes in this branch

- Gmail, Outlook and IMAP share a member-initiated scan with one usage check across inboxes. Check the active connection again before saving. Preserve previously dismissed findings. Retain the last complete scan cursor on partial results.
- Only well-supported, recurring GBP charges from a requested scan can create tracked bills. Uncertain, conflicting and cancellation evidence stays available for review. Opening a dashboard or briefing cannot start a scan. Scheduled scans only stage findings.
- Setup, profile and overview link to the same scanner. Members can inspect evidence, dismiss a finding, add or edit a bill, see what is due and download a single calendar reminder. Contract Vault uses UK calendar dates, counts linked records once and converts billing cycles to monthly equivalents.
- Pocket Agent includes an on-demand 7-day or 30-day briefing. Alert settings share a single interface. Mutes use the stored calendar date and end at 00:00 UTC. Chat reads are scoped to the signed-in member. Bulk alert changes do not grant marketing consent. Optional newsletter and digest options stay hidden when their profile columns are absent.
- Updated plan and product pages to describe on-demand usage. The leading guides open the corresponding consumer checks. The PostHog browser integration records the first consented view and tracks actions using a random browser identifier. It drops free text, account IDs, email addresses and query strings. Browser counts before and after this change have different coverage.

## Verification

- `npm run lint -- --no-inline-config` and `npm run typecheck` cover the full app and test sources.
- `LIVE_LEGISLATION=1 npm test` passed 699 tests with no skips.
- `PLAYWRIGHT_CHANNEL=chrome npm run test:browser -- --workers=1` built the production app against loopback fixtures and passed 22 tests, including 188 public routes, 127 protected or retired routes, consent, mixed scan results, evidence review, renewals, preferences and mobile accessibility. The test build uses dummy credentials.
- Provider calls, sessions, trial checks, scans and deliveries were exercised with fixtures. No live mailbox, real payment or outbound delivery was used to test this branch.

## Earlier verification notes for #635

1. Review the GitHub PR and preview. Before enabling delivery, validate Gmail, Outlook and IMAP authorisation and reconnection on controlled accounts. Confirm an ambiguous receipt stays in review and a repeat scan creates no duplicate. Check muted and opted-out channels with test recipients.
2. Already released. Confirm a manual bill works without an inbox and check a consented first page view in the correct analytics project.
3. The Vercel scheduler was separately paused on 28 October. Keep it paused. Do not turn on all 60 configured jobs. A separate delivery rollout needs a review of each intended job, its limits, recipients and consent controls. The manual scanner, briefing and local calendar downloads work independently.
4. Keep retired bank providers disconnected. Do not purge historical data, restore obsolete schedules, restart the legacy Railway agent server or distribute the unfinished browser extension. No replacement bank service or personal connector credentials are needed for this work.
